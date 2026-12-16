import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { getDb } from "./db";
import type {
  ConversionFlagRow,
  FlagAudience,
  FlagReasonCount,
  HpAskRow,
  HpRunRow,
  InventoryFlagRow,
  InvoiceFlagRow,
  RawFlagsBundle,
  RawIssuesCounts,
  SkuFlagRow,
} from "./types";

export interface FlagQueryOptions {
  locationIds?: number[] | null;
  audience?: FlagAudience | "all";
  /** For flags where location_id can be NULL (e.g. needs_store, gone_quiet). Defaults to true. */
  includeUnassignedLocations?: boolean;
  db?: DatabaseSync;
}

function buildLocationClause(
  column: string,
  locationIds: number[] | null | undefined,
  includeUnassigned: boolean
): { sql: string; params: SQLInputValue[]; shortCircuitEmpty: boolean } {
  if (locationIds === null || locationIds === undefined) {
    return { sql: "", params: [], shortCircuitEmpty: false };
  }
  if (locationIds.length === 0) {
    if (includeUnassigned) {
      return { sql: ` AND ${column} IS NULL`, params: [], shortCircuitEmpty: false };
    }
    return { sql: "", params: [], shortCircuitEmpty: true };
  }
  const placeholders = locationIds.map(() => "?").join(", ");
  const clause = includeUnassigned
    ? ` AND (${column} IN (${placeholders}) OR ${column} IS NULL)`
    : ` AND ${column} IN (${placeholders})`;
  return { sql: clause, params: locationIds, shortCircuitEmpty: false };
}

export function getRawInvoiceFlags(
  businessId: number,
  options: FlagQueryOptions = {}
): InvoiceFlagRow[] {
  const db = options.db ?? getDb();
  const includeUnassigned = options.includeUnassignedLocations ?? true;
  const loc = buildLocationClause(
    "location_id",
    options.locationIds,
    includeUnassigned
  );
  if (loc.shortCircuitEmpty) return [];

  const params: SQLInputValue[] = [businessId, ...loc.params];
  let sql = `
    SELECT
      flag_key,
      business_id,
      location_id,
      distributor_id,
      invoice_id,
      job_id,
      card_txn_id,
      reason,
      audience,
      dollars_cents,
      open_since,
      details_json
    FROM v_invoice_flags
    WHERE business_id = ?${loc.sql}
  `;

  if (options.audience && options.audience !== "all") {
    sql += " AND audience = ?";
    params.push(options.audience);
  }

  sql += " ORDER BY dollars_cents DESC, open_since DESC, flag_key ASC";
  return db.prepare(sql).all(...params) as unknown as InvoiceFlagRow[];
}

export function getRawSkuFlags(
  businessId: number,
  options: FlagQueryOptions = {}
): SkuFlagRow[] {
  const db = options.db ?? getDb();
  const loc = buildLocationClause("location_id", options.locationIds, false);
  if (loc.shortCircuitEmpty) return [];

  const params: SQLInputValue[] = [businessId, ...loc.params];
  let sql = `
    SELECT
      flag_key,
      business_id,
      location_id,
      distributor_id,
      canonical_sku_id,
      reason,
      audience,
      dollars_cents,
      evidence_at,
      details_json
    FROM v_sku_flags
    WHERE business_id = ?${loc.sql}
  `;

  if (options.audience && options.audience !== "all") {
    sql += " AND audience = ?";
    params.push(options.audience);
  }

  sql += " ORDER BY dollars_cents DESC, evidence_at DESC, flag_key ASC";
  return db.prepare(sql).all(...params) as unknown as SkuFlagRow[];
}

export function getRawInventoryFlags(
  businessId: number,
  options: FlagQueryOptions = {}
): InventoryFlagRow[] {
  const db = options.db ?? getDb();
  const loc = buildLocationClause("location_id", options.locationIds, false);
  if (loc.shortCircuitEmpty) return [];

  const params: SQLInputValue[] = [businessId, ...loc.params];
  let sql = `
    SELECT
      flag_key,
      business_id,
      location_id,
      distributor_id,
      canonical_sku_id,
      count_id,
      reason,
      severity,
      audience,
      dollars_cents,
      open_since,
      details_json
    FROM v_inventory_flags
    WHERE business_id = ?${loc.sql}
  `;

  if (options.audience && options.audience !== "all") {
    sql += " AND audience = ?";
    params.push(options.audience);
  }

  sql +=
    " ORDER BY CASE severity WHEN 'red' THEN 0 ELSE 1 END ASC, dollars_cents DESC, open_since DESC, flag_key ASC";
  return db.prepare(sql).all(...params) as unknown as InventoryFlagRow[];
}

