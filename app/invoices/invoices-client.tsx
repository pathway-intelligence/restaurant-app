"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CaretDown,
  CaretLeft,
  CaretRight,
  Flag,
  LockSimple,
  MagnifyingGlass,
  Warning,
  X,
} from "@phosphor-icons/react";
import {
  BUTTON_QUIET,
  BUTTON_SECONDARY,
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_SUCCESS,
  CHIP_WARNING,
  FIELD,
  LINK,
  PAGE_TITLE,
  QUIET_STATE,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  STAT_LABEL,
  STAT_VALUE,
  STRIP,
  TABLE,
  TABLE_CELL,
  TABLE_HEAD_CELL,
} from "@/components/ds";
import { cn } from "@/lib/cn";
import { formatCents, formatNumber, formatShortDate } from "@/lib/format";
import type {
  FlagAudience,
  InvoiceFlagReason,
  InvoiceLineFeeType,
  InvoiceStatus,
} from "@/lib/types";

export interface InvoiceLineDto {
  id: number;
  invoice_id: number;
  canonical_sku_id: number | null;
  sku_name: string | null;
  fee_type: InvoiceLineFeeType | null;
  description: string;
  distributor_sku_code: string | null;
  qty: number;
  pack_label: string | null;
  unit_price_cents: number | null;
  total_cents: number;
  human_review_done: number;
  decided_by: string;
}

export interface InvoiceFlagDto {
  reason: InvoiceFlagReason;
  audience: FlagAudience;
  dollars_cents: number;
  details_json: string;
}

export interface InvoiceListItemDto {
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
  lines: InvoiceLineDto[];
  flags: InvoiceFlagDto[];
}

export interface InvoicesSummaryDto {
  totalInvoices: number;
  totalSpendCents: number;
  flaggedInvoicesCount: number;
  heldJobsCount: number;
}

export interface FilterOption {
  id: number;
  name: string;
}

