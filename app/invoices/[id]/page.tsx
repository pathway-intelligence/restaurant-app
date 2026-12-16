import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CreditCard,
  EnvelopeSimple,
  Warning,
} from "@phosphor-icons/react/dist/ssr";
import {
  CARD,
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_SUCCESS,
  CHIP_WARNING,
  LINK,
  PAGE_TITLE,
  SECTION_TITLE,
  TABLE,
  TABLE_CELL,
  TABLE_HEAD_CELL,
} from "@/components/ds";
import {
  InvoiceDocPreview,
  type InvoiceDocLineItem,
} from "@/components/invoice-doc-preview";
import { cn } from "@/lib/cn";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import {
  formatCents,
  formatNumber,
  formatShortDate,
  safeJsonParse,
} from "@/lib/format";
import type {
  CardTransactionRow,
  FlagAudience,
  IngestionJobRow,
  InvoiceFlagReason,
  InvoiceLineFeeType,
  InvoiceStatus,
} from "@/lib/types";

interface InvoiceDetailPageProps {
  params: Promise<{ id: string }>;
}

interface InvoiceDetailRow {
  id: number;
  business_id: number;
  location_id: number;
  distributor_id: number;
  job_id: number | null;
  invoice_number: string | null;
  invoice_date: string | null;
  subtotal_cents: number | null;
  tax_cents: number;
  total_cents: number | null;
  total_source: "stated" | "line_sum";
  delivery_address: string | null;
  source: string;
  is_credit_memo: number;
  references_invoice_number: string | null;
  is_internal: number;
  status: InvoiceStatus;
  created_at: string;
  location_name: string;
  location_code: string;
  location_address: string;
  distributor_name: string;
  distributor_payment_method: string;
  distributor_card_fee_bps: number;
}

interface InvoiceLineDetailRow {
  id: number;
  invoice_id: number;
  canonical_sku_id: number | null;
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
  arrived_qty: number | null;
  human_review_done: number;
  decided_by: string;
  sku_name: string | null;
  sku_code: string | null;
}

interface InvoiceFlagDetailRow {
  flag_key: string;
  reason: InvoiceFlagReason;
  audience: FlagAudience;
  dollars_cents: number;
  open_since: string | null;
  details_json: string;
}

const FLAG_META: Record<
  InvoiceFlagReason,
  { label: string; tone: "warning" | "destructive" }
> = {
  doesnt_add_up: { label: "Doesn't add up", tone: "warning" },
  lines_need_kind: { label: "Lines need kind", tone: "warning" },
  no_lines: { label: "No lines", tone: "destructive" },
  line_without_date: { label: "Missing date", tone: "warning" },
  copies_disagree: { label: "Copies disagree", tone: "warning" },
  saved_twice: { label: "Saved twice", tone: "destructive" },
  wrong_store: { label: "Wrong store", tone: "destructive" },
  needs_store: { label: "Needs store", tone: "warning" },
  needs_vendor: { label: "Needs vendor", tone: "warning" },
  needs_date: { label: "Needs date", tone: "warning" },
  not_saved: { label: "Not saved", tone: "destructive" },
  missing_invoice: { label: "Missing invoice", tone: "warning" },
  gone_quiet: { label: "Gone quiet", tone: "warning" },
};

const FEE_LABELS: Record<InvoiceLineFeeType, string> = {
  delivery_freight: "Delivery / Freight",
  fuel_surcharge: "Fuel surcharge",
  deposit: "Deposit",
  discount_credit: "Discount / Credit",
  card_fee: "Card fee",
  other_fee: "Other fee",
  payment_credit: "Payment credit",
};