export function getRawConversionFlags(
  businessId: number,
  options: FlagQueryOptions = {}
): ConversionFlagRow[] {
  const db = options.db ?? getDb();
  const params: SQLInputValue[] = [businessId];
  let sql = `
    SELECT
      cf.flag_key,
      cf.business_id,
      cf.conversion_id,
      cf.owner_type,
      cf.owner_id,
      cf.reason,
      cf.audience,
      cf.details_json
    FROM v_conversion_flags cf
    WHERE cf.business_id = ?
  `;

  if (options.locationIds !== null && options.locationIds !== undefined) {
    if (options.locationIds.length === 0) {
      if (!(options.includeUnassignedLocations ?? true)) {
        return [];
      }
      sql += " AND cf.owner_type != 'sku'";
    } else {
      const placeholders = options.locationIds.map(() => "?").join(", ");
      sql += `
        AND (
          cf.owner_type != 'sku'
          OR EXISTS (
            SELECT 1 FROM canonical_skus s
            WHERE s.id = cf.owner_id AND s.location_id IN (${placeholders})
          )
        )
      `;
      params.push(...options.locationIds);
    }
  }

  if (options.audience && options.audience !== "all") {
    sql += " AND cf.audience = ?";
    params.push(options.audience);
  }

  sql += " ORDER BY cf.flag_key ASC";
  return db.prepare(sql).all(...params) as unknown as ConversionFlagRow[];
}

export function getAllRawFlags(
  businessId: number,
  options: FlagQueryOptions = {}
): RawFlagsBundle {
  return {
    invoiceFlags: getRawInvoiceFlags(businessId, options),
    skuFlags: getRawSkuFlags(businessId, options),
    inventoryFlags: getRawInventoryFlags(businessId, options),
    conversionFlags: getRawConversionFlags(businessId, options),
  };
}

export interface HpAskQueryOptions {
  locationIds?: number[] | null;
  status?: "open" | "closed" | "all";
  db?: DatabaseSync;
}

export function getHpAsks(
  businessId: number,
  options: HpAskQueryOptions = {}
): HpAskRow[] {
  const db = options.db ?? getDb();
  const status = options.status ?? "open";
  const params: SQLInputValue[] = [businessId];
  let sql = `
    SELECT *
    FROM hp_asks
    WHERE business_id = ?
  `;

  if (status !== "all") {
    sql += " AND status = ?";
    params.push(status);
  }

  sql += " ORDER BY impact_cents DESC, raised_at DESC, id DESC";
  const rows = db.prepare(sql).all(...params) as unknown as HpAskRow[];

  if (options.locationIds === null || options.locationIds === undefined) {
    return rows;
  }

  const allowed = new Set(options.locationIds);
  return rows.filter((row) => {
    try {
      const parsed = JSON.parse(row.location_ids_json) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return true;
      }
      return parsed.some((id) => typeof id === "number" && allowed.has(id));
    } catch {
      return true;
    }
  });
}

export interface HpRunQueryOptions {
  limit?: number;
  db?: DatabaseSync;
}

export function getHpRuns(
  businessId: number,
  options: HpRunQueryOptions = {}
): HpRunRow[] {
  const db = options.db ?? getDb();
  const limit = options.limit ?? 25;
  return db
    .prepare(
      `
      SELECT *
      FROM hp_runs
      WHERE business_id = ?
      ORDER BY started_at DESC, id DESC
      LIMIT ?
    `
    )
    .all(businessId, limit) as unknown as HpRunRow[];
}

export function getRawIssuesCounts(
  businessId: number,
  locationIds?: number[] | null,
  db?: DatabaseSync
): RawIssuesCounts {
  const opts: FlagQueryOptions = { locationIds, db };
  const invoiceFlags = getRawInvoiceFlags(businessId, opts);
  const skuFlags = getRawSkuFlags(businessId, opts);
  const inventoryFlags = getRawInventoryFlags(businessId, opts);
  const conversionFlags = getRawConversionFlags(businessId, opts);
  const openAsks = getHpAsks(businessId, {
    locationIds,
    status: "open",
    db,
  });

  let customerAudienceFlags = 0;
  let pathwayAudienceFlags = 0;
  let totalDollarsAtRiskCents = 0;

  const reasonMap = new Map<string, FlagReasonCount>();
  const record = (reason: string, audience: FlagAudience, cents: number) => {
    if (audience === "customer") customerAudienceFlags += 1;
    else pathwayAudienceFlags += 1;
    totalDollarsAtRiskCents += cents;

    const existing = reasonMap.get(reason);
    if (existing) {
      existing.count += 1;
      existing.dollarsCents += cents;
    } else {
      reasonMap.set(reason, { reason, count: 1, dollarsCents: cents });
    }
  };

  for (const row of invoiceFlags) {
    record(row.reason, row.audience, row.dollars_cents ?? 0);
  }
  for (const row of skuFlags) {
    record(row.reason, row.audience, row.dollars_cents ?? 0);
  }
  for (const row of inventoryFlags) {
    record(row.reason, row.audience, row.dollars_cents ?? 0);
  }
  for (const row of conversionFlags) {
    record(row.reason, row.audience, 0);
  }

  const byReason = Array.from(reasonMap.values()).sort(
    (a, b) => b.dollarsCents - a.dollarsCents || b.count - a.count
  );

  return {
    businessId,
    invoiceFlags: invoiceFlags.length,
    skuFlags: skuFlags.length,
    inventoryFlags: inventoryFlags.length,
    conversionFlags: conversionFlags.length,
    totalRawFlags:
      invoiceFlags.length +
      skuFlags.length +
      inventoryFlags.length +
      conversionFlags.length,
    customerAudienceFlags,
    pathwayAudienceFlags,
    openAsks: openAsks.length,
    totalDollarsAtRiskCents,
    byReason,
  };
}
