import type { SQLInputValue } from "node:sqlite";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import type {
  FlagAudience,
  InvoiceFlagReason,
  InvoiceLineFeeType,
  InvoiceStatus,
} from "@/lib/types";
import {
  InvoicesClient,
  type InvoiceFlagDto,
  type InvoiceLineDto,
  type InvoiceListItemDto,
} from "./invoices-client";

interface InvoicesPageProps {
  searchParams: Promise<{
    q?: string;
    locationId?: string;
    distributorId?: string;
    flagged?: string;
    page?: string;
    pageSize?: string;
  }>;
}

interface RawInvoiceQueryRow {
  id: number;
  invoice_number: string | null;
  invoice_date: string | null;
  created_at: string;
  subtotal_cents: number | null;
  tax_cents: number;
  total_cents: number | null;
  total_source: "stated" | "line_sum";
  source: string;
  is_credit_memo: number;
  is_internal: number;
  status: InvoiceStatus;
  location_id: number;
  location_name: string;
  location_code: string;
  distributor_id: number;
  distributor_name: string;
  line_count: number;
  line_sum_cents: number;
}

interface RawLineQueryRow {
  id: number;
  invoice_id: number;
  canonical_sku_id: number | null;
  sku_name: string | null;
  fee_type: InvoiceLineFeeType | null;
  description: string;
  distributor_sku_code: string | null;
  qty: number;
  case_size: number | null;
  pack_size: number | null;
  pack_unit: string | null;
  shipped_weight: number | null;
  is_split_case: number;
  unit_price_cents: number | null;
  total_cents: number;
  human_review_done: number;
  decided_by: string;
}

interface RawFlagQueryRow {
  invoice_id: number;
  reason: InvoiceFlagReason;
  audience: FlagAudience;
  dollars_cents: number;
  details_json: string;
}

