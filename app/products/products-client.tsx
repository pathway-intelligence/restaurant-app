"use client";

import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  CaretLeft,
  CaretRight,
  Flag,
  LockSimple,
  MagnifyingGlass,
  Package,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  BUTTON_QUIET,
  BUTTON_SECONDARY,
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_WARNING,
  FIELD,
  PAGE_TITLE,
  QUIET_STATE,
  STAT_LABEL,
  STAT_VALUE,
  STRIP,
  TABLE,
  TABLE_CELL,
  TABLE_HEAD_CELL,
  TABLE_ROW,
} from "@/components/ds/recipes";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ds/select";
import { cn } from "@/lib/cn";
import {
  formatCents,
  formatNumber,
  formatRelativeDays,
  formatShortDate,
} from "@/lib/format";
import type { FlagAudience, SkuFlagReason } from "@/lib/types";

export interface ProductListItem {
  id: number;
  skuName: string;
  distributorSkuCode: string;
  locationId: number;
  locationName: string;
  locationCode: string;
  distributorId: number;
  distributorName: string;
  categoryName: string | null;
  packsPerCase: number | null;
  packSize: number | null;
  packUnit: string | null;
  isWeightBilled: boolean;
  costPerCaseLatestCents: number | null;
  lastPurchasedAt: string | null;
  isDormant: boolean;
  priceJumpedAt: string | null;
  ingredientNames: string[];
  activeRecipeCount: number;
  flags: Array<{
    reason: SkuFlagReason;
    audience: FlagAudience;
    dollarsCents: number;
  }>;
}

export interface ProductLocationOption {
  id: number;
  name: string;
  code: string;
}

export interface ProductDistributorOption {
  id: number;
  name: string;
}

export interface ProductsSummary {
  totalActiveSkus: number;
  flaggedSkus: number;
  missingOrUnverifiedPacks: number;
  priceJumps: number;
}

