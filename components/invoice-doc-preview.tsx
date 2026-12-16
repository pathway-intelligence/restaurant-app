import * as React from "react";
import {
  EnvelopeSimple,
  FileCsv,
  FileImage,
  FilePdf,
  FileText,
  FileZip,
  Paperclip,
  Warning,
} from "@phosphor-icons/react/dist/ssr";
import { cn } from "@/lib/cn";
import { formatCents, formatNumber, formatShortDate } from "@/lib/format";
import {
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_SUCCESS,
  CHIP_WARNING,
} from "@/components/ds/recipes";

export type InvoiceDocBadgeTone =
  | "neutral"
  | "warning"
  | "success"
  | "destructive";

export interface InvoiceDocBadge {
  label: string;
  tone?: InvoiceDocBadgeTone;
}

export interface InvoiceDocLineItem {
  id?: string | number;
  skuCode?: string | null;
  description: string;
  quantity?: number | null;
  packOrUnit?: string | null;
  unitPriceCents?: number | null;
  lineTotalCents: number | null;
  highlight?: "warning" | "destructive";
  note?: string | null;
}

export interface InvoiceDocEmailAttachment {
  filename: string;
  sizeLabel?: string | null;
  mimeType?: string | null;
  note?: string | null;
  tone?: InvoiceDocBadgeTone;
}

export interface InvoiceDocInvoiceProps {
  mode: "invoice";
  documentType?: "invoice" | "credit_memo";
  filename?: string | null;
  sourceLabel?: string | null;
  statusBadge?: InvoiceDocBadge;
  vendorName: string;
  vendorAddress?: string | null;
  vendorAccountNumber?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  terms?: string | null;
  poNumber?: string | null;
  billToName?: string | null;
  billToAddress?: string | null;
  shipToName?: string | null;
  shipToAddress?: string | null;
  highlightShipTo?: boolean;
  shipToWarning?: string | null;
  lines: InvoiceDocLineItem[];
  subtotalCents?: number | null;
  taxCents?: number | null;
  feesCents?: number | null;
  statedTotalCents: number | null;
  computedTotalCents?: number | null;
  highlightTotal?: boolean;
  discrepancyWarning?: string | null;
  footerNote?: string | null;
  className?: string;
}

export interface InvoiceDocEmailProps {
  mode: "email";
  fromAddress: string;
  toAddress?: string | null;
  subject: string;
  receivedAt?: string | null;
  statusBadge?: InvoiceDocBadge;
  alertMessage?: string | null;
  alertTone?: "warning" | "destructive";
  attachments?: InvoiceDocEmailAttachment[];
  bodyExcerpt?: string | null;
  className?: string;
}

export type InvoiceDocPreviewProps =
  | InvoiceDocInvoiceProps
  | InvoiceDocEmailProps;

function badgeClassName(tone: InvoiceDocBadgeTone = "neutral"): string {
  switch (tone) {
    case "warning":
      return CHIP_WARNING;
    case "success":
      return CHIP_SUCCESS;
    case "destructive":
      return CHIP_DESTRUCTIVE;
    default:
      return CHIP;
  }
}

function AttachmentIcon({ filename }: { filename: string }) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".zip") || lower.endsWith(".rar") || lower.endsWith(".7z")) {
    return <FileZip className="h-4 w-4 shrink-0" weight="duotone" />;
  }
  if (lower.endsWith(".pdf")) {
    return <FilePdf className="h-4 w-4 shrink-0" weight="duotone" />;
  }
  if (
    lower.endsWith(".heic") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".png") ||
    lower.endsWith(".webp")
  ) {
    return <FileImage className="h-4 w-4 shrink-0" weight="duotone" />;
  }
  if (lower.endsWith(".csv") || lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return <FileCsv className="h-4 w-4 shrink-0" weight="duotone" />;
  }
  return <Paperclip className="h-4 w-4 shrink-0" weight="bold" />;
}

