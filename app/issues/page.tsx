import Link from "next/link";
import {
  ArrowUpRight,
  Database,
  Info,
  UserCircle,
  Wrench,
} from "@phosphor-icons/react/dist/ssr";
import {
  CARD,
  CHIP,
  LINK,
  PAGE_TITLE,
  SECTION_TITLE,
  STAT_LABEL,
  STAT_VALUE,
  TABLE,
  TABLE_CELL,
  TABLE_HEAD_CELL,
  TABLE_ROW,
} from "@/components/ds/recipes";
import { cn } from "@/lib/cn";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import { getRawInvoiceFlags } from "@/lib/flags";
import { formatCents, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const REASON_SOURCE_VIEW: Record<string, string> = {
  needs_store: "v_invoice_flags",
  needs_vendor: "v_invoice_flags",
  needs_date: "v_invoice_flags",
  not_saved: "v_invoice_flags",
  doesnt_add_up: "v_invoice_flags",
  lines_need_kind: "v_invoice_flags",
  no_lines: "v_invoice_flags",
  line_without_date: "v_invoice_flags",
  copies_disagree: "v_invoice_flags",
  saved_twice: "v_invoice_flags",
  wrong_store: "v_invoice_flags",
  missing_invoice: "v_invoice_flags",
  gone_quiet: "v_invoice_flags",
  pack_no_size: "v_sku_flags",
  pack_unverified: "v_sku_flags",
  price_jump: "v_sku_flags",
  price_far: "v_sku_flags",
  weight_missing: "v_sku_flags",
  linked_across_codes: "v_sku_flags",
  more_than_possible: "v_inventory_flags",
  counted_twice: "v_inventory_flags",
  screens_disagree: "v_inventory_flags",
  far_over_par: "v_inventory_flags",
  out_of_physical_bounds: "v_conversion_flags",
  conflicting_factor: "v_conversion_flags",
};

export default async function IssuesPage() {
  const { persona, business, scopedLocationIds, rawCounts } =
    await getAppContext();
  const db = getDb();

  const invoiceFlags = getRawInvoiceFlags(business.id, {
    locationIds: scopedLocationIds,
    db,
  });
  let invoiceCustomerCount = 0;
  let invoicePathwayCount = 0;
  for (const row of invoiceFlags) {
    if (row.audience === "customer") invoiceCustomerCount += 1;
    else invoicePathwayCount += 1;
  }

  const runCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM hp_runs WHERE business_id = ?`)
    .get(business.id) as { cnt: number } | undefined;
  const hpRunsCount = runCountRow?.cnt ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header + Persona context chip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className={PAGE_TITLE}>Issues</h1>
          <p className="text-ds-body text-ds-supporting">
            Candidate workspace for designing and implementing Pathway&apos;s
            issues &amp; resolution surface.
          </p>
        </div>

        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <span
            className={cn(
              CHIP,
              "border-ds-divider bg-ds-secondary px-2.5 py-1 text-ds-ink"
            )}
          >
            <UserCircle
              className="h-3.5 w-3.5 text-ds-primary"
              weight="duotone"
            />
            <span>
              Viewing as: {persona.roleLabel} · {business.name} ·{" "}
              {persona.scopeLabel}
            </span>
          </span>
          <p className="text-ds-feedback text-ds-supporting">
            Test switching to{" "}
            <span className="font-medium text-ds-ink">Store GM · Midtown</span>{" "}
            and <span className="font-medium text-ds-ink">Pathway Ops</span> in
            the sidebar.
          </p>
        </div>
      </div>

      {/* Candidate callout pointing to TASK.md */}
      <div
        className={cn(
          CARD,
          "border-l-4 border-l-ds-primary bg-ds-workspace px-5 py-4"
        )}
      >
        <div className="flex items-start gap-3">
          <Wrench
            className="mt-0.5 h-5 w-5 shrink-0 text-ds-primary"
            weight="duotone"
          />
          <div className="space-y-1.5">
            <p className="text-ds-body font-medium text-ds-ink">
              This route is yours to design and build from scratch. Replace{" "}
              <code className="rounded-ds-check bg-ds-secondary px-1.5 py-0.5 font-mono text-ds-feedback text-ds-ink">
                app/issues/page.tsx
              </code>{" "}
              and add whatever components, API routes, server actions, or SQL
              migrations you need.
            </p>
            <p className="text-ds-detail text-ds-supporting">
              Start with{" "}
              <code className="rounded-ds-check bg-ds-secondary px-1.5 py-0.5 font-mono text-ds-feedback text-ds-ink">
                TASK.md
              </code>{" "}
              for the product brief, user journeys, and evaluation criteria. You
              can inspect the live session context JSON at{" "}
              <Link href="/api/context" className={LINK}>
                /api/context
              </Link>{" "}
              or review recent automated runs in{" "}
              <Link href="/healing-runs" className={LINK}>
                Healing Patty Runs
                <ArrowUpRight className="ml-0.5 inline h-3.5 w-3.5" />
              </Link>
              .
            </p>
          </div>
        </div>
      </div>

      {/* Quiet #F4F3EF diagnostic card */}
      <section className="rounded-ds-surface border border-ds-divider bg-ds-secondary p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database
              className="h-4 w-4 text-ds-primary"
              weight="duotone"
            />
            <h2 className={SECTION_TITLE}>Live database diagnostics</h2>
          </div>
          <span className="text-ds-feedback text-ds-supporting tabular-nums">
            {formatNumber(rawCounts.totalRawFlags)} raw flags ·{" "}
            {formatCents(rawCounts.totalDollarsAtRiskCents)} flagged volume (
            {formatNumber(rawCounts.customerAudienceFlags)} customer /{" "}
            {formatNumber(rawCounts.pathwayAudienceFlags)} pathway)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              v_invoice_flags
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(rawCounts.invoiceFlags)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting tabular-nums">
              {formatNumber(invoiceCustomerCount)} cust ·{" "}
              {formatNumber(invoicePathwayCount)} ops
            </div>
          </div>

          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              v_sku_flags
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(rawCounts.skuFlags)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting">
              Catalog &amp; packs
            </div>
          </div>

          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              v_inventory_flags
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(rawCounts.inventoryFlags)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting">
              Count checks
            </div>
          </div>

          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              v_conversion_flags
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(rawCounts.conversionFlags)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting">
              Unit factors
            </div>
          </div>

          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              hp_asks (open)
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(rawCounts.openAsks)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting">
              Pending input
            </div>
          </div>

          <div className="rounded-ds-field border border-ds-divider bg-ds-workspace px-3.5 py-3">
            <div className="font-mono text-[11px] text-ds-supporting">
              hp_runs
            </div>
            <div className={cn(STAT_VALUE, "mt-1")}>
              {formatNumber(hpRunsCount)}
            </div>
            <div className="mt-1 text-ds-feedback text-ds-supporting">
              Recorded runs
            </div>
          </div>
        </div>

        <p className="flex items-center gap-1.5 text-ds-feedback text-ds-supporting">
          <Info className="h-3.5 w-3.5 shrink-0 text-ds-control" />
          <span>
            Raw SQL views intentionally include noise, duplicates, dormant SKUs,
            and Pathway-internal signals. Read{" "}
            <code className="font-mono text-ds-ink">
              db/migrations/003_live_flag_views.sql
            </code>{" "}
            and <code className="font-mono text-ds-ink">lib/flags.ts</code> to
            inspect the underlying queries.
          </span>
        </p>
      </section>

      {/* Raw breakdown table of live flag reasons & counts */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className={SECTION_TITLE}>Raw flag breakdown by reason</h2>
          <span className={STAT_LABEL}>
            {rawCounts.byReason.length} distinct reasons in scope
          </span>
        </div>

        <div className="overflow-hidden rounded-ds-surface border border-ds-divider border-t-2 border-t-ds-primary bg-ds-workspace">
          {rawCounts.byReason.length === 0 ? (
            <div className="px-6 py-10 text-center text-ds-detail text-ds-supporting">
              No live flags in scope for {business.name} ({persona.scopeLabel}).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={TABLE}>
                <thead>
                  <tr className="border-b border-ds-divider bg-ds-secondary">
                    <th className={TABLE_HEAD_CELL}>Reason</th>
                    <th className={TABLE_HEAD_CELL}>Source View</th>
                    <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                      Raw Count
                    </th>
                    <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                      Raw Flagged Volume
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rawCounts.byReason.map((item) => (
                    <tr key={item.reason} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>
                        <code className="rounded-ds-check bg-ds-secondary px-1.5 py-0.5 font-mono text-ds-feedback text-ds-ink">
                          {item.reason}
                        </code>
                      </td>
                      <td className={cn(TABLE_CELL, "font-mono text-ds-feedback text-ds-supporting")}>
                        {REASON_SOURCE_VIEW[item.reason] ?? "live_view"}
                      </td>
                      <td
                        className={cn(
                          TABLE_CELL,
                          "text-right font-medium tabular-nums"
                        )}
                      >
                        {formatNumber(item.count)}
                      </td>
                      <td
                        className={cn(
                          TABLE_CELL,
                          "text-right text-ds-supporting tabular-nums"
                        )}
                      >
                        {item.dollarsCents > 0
                          ? formatCents(item.dollarsCents)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