export interface ProductsClientProps {
  businessName: string;
  scopeLabel: string;
  isStoreLocked: boolean;
  appNow: string;
  summary: ProductsSummary;
  items: ProductListItem[];
  locations: ProductLocationOption[];
  distributors: ProductDistributorOption[];
  filters: {
    q: string;
    locationId: number | null;
    distributorId: number | null;
    flaggedOnly: boolean;
    page: number;
    pageSize: number;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

const GENERIC_PACK_UNITS = new Set([
  "",
  "cs",
  "case",
  "bx",
  "box",
  "pk",
  "pack",
  "unknown",
]);

const FLAG_META: Record<
  SkuFlagReason,
  { label: string; tone: "warning" | "destructive" | "neutral" }
> = {
  pack_no_size: { label: "Missing pack", tone: "warning" },
  pack_unverified: { label: "Unverified pack", tone: "warning" },
  price_jump: { label: "Price jump", tone: "destructive" },
  price_far: { label: "Price outlier", tone: "destructive" },
  weight_missing: { label: "Weight missing", tone: "warning" },
  linked_across_codes: { label: "Multi-code link", tone: "neutral" },
};

function getPackStatus(item: ProductListItem): {
  label: string;
  sublabel: string | null;
  isWarning: boolean;
} {
  const hasPackNoSize = item.flags.some((f) => f.reason === "pack_no_size");
  const hasPackUnverified = item.flags.some(
    (f) => f.reason === "pack_unverified"
  );

  const missingNumbers =
    item.packsPerCase === null ||
    item.packsPerCase <= 0 ||
    item.packSize === null ||
    item.packSize <= 0;
  const trimmedUnit = (item.packUnit ?? "").trim();
  const genericUnit =
    trimmedUnit.length === 0 ||
    GENERIC_PACK_UNITS.has(trimmedUnit.toLowerCase());

  if (missingNumbers) {
    return {
      label: "Missing pack",
      sublabel: trimmedUnit ? `unit: ${trimmedUnit}` : null,
      isWarning: true,
    };
  }

  const formatted = `${formatNumber(item.packsPerCase)} × ${formatNumber(item.packSize)}${trimmedUnit ? ` ${trimmedUnit}` : ""}`;

  if (genericUnit || hasPackNoSize) {
    return {
      label: formatted,
      sublabel: "No usable unit",
      isWarning: true,
    };
  }

  if (hasPackUnverified) {
    return {
      label: formatted,
      sublabel: "Unverified",
      isWarning: true,
    };
  }

  return {
    label: formatted,
    sublabel: null,
    isWarning: false,
  };
}

export function ProductsClient({
  businessName,
  scopeLabel,
  isStoreLocked,
  appNow,
  summary,
  items,
  locations,
  distributors,
  filters,
  pagination,
}: ProductsClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [searchInput, setSearchInput] = React.useState(filters.q);

  React.useEffect(() => {
    setSearchInput(filters.q);
  }, [filters.q]);

  const navigateWithParams = React.useCallback(
    (overrides: {
      q?: string;
      locationId?: number | null;
      distributorId?: number | null;
      flaggedOnly?: boolean;
      page?: number;
    }) => {
      const nextQ = overrides.q !== undefined ? overrides.q : filters.q;
      const nextLoc =
        overrides.locationId !== undefined
          ? overrides.locationId
          : filters.locationId;
      const nextDist =
        overrides.distributorId !== undefined
          ? overrides.distributorId
          : filters.distributorId;
      const nextFlagged =
        overrides.flaggedOnly !== undefined
          ? overrides.flaggedOnly
          : filters.flaggedOnly;
      const nextPage =
        overrides.page !== undefined ? overrides.page : filters.page;

      const params = new URLSearchParams();
      if (nextQ.trim().length > 0) params.set("q", nextQ.trim());
      if (!isStoreLocked && nextLoc !== null) {
        params.set("locationId", String(nextLoc));
      }
      if (nextDist !== null) params.set("distributorId", String(nextDist));
      if (nextFlagged) params.set("flagged", "1");
      if (nextPage > 1) params.set("page", String(nextPage));
      if (filters.pageSize !== 25) {
        params.set("pageSize", String(filters.pageSize));
      }

      const qs = params.toString();
      router.push(qs ? `${pathname}?${qs}` : pathname);
    },
    [filters, isStoreLocked, pathname, router]
  );

  // Debounced search submission
  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === filters.q) return;
    const handle = window.setTimeout(() => {
      navigateWithParams({ q: trimmed, page: 1 });
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchInput, filters.q, navigateWithParams]);

  const hasActiveFilters =
    filters.q.length > 0 ||
    (!isStoreLocked && filters.locationId !== null) ||
    filters.distributorId !== null ||
    filters.flaggedOnly;

  const startIndex =
    pagination.totalCount === 0
      ? 0
      : (pagination.page - 1) * pagination.pageSize + 1;
  const endIndex = Math.min(
    pagination.page * pagination.pageSize,
    pagination.totalCount
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className={PAGE_TITLE}>Products</h1>
          <p className="mt-1 text-ds-body text-ds-supporting">
            Canonical SKU catalog for {businessName} · {scopeLabel}
          </p>
        </div>
      </div>

      {/* Quiet summary strip */}
      <div className={STRIP}>
        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Total active SKUs</div>
          <div className={STAT_VALUE}>
            {formatNumber(summary.totalActiveSkus)}
          </div>
        </div>

        <div className="h-9 w-px bg-ds-divider hidden sm:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Flagged SKUs</div>
          <div className={STAT_VALUE}>{formatNumber(summary.flaggedSkus)}</div>
        </div>

        <div className="h-9 w-px bg-ds-divider hidden sm:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Missing / unverified packs</div>
          <div
            className={cn(
              STAT_VALUE,
              summary.missingOrUnverifiedPacks > 0 && "text-ds-warning"
            )}
          >
            {formatNumber(summary.missingOrUnverifiedPacks)}
          </div>
        </div>

        <div className="h-9 w-px bg-ds-divider hidden sm:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Price jumps</div>
          <div
            className={cn(
              STAT_VALUE,
              summary.priceJumps > 0 && "text-ds-context"
            )}
          >
            {formatNumber(summary.priceJumps)}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Search */}
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ds-control" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search SKU name or vendor code..."
            aria-label="Search products"
            className={cn(FIELD, "pl-9 pr-8")}
          />
          {searchInput.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                navigateWithParams({ q: "", page: 1 });
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-ds-check p-0.5 text-ds-control hover:bg-ds-hover hover:text-ds-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Store filter (locked badge when store GM) */}
        {isStoreLocked ? (
          <span
            className={cn(
              CHIP,
              "h-9 rounded-ds-field px-3 text-ds-label text-ds-supporting"
            )}
            title="Store scope is locked for Store GM persona"
          >
            <LockSimple className="h-3.5 w-3.5 text-ds-control" />
            <span>{locations[0]?.name ?? scopeLabel}</span>
          </span>
        ) : (
          <div className="w-44">
            <Select
              value={
                filters.locationId !== null ? String(filters.locationId) : "all"
              }
              onValueChange={(val) =>
                navigateWithParams({
                  locationId: val === "all" ? null : Number.parseInt(val, 10),
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label="Filter by store">
                <SelectValue placeholder="All stores" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All stores</SelectItem>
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
        <div className="w-52">
          <Select
            value={
              filters.distributorId !== null
                ? String(filters.distributorId)
                : "all"
            }
            onValueChange={(val) =>
              navigateWithParams({
                distributorId: val === "all" ? null : Number.parseInt(val, 10),
                page: 1,
              })
            }
          >
            <SelectTrigger aria-label="Filter by distributor">
              <SelectValue placeholder="All vendors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All vendors</SelectItem>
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
            navigateWithParams({ flaggedOnly: !filters.flaggedOnly, page: 1 })
          }
          aria-pressed={filters.flaggedOnly}
          className={cn(
            BUTTON_SECONDARY,
            filters.flaggedOnly &&
              "border-ds-primary/40 bg-ds-selection text-ds-primary hover:bg-ds-selection/80"
          )}
        >
          <Flag
            className="h-3.5 w-3.5"
            weight={filters.flaggedOnly ? "fill" : "regular"}
          />
          <span>Flagged only</span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              navigateWithParams({
                q: "",
                locationId: null,
                distributorId: null,
                flaggedOnly: false,
                page: 1,
              });
            }}
            className={BUTTON_QUIET}
          >
            Reset
          </button>
        )}
      </div>

      {/* Quiet-Header Table */}
      <div className="overflow-hidden rounded-ds-surface border border-ds-divider border-t-2 border-t-ds-primary bg-ds-workspace">
        {items.length === 0 ? (
          <div className={cn(QUIET_STATE, "border-0 rounded-none")}>
            <Package
              className="mb-2 h-7 w-7 text-ds-control"
              weight="duotone"
            />
            <p className="text-ds-body font-medium text-ds-ink">
              No matching products found
            </p>
            <p className="mt-1 text-ds-detail text-ds-supporting">
              {hasActiveFilters
                ? "Try clearing or broadening your filters."
                : `No active canonical SKUs exist in scope for ${businessName}.`}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead>
                <tr className="border-b border-ds-divider bg-ds-secondary">
                  <th className={TABLE_HEAD_CELL}>SKU &amp; Code</th>
                  <th className={TABLE_HEAD_CELL}>Vendor</th>
                  <th className={TABLE_HEAD_CELL}>Store</th>
                  <th className={TABLE_HEAD_CELL}>Pack Size</th>
                  <th className={cn(TABLE_HEAD_CELL, "text-right")}>
                    Latest Case Cost
                  </th>
                  <th className={TABLE_HEAD_CELL}>Last Purchased</th>
                  <th className={TABLE_HEAD_CELL}>Linked Recipes</th>
                  <th className={TABLE_HEAD_CELL}>Live Flags</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const pack = getPackStatus(item);
                  return (
                    <tr
                      key={item.id}
                      className={cn(
                        TABLE_ROW,
                        item.isDormant && "bg-ds-canvas/50"
                      )}
                    >
                      {/* SKU & Code */}
                      <td className={cn(TABLE_CELL, "min-w-[220px]")}>
                        <div
                          className={cn(
                            "font-medium",
                            item.isDormant ? "text-ds-supporting" : "text-ds-ink"
                          )}
                        >
                          {item.skuName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-ds-feedback text-ds-supporting">
                          <span className="font-mono text-[11px]">
                            {item.distributorSkuCode}
                          </span>
                          {item.categoryName && (
                            <>
                              <span className="text-ds-divider">·</span>
                              <span>{item.categoryName}</span>
                            </>
                          )}
                        </div>
                      </td>

                      {/* Vendor */}
                      <td
                        className={cn(
                          TABLE_CELL,
                          "whitespace-nowrap text-ds-detail",
                          item.isDormant ? "text-ds-supporting" : "text-ds-ink"
                        )}
                      >
                        {item.distributorName}
                      </td>

                      {/* Store */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        <span className="text-ds-detail text-ds-ink">
                          {item.locationName}
                        </span>
                        <span className="ml-1.5 font-mono text-[11px] text-ds-control">
                          {item.locationCode}
                        </span>
                      </td>

                      {/* Pack Size */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        {pack.isWarning ? (
                          <div className="inline-flex flex-col items-start gap-0.5">
                            <span className="inline-flex items-center gap-1 rounded-ds-control border border-ds-warning/25 bg-ds-warning-surface px-2 py-0.5 text-ds-feedback font-medium text-ds-warning tabular-nums">
                              <WarningCircle
                                className="h-3.5 w-3.5 shrink-0"
                                weight="fill"
                              />
                              <span>{pack.label}</span>
                            </span>
                            {pack.sublabel && (
                              <span className="pl-0.5 text-[11px] text-ds-warning">
                                {pack.sublabel}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-ds-detail text-ds-ink tabular-nums">
                            {pack.label}
                          </span>
                        )}
                      </td>

                      {/* Latest Case Cost */}
                      <td
                        className={cn(
                          TABLE_CELL,
                          "whitespace-nowrap text-right tabular-nums"
                        )}
                      >
                        <div
                          className={cn(
                            "font-medium",
                            item.isDormant ? "text-ds-supporting" : "text-ds-ink"
                          )}
                        >
                          {formatCents(item.costPerCaseLatestCents)}
                        </div>
                        {item.isWeightBilled && (
                          <div className="text-[11px] text-ds-supporting">
                            Weight-billed
                          </div>
                        )}
                      </td>

                      {/* Last Purchased */}
                      <td className={cn(TABLE_CELL, "whitespace-nowrap")}>
                        {item.lastPurchasedAt ? (
                          <div
                            className={cn(
                              "tabular-nums",
                              item.isDormant && "text-ds-supporting"
                            )}
                          >
                            <div className="text-ds-detail">
                              {formatShortDate(item.lastPurchasedAt)}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-ds-feedback text-ds-supporting">
                              <span>
                                {formatRelativeDays(
                                  item.lastPurchasedAt,
                                  appNow
                                )}
                              </span>
                              {item.isDormant && (
                                <span className="rounded-ds-check border border-ds-divider bg-ds-secondary px-1.5 py-0 text-[11px] text-ds-supporting">
                                  Dormant
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-ds-detail text-ds-control">
                            Never
                          </span>
                        )}
                      </td>

                      {/* Linked Recipes */}
                      <td className={cn(TABLE_CELL, "min-w-[150px]")}>
                        {item.ingredientNames.length > 0 ? (
                          <div>
                            <div className="text-ds-detail text-ds-ink truncate max-w-[190px]">
                              {item.ingredientNames.join(", ")}
                            </div>
                            <div className="text-ds-feedback text-ds-supporting tabular-nums">
                              {item.activeRecipeCount === 0
                                ? "0 active recipes"
                                : `${item.activeRecipeCount} active ${
                                    item.activeRecipeCount === 1
                                      ? "recipe"
                                      : "recipes"
                                  }`}
                            </div>
                          </div>
                        ) : (
                          <span className="text-ds-detail text-ds-control">
                            Unlinked
                          </span>
                        )}
                      </td>

                      {/* Live Flags */}
                      <td className={cn(TABLE_CELL, "min-w-[160px]")}>
                        {item.flags.length === 0 ? (
                          <span className="text-ds-feedback text-ds-control">
                            —
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {item.flags.map((flag) => {
                              const meta = FLAG_META[flag.reason];
                              const chipClass =
                                meta.tone === "destructive"
                                  ? CHIP_DESTRUCTIVE
                                  : meta.tone === "warning"
                                    ? CHIP_WARNING
                                    : CHIP;
                              return (
                                <span key={flag.reason} className={chipClass}>
                                  {meta.label}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ds-divider bg-ds-canvas px-4 py-3 text-ds-detail text-ds-supporting">
          <span className="tabular-nums">
            Showing{" "}
            <span className="font-medium text-ds-ink">
              {startIndex}–{endIndex}
            </span>{" "}
            of{" "}
            <span className="font-medium text-ds-ink">
              {formatNumber(pagination.totalCount)}
            </span>
          </span>

          <div className="flex items-center gap-2">
            <span className="text-ds-feedback tabular-nums">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => navigateWithParams({ page: pagination.page - 1 })}
              className={cn(BUTTON_SECONDARY, "h-8 px-2.5")}
            >
              <CaretLeft className="h-3.5 w-3.5" weight="bold" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => navigateWithParams({ page: pagination.page + 1 })}
              className={cn(BUTTON_SECONDARY, "h-8 px-2.5")}
            >
              <span>Next</span>
              <CaretRight className="h-3.5 w-3.5" weight="bold" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