function InvoiceDocumentView(props: InvoiceDocInvoiceProps) {
  const isCredit =
    props.documentType === "credit_memo" ||
    (props.statedTotalCents !== null && props.statedTotalCents < 0);

  const hasMathMismatch =
    props.highlightTotal ||
    Boolean(props.discrepancyWarning) ||
    (props.computedTotalCents !== undefined &&
      props.computedTotalCents !== null &&
      props.statedTotalCents !== null &&
      props.computedTotalCents !== props.statedTotalCents);

  const deltaCents =
    props.computedTotalCents !== undefined &&
    props.computedTotalCents !== null &&
    props.statedTotalCents !== null
      ? props.statedTotalCents - props.computedTotalCents
      : null;

  const hasShipToAlert =
    Boolean(props.highlightShipTo) || Boolean(props.shipToWarning);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-ds-surface border border-ds-divider bg-ds-canvas",
        props.className
      )}
    >
      {/* Document chrome header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider bg-ds-secondary/70 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileText
            className="h-4 w-4 shrink-0 text-ds-supporting"
            weight="duotone"
          />
          <span className="truncate text-ds-label font-medium text-ds-ink">
            {props.filename ||
              `${isCredit ? "credit-memo" : "invoice"}-${props.invoiceNumber || "unnumbered"}.pdf`}
          </span>
          {props.sourceLabel && (
            <span className={CHIP}>{props.sourceLabel}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className={isCredit ? CHIP_SUCCESS : CHIP}>
            {isCredit ? "Credit memo" : "Invoice PDF"}
          </span>
          {props.statusBadge && (
            <span className={badgeClassName(props.statusBadge.tone)}>
              {props.statusBadge.label}
            </span>
          )}
        </div>
      </div>

      {/* Paper invoice sheet */}
      <div className="p-4">
        <div className="rounded-ds-field border border-ds-divider bg-ds-workspace p-5 shadow-xs">
          {/* Vendor + invoice metadata */}
          <div className="flex flex-col justify-between gap-4 border-b border-ds-divider pb-4 sm:flex-row sm:items-start">
            <div className="min-w-0 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ds-supporting">
                {isCredit ? "Credit Memo" : "Vendor Invoice"}
              </div>
              <h3 className="font-[family-name:var(--font-heading)] text-[18px] leading-[24px] font-semibold text-ds-ink">
                {props.vendorName}
              </h3>
              {props.vendorAddress && (
                <p className="whitespace-pre-line text-ds-feedback text-ds-supporting">
                  {props.vendorAddress}
                </p>
              )}
              {props.vendorAccountNumber && (
                <p className="text-ds-feedback text-ds-supporting tabular-nums">
                  Acct # {props.vendorAccountNumber}
                </p>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-x-5 gap-y-1.5 text-ds-feedback sm:text-right">
              <dt className="text-ds-supporting">
                {isCredit ? "Credit #" : "Invoice #"}
              </dt>
              <dd className="font-mono font-medium text-ds-ink tabular-nums">
                {props.invoiceNumber || "—"}
              </dd>

              <dt className="text-ds-supporting">Date</dt>
              <dd className="font-medium text-ds-ink tabular-nums">
                {formatShortDate(props.invoiceDate)}
              </dd>

              {props.dueDate && (
                <>
                  <dt className="text-ds-supporting">Due</dt>
                  <dd className="text-ds-ink tabular-nums">
                    {formatShortDate(props.dueDate)}
                  </dd>
                </>
              )}

              {props.terms && (
                <>
                  <dt className="text-ds-supporting">Terms</dt>
                  <dd className="text-ds-ink">{props.terms}</dd>
                </>
              )}

              {props.poNumber && (
                <>
                  <dt className="text-ds-supporting">PO #</dt>
                  <dd className="font-mono text-ds-ink tabular-nums">
                    {props.poNumber}
                  </dd>
                </>
              )}
            </dl>
          </div>

          {/* Bill To / Ship To */}
          {(props.billToName ||
            props.billToAddress ||
            props.shipToName ||
            props.shipToAddress) && (
            <div className="grid gap-3 border-b border-ds-divider py-4 sm:grid-cols-2">
              <div className="rounded-ds-control border border-ds-divider/70 bg-ds-canvas/60 p-3">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-ds-supporting">
                  Bill To
                </div>
                {props.billToName && (
                  <div className="text-ds-label font-medium text-ds-ink">
                    {props.billToName}
                  </div>
                )}
                {props.billToAddress && (
                  <div className="mt-0.5 whitespace-pre-line text-ds-feedback text-ds-supporting">
                    {props.billToAddress}
                  </div>
                )}
                {!props.billToName && !props.billToAddress && (
                  <div className="text-ds-feedback text-ds-control">
                    Not listed on document
                  </div>
                )}
              </div>

              <div
                className={cn(
                  "rounded-ds-control border p-3",
                  hasShipToAlert
                    ? "border-ds-warning/35 bg-ds-warning-surface"
                    : "border-ds-divider/70 bg-ds-canvas/60"
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "text-[11px] font-semibold uppercase tracking-[0.05em]",
                      hasShipToAlert ? "text-ds-warning" : "text-ds-supporting"
                    )}
                  >
                    Ship To
                  </span>
                  {hasShipToAlert && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ds-warning">
                      <Warning className="h-3.5 w-3.5" weight="fill" />
                      Check address
                    </span>
                  )}
                </div>
                {props.shipToName && (
                  <div className="text-ds-label font-medium text-ds-ink">
                    {props.shipToName}
                  </div>
                )}
                {props.shipToAddress && (
                  <div
                    className={cn(
                      "mt-0.5 whitespace-pre-line text-ds-feedback",
                      hasShipToAlert ? "text-ds-ink" : "text-ds-supporting"
                    )}
                  >
                    {props.shipToAddress}
                  </div>
                )}
                {!props.shipToName && !props.shipToAddress && (
                  <div className="text-ds-feedback text-ds-control">
                    Missing Ship-To address
                  </div>
                )}
                {props.shipToWarning && (
                  <p className="mt-2 border-t border-ds-warning/20 pt-1.5 text-ds-feedback font-medium text-ds-warning">
                    {props.shipToWarning}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Line items */}
          <div className="overflow-x-auto py-3">
            <table className="w-full border-collapse text-left text-ds-feedback">
              <thead>
                <tr className="border-b border-ds-divider text-ds-supporting">
                  <th className="py-2 pr-3 font-medium">Item / SKU</th>
                  <th className="px-2 py-2 text-right font-medium">Qty</th>
                  <th className="px-2 py-2 text-right font-medium">Unit</th>
                  <th className="py-2 pl-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {props.lines.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="py-6 text-center text-ds-supporting"
                    >
                      No line items extracted from document.
                    </td>
                  </tr>
                ) : (
                  props.lines.map((line, index) => {
                    const rowTone =
                      line.highlight === "destructive"
                        ? "bg-ds-bad-surface/70"
                        : line.highlight === "warning"
                          ? "bg-ds-warning-surface/80"
                          : "";
                    return (
                      <tr
                        key={line.id ?? `${line.skuCode ?? "line"}-${index}`}
                        className={cn(
                          "border-b border-ds-divider/60 last:border-b-0",
                          rowTone
                        )}
                      >
                        <td className="py-2.5 pr-3 align-top">
                          <div className="font-medium text-ds-ink">
                            {line.description}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ds-supporting">
                            {line.skuCode && (
                              <span className="font-mono">{line.skuCode}</span>
                            )}
                            {line.packOrUnit && <span>{line.packOrUnit}</span>}
                          </div>
                          {line.note && (
                            <div
                              className={cn(
                                "mt-1 inline-flex items-center gap-1 rounded-ds-control px-1.5 py-0.5 text-[11px] font-medium",
                                line.highlight === "destructive"
                                  ? "bg-ds-bad-surface text-ds-context"
                                  : "bg-ds-warning-surface text-ds-warning"
                              )}
                            >
                              <Warning className="h-3 w-3 shrink-0" weight="fill" />
                              {line.note}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right align-top text-ds-ink tabular-nums whitespace-nowrap">
                          {line.quantity !== null && line.quantity !== undefined
                            ? formatNumber(line.quantity)
                            : "—"}
                        </td>
                        <td className="px-2 py-2.5 text-right align-top text-ds-supporting tabular-nums whitespace-nowrap">
                          {formatCents(line.unitPriceCents)}
                        </td>
                        <td
                          className={cn(
                            "py-2.5 pl-2 text-right align-top font-medium tabular-nums whitespace-nowrap",
                            line.lineTotalCents !== null &&
                              line.lineTotalCents < 0
                              ? "text-ds-success"
                              : "text-ds-ink"
                          )}
                        >
                          {formatCents(line.lineTotalCents)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Totals summary */}
          <div className="mt-2 flex flex-col items-end border-t border-ds-divider pt-3">
            <dl className="w-full max-w-[260px] space-y-1.5 text-ds-feedback">
              {props.subtotalCents !== undefined &&
                props.subtotalCents !== null && (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-ds-supporting">Subtotal</dt>
                    <dd className="text-ds-ink tabular-nums">
                      {formatCents(props.subtotalCents)}
                    </dd>
                  </div>
                )}

              {props.taxCents !== undefined && props.taxCents !== null && (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-ds-supporting">Tax</dt>
                  <dd className="text-ds-ink tabular-nums">
                    {formatCents(props.taxCents)}
                  </dd>
                </div>
              )}

              {props.feesCents !== undefined && props.feesCents !== null && (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-ds-supporting">Freight / Fees</dt>
                  <dd className="text-ds-ink tabular-nums">
                    {formatCents(props.feesCents)}
                  </dd>
                </div>
              )}

              <div
                className={cn(
                  "flex items-center justify-between gap-4 rounded-ds-control px-2.5 py-2",
                  hasMathMismatch
                    ? "border border-ds-warning/35 bg-ds-warning-surface"
                    : "border-t border-ds-divider bg-ds-canvas/70"
                )}
              >
                <dt
                  className={cn(
                    "font-semibold",
                    hasMathMismatch ? "text-ds-warning" : "text-ds-ink"
                  )}
                >
                  {isCredit ? "Credit Total" : "Stated Total"}
                </dt>
                <dd
                  className={cn(
                    "font-[family-name:var(--font-heading)] text-[16px] font-semibold tabular-nums",
                    hasMathMismatch
                      ? "text-ds-warning"
                      : isCredit
                        ? "text-ds-success"
                        : "text-ds-ink"
                  )}
                >
                  {formatCents(props.statedTotalCents)}
                </dd>
              </div>
            </dl>

            {hasMathMismatch && (
              <div className="mt-2.5 flex w-full items-start gap-2 rounded-ds-control border border-ds-warning/30 bg-ds-warning-surface px-3 py-2 text-ds-feedback text-ds-warning">
                <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
                <div className="space-y-0.5">
                  <div className="font-medium">
                    {props.discrepancyWarning ||
                      "Stated total does not match sum of extracted lines."}
                  </div>
                  {props.computedTotalCents !== undefined &&
                    props.computedTotalCents !== null && (
                      <div className="tabular-nums text-ds-ink/80">
                        Line sum: {formatCents(props.computedTotalCents)}
                        {deltaCents !== null && deltaCents !== 0 && (
                          <> · Difference: {formatCents(deltaCents, { signed: true })}</>
                        )}
                      </div>
                    )}
                </div>
              </div>
            )}
          </div>

          {props.footerNote && (
            <div className="mt-4 border-t border-ds-divider/80 pt-3 text-ds-feedback text-ds-supporting">
              {props.footerNote}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmailDocumentView(props: InvoiceDocEmailProps) {
  const attachments = props.attachments ?? [];

  return (
    <div
      className={cn(
        "overflow-hidden rounded-ds-surface border border-ds-divider bg-ds-canvas",
        props.className
      )}
    >
      {/* Chrome header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider bg-ds-secondary/70 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <EnvelopeSimple
            className="h-4 w-4 shrink-0 text-ds-supporting"
            weight="duotone"
          />
          <span className="text-ds-label font-medium text-ds-ink">
            Raw Ingested Email
          </span>
        </div>
        {props.statusBadge && (
          <span className={badgeClassName(props.statusBadge.tone)}>
            {props.statusBadge.label}
          </span>
        )}
      </div>

      <div className="space-y-3 p-4">
        {props.alertMessage && (
          <div
            className={cn(
              "flex items-start gap-2 rounded-ds-field border px-3.5 py-2.5 text-ds-detail font-medium",
              props.alertTone === "destructive"
                ? "border-ds-context/25 bg-ds-bad-surface text-ds-context"
                : "border-ds-warning/30 bg-ds-warning-surface text-ds-warning"
            )}
          >
            <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
            <span>{props.alertMessage}</span>
          </div>
        )}

        <div className="rounded-ds-field border border-ds-divider bg-ds-workspace p-4">
          {/* Email headers */}
          <dl className="grid grid-cols-[68px_1fr] gap-x-3 gap-y-1.5 border-b border-ds-divider pb-3 text-ds-feedback">
            <dt className="text-ds-supporting">From</dt>
            <dd className="truncate font-mono text-ds-ink">
              {props.fromAddress}
            </dd>

            {props.toAddress && (
              <>
                <dt className="text-ds-supporting">To</dt>
                <dd className="truncate font-mono text-ds-supporting">
                  {props.toAddress}
                </dd>
              </>
            )}

            <dt className="text-ds-supporting">Subject</dt>
            <dd className="font-medium text-ds-ink">{props.subject}</dd>

            {props.receivedAt && (
              <>
                <dt className="text-ds-supporting">Received</dt>
                <dd className="text-ds-supporting tabular-nums">
                  {formatShortDate(props.receivedAt)}
                </dd>
              </>
            )}
          </dl>

          {/* Attachments */}
          {attachments.length > 0 && (
            <div className="border-b border-ds-divider py-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-ds-supporting">
                Attachments ({attachments.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <div
                    key={`${att.filename}-${idx}`}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-ds-control border px-2.5 py-1.5 text-ds-feedback",
                      att.tone === "destructive"
                        ? "border-ds-context/25 bg-ds-bad-surface text-ds-context"
                        : att.tone === "warning"
                          ? "border-ds-warning/30 bg-ds-warning-surface text-ds-warning"
                          : "border-ds-divider bg-ds-canvas text-ds-ink"
                    )}
                  >
                    <AttachmentIcon filename={att.filename} />
                    <span className="font-mono font-medium">{att.filename}</span>
                    {att.sizeLabel && (
                      <span className="text-ds-supporting tabular-nums">
                        ({att.sizeLabel})
                      </span>
                    )}
                    {att.note && (
                      <span className="border-l border-current/20 pl-2 font-medium">
                        {att.note}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Body excerpt */}
          <div className="pt-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-ds-supporting">
              Message Body
            </div>
            {props.bodyExcerpt ? (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-ds-control border border-ds-divider/80 bg-ds-canvas p-3 font-mono text-[12px] leading-[19px] text-ds-ink">
                {props.bodyExcerpt}
              </pre>
            ) : (
              <div className="rounded-ds-control border border-dashed border-ds-divider bg-ds-canvas px-3 py-4 text-center text-ds-feedback text-ds-supporting">
                No message body text captured.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function InvoiceDocPreview(props: InvoiceDocPreviewProps) {
  if (props.mode === "email") {
    return <EmailDocumentView {...props} />;
  }
  return <InvoiceDocumentView {...props} />;
}
