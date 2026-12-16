import type { SQLInputValue } from "node:sqlite";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import type { FlagAudience, SkuFlagReason } from "@/lib/types";
import {
  ProductsClient,
  type ProductDistributorOption,
  type ProductListItem,
  type ProductLocationOption,
  type ProductsSummary,
} from "./products-client";

export const dynamic = "force-dynamic";

interface ProductsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

interface RawSkuQueryRow {
  id: number;
  sku_name: string;
  distributor_sku_code: string;
  location_id: number;
  location_name: string;
  location_code: string;
  distributor_id: number;
  distributor_name: string;
  category_name: string | null;
  packs_per_case: number | null;
  pack_size: number | null;
  pack_unit: string | null;
  is_weight_billed: number;
  cost_per_case_latest_cents: number | null;
  last_purchased_at: string | null;
  price_jumped_at: string | null;
}

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

function parsePositiveInt(raw: string): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function isOlderThanDays(
  iso: string | null,
  nowIso: string,
  days: number
): boolean {
  if (!iso) return false;
  const nowMs = Date.parse(nowIso);
  const targetMs = /^\d{4}-\d{2}-\d{2}$/.test(iso.trim())
    ? Date.parse(`${iso.trim()}T00:00:00Z`)
    : Date.parse(iso);
  if (Number.isNaN(nowMs) || Number.isNaN(targetMs)) return false;
  return (nowMs - targetMs) / 86_400_000 > days;
}