function formatPack(line: InvoiceLineDetailRow): string | null {
  const parts: string[] = [];
  if (line.case_size && line.pack_size && line.pack_unit) {
    parts.push(`${line.case_size}/${line.pack_size} ${line.pack_unit}`);
  } else if (line.pack_size && line.pack_unit) {
    parts.push(`${line.pack_size} ${line.pack_unit}`);
  } else if (line.pack_unit) {
    parts.push(line.pack_unit);
  }
  if (line.shipped_weight && line.shipped_weight > 0) {
    parts.push(`${formatNumber(line.shipped_weight)} lb`);
  }
  if (line.is_split_case === 1) {
    parts.push("split");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function describeFlagDetail(
  flag: InvoiceFlagDetailRow
): { text: string; duplicateInvoiceId?: number } {
  const details = safeJsonParse<Record<string, unknown>>(flag.details_json, {});

  switch (flag.reason) {
    case "wrong_store": {
      const assigned = String(details.assigned_location_name ?? "assigned store");
      const matched = String(details.matched_location_name ?? "another store");
      return {
        text: `Assigned to ${assigned}, but delivery address matches ${matched}.`,
      };
    }
    case "doesnt_add_up": {
      const lineSum =
        typeof details.line_sum_cents === "number" ? details.line_sum_cents : null;
      const total =
        typeof details.total_cents === "number" ? details.total_cents : null;
      const diff =
        typeof details.diff_with_tax_cents === "number"
          ? details.diff_with_tax_cents
          : null;
      return {
        text: `Lines sum ${formatCents(lineSum)} vs stated ${formatCents(total)}${
          diff !== null ? ` (${formatCents(diff, { signed: true })} with tax)` : ""
        }.`,
      };
    }
    case "lines_need_kind": {
      const cnt =
        typeof details.unmatched_line_count === "number"
          ? details.unmatched_line_count
          : null;
      const amt =
        typeof details.unmatched_total_cents === "number"
          ? details.unmatched_total_cents
          : null;
      return {
        text: `${cnt ?? "Some"} line${cnt === 1 ? "" : "s"} (${formatCents(amt)}) unlinked to a SKU or fee kind.`,
      };
    }
    case "saved_twice": {
      const firstId =
        typeof details.first_invoice_id === "number"
          ? details.first_invoice_id
          : undefined;
      const usesDate = details.uses_date_as_invoice_num === 1;
      return {
        text: usesDate
          ? "Matches an earlier invoice with the same number & total (vendor uses date as invoice #)."
          : "Matches an earlier saved invoice with the same vendor, invoice #, and total.",
        duplicateInvoiceId: firstId,
      };
    }
    case "copies_disagree": {
      const savedTotal =
        typeof details.saved_total_cents === "number"
          ? details.saved_total_cents
          : null;
      const copyTotal =
        typeof details.copy_total_cents === "number"
          ? details.copy_total_cents
          : null;
      const lateFee = details.is_late_fee_notice === 1;
      return {
        text: `Incoming copy reads ${formatCents(copyTotal)} vs saved ${formatCents(savedTotal)}${
          lateFee ? " (late fee notice)" : ""
        }.`,
      };
    }
    case "no_lines":
      return { text: "Saved with a non-zero total but zero extracted line items." };
    case "line_without_date":
      return { text: "Line items exist on this invoice, but invoice date is missing." };
    default:
      return { text: "Flagged by live SQL view." };
  }
}

export default async function InvoiceDetailPage({
  params,
}: InvoiceDetailPageProps) {
  const [ctx, { id: rawId }] = await Promise.all([getAppContext(), params]);
  const invoiceId = Number.parseInt(rawId, 10);
  if (!Number.isFinite(invoiceId) || String(invoiceId) !== rawId) {
    notFound();
  }

  const db = getDb();
  const { business, scopedLocationIds } = ctx;

  const invoice = db
    .prepare(
      `
      SELECT
        i.*,
        l.name AS location_name,
        l.code AS location_code,
        l.address AS location_address,
        d.name AS distributor_name,
        d.payment_method AS distributor_payment_method,
        d.card_fee_bps AS distributor_card_fee_bps
      FROM invoices i
      JOIN locations l ON l.id = i.location_id
      JOIN distributors d ON d.id = i.distributor_id
      WHERE i.id = ?
        AND i.business_id = ?
      LIMIT 1
    `
    )
    .get(invoiceId, business.id) as InvoiceDetailRow | undefined;

  if (!invoice) {
    notFound();
  }

  if (
    scopedLocationIds !== null &&
    !scopedLocationIds.includes(invoice.location_id)
  ) {
    notFound();
  }

  const lines = db
    .prepare(
      `
      SELECT
        il.*,
        cs.sku_name,
        cs.distributor_sku_code AS sku_code
      FROM invoice_lines il
      LEFT JOIN canonical_skus cs ON cs.id = il.canonical_sku_id
      WHERE il.invoice_id = ?
      ORDER BY il.id ASC
    `
    )
    .all(invoice.id) as unknown as InvoiceLineDetailRow[];

  const flags = db
    .prepare(
      `
      SELECT
        flag_key,
        reason,
        audience,
        dollars_cents,
        open_since,
        details_json
      FROM v_invoice_flags
      WHERE business_id = ?
        AND invoice_id = ?
      ORDER BY dollars_cents DESC, reason ASC
    `
    )
    .all(business.id, invoice.id) as unknown as InvoiceFlagDetailRow[];

  const ingestionJob = invoice.job_id
    ? (db
        .prepare(
          `SELECT * FROM ingestion_jobs WHERE id = ? AND business_id = ? LIMIT 1`
        )
        .get(invoice.job_id, business.id) as IngestionJobRow | undefined)
    : undefined;

  const copyJobs = db
    .prepare(
      `
      SELECT *
      FROM ingestion_jobs
      WHERE business_id = ?
        AND copy_of_invoice_id = ?
      ORDER BY created_at DESC
    `
    )
    .all(business.id, invoice.id) as unknown as IngestionJobRow[];

  const cardTransactions = db
    .prepare(
      `
      SELECT *
      FROM card_transactions
      WHERE business_id = ?
        AND matched_invoice_id = ?
      ORDER BY txn_date DESC, id DESC
    `
    )
    .all(business.id, invoice.id) as unknown as CardTransactionRow[];

  const linesSumCents = lines.reduce((sum, l) => sum + l.total_cents, 0);
  const taxCents = invoice.tax_cents ?? 0;
  const computedTotalWithTax = linesSumCents + taxCents;
  const gapWithTaxCents =
    invoice.total_cents !== null
      ? invoice.total_cents - computedTotalWithTax
      : null;
  const hasSignificantGap =
    gapWithTaxCents !== null &&
    lines.length > 0 &&
    Math.abs(gapWithTaxCents) > 100;

  const isCredit =
    invoice.is_credit_memo === 1 ||
    (invoice.total_cents !== null && invoice.total_cents < 0);

  const wrongStoreFlag = flags.find((f) => f.reason === "wrong_store");
  const wrongStoreDetails = wrongStoreFlag
    ? safeJsonParse<Record<string, unknown>>(wrongStoreFlag.details_json, {})
    : null;
  const doesntAddUpFlag = flags.find((f) => f.reason === "doesnt_add_up");

  const previewLines: InvoiceDocLineItem[] = lines.map((line) => {
    const isUnmatched =
      line.canonical_sku_id === null &&
      line.fee_type === null &&
      line.total_cents !== 0 &&
      line.human_review_done === 0;
    return {
      id: line.id,
      skuCode: line.distributor_sku_code ?? line.sku_code,
      description: line.description,
      quantity: line.qty,
      packOrUnit: formatPack(line),
      unitPriceCents: line.unit_price_cents,
      lineTotalCents: line.total_cents,
      highlight: isUnmatched ? "warning" : undefined,
      note: isUnmatched ? "Unmatched line — needs SKU or fee kind" : null,
    };
  });

  const previewStatusBadge =
    invoice.status === "voided"
      ? { label: "Voided", tone: "destructive" as const }
      : flags.length > 0
        ? {
            label: `${flags.length} live ${flags.length === 1 ? "flag" : "flags"}`,
            tone: "warning" as const,
          }
        : { label: invoice.status, tone: "success" as const };

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-ds-feedback text-ds-supporting">
        <Link
          href="/invoices"
          className="inline-flex items-center gap-1.5 font-medium text-ds-supporting transition-colors hover:text-ds-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" weight="bold" />
          Invoices
        </Link>
        <span>/</span>
        <span className="font-mono text-ds-ink tabular-nums">
          {invoice.invoice_number || `INV-${invoice.id}`}
        </span>
      </div>

      {/* 2-Column Detail Layout */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)]">
        {/* Left Column */}
        <div className="min-w-0 space-y-5">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className={cn(PAGE_TITLE, "tabular-nums")}>
                  {invoice.invoice_number || `Invoice #${invoice.id}`}
                </h1>
                {isCredit && <span className={CHIP_DESTRUCTIVE}>Credit memo</span>}
                {invoice.is_internal === 1 && (
                  <span className={CHIP}>Internal</span>
                )}
                <span
                  className={
                    invoice.status === "voided"
                      ? CHIP_DESTRUCTIVE
                      : invoice.status === "accepted" ||
                          invoice.status === "delivered"
                        ? CHIP_SUCCESS
                        : CHIP
                  }
                >
                  {invoice.status}
                </span>
              </div>
              <p className="text-ds-detail text-ds-supporting">
                {invoice.distributor_name} · {invoice.location_name}
              </p>
            </div>

            <div className="text-right">
              <div className="text-ds-feedback text-ds-supporting">
                {isCredit ? "Credit total" : "Stated total"}
              </div>
              <div
                className={cn(
                  "font-[family-name:var(--font-heading)] text-ds-metric font-semibold tracking-[-0.02em] tabular-nums",
                  isCredit ? "text-ds-context" : "text-ds-ink"
                )}
              >
                {formatCents(invoice.total_cents)}
              </div>
            </div>
          </div>

          {/* Metadata strip */}
          <div className={cn(CARD, "p-4")}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-ds-detail sm:grid-cols-3">
              <div>
                <dt className="text-ds-feedback text-ds-supporting">Vendor</dt>
                <dd className="mt-0.5 font-medium text-ds-ink">
                  <Link
                    href={`/invoices?distributorId=${invoice.distributor_id}`}
                    className={LINK}
                  >
                    {invoice.distributor_name}
                  </Link>
                </dd>
              </div>
              <div>
                <dt className="text-ds-feedback text-ds-supporting">Store</dt>
                <dd className="mt-0.5 font-medium text-ds-ink">
                  {invoice.location_name}{" "}
                  <span className="font-mono text-ds-feedback font-normal text-ds-supporting">
                    ({invoice.location_code})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-ds-feedback text-ds-supporting">
                  Invoice date
                </dt>
                <dd className="mt-0.5 font-medium tabular-nums">
                  {invoice.invoice_date ? (
                    <span className="text-ds-ink">
                      {formatShortDate(invoice.invoice_date)}
                    </span>
                  ) : (
                    <span className="text-ds-warning">Missing date</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-ds-feedback text-ds-supporting">Source</dt>
                <dd className="mt-0.5 capitalize text-ds-ink">
                  {invoice.source}
                  {invoice.total_source === "line_sum" && (
                    <span className="ml-1.5 text-ds-feedback text-ds-supporting">
                      (line sum)
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-ds-feedback text-ds-supporting">
                  Delivery address
                </dt>
                <dd
                  className={cn(
                    "mt-0.5",
                    wrongStoreFlag
                      ? "font-medium text-ds-warning"
                      : "text-ds-ink"
                  )}
                >
                  {invoice.delivery_address || invoice.location_address}
                </dd>
              </div>
              <div>
                <dt className="text-ds-feedback text-ds-supporting">
                  {invoice.references_invoice_number
                    ? "References invoice"
                    : "Saved"}
                </dt>
                <dd className="mt-0.5 font-mono text-ds-feedback text-ds-ink tabular-nums">
                  {invoice.references_invoice_number
                    ? invoice.references_invoice_number
                    : formatShortDate(invoice.created_at)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Live flags from v_invoice_flags */}
          {flags.length > 0 && (
            <div className="space-y-2">
              <h2 className={SECTION_TITLE}>
                Live signals ({flags.length})
              </h2>
              <div className="space-y-2">
                {flags.map((flag) => {
                  const meta = FLAG_META[flag.reason] ?? {
                    label: flag.reason,
                    tone: "warning" as const,
                  };
                  const detail = describeFlagDetail(flag);
                  const isDestructive = meta.tone === "destructive";
                  return (
                    <div
                      key={flag.flag_key}
                      className={cn(
                        "flex flex-wrap items-start justify-between gap-3 rounded-ds-field border px-4 py-3",
                        isDestructive
                          ? "border-ds-context/25 bg-ds-bad-surface"
                          : "border-ds-warning/25 bg-ds-warning-surface"
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Warning
                            className={cn(
                              "h-4 w-4 shrink-0",
                              isDestructive
                                ? "text-ds-context"
                                : "text-ds-warning"
                            )}
                            weight="fill"
                          />
                          <span
                            className={
                              isDestructive ? CHIP_DESTRUCTIVE : CHIP_WARNING
                            }
                          >
                            {meta.label}
                          </span>
                          <span className={CHIP}>
                            {flag.audience === "pathway"
                              ? "Pathway Ops"
                              : "Customer"}
                          </span>
                        </div>
                        <p className="text-ds-detail text-ds-ink">
                          {detail.text}
                          {detail.duplicateInvoiceId && (
                            <>
                              {" "}
                              <Link
                                href={`/invoices/${detail.duplicateInvoiceId}`}
                                className={LINK}
                              >
                                View invoice #{detail.duplicateInvoiceId}
                              </Link>
                            </>
                          )}
                        </p>
                      </div>
                      {flag.dollars_cents > 0 && (
                        <div className="text-right text-ds-label font-semibold text-ds-ink tabular-nums">
                          {formatCents(flag.dollars_cents)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Full Quiet-Header Line-Item Table */}
          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between">
              <h2 className={SECTION_TITLE}>Line items</h2>
              <span className="text-ds-feedback text-ds-supporting tabular-nums">
                {lines.length} {lines.length === 1 ? "line" : "lines"}
              </span>
            </div>

            <div className="overflow-hidden rounded-ds-surface border border-ds-divider border-t-2 border-t-ds-primary bg-ds-workspace">
              <div className="overflow-x-auto">
                <table className={TABLE}>
                  <thead>
                    <tr className="border-b border-ds-divider bg-ds-secondary">
                      <th className={TABLE_HEAD_CELL}>SKU</th>
                      <th className={TABLE_HEAD_CELL}>Code</th>
                      <th className={TABLE_HEAD_CELL}>Description</th>
                      <th className={cn(TABLE_HEAD_CELL, "text-right")}>Qty</th>
                      <th className={TABLE_HEAD_CELL}>Pack</th>
                      <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                        Unit Price
                      </th>
                      <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                        Total
                      </th>
                      <th className={TABLE_HEAD_CELL}>Kind / Fee</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="px-4 py-8 text-center text-ds-detail text-ds-supporting"
                        >
                          No line items saved for this invoice.
                        </td>
                      </tr>
                    ) : (
                      lines.map((line) => {
                        const isUnmatched =
                          line.canonical_sku_id === null &&
                          line.fee_type === null &&
                          line.total_cents !== 0 &&
                          line.human_review_done === 0;
                        const packLabel = formatPack(line);
                        return (
                          <tr
                            key={line.id}
                            className={cn(
                              "border-b border-ds-divider/80 last:border-b-0",
                              isUnmatched
                                ? "bg-ds-warning-surface/55"
                                : "hover:bg-ds-hover/60"
                            )}
                          >
                            <td className={cn(TABLE_CELL, "text-ds-detail")}>
                              {line.sku_name ? (
                                <Link
                                  href={`/products?q=${encodeURIComponent(line.sku_name)}`}
                                  className={LINK}
                                >
                                  {line.sku_name}
                                </Link>
                              ) : (
                                <span className="text-ds-control">—</span>
                              )}
                            </td>
                            <td
                              className={cn(
                                TABLE_CELL,
                                "font-mono text-ds-feedback text-ds-supporting tabular-nums whitespace-nowrap"
                              )}
                            >
                              {line.distributor_sku_code || line.sku_code || "—"}
                            </td>
                            <td className={cn(TABLE_CELL, "font-medium")}>
                              {line.description}
                            </td>
                            <td
                              className={cn(
                                TABLE_CELL,
                                "text-right tabular-nums whitespace-nowrap"
                              )}
                            >
                              {formatNumber(line.qty)}
                            </td>
                            <td
                              className={cn(
                                TABLE_CELL,
                                "text-ds-detail text-ds-supporting whitespace-nowrap"
                              )}
                            >
                              {packLabel || "—"}
                            </td>
                            <td
                              className={cn(
                                TABLE_CELL,
                                "text-right text-ds-supporting tabular-nums whitespace-nowrap"
                              )}
                            >
                              {formatCents(line.unit_price_cents)}
                            </td>
                            <td
                              className={cn(
                                TABLE_CELL,
                                "text-right font-medium tabular-nums whitespace-nowrap",
                                line.total_cents < 0 && "text-ds-context"
                              )}
                            >
                              {formatCents(line.total_cents)}
                            </td>
                            <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                              {line.fee_type ? (
                                <span className={CHIP}>
                                  {FEE_LABELS[line.fee_type] ?? line.fee_type}
                                </span>
                              ) : line.canonical_sku_id ? (
                                <span className={CHIP_SUCCESS}>SKU</span>
                              ) : isUnmatched ? (
                                <span className={CHIP_WARNING}>Needs kind</span>
                              ) : (
                                <span className={CHIP}>Reviewed</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Totals reconciliation footer */}
              <div className="border-t border-ds-divider bg-ds-canvas px-4 py-3.5">
                <div className="ml-auto max-w-sm space-y-1.5 text-ds-detail">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ds-supporting">Lines sum</span>
                    <span className="font-medium text-ds-ink tabular-nums">
                      {formatCents(linesSumCents)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ds-supporting">Tax</span>
                    <span className="text-ds-ink tabular-nums">
                      {formatCents(taxCents)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-ds-divider pt-1.5">
                    <span className="font-medium text-ds-ink">Stated total</span>
                    <span
                      className={cn(
                        "font-semibold tabular-nums",
                        isCredit ? "text-ds-context" : "text-ds-ink"
                      )}
                    >
                      {formatCents(invoice.total_cents)}
                    </span>
                  </div>
                  <div
                    className={cn(
                      "flex items-center justify-between gap-4 rounded-ds-control px-2.5 py-1.5",
                      hasSignificantGap
                        ? "border border-ds-warning/30 bg-ds-warning-surface text-ds-warning"
                        : "bg-ds-secondary/70 text-ds-supporting"
                    )}
                  >
                    <span className="font-medium">Gap (stated − lines − tax)</span>
                    <span className="font-semibold tabular-nums">
                      {gapWithTaxCents !== null
                        ? formatCents(gapWithTaxCents, { signed: true })
                        : "—"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Structured Document Preview + Linked Metadata */}
        <div className="min-w-0 space-y-4">
          <InvoiceDocPreview
            mode="invoice"
            documentType={isCredit ? "credit_memo" : "invoice"}
            filename={ingestionJob?.attachment_name ?? null}
            sourceLabel={invoice.source}
            statusBadge={previewStatusBadge}
            vendorName={invoice.distributor_name}
            invoiceNumber={invoice.invoice_number}
            invoiceDate={invoice.invoice_date}
            billToName={business.name}
            billToAddress={invoice.location_address}
            shipToName={invoice.location_name}
            shipToAddress={invoice.delivery_address ?? invoice.location_address}
            highlightShipTo={Boolean(wrongStoreFlag)}
            shipToWarning={
              wrongStoreDetails
                ? `Address matches ${String(wrongStoreDetails.matched_location_name ?? "another store")} rather than ${invoice.location_name}.`
                : null
            }
            lines={previewLines}
            subtotalCents={invoice.subtotal_cents}
            taxCents={taxCents > 0 ? taxCents : null}
            statedTotalCents={invoice.total_cents}
            computedTotalCents={lines.length > 0 ? computedTotalWithTax : null}
            highlightTotal={Boolean(doesntAddUpFlag) || hasSignificantGap}
            discrepancyWarning={
              Boolean(doesntAddUpFlag) || hasSignificantGap
                ? `Lines sum ${formatCents(linesSumCents)}${
                    taxCents > 0 ? ` + tax ${formatCents(taxCents)}` : ""
                  } vs stated ${formatCents(invoice.total_cents)}.`
                : null
            }
            footerNote={
              invoice.references_invoice_number
                ? `References invoice #${invoice.references_invoice_number}`
                : null
            }
          />

          {/* Linked Ingestion Job */}
          {(ingestionJob || copyJobs.length > 0) && (
            <div className={cn(CARD, "p-4 space-y-3")}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <EnvelopeSimple
                    className="h-4 w-4 text-ds-supporting"
                    weight="duotone"
                  />
                  <h3 className="text-ds-label font-semibold text-ds-ink">
                    Ingestion job{copyJobs.length > 0 ? "s" : ""}
                  </h3>
                </div>
                {ingestionJob && (
                  <span className={CHIP}>
                    #{ingestionJob.id} · {ingestionJob.status}
                  </span>
                )}
              </div>

              {ingestionJob && (
                <dl className="grid grid-cols-[92px_1fr] gap-x-3 gap-y-1.5 text-ds-feedback">
                  <dt className="text-ds-supporting">Source</dt>
                  <dd className="capitalize text-ds-ink">
                    {ingestionJob.source}
                  </dd>
                  {ingestionJob.email_subject && (
                    <>
                      <dt className="text-ds-supporting">Subject</dt>
                      <dd className="text-ds-ink">
                        {ingestionJob.email_subject}
                      </dd>
                    </>
                  )}
                  {ingestionJob.attachment_name && (
                    <>
                      <dt className="text-ds-supporting">Attachment</dt>
                      <dd className="font-mono text-ds-ink">
                        {ingestionJob.attachment_name}
                      </dd>
                    </>
                  )}
                  <dt className="text-ds-supporting">Read total</dt>
                  <dd className="text-ds-ink tabular-nums">
                    {formatCents(ingestionJob.read_total_cents)}
                  </dd>
                  <dt className="text-ds-supporting">Ingested</dt>
                  <dd className="text-ds-supporting tabular-nums">
                    {formatShortDate(ingestionJob.created_at)}
                  </dd>
                </dl>
              )}

              {copyJobs.length > 0 && (
                <div className="space-y-2 border-t border-ds-divider pt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-ds-supporting">
                    Additional copies received ({copyJobs.length})
                  </div>
                  {copyJobs.map((cj) => (
                    <div
                      key={cj.id}
                      className="rounded-ds-control border border-ds-divider/80 bg-ds-canvas px-3 py-2 text-ds-feedback"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ds-ink">
                          Job #{cj.id} · {cj.email_subject || cj.attachment_name || cj.source}
                        </span>
                        <span className="font-medium text-ds-ink tabular-nums">
                          {formatCents(cj.read_total_cents)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-ds-supporting tabular-nums">
                        <span>{formatShortDate(cj.created_at)}</span>
                        {cj.is_late_fee_notice === 1 && (
                          <span className={CHIP_WARNING}>Late fee notice</span>
                        )}
                        {cj.copy_disagreement_resolved_at && (
                          <span className={CHIP_SUCCESS}>Resolved</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Linked Card Transactions */}
          {cardTransactions.length > 0 && (
            <div className={cn(CARD, "p-4 space-y-2.5")}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard
                    className="h-4 w-4 text-ds-supporting"
                    weight="duotone"
                  />
                  <h3 className="text-ds-label font-semibold text-ds-ink">
                    Matched card transactions ({cardTransactions.length})
                  </h3>
                </div>
              </div>
              <div className="divide-y divide-ds-divider/80">
                {cardTransactions.map((txn) => (
                  <div
                    key={txn.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0 text-ds-feedback"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ds-ink">
                        {txn.distributor_name_raw}
                      </div>
                      <div className="text-ds-supporting tabular-nums">
                        {formatShortDate(txn.txn_date)} · {txn.source}
                        {txn.memo_location_hint
                          ? ` · ${txn.memo_location_hint}`
                          : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-medium text-ds-ink tabular-nums">
                        {formatCents(txn.amount_cents)}
                      </div>
                      <span
                        className={
                          txn.status === "posted" ? CHIP_SUCCESS : CHIP
                        }
                      >
                        {txn.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