interface InvoicesClientProps {
  invoices: InvoiceListItemDto[];
  totalCount: number;
  page: number;
  pageSize: number;
  summary: InvoicesSummaryDto;
  locations: FilterOption[];
  distributors: FilterOption[];
  lockedLocationName: string | null;
  initialFilters: {
    q: string;
    locationId: string;
    distributorId: string;
    flagged: boolean;
  };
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

const ALL_VALUE = "__all__";

export function InvoicesClient({
  invoices,
  totalCount,
  page,
  pageSize,
  summary,
  locations,
  distributors,
  lockedLocationName,
  initialFilters,
}: InvoicesClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [expandedIds, setExpandedIds] = React.useState<Set<number>>(new Set());
  const [searchValue, setSearchValue] = React.useState(initialFilters.q);

  React.useEffect(() => {
    setSearchValue(initialFilters.q);
  }, [initialFilters.q]);

  const updateParams = React.useCallback(
    (updates: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === "" || value === ALL_VALUE) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      if (resetPage) {
        next.delete("page");
      }
      const qs = next.toString();
      router.push(qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, router, searchParams]
  );

  // Debounced search sync
  React.useEffect(() => {
    if (searchValue === initialFilters.q) return;
    const handle = window.setTimeout(() => {
      updateParams({ q: searchValue.trim() || null }, true);
    }, 280);
    return () => window.clearTimeout(handle);
  }, [searchValue, initialFilters.q, updateParams]);

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const hasActiveFilters =
    Boolean(initialFilters.q) ||
    Boolean(initialFilters.locationId) ||
    Boolean(initialFilters.distributorId) ||
    initialFilters.flagged;

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIndex = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(totalCount, page * pageSize);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className={PAGE_TITLE}>Invoices</h1>
        {lockedLocationName && (
          <span className={CHIP_WARNING}>
            <LockSimple className="h-3.5 w-3.5" weight="bold" />
            Store scope: {lockedLocationName}
          </span>
        )}
      </div>

      {/* Quiet summary strip */}
      <div className={STRIP}>
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Total invoices</div>
          <div className={STAT_VALUE}>{formatNumber(summary.totalInvoices)}</div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Total spend</div>
          <div className={STAT_VALUE}>{formatCents(summary.totalSpendCents)}</div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>With live flags</div>
          <div
            className={cn(
              STAT_VALUE,
              summary.flaggedInvoicesCount > 0 && "text-ds-warning"
            )}
          >
            {formatNumber(summary.flaggedInvoicesCount)}
          </div>
        </div>
        <div className="h-8 w-px bg-ds-divider" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Held / unprocessed jobs</div>
          <div
            className={cn(
              STAT_VALUE,
              summary.heldJobsCount > 0 && "text-ds-context"
            )}
          >
            {formatNumber(summary.heldJobsCount)}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Search */}
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ds-control" />
          <input
            type="search"
            value={searchValue}
            onChange={(e) => setSearchValue(e.target.value)}
            placeholder="Search invoice # or vendor…"
            aria-label="Search invoice number or vendor"
            className={cn(FIELD, "pl-9 pr-8")}
          />
          {searchValue && (
            <button
              type="button"
              onClick={() => {
                setSearchValue("");
                updateParams({ q: null }, true);
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-ds-check p-0.5 text-ds-control hover:bg-ds-hover hover:text-ds-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Store filter */}
        {lockedLocationName ? (
          <div
            className="inline-flex h-9 items-center gap-1.5 rounded-ds-field border border-ds-divider bg-ds-canvas px-3 text-ds-label text-ds-supporting"
            title="Store scope is locked by the active persona"
          >
            <LockSimple className="h-3.5 w-3.5 text-ds-control" />
            <span>{lockedLocationName} only</span>
          </div>
        ) : (
          <div className="w-[180px]">
            <Select
              value={initialFilters.locationId || ALL_VALUE}
              onValueChange={(val) =>
                updateParams({ locationId: val === ALL_VALUE ? null : val }, true)
              }
            >
              <SelectTrigger aria-label="Filter by store">
                <SelectValue placeholder="All stores" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>All stores</SelectItem>
                {locations.map((loc) => (
                  <SelectItem key={loc.id} value={String(loc.id)}>
                    {loc.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Distributor filter */}
        <div className="w-[210px]">
          <Select
            value={initialFilters.distributorId || ALL_VALUE}
            onValueChange={(val) =>
              updateParams(
                { distributorId: val === ALL_VALUE ? null : val },
                true
              )
            }
          >
            <SelectTrigger aria-label="Filter by vendor">
              <SelectValue placeholder="All vendors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All vendors</SelectItem>
              {distributors.map((dist) => (
                <SelectItem key={dist.id} value={String(dist.id)}>
                  {dist.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Flagged only toggle */}
        <button
          type="button"
          onClick={() =>
            updateParams(
              { flagged: initialFilters.flagged ? null : "1" },
              true
            )
          }
          aria-pressed={initialFilters.flagged}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-ds-field border px-3 text-ds-label font-medium transition-colors cursor-pointer",
            initialFilters.flagged
              ? "border-ds-warning/40 bg-ds-warning-surface text-ds-warning"
              : "border-ds-divider bg-ds-workspace text-ds-supporting hover:bg-ds-hover hover:text-ds-ink"
          )}
        >
          <Flag
            className="h-3.5 w-3.5"
            weight={initialFilters.flagged ? "fill" : "regular"}
          />
          <span>Flagged only</span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setSearchValue("");
              router.push(pathname);
            }}
            className={BUTTON_QUIET}
          >
            Reset
          </button>
        )}
      </div>

      {/* Quiet-Header Table */}
      {invoices.length === 0 ? (
        <div className={QUIET_STATE}>
          <div className="text-ds-body font-medium text-ds-ink">
            No matching invoices
          </div>
          <p className="mt-1 text-ds-detail text-ds-supporting">
            Adjust your filters or switch persona to inspect other stores.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-ds-surface border border-ds-divider border-t-2 border-t-ds-primary bg-ds-workspace">
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead>
                <tr className="border-b border-ds-divider bg-ds-secondary">
                  <th className="w-9 px-2.5 py-2.5" aria-label="Expand row" />
                  <th className={TABLE_HEAD_CELL}>Invoice #</th>
                  <th className={TABLE_HEAD_CELL}>Vendor</th>
                  <th className={TABLE_HEAD_CELL}>Store</th>
                  <th className={TABLE_HEAD_CELL}>Date</th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    Stated Total
                  </th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    Line Sum
                  </th>
                  <th className={TABLE_HEAD_CELL}>Signals</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const isExpanded = expandedIds.has(inv.id);
                  const isCredit =
                    inv.is_credit_memo === 1 ||
                    (inv.total_cents !== null && inv.total_cents < 0);
                  const hasSumGap =
                    inv.total_cents !== null &&
                    inv.line_count > 0 &&
                    Math.abs(inv.line_sum_cents - inv.total_cents) > 100;
                  const gapCents =
                    inv.total_cents !== null
                      ? inv.total_cents - inv.line_sum_cents
                      : null;

                  return (
                    <React.Fragment key={inv.id}>
                      <tr
                        onClick={() => toggleExpand(inv.id)}
                        className={cn(
                          "cursor-pointer border-b border-ds-divider/80 transition-colors hover:bg-ds-hover/70",
                          isExpanded && "bg-ds-hover/50",
                          inv.status === "voided" && "opacity-65"
                        )}
                      >
                        <td className="px-2.5 py-3 align-middle text-ds-control">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(inv.id);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded
                                ? "Collapse invoice lines"
                                : "Expand invoice lines"
                            }
                            className="flex h-6 w-6 items-center justify-center rounded-ds-check hover:bg-ds-selection/80 hover:text-ds-ink cursor-pointer"
                          >
                            {isExpanded ? (
                              <CaretDown className="h-3.5 w-3.5" weight="bold" />
                            ) : (
                              <CaretRight className="h-3.5 w-3.5" weight="bold" />
                            )}
                          </button>
                        </td>

                        <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/invoices/${inv.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className={cn(LINK, "font-mono text-ds-detail tabular-nums")}
                            >
                              {inv.invoice_number || `INV-${inv.id}`}
                            </Link>
                            {isCredit && (
                              <span className={CHIP_DESTRUCTIVE}>Credit</span>
                            )}
                            {inv.status === "voided" && (
                              <span className={CHIP}>Voided</span>
                            )}
                            {inv.is_internal === 1 && (
                              <span className={CHIP}>Internal</span>
                            )}
                          </div>
                        </td>

                        <td className={cn(TABLE_CELL, "font-medium")}>
                          {inv.distributor_name}
                        </td>

                        <td className={cn(TABLE_CELL, "whitespace-nowrap text-ds-supporting")}>
                          {inv.location_name}
                        </td>

                        <td className={cn(TABLE_CELL, "whitespace-nowrap tabular-nums")}>
                          {inv.invoice_date ? (
                            <span className="text-ds-ink">
                              {formatShortDate(inv.invoice_date)}
                            </span>
                          ) : (
                            <span className="font-medium text-ds-warning">
                              No date
                            </span>
                          )}
                        </td>

                        <td
                          className={cn(
                            TABLE_CELL,
                            "whitespace-nowrap text-right font-medium tabular-nums",
                            isCredit && "text-ds-context"
                          )}
                        >
                          {formatCents(inv.total_cents)}
                        </td>

                        <td
                          className={cn(
                            TABLE_CELL,
                            "whitespace-nowrap text-right tabular-nums",
                            hasSumGap
                              ? "font-medium text-ds-warning"
                              : "text-ds-supporting"
                          )}
                        >
                          {inv.line_count > 0
                            ? formatCents(inv.line_sum_cents)
                            : "—"}
                        </td>

                        <td className={TABLE_CELL}>
                          {inv.flags.length === 0 ? (
                            <span className="text-ds-control">—</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {inv.flags.map((flag, idx) => {
                                const meta = FLAG_META[flag.reason] ?? {
                                  label: flag.reason,
                                  tone: "warning" as const,
                                };
                                return (
                                  <span
                                    key={`${flag.reason}-${idx}`}
                                    className={
                                      meta.tone === "destructive"
                                        ? CHIP_DESTRUCTIVE
                                        : CHIP_WARNING
                                    }
                                  >
                                    {meta.label}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* Expanded nested sub-table */}
                      {isExpanded && (
                        <tr className="border-b border-ds-divider bg-ds-hover">
                          <td colSpan={8} className="px-5 py-4">
                            <div className="space-y-3">
                              {hasSumGap && (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-ds-control border border-ds-warning/30 bg-ds-warning-surface px-3.5 py-2 text-ds-detail text-ds-warning">
                                  <div className="flex items-center gap-2 font-medium tabular-nums">
                                    <Warning
                                      className="h-4 w-4 shrink-0"
                                      weight="fill"
                                    />
                                    <span>
                                      Lines sum {formatCents(inv.line_sum_cents)}{" "}
                                      vs stated {formatCents(inv.total_cents)}
                                      {inv.tax_cents > 0 && (
                                        <>
                                          {" "}
                                          (tax {formatCents(inv.tax_cents)})
                                        </>
                                      )}
                                      {gapCents !== null && (
                                        <>
                                          {" "}
                                          · Gap{" "}
                                          {formatCents(gapCents, {
                                            signed: true,
                                          })}
                                        </>
                                      )}
                                    </span>
                                  </div>
                                  <Link
                                    href={`/invoices/${inv.id}`}
                                    className="inline-flex items-center gap-1 text-ds-feedback font-semibold text-ds-warning underline underline-offset-2 hover:text-ds-ink"
                                  >
                                    Inspect document
                                    <ArrowRight className="h-3.5 w-3.5" />
                                  </Link>
                                </div>
                              )}

                              {inv.lines.length === 0 ? (
                                <div className="rounded-ds-control border border-dashed border-ds-divider bg-ds-workspace px-4 py-5 text-center text-ds-detail text-ds-supporting">
                                  No line items saved on this invoice.
                                </div>
                              ) : (
                                <div className="overflow-hidden rounded-ds-field border border-ds-divider bg-ds-workspace">
                                  <table className="w-full border-collapse text-left text-ds-detail">
                                    <thead>
                                      <tr className="border-b border-ds-divider bg-ds-canvas text-ds-feedback font-medium text-ds-supporting">
                                        <th className="px-3 py-2">Code</th>
                                        <th className="px-3 py-2">
                                          Description / SKU
                                        </th>
                                        <th className="px-3 py-2 text-right">
                                          Qty
                                        </th>
                                        <th className="px-3 py-2">Pack</th>
                                        <th className="px-3 py-2 text-right">
                                          Unit Price
                                        </th>
                                        <th className="px-3 py-2 text-right">
                                          Line Total
                                        </th>
                                        <th className="px-3 py-2">Kind</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {inv.lines.map((line) => {
                                        const isUnmatched =
                                          line.canonical_sku_id === null &&
                                          line.fee_type === null &&
                                          line.total_cents !== 0 &&
                                          line.human_review_done === 0;
                                        return (
                                          <tr
                                            key={line.id}
                                            className={cn(
                                              "border-b border-ds-divider/70 last:border-b-0",
                                              isUnmatched &&
                                                "bg-ds-warning-surface/45"
                                            )}
                                          >
                                            <td className="px-3 py-2 font-mono text-ds-feedback text-ds-supporting tabular-nums whitespace-nowrap">
                                              {line.distributor_sku_code || "—"}
                                            </td>
                                            <td className="px-3 py-2">
                                              <div className="font-medium text-ds-ink">
                                                {line.description}
                                              </div>
                                              {line.sku_name &&
                                                line.sku_name !==
                                                  line.description && (
                                                  <div className="text-ds-feedback text-ds-supporting">
                                                    SKU: {line.sku_name}
                                                  </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                                              {formatNumber(line.qty)}
                                            </td>
                                            <td className="px-3 py-2 text-ds-supporting whitespace-nowrap">
                                              {line.pack_label || "—"}
                                            </td>
                                            <td className="px-3 py-2 text-right text-ds-supporting tabular-nums whitespace-nowrap">
                                              {formatCents(
                                                line.unit_price_cents
                                              )}
                                            </td>
                                            <td
                                              className={cn(
                                                "px-3 py-2 text-right font-medium tabular-nums whitespace-nowrap",
                                                line.total_cents < 0
                                                  ? "text-ds-context"
                                                  : "text-ds-ink"
                                              )}
                                            >
                                              {formatCents(line.total_cents)}
                                            </td>
                                            <td className="px-3 py-2 whitespace-nowrap">
                                              {line.fee_type ? (
                                                <span className={CHIP}>
                                                  {FEE_LABELS[line.fee_type] ??
                                                    line.fee_type}
                                                </span>
                                              ) : line.canonical_sku_id ? (
                                                <span className={CHIP_SUCCESS}>
                                                  Product
                                                </span>
                                              ) : isUnmatched ? (
                                                <span className={CHIP_WARNING}>
                                                  Needs kind
                                                </span>
                                              ) : (
                                                <span className={CHIP}>
                                                  Reviewed
                                                </span>
                                              )}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )}

                              <div className="flex items-center justify-between text-ds-feedback text-ds-supporting">
                                <span className="tabular-nums">
                                  {inv.line_count}{" "}
                                  {inv.line_count === 1 ? "line" : "lines"} ·
                                  Source: {inv.source}
                                </span>
                                <Link
                                  href={`/invoices/${inv.id}`}
                                  className={cn(
                                    LINK,
                                    "inline-flex items-center gap-1 text-ds-feedback"
                                  )}
                                >
                                  Open full invoice
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </Link>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Server pagination footer */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-ds-divider bg-ds-canvas px-4 py-3 text-ds-feedback text-ds-supporting">
            <div className="tabular-nums">
              Showing{" "}
              <span className="font-medium text-ds-ink">
                {formatNumber(startIndex)}–{formatNumber(endIndex)}
              </span>{" "}
              of{" "}
              <span className="font-medium text-ds-ink">
                {formatNumber(totalCount)}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span>Rows</span>
                <Select
                  value={String(pageSize)}
                  onValueChange={(val) =>
                    updateParams({ pageSize: val }, true)
                  }
                >
                  <SelectTrigger
                    aria-label="Rows per page"
                    className="h-8 w-[74px] px-2.5 text-ds-feedback"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="25">25</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                    <SelectItem value="100">100</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() =>
                    updateParams(
                      { page: page - 1 <= 1 ? null : String(page - 1) },
                      false
                    )
                  }
                  className={cn(BUTTON_SECONDARY, "h-8 px-2.5 text-ds-feedback")}
                >
                  <CaretLeft className="h-3.5 w-3.5" weight="bold" />
                  Prev
                </button>
                <span className="px-1.5 text-ds-feedback tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() =>
                    updateParams({ page: String(page + 1) }, false)
                  }
                  className={cn(BUTTON_SECONDARY, "h-8 px-2.5 text-ds-feedback")}
                >
                  Next
                  <CaretRight className="h-3.5 w-3.5" weight="bold" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
