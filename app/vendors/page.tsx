import Link from "next/link";
import type { SQLInputValue } from "node:sqlite";
import { LockSimple, Prohibit, Warning } from "@phosphor-icons/react/dist/ssr";
import {
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_SUCCESS,
  CHIP_WARNING,
  LINK,
  PAGE_TITLE,
  QUIET_STATE,
  STAT_LABEL,
  STAT_VALUE,
  STRIP,
  TABLE,
  TABLE_CELL,
  TABLE_HEAD_CELL,
  TABLE_ROW,
} from "@/components/ds";
import { cn } from "@/lib/cn";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import {
  formatCents,
  formatNumber,
  formatRelativeDays,
  formatShortDate,
} from "@/lib/format";
import type { DistributorRow, EmailSenderRow } from "@/lib/types";

interface VendorInvoiceStatsRow {
  distributor_id: number;
  invoice_count: number;
  spend_90d_cents: number;
  last_invoice_date: string | null;
}

interface VendorFlagCountRow {
  distributor_id: number;
  flag_count: number;
  has_gone_quiet: number;
}

function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2)}%`;
}

export default async function VendorsPage() {
  const ctx = await getAppContext();
  const db = getDb();
  const { business, locations, scopedLocationIds, appNow } = ctx;

  const distributors = db
    .prepare(
      `
      SELECT *
      FROM distributors
      WHERE business_id = ?
      ORDER BY is_active DESC, is_cogs DESC, monthly_run_rate_cents DESC, name ASC
    `
    )
    .all(business.id) as unknown as DistributorRow[];

  const emailSenders = db
    .prepare(
      `
      SELECT *
      FROM email_senders
      WHERE business_id = ?
      ORDER BY is_invoice_sender ASC, from_address ASC
    `
    )
    .all(business.id) as unknown as EmailSenderRow[];

  const sendersByDistId = new Map<number, EmailSenderRow[]>();
  let blockedSendersCount = 0;
  for (const sender of emailSenders) {
    if (sender.is_invoice_sender === 0) {
      blockedSendersCount += 1;
    }
    if (sender.distributor_id !== null) {
      const list = sendersByDistId.get(sender.distributor_id) ?? [];
      list.push(sender);
      sendersByDistId.set(sender.distributor_id, list);
    }
  }

  // Invoice stats per distributor (respecting persona store scope)
  const invParams: SQLInputValue[] = [appNow, business.id];
  let invLocSql = "";
  if (scopedLocationIds !== null) {
    const placeholders = scopedLocationIds.map(() => "?").join(", ");
    invLocSql = ` AND location_id IN (${placeholders})`;
    invParams.push(...scopedLocationIds);
  }

  const invStatsRows = db
    .prepare(
      `
      SELECT
        distributor_id,
        COUNT(*) AS invoice_count,
        COALESCE(
          SUM(
            CASE
              WHEN invoice_date IS NOT NULL
               AND (julianday(?) - julianday(invoice_date)) <= 90.0
                THEN COALESCE(total_cents, 0)
              ELSE 0
            END
          ),
          0
        ) AS spend_90d_cents,
        MAX(invoice_date) AS last_invoice_date
      FROM invoices
      WHERE business_id = ?
        AND status != 'voided'
        AND is_internal = 0${invLocSql}
      GROUP BY distributor_id
    `
    )
    .all(...invParams) as unknown as VendorInvoiceStatsRow[];

  const statsByDistId = new Map<number, VendorInvoiceStatsRow>();
  for (const row of invStatsRows) {
    statsByDistId.set(row.distributor_id, row);
  }

  // Live flags per distributor across invoice, SKU, and inventory flag views
  const flagParams: SQLInputValue[] = [];
  let invFlagLocSql = "";
  let strictLocSql = "";

  if (scopedLocationIds !== null) {
    const placeholders = scopedLocationIds.map(() => "?").join(", ");
    invFlagLocSql = ` AND (location_id IN (${placeholders}) OR location_id IS NULL)`;
    strictLocSql = ` AND location_id IN (${placeholders})`;
  }

  // Build union query params in exact placeholder order
  flagParams.push(business.id);
  if (scopedLocationIds !== null) flagParams.push(...scopedLocationIds);
  flagParams.push(business.id);
  if (scopedLocationIds !== null) flagParams.push(...scopedLocationIds);
  flagParams.push(business.id);
  if (scopedLocationIds !== null) flagParams.push(...scopedLocationIds);

  const flagRows = db
    .prepare(
      `
      SELECT
        distributor_id,
        COUNT(*) AS flag_count,
        MAX(CASE WHEN reason = 'gone_quiet' THEN 1 ELSE 0 END) AS has_gone_quiet
      FROM (
        SELECT distributor_id, reason
        FROM v_invoice_flags
        WHERE business_id = ? AND distributor_id IS NOT NULL${invFlagLocSql}
        UNION ALL
        SELECT distributor_id, reason
        FROM v_sku_flags
        WHERE business_id = ? AND distributor_id IS NOT NULL${strictLocSql}
        UNION ALL
        SELECT distributor_id, reason
        FROM v_inventory_flags
        WHERE business_id = ? AND distributor_id IS NOT NULL${strictLocSql}
      ) combined
      GROUP BY distributor_id
    `
    )
    .all(...flagParams) as unknown as VendorFlagCountRow[];

  const flagsByDistId = new Map<number, VendorFlagCountRow>();
  for (const row of flagRows) {
    flagsByDistId.set(row.distributor_id, row);
  }

  const totalDistributors = distributors.length;
  const activeCogsCount = distributors.filter(
    (d) => d.is_active === 1 && d.is_cogs === 1
  ).length;
  const inactiveCount = distributors.filter((d) => d.is_active === 0).length;

  const lockedLocationName =
    scopedLocationIds !== null
      ? locations.find((l) => scopedLocationIds.includes(l.id))?.name ??
        ctx.persona.scopeLabel
      : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className={PAGE_TITLE}>Vendors</h1>
        {lockedLocationName && (
          <span className={CHIP_WARNING}>
            <LockSimple className="h-3.5 w-3.5" weight="bold" />
            Spend &amp; flags scoped to {lockedLocationName}
          </span>
        )}
      </div>

      {/* Quiet Summary Strip */}
      <div className={STRIP}>
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Total distributors</div>
          <div className={STAT_VALUE}>{formatNumber(totalDistributors)}</div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Active COGS</div>
          <div className={STAT_VALUE}>{formatNumber(activeCogsCount)}</div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Inactive / blocked</div>
          <div
            className={cn(
              STAT_VALUE,
              inactiveCount > 0 && "text-ds-context"
            )}
          >
            {formatNumber(inactiveCount)}
          </div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Blocked email senders</div>
          <div
            className={cn(
              STAT_VALUE,
              blockedSendersCount > 0 && "text-ds-warning"
            )}
          >
            {formatNumber(blockedSendersCount)}
          </div>
        </div>
      </div>

      {/* Quiet-Header Table */}
      {distributors.length === 0 ? (
        <div className={QUIET_STATE}>
          <div className="text-ds-body font-medium text-ds-ink">
            No vendors configured
          </div>
          <p className="mt-1 text-ds-detail text-ds-supporting">
            No distributor records exist for {business.name}.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-ds-surface border border-ds-divider border-t-2 border-t-ds-primary bg-ds-workspace">
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead>
                <tr className="border-b border-ds-divider bg-ds-secondary">
                  <th className={TABLE_HEAD_CELL}>Vendor</th>
                  <th className={TABLE_HEAD_CELL}>Category / Status</th>
                  <th className={TABLE_HEAD_CELL}>Payment</th>
                  <th className={TABLE_HEAD_CELL}>Email Senders</th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    Invoices
                  </th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    90d Spend
                  </th>
                  <th className={TABLE_HEAD_CELL}>Last Invoice</th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    Live Flags
                  </th>
                </tr>
              </thead>
              <tbody>
                {distributors.map((dist) => {
                  const stats = statsByDistId.get(dist.id);
                  const senders = sendersByDistId.get(dist.id) ?? [];
                  const flagInfo = flagsByDistId.get(dist.id);
                  const flagCount = flagInfo?.flag_count ?? 0;
                  const isQuiet = flagInfo?.has_gone_quiet === 1;

                  return (
                    <tr
                      key={dist.id}
                      className={cn(
                        TABLE_ROW,
                        dist.is_active === 0 && "bg-ds-canvas/60"
                      )}
                    >
                      {/* Vendor */}
                      <td className={TABLE_CELL}>
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/invoices?distributorId=${dist.id}`}
                              className={cn(LINK, "font-medium")}
                            >
                              {dist.name}
                            </Link>
                            {dist.uses_date_as_invoice_num === 1 && (
                              <span className={CHIP}>Date as inv #</span>
                            )}
                          </div>
                          {dist.inactive_reason && (
                            <div className="text-ds-feedback text-ds-context">
                              {dist.inactive_reason}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* COGS/OpEx + Active/Inactive */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={CHIP}>
                            {dist.is_cogs === 1 ? "COGS" : "OpEx"}
                          </span>
                          {dist.is_active === 1 ? (
                            <span className={CHIP_SUCCESS}>Active</span>
                          ) : (
                            <span className={CHIP_DESTRUCTIVE}>Inactive</span>
                          )}
                        </div>
                      </td>

                      {/* Payment + Card Fee */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-ds-detail capitalize text-ds-supporting">
                            {dist.payment_method}
                          </span>
                          {dist.card_fee_bps > 0 && (
                            <span className={CHIP_WARNING}>
                              {formatBpsPercent(dist.card_fee_bps)} card fee
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Email senders */}
                      <td className={TABLE_CELL}>
                        {senders.length === 0 ? (
                          <span className="text-ds-control">—</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {senders.map((sender) => {
                              const isBlocked = sender.is_invoice_sender === 0;
                              return (
                                <div
                                  key={sender.id}
                                  className="flex flex-wrap items-center gap-1.5"
                                >
                                  {isBlocked ? (
                                    <span
                                      className={CHIP_WARNING}
                                      title={
                                        sender.disabled_reason ??
                                        "Sender disabled for invoice ingestion"
                                      }
                                    >
                                      <Prohibit
                                        className="h-3 w-3 shrink-0"
                                        weight="bold"
                                      />
                                      <span className="font-mono">
                                        {sender.from_address}
                                      </span>
                                      <span>· Blocked</span>
                                    </span>
                                  ) : (
                                    <span className="font-mono text-ds-feedback text-ds-supporting">
                                      {sender.from_address}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>

                      {/* Invoice count */}
                      <td
                        className={cn(
                          TABLE_CELL,
                          "text-right tabular-nums whitespace-nowrap"
                        )}
                      >
                        {formatNumber(stats?.invoice_count ?? 0)}
                      </td>

                      {/* 90d spend */}
                      <td
                        className={cn(
                          TABLE_CELL,
                          "text-right font-medium tabular-nums whitespace-nowrap"
                        )}
                      >
                        {formatCents(stats?.spend_90d_cents ?? 0)}
                      </td>

                      {/* Last invoice date */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        {stats?.last_invoice_date ? (
                          <div className="space-y-0.5 tabular-nums">
                            <div className="text-ds-detail text-ds-ink">
                              {formatShortDate(stats.last_invoice_date)}
                            </div>
                            <div className="text-ds-feedback text-ds-supporting">
                              {formatRelativeDays(
                                stats.last_invoice_date,
                                appNow
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-ds-control">—</span>
                        )}
                      </td>

                      {/* Live flags */}
                      <td
                        className={cn(
                          TABLE_CELL,
                          "text-right whitespace-nowrap"
                        )}
                      >
                        {flagCount === 0 ? (
                          <span className="text-ds-control">—</span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isQuiet && (
                              <span className={CHIP_WARNING}>Gone quiet</span>
                            )}
                            <Link
                              href={`/invoices?distributorId=${dist.id}&flagged=1`}
                              className={cn(
                                CHIP_WARNING,
                                "tabular-nums hover:border-ds-warning/40"
                              )}
                            >
                              <Warning className="h-3 w-3" weight="fill" />
                              {formatNumber(flagCount)}
                            </Link>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