function formatPackLabel(row: RawLineQueryRow): string | null {
  const parts: string[] = [];
  if (row.case_size && row.pack_size && row.pack_unit) {
    parts.push(`${row.case_size}/${row.pack_size} ${row.pack_unit}`);
  } else if (row.pack_size && row.pack_unit) {
    parts.push(`${row.pack_size} ${row.pack_unit}`);
  } else if (row.pack_unit) {
    parts.push(row.pack_unit);
  }
  if (row.shipped_weight && row.shipped_weight > 0) {
    parts.push(`${row.shipped_weight} lb`);
  }
  if (row.is_split_case === 1) {
    parts.push("split");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

const ALLOWED_PAGE_SIZES = new Set([25, 50, 100]);

export default async function InvoicesPage({ searchParams }: InvoicesPageProps) {
  const [ctx, sp] = await Promise.all([getAppContext(), searchParams]);
  const db = getDb();
  const { business, locations, scopedLocationIds } = ctx;

  const q = (sp.q ?? "").trim();
  const flaggedOnly = sp.flagged === "1" || sp.flagged === "true";

  const parsedPageSize = Number.parseInt(sp.pageSize ?? "25", 10);
  const pageSize = ALLOWED_PAGE_SIZES.has(parsedPageSize) ? parsedPageSize : 25;

  const parsedPage = Number.parseInt(sp.page ?? "1", 10);
  const requestedPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  // Distributors for filter dropdown
  const distributors = db
    .prepare(
      `SELECT id, name FROM distributors WHERE business_id = ? ORDER BY is_active DESC, name ASC`
    )
    .all(business.id) as unknown as { id: number; name: string }[];

  const validLocationIds = new Set(locations.map((l) => l.id));
  const validDistributorIds = new Set(distributors.map((d) => d.id));

  const parsedLocId = sp.locationId ? Number.parseInt(sp.locationId, 10) : NaN;
  const selectedLocationId =
    scopedLocationIds === null &&
    Number.isFinite(parsedLocId) &&
    validLocationIds.has(parsedLocId)
      ? parsedLocId
      : null;

  const parsedDistId = sp.distributorId
    ? Number.parseInt(sp.distributorId, 10)
    : NaN;
  const selectedDistributorId =
    Number.isFinite(parsedDistId) && validDistributorIds.has(parsedDistId)
      ? parsedDistId
      : null;

  // Scope-level summary metrics (business + persona store scope)
  const scopeParams: SQLInputValue[] = [business.id];
  let scopeLocSql = "";
  if (scopedLocationIds !== null) {
    const placeholders = scopedLocationIds.map(() => "?").join(", ");
    scopeLocSql = ` AND location_id IN (${placeholders})`;
    scopeParams.push(...scopedLocationIds);
  }

  const invSummaryRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS total_invoices,
        COALESCE(SUM(CASE WHEN status != 'voided' AND is_internal = 0 THEN COALESCE(total_cents, 0) ELSE 0 END), 0) AS total_spend_cents
      FROM invoices
      WHERE business_id = ?${scopeLocSql}
    `
    )
    .get(...scopeParams) as {
    total_invoices: number;
    total_spend_cents: number;
  };

  const flaggedSummaryRow = db
    .prepare(
      `
      SELECT COUNT(DISTINCT invoice_id) AS cnt
      FROM v_invoice_flags
      WHERE business_id = ? AND invoice_id IS NOT NULL${scopeLocSql}
    `
    )
    .get(...scopeParams) as { cnt: number };

  const heldJobsParams: SQLInputValue[] = [business.id];
  let heldJobsLocSql = "";
  if (scopedLocationIds !== null) {
    const placeholders = scopedLocationIds.map(() => "?").join(", ");
    heldJobsLocSql = ` AND (location_id IN (${placeholders}) OR location_id IS NULL)`;
    heldJobsParams.push(...scopedLocationIds);
  }
  const heldJobsRow = db
    .prepare(
      `
      SELECT COUNT(*) AS cnt
      FROM ingestion_jobs
      WHERE business_id = ?
        AND status IN ('needs_review', 'failed', 'dlq', 'queued', 'processing')${heldJobsLocSql}
    `
    )
    .get(...heldJobsParams) as { cnt: number };

  // Build filtered WHERE clause
  const whereClauses: string[] = ["i.business_id = ?"];
  const whereParams: SQLInputValue[] = [business.id];

  if (scopedLocationIds !== null) {
    const placeholders = scopedLocationIds.map(() => "?").join(", ");
    whereClauses.push(`i.location_id IN (${placeholders})`);
    whereParams.push(...scopedLocationIds);
  } else if (selectedLocationId !== null) {
    whereClauses.push("i.location_id = ?");
    whereParams.push(selectedLocationId);
  }

  if (selectedDistributorId !== null) {
    whereClauses.push("i.distributor_id = ?");
    whereParams.push(selectedDistributorId);
  }

  if (flaggedOnly) {
    whereClauses.push(
      `EXISTS (SELECT 1 FROM v_invoice_flags vf WHERE vf.business_id = i.business_id AND vf.invoice_id = i.id)`
    );
  }

  if (q) {
    const like = `%${q.toLowerCase()}%`;
    whereClauses.push(
      `(LOWER(COALESCE(i.invoice_number, '')) LIKE ? OR LOWER(d.name) LIKE ? OR LOWER(l.name) LIKE ?)`
    );
    whereParams.push(like, like, like);
  }

  const whereSql = whereClauses.join(" AND ");

  const countRow = db
    .prepare(
      `
      SELECT COUNT(*) AS total
      FROM invoices i
      JOIN locations l ON l.id = i.location_id
      JOIN distributors d ON d.id = i.distributor_id
      WHERE ${whereSql}
    `
    )
    .get(...whereParams) as { total: number };

  const totalCount = countRow.total;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const pageRows = db
    .prepare(
      `
      SELECT
        i.id,
        i.invoice_number,
        i.invoice_date,
        i.created_at,
        i.subtotal_cents,
        i.tax_cents,
        i.total_cents,
        i.total_source,
        i.source,
        i.is_credit_memo,
        i.is_internal,
        i.status,
        i.location_id,
        l.name AS location_name,
        l.code AS location_code,
        i.distributor_id,
        d.name AS distributor_name,
        COALESCE(ls.line_count, 0) AS line_count,
        COALESCE(ls.line_sum_cents, 0) AS line_sum_cents
      FROM invoices i
      JOIN locations l ON l.id = i.location_id
      JOIN distributors d ON d.id = i.distributor_id
      LEFT JOIN (
        SELECT
          invoice_id,
          COUNT(*) AS line_count,
          COALESCE(SUM(total_cents), 0) AS line_sum_cents
        FROM invoice_lines
        GROUP BY invoice_id
      ) ls ON ls.invoice_id = i.id
      WHERE ${whereSql}
      ORDER BY COALESCE(i.invoice_date, i.created_at) DESC, i.id DESC
      LIMIT ? OFFSET ?
    `
    )
    .all(...whereParams, pageSize, offset) as unknown as RawInvoiceQueryRow[];

  // Batch-load lines & live flags for the current page (zero N+1)
  const linesByInvoiceId = new Map<number, InvoiceLineDto[]>();
  const flagsByInvoiceId = new Map<number, InvoiceFlagDto[]>();

  if (pageRows.length > 0) {
    const ids = pageRows.map((r) => r.id);
    const idPlaceholders = ids.map(() => "?").join(", ");

    const rawLines = db
      .prepare(
        `
        SELECT
          il.id,
          il.invoice_id,
          il.canonical_sku_id,
          cs.sku_name,
          il.fee_type,
          il.description,
          il.distributor_sku_code,
          il.qty,
          il.case_size,
          il.pack_size,
          il.pack_unit,
          il.shipped_weight,
          il.is_split_case,
          il.unit_price_cents,
          il.total_cents,
          il.human_review_done,
          il.decided_by
        FROM invoice_lines il
        LEFT JOIN canonical_skus cs ON cs.id = il.canonical_sku_id
        WHERE il.invoice_id IN (${idPlaceholders})
        ORDER BY il.invoice_id ASC, il.id ASC
      `
      )
      .all(...ids) as unknown as RawLineQueryRow[];

    for (const line of rawLines) {
      const list = linesByInvoiceId.get(line.invoice_id) ?? [];
      list.push({
        id: line.id,
        invoice_id: line.invoice_id,
        canonical_sku_id: line.canonical_sku_id,
        sku_name: line.sku_name,
        fee_type: line.fee_type,
        description: line.description,
        distributor_sku_code: line.distributor_sku_code,
        qty: line.qty,
        pack_label: formatPackLabel(line),
        unit_price_cents: line.unit_price_cents,
        total_cents: line.total_cents,
        human_review_done: line.human_review_done,
        decided_by: line.decided_by,
      });
      linesByInvoiceId.set(line.invoice_id, list);
    }

    const rawFlags = db
      .prepare(
        `
        SELECT
          invoice_id,
          reason,
          audience,
          dollars_cents,
          details_json
        FROM v_invoice_flags
        WHERE business_id = ?
          AND invoice_id IN (${idPlaceholders})
        ORDER BY dollars_cents DESC, reason ASC
      `
      )
      .all(business.id, ...ids) as unknown as RawFlagQueryRow[];

    for (const flag of rawFlags) {
      const list = flagsByInvoiceId.get(flag.invoice_id) ?? [];
      list.push({
        reason: flag.reason,
        audience: flag.audience,
        dollars_cents: flag.dollars_cents,
        details_json: flag.details_json,
      });
      flagsByInvoiceId.set(flag.invoice_id, list);
    }
  }

  const invoices: InvoiceListItemDto[] = pageRows.map((row) => ({
    ...row,
    lines: linesByInvoiceId.get(row.id) ?? [],
    flags: flagsByInvoiceId.get(row.id) ?? [],
  }));

  const lockedLocationName =
    scopedLocationIds !== null
      ? locations.find((l) => scopedLocationIds.includes(l.id))?.name ??
        ctx.persona.scopeLabel
      : null;

  return (
    <InvoicesClient
      invoices={invoices}
      totalCount={totalCount}
      page={page}
      pageSize={pageSize}
      summary={{
        totalInvoices: invSummaryRow.total_invoices,
        totalSpendCents: invSummaryRow.total_spend_cents,
        flaggedInvoicesCount: flaggedSummaryRow.cnt,
        heldJobsCount: heldJobsRow.cnt,
      }}
      locations={locations.map((l) => ({ id: l.id, name: l.name }))}
      distributors={distributors}
      lockedLocationName={lockedLocationName}
      initialFilters={{
        q,
        locationId: selectedLocationId ? String(selectedLocationId) : "",
        distributorId: selectedDistributorId
          ? String(selectedDistributorId)
          : "",
        flagged: flaggedOnly,
      }}
    />
  );
}