export default async function ProductsPage({
  searchParams,
}: ProductsPageProps) {
  const sp = await searchParams;
  const { persona, business, locations, scopedLocationIds, appNow } =
    await getAppContext();
  const db = getDb();

  const q = firstParam(sp.q).trim();
  const flaggedOnly =
    firstParam(sp.flagged) === "1" || firstParam(sp.flagged) === "true";
  const rawLocationId = parsePositiveInt(firstParam(sp.locationId));
  const rawDistributorId = parsePositiveInt(firstParam(sp.distributorId));
  const requestedPage = parsePositiveInt(firstParam(sp.page)) ?? 1;
  const requestedPageSize = parsePositiveInt(firstParam(sp.pageSize)) ?? 25;
  const pageSize = Math.min(100, Math.max(10, requestedPageSize));

  const isStoreLocked = scopedLocationIds !== null;
  const validLocationIds = new Set(locations.map((l) => l.id));
  const activeLocationFilterId =
    !isStoreLocked && rawLocationId && validLocationIds.has(rawLocationId)
      ? rawLocationId
      : null;

  // Base location SQL clause for persona scope (GM vs Owner/Ops)
  const scopeLocSql =
    scopedLocationIds !== null
      ? ` AND s.location_id IN (${scopedLocationIds.map(() => "?").join(", ")})`
      : "";
  const scopeLocParams: SQLInputValue[] =
    scopedLocationIds !== null ? [...scopedLocationIds] : [];

  const flagScopeLocSql =
    scopedLocationIds !== null
      ? ` AND location_id IN (${scopedLocationIds.map(() => "?").join(", ")})`
      : "";

  // Summary strip stats across the persona's scope
  const totalActiveRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM canonical_skus s
       WHERE s.business_id = ? AND s.is_active = 1${scopeLocSql}`
    )
    .get(business.id, ...scopeLocParams) as { cnt: number } | undefined;

  const flaggedSkusRow = db
    .prepare(
      `SELECT COUNT(DISTINCT canonical_sku_id) AS cnt
       FROM v_sku_flags
       WHERE business_id = ?${flagScopeLocSql}`
    )
    .get(business.id, ...scopeLocParams) as { cnt: number } | undefined;

  const packIssuesRow = db
    .prepare(
      `SELECT COUNT(DISTINCT canonical_sku_id) AS cnt
       FROM v_sku_flags
       WHERE business_id = ?
         AND reason IN ('pack_no_size', 'pack_unverified')${flagScopeLocSql}`
    )
    .get(business.id, ...scopeLocParams) as { cnt: number } | undefined;

  const priceJumpsRow = db
    .prepare(
      `SELECT COUNT(DISTINCT canonical_sku_id) AS cnt
       FROM v_sku_flags
       WHERE business_id = ?
         AND reason = 'price_jump'${flagScopeLocSql}`
    )
    .get(business.id, ...scopeLocParams) as { cnt: number } | undefined;

  const summary: ProductsSummary = {
    totalActiveSkus: totalActiveRow?.cnt ?? 0,
    flaggedSkus: flaggedSkusRow?.cnt ?? 0,
    missingOrUnverifiedPacks: packIssuesRow?.cnt ?? 0,
    priceJumps: priceJumpsRow?.cnt ?? 0,
  };

  // Distributor dropdown options (scoped to active SKUs in persona scope)
  const distributorRows = db
    .prepare(
      `SELECT DISTINCT d.id, d.name
       FROM distributors d
       JOIN canonical_skus s ON s.distributor_id = d.id
       WHERE d.business_id = ?
         AND s.business_id = ?
         AND s.is_active = 1${scopeLocSql}
       ORDER BY d.name ASC`
    )
    .all(business.id, business.id, ...scopeLocParams) as unknown as Array<{
    id: number;
    name: string;
  }>;

  const distributorOptions: ProductDistributorOption[] = distributorRows.map(
    (d) => ({ id: d.id, name: d.name })
  );
  const validDistributorIds = new Set(distributorOptions.map((d) => d.id));
  const activeDistributorFilterId =
    rawDistributorId && validDistributorIds.has(rawDistributorId)
      ? rawDistributorId
      : null;

  const locationOptions: ProductLocationOption[] = locations
    .filter(
      (loc) =>
        scopedLocationIds === null || scopedLocationIds.includes(loc.id)
    )
    .map((loc) => ({
      id: loc.id,
      name: loc.name,
      code: loc.code,
    }));

  // Filtered WHERE clause for table query
  const whereClauses: string[] = ["s.business_id = ?", "s.is_active = 1"];
  const whereParams: SQLInputValue[] = [business.id];

  if (scopedLocationIds !== null) {
    whereClauses.push(
      `s.location_id IN (${scopedLocationIds.map(() => "?").join(", ")})`
    );
    whereParams.push(...scopedLocationIds);
  } else if (activeLocationFilterId !== null) {
    whereClauses.push("s.location_id = ?");
    whereParams.push(activeLocationFilterId);
  }

  if (activeDistributorFilterId !== null) {
    whereClauses.push("s.distributor_id = ?");
    whereParams.push(activeDistributorFilterId);
  }

  if (flaggedOnly) {
    whereClauses.push(
      "EXISTS (SELECT 1 FROM v_sku_flags f WHERE f.business_id = s.business_id AND f.canonical_sku_id = s.id)"
    );
  }

  if (q.length > 0) {
    const likeTerm = `%${q.toLowerCase()}%`;
    whereClauses.push(
      "(LOWER(s.sku_name) LIKE ? OR LOWER(s.distributor_sku_code) LIKE ?)"
    );
    whereParams.push(likeTerm, likeTerm);
  }

  const whereSql = whereClauses.join(" AND ");

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM canonical_skus s WHERE ${whereSql}`)
    .get(...whereParams) as { cnt: number } | undefined;
  const totalCount = countRow?.cnt ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const skuRows = db
    .prepare(
      `SELECT
         s.id,
         s.sku_name,
         s.distributor_sku_code,
         s.location_id,
         l.name AS location_name,
         l.code AS location_code,
         s.distributor_id,
         d.name AS distributor_name,
         c.name AS category_name,
         s.packs_per_case,
         s.pack_size,
         s.pack_unit,
         s.is_weight_billed,
         s.cost_per_case_latest_cents,
         s.last_purchased_at,
         s.price_jumped_at
       FROM canonical_skus s
       JOIN locations l ON l.id = s.location_id
       JOIN distributors d ON d.id = s.distributor_id
       LEFT JOIN categories c ON c.id = s.category_id
       WHERE ${whereSql}
       ORDER BY
         CASE WHEN EXISTS (
           SELECT 1 FROM v_sku_flags f
           WHERE f.business_id = s.business_id AND f.canonical_sku_id = s.id
         ) THEN 0 ELSE 1 END ASC,
         COALESCE(s.last_purchased_at, '') DESC,
         s.sku_name ASC
       LIMIT ? OFFSET ?`
    )
    .all(...whereParams, pageSize, offset) as unknown as RawSkuQueryRow[];

  const skuIds = skuRows.map((row) => row.id);
  const ingredientsBySku = new Map<number, string[]>();
  const recipeCountBySku = new Map<number, number>();
  const flagsBySku = new Map<
    number,
    Array<{ reason: SkuFlagReason; audience: FlagAudience; dollarsCents: number }>
  >();

  if (skuIds.length > 0) {
    const idPlaceholders = skuIds.map(() => "?").join(", ");

    const ingRows = db
      .prepare(
        `SELECT sil.canonical_sku_id, i.name AS ingredient_name
         FROM sku_ingredient_links sil
         JOIN ingredients i ON i.id = sil.ingredient_id
         WHERE sil.business_id = ?
           AND sil.canonical_sku_id IN (${idPlaceholders})
         ORDER BY sil.is_preferred DESC, i.name ASC`
      )
      .all(business.id, ...skuIds) as unknown as Array<{
      canonical_sku_id: number;
      ingredient_name: string;
    }>;

    for (const row of ingRows) {
      const existing = ingredientsBySku.get(row.canonical_sku_id);
      if (existing) {
        if (!existing.includes(row.ingredient_name)) {
          existing.push(row.ingredient_name);
        }
      } else {
        ingredientsBySku.set(row.canonical_sku_id, [row.ingredient_name]);
      }
    }

    const recipeRows = db
      .prepare(
        `SELECT sil.canonical_sku_id, COUNT(DISTINCT r.id) AS active_recipe_count
         FROM sku_ingredient_links sil
         JOIN recipe_lines rl ON rl.ingredient_id = sil.ingredient_id
         JOIN recipes r ON r.id = rl.recipe_id
         WHERE sil.business_id = ?
           AND r.business_id = ?
           AND r.status = 'active'
           AND sil.canonical_sku_id IN (${idPlaceholders})
         GROUP BY sil.canonical_sku_id`
      )
      .all(business.id, business.id, ...skuIds) as unknown as Array<{
      canonical_sku_id: number;
      active_recipe_count: number;
    }>;

    for (const row of recipeRows) {
      recipeCountBySku.set(row.canonical_sku_id, row.active_recipe_count);
    }

    const flagRows = db
      .prepare(
        `SELECT canonical_sku_id, reason, audience, dollars_cents
         FROM v_sku_flags
         WHERE business_id = ?
           AND canonical_sku_id IN (${idPlaceholders})
         ORDER BY dollars_cents DESC, reason ASC`
      )
      .all(business.id, ...skuIds) as unknown as Array<{
      canonical_sku_id: number;
      reason: SkuFlagReason;
      audience: FlagAudience;
      dollars_cents: number;
    }>;

    for (const row of flagRows) {
      const entry = {
        reason: row.reason,
        audience: row.audience,
        dollarsCents: row.dollars_cents,
      };
      const existing = flagsBySku.get(row.canonical_sku_id);
      if (existing) {
        existing.push(entry);
      } else {
        flagsBySku.set(row.canonical_sku_id, [entry]);
      }
    }
  }

  const items: ProductListItem[] = skuRows.map((row) => ({
    id: row.id,
    skuName: row.sku_name,
    distributorSkuCode: row.distributor_sku_code,
    locationId: row.location_id,
    locationName: row.location_name,
    locationCode: row.location_code,
    distributorId: row.distributor_id,
    distributorName: row.distributor_name,
    categoryName: row.category_name,
    packsPerCase: row.packs_per_case,
    packSize: row.pack_size,
    packUnit: row.pack_unit,
    isWeightBilled: row.is_weight_billed === 1,
    costPerCaseLatestCents: row.cost_per_case_latest_cents,
    lastPurchasedAt: row.last_purchased_at,
    isDormant: isOlderThanDays(row.last_purchased_at, appNow, 90),
    priceJumpedAt: row.price_jumped_at,
    ingredientNames: ingredientsBySku.get(row.id) ?? [],
    activeRecipeCount: recipeCountBySku.get(row.id) ?? 0,
    flags: flagsBySku.get(row.id) ?? [],
  }));

  return (
    <ProductsClient
      businessName={business.name}
      scopeLabel={persona.scopeLabel}
      isStoreLocked={isStoreLocked}
      appNow={appNow}
      summary={summary}
      items={items}
      locations={locationOptions}
      distributors={distributorOptions}
      filters={{
        q,
        locationId: activeLocationFilterId,
        distributorId: activeDistributorFilterId,
        flaggedOnly,
        page,
        pageSize,
      }}
      pagination={{
        page,
        pageSize,
        totalCount,
        totalPages,
      }}
    />
  );
}
