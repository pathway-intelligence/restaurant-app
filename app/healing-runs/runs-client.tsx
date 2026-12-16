"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  Info,
  Lightning,
  Robot,
  ShieldWarning,
  Sparkle,
  WarningOctagon,
} from "@phosphor-icons/react";
import {
  CARD,
  CHIP,
  CHIP_DESTRUCTIVE,
  CHIP_SUCCESS,
  CHIP_WARNING,
  LINK,
  PAGE_TITLE,
  QUIET_STATE,
  SECTION_TITLE,
  STAT_LABEL,
  STAT_VALUE,
  STRIP,
} from "@/components/ds/recipes";
import { cn } from "@/lib/cn";
import {
  formatCents,
  formatNumber,
  formatRelativeDays,
  formatShortDate,
} from "@/lib/format";
import type {
  HpActionOutcome,
  HpRiskTier,
  HpRunLane,
  HpRunStatus,
} from "@/lib/types";

export interface HealthSnapshotSummary {
  score: number | null;
  flagCount: number | null;
  openAsks: number | null;
}

export interface RunActionItem {
  id: number;
  runId: number;
  locationId: number | null;
  locationName: string | null;
  locationCode: string | null;
  targetType: string;
  targetId: string;
  actionKind: string;
  riskTier: HpRiskTier;
  outcome: HpActionOutcome;
  headline: string;
  reasoning: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  evidence: Record<string, unknown>;
  disputedAt: string | null;
  disputeNote: string | null;
  createdAt: string;
}

export interface RunHistoryItem {
  id: number;
  engine: string;
  lane: HpRunLane;
  status: HpRunStatus;
  startedAt: string;
  finishedAt: string | null;
  durationSeconds: number | null;
  summaryNote: string | null;
  healthBefore: HealthSnapshotSummary;
  healthAfter: HealthSnapshotSummary;
  counts: {
    green: number;
    yellow: number;
    red: number;
    escalated: number;
    asksRaised: number;
  };
  actions: RunActionItem[];
}

export interface RunsClientProps {
  businessName: string;
  scopeLabel: string;
  isPathwayOps: boolean;
  appNow: string;
  runs: RunHistoryItem[];
  initialRunId: number | null;
}

type TierFilter = "all" | "GREEN" | "YELLOW" | "RED" | "escalated";

const LANE_LABELS: Record<HpRunLane, string> = {
  nightly: "Nightly",
  watch: "Watch",
  reactive: "Reactive",
  manual: "Manual",
};

const STATUS_DOT_CLASS: Record<HpRunStatus, string> = {
  completed: "bg-ds-success",
  running: "bg-ds-warning animate-pulse",
  queued: "bg-ds-control",
  failed: "bg-ds-destructive",
  stopped: "bg-ds-control",
};

function formatTimestampUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const datePart = formatShortDate(iso);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${datePart} · ${hh}:${mm} UTC`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "In progress";
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

function humanizeKey(key: string): string {
  return key
    .replace(/_cents$/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatDiffValue(key: string, value: unknown): {
  text: string;
  isEmpty: boolean;
} {
  if (value === null || value === undefined) {
    return { text: "empty", isEmpty: true };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return { text: "empty", isEmpty: true };
    return { text: trimmed, isEmpty: false };
  }
  if (typeof value === "number") {
    if (key.endsWith("_cents")) {
      return { text: formatCents(value), isEmpty: false };
    }
    return { text: formatNumber(value), isEmpty: false };
  }
  if (typeof value === "boolean") {
    return { text: value ? "true" : "false", isEmpty: false };
  }
  return { text: JSON.stringify(value), isEmpty: false };
}

interface DiffFieldEntry {
  key: string;
  label: string;
  beforeText: string;
  beforeEmpty: boolean;
  afterText: string;
  afterEmpty: boolean;
  changed: boolean;
}

function computeFieldDiffs(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): DiffFieldEntry[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const key of Object.keys(before)) {
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  for (const key of Object.keys(after)) {
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }

  const entries: DiffFieldEntry[] = keys.map((key) => {
    const bRaw = before[key];
    const aRaw = after[key];
    const changed = JSON.stringify(bRaw ?? null) !== JSON.stringify(aRaw ?? null);
    const bFmt = formatDiffValue(key, bRaw);
    const aFmt = formatDiffValue(key, aRaw);
    return {
      key,
      label: humanizeKey(key),
      beforeText: bFmt.text,
      beforeEmpty: bFmt.isEmpty,
      afterText: aFmt.text,
      afterEmpty: aFmt.isEmpty,
      changed,
    };
  });

  const changedOnly = entries.filter((e) => e.changed);
  return changedOnly.length > 0 ? changedOnly : entries;
}

function renderHealthDelta(
  before: HealthSnapshotSummary,
  after: HealthSnapshotSummary
): { label: string; deltaText: string | null; improved: boolean } | null {
  if (before.score !== null && after.score !== null) {
    const diff = Math.round((after.score - before.score) * 10) / 10;
    return {
      label: `${formatNumber(before.score)} → ${formatNumber(after.score)}`,
      deltaText: diff === 0 ? "0" : diff > 0 ? `+${formatNumber(diff)}` : formatNumber(diff),
      improved: diff > 0,
    };
  }
  if (before.flagCount !== null && after.flagCount !== null) {
    const diff = after.flagCount - before.flagCount;
    return {
      label: `${formatNumber(before.flagCount)} → ${formatNumber(after.flagCount)} flags`,
      deltaText: diff === 0 ? "0" : diff > 0 ? `+${formatNumber(diff)}` : formatNumber(diff),
      improved: diff < 0,
    };
  }
  if (before.openAsks !== null && after.openAsks !== null) {
    const diff = after.openAsks - before.openAsks;
    return {
      label: `${formatNumber(before.openAsks)} → ${formatNumber(after.openAsks)} asks`,
      deltaText: diff === 0 ? "0" : diff > 0 ? `+${formatNumber(diff)}` : formatNumber(diff),
      improved: diff < 0,
    };
  }
  return null;
}

function getActionChip(action: RunActionItem): {
  label: string;
  className: string;
  icon: "green" | "yellow" | "red" | "ops";
} {
  if (action.outcome === "escalated_pathway") {
    return {
      label: "ESCALATED · Ops",
      className: cn(
        CHIP_DESTRUCTIVE,
        "border-ds-primary/25 bg-ds-secondary text-ds-ink"
      ),
      icon: "ops",
    };
  }
  if (action.outcome === "blocked_red" || action.riskTier === "RED") {
    return {
      label: "RED · Blocked",
      className: CHIP_DESTRUCTIVE,
      icon: "red",
    };
  }
  if (action.outcome === "disputed") {
    return {
      label: "YELLOW · Disputed",
      className: CHIP_DESTRUCTIVE,
      icon: "yellow",
    };
  }
  if (action.outcome === "undone") {
    return {
      label: `${action.riskTier} · Undone`,
      className: CHIP,
      icon: "yellow",
    };
  }
  if (action.riskTier === "YELLOW" || action.outcome === "assumed") {
    return {
      label: "YELLOW · Assumed",
      className: CHIP_WARNING,
      icon: "yellow",
    };
  }
  return {
    label: "GREEN · Applied",
    className: CHIP_SUCCESS,
    icon: "green",
  };
}

export function RunsClient({
  businessName,
  scopeLabel,
  isPathwayOps,
  appNow,
  runs,
  initialRunId,
}: RunsClientProps) {
  const [selectedRunId, setSelectedRunId] = React.useState<number | null>(
    initialRunId
  );
  const [tierFilter, setTierFilter] = React.useState<TierFilter>("all");

  React.useEffect(() => {
    setSelectedRunId(initialRunId);
    setTierFilter("all");
  }, [initialRunId]);

  const latestRun = runs[0] ?? null;
  const selectedRun =
    runs.find((r) => r.id === selectedRunId) ?? latestRun ?? null;

  const filteredActions = React.useMemo(() => {
    if (!selectedRun) return [];
    if (tierFilter === "all") return selectedRun.actions;
    return selectedRun.actions.filter((action) => {
      if (tierFilter === "escalated") {
        return action.outcome === "escalated_pathway";
      }
      if (action.outcome === "escalated_pathway") return false;
      return action.riskTier === tierFilter;
    });
  }, [selectedRun, tierFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className={PAGE_TITLE}>Healing Patty Runs</h1>
          <p className="mt-1 text-ds-body text-ds-supporting">
            Automated data-hygiene ledger for {businessName} · {scopeLabel}
          </p>
        </div>
        {isPathwayOps && (
          <span className={cn(CHIP, "border-ds-primary/25 text-ds-primary")}>
            <ShieldWarning className="h-3.5 w-3.5" weight="duotone" />
            <span>Ops view · Includes escalated actions</span>
          </span>
        )}
      </div>

      {/* Quiet 5-stat strip for latest run */}
      <div className={STRIP}>
        <div className="space-y-1 min-w-[170px]">
          <div className={STAT_LABEL}>Last run</div>
          {latestRun ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-[family-name:var(--font-heading)] text-[17px] leading-[24px] font-semibold text-ds-ink tabular-nums">
                {formatRelativeDays(latestRun.startedAt, appNow)}
              </span>
              <span className={CHIP}>
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    STATUS_DOT_CLASS[latestRun.status]
                  )}
                />
                <span>{LANE_LABELS[latestRun.lane]}</span>
              </span>
            </div>
          ) : (
            <div className={STAT_VALUE}>—</div>
          )}
          {latestRun && (
            <div className="text-ds-feedback text-ds-supporting tabular-nums">
              {formatTimestampUtc(latestRun.startedAt)}
            </div>
          )}
        </div>

        <div className="h-10 w-px bg-ds-divider hidden md:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Auto-fixed (GREEN)</div>
          <div
            className={cn(
              STAT_VALUE,
              (latestRun?.counts.green ?? 0) > 0 && "text-ds-success"
            )}
          >
            {latestRun ? formatNumber(latestRun.counts.green) : "—"}
          </div>
        </div>

        <div className="h-10 w-px bg-ds-divider hidden md:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Assumed (YELLOW)</div>
          <div
            className={cn(
              STAT_VALUE,
              (latestRun?.counts.yellow ?? 0) > 0 && "text-ds-warning"
            )}
          >
            {latestRun ? formatNumber(latestRun.counts.yellow) : "—"}
          </div>
        </div>

        <div className="h-10 w-px bg-ds-divider hidden md:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>Blocked (RED)</div>
          <div
            className={cn(
              STAT_VALUE,
              (latestRun?.counts.red ?? 0) > 0 && "text-ds-context"
            )}
          >
            {latestRun ? formatNumber(latestRun.counts.red) : "—"}
          </div>
        </div>

        <div className="h-10 w-px bg-ds-divider hidden md:block" />

        <div className="space-y-0.5">
          <div className={STAT_LABEL}>
            {isPathwayOps ? "Escalated to Ops" : "Customer Asks Raised"}
          </div>
          <div className={STAT_VALUE}>
            {latestRun
              ? formatNumber(
                  isPathwayOps
                    ? latestRun.counts.escalated
                    : latestRun.counts.asksRaised
                )
              : "—"}
          </div>
        </div>
      </div>

      {/* Empty state if no runs */}
      {runs.length === 0 ? (
        <div className={QUIET_STATE}>
          <Robot className="mb-2 h-7 w-7 text-ds-control" weight="duotone" />
          <p className="text-ds-body font-medium text-ds-ink">
            No Healing Patty runs recorded
          </p>
          <p className="mt-1 max-w-md text-ds-detail text-ds-supporting">
            {businessName} has no automated hygiene runs in the ledger yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left column: Run History Selector */}
          <aside className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className={SECTION_TITLE}>Run history</h2>
              <span className="text-ds-feedback text-ds-supporting tabular-nums">
                {runs.length} {runs.length === 1 ? "run" : "runs"}
              </span>
            </div>

            <div className="overflow-hidden rounded-ds-surface border border-ds-divider bg-ds-workspace divide-y divide-ds-divider">
              {runs.map((run) => {
                const isSelected = run.id === selectedRun?.id;
                const healthDelta = renderHealthDelta(
                  run.healthBefore,
                  run.healthAfter
                );
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => {
                      setSelectedRunId(run.id);
                      setTierFilter("all");
                    }}
                    className={cn(
                      "w-full px-4 py-3.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ds-primary/30",
                      isSelected
                        ? "bg-ds-selection/85"
                        : "bg-ds-workspace hover:bg-ds-hover/70"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            STATUS_DOT_CLASS[run.status]
                          )}
                          title={`Status: ${run.status}`}
                        />
                        <span className="font-medium text-ds-body text-ds-ink">
                          {LANE_LABELS[run.lane]}
                        </span>
                        <span className="font-mono text-[11px] text-ds-control">
                          #{run.id}
                        </span>
                      </div>
                      <span className="text-ds-feedback text-ds-supporting tabular-nums shrink-0">
                        {formatRelativeDays(run.startedAt, appNow)}
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-ds-feedback text-ds-supporting tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-ds-control" />
                        <span>{formatDuration(run.durationSeconds)}</span>
                      </span>
                      {healthDelta && (
                        <span className="inline-flex items-center gap-1">
                          <span>{healthDelta.label}</span>
                          {healthDelta.deltaText && (
                            <span
                              className={cn(
                                "font-medium",
                                healthDelta.improved
                                  ? "text-ds-success"
                                  : "text-ds-supporting"
                              )}
                            >
                              ({healthDelta.deltaText})
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                      {run.counts.green > 0 && (
                        <span className="rounded-ds-check bg-ds-good-surface px-1.5 py-0.5 font-medium text-ds-success">
                          {run.counts.green} GREEN
                        </span>
                      )}
                      {run.counts.yellow > 0 && (
                        <span className="rounded-ds-check bg-ds-warning-surface px-1.5 py-0.5 font-medium text-ds-warning">
                          {run.counts.yellow} YELLOW
                        </span>
                      )}
                      {run.counts.red > 0 && (
                        <span className="rounded-ds-check bg-ds-bad-surface px-1.5 py-0.5 font-medium text-ds-context">
                          {run.counts.red} RED
                        </span>
                      )}
                      {isPathwayOps && run.counts.escalated > 0 && (
                        <span className="rounded-ds-check border border-ds-divider bg-ds-secondary px-1.5 py-0.5 font-medium text-ds-ink">
                          {run.counts.escalated} Ops
                        </span>
                      )}
                      {run.actions.length === 0 && (
                        <span className="text-ds-control">No actions in scope</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right column: Selected Run Action Ledger */}
          <section className="lg:col-span-8 space-y-4">
            {selectedRun && (
              <>
                {/* Selected run header bar */}
                <div
                  className={cn(
                    CARD,
                    "border-t-2 border-t-ds-primary px-5 py-4 space-y-3"
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className={SECTION_TITLE}>
                          {LANE_LABELS[selectedRun.lane]} run #{selectedRun.id}
                        </h2>
                        <span className={CHIP}>
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              STATUS_DOT_CLASS[selectedRun.status]
                            )}
                          />
                          <span className="capitalize">
                            {selectedRun.status}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-ds-control">
                          engine {selectedRun.engine}
                        </span>
                      </div>
                      <p className="text-ds-feedback text-ds-supporting tabular-nums">
                        Started {formatTimestampUtc(selectedRun.startedAt)} ·
                        Duration {formatDuration(selectedRun.durationSeconds)}
                      </p>
                    </div>

                    {/* Tier filter pills */}
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          {
                            key: "all",
                            label: `All (${selectedRun.actions.length})`,
                          },
                          {
                            key: "GREEN",
                            label: `GREEN (${selectedRun.counts.green})`,
                          },
                          {
                            key: "YELLOW",
                            label: `YELLOW (${selectedRun.counts.yellow})`,
                          },
                          {
                            key: "RED",
                            label: `RED (${selectedRun.counts.red})`,
                          },
                          ...(isPathwayOps
                            ? [
                                {
                                  key: "escalated" as const,
                                  label: `Ops (${selectedRun.counts.escalated})`,
                                },
                              ]
                            : []),
                        ] as Array<{ key: TierFilter; label: string }>
                      ).map((tab) => {
                        const active = tierFilter === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setTierFilter(tab.key)}
                            className={cn(
                              "rounded-ds-control px-2.5 py-1 text-ds-feedback font-medium transition-colors cursor-pointer tabular-nums",
                              active
                                ? "bg-ds-primary text-ds-on-primary"
                                : "bg-ds-secondary text-ds-supporting hover:bg-ds-hover hover:text-ds-ink"
                            )}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedRun.summaryNote && (
                    <p className="rounded-ds-field bg-ds-canvas px-3 py-2 text-ds-detail text-ds-supporting border border-ds-divider/70">
                      {selectedRun.summaryNote}
                    </p>
                  )}
                </div>

                {/* Actions list */}
                {filteredActions.length === 0 ? (
                  <div className={QUIET_STATE}>
                    <Sparkle
                      className="mb-2 h-6 w-6 text-ds-control"
                      weight="duotone"
                    />
                    <p className="text-ds-body font-medium text-ds-ink">
                      No actions match this filter
                    </p>
                    <p className="mt-1 text-ds-detail text-ds-supporting">
                      Try selecting All tiers or another run from history.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredActions.map((action) => {
                      const chip = getActionChip(action);
                      const diffs = computeFieldDiffs(
                        action.before,
                        action.after
                      );
                      const isYellowAssumption =
                        action.riskTier === "YELLOW" ||
                        action.outcome === "assumed";
                      const isEscalated =
                        action.outcome === "escalated_pathway";

                      return (
                        <article
                          key={action.id}
                          className={cn(
                            CARD,
                            "p-4 space-y-3",
                            isEscalated && "border-l-4 border-l-ds-primary"
                          )}
                        >
                          {/* Card top meta */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={chip.className}>
                                {chip.icon === "green" && (
                                  <CheckCircle
                                    className="h-3.5 w-3.5"
                                    weight="fill"
                                  />
                                )}
                                {chip.icon === "yellow" && (
                                  <Lightning
                                    className="h-3.5 w-3.5"
                                    weight="fill"
                                  />
                                )}
                                {chip.icon === "red" && (
                                  <WarningOctagon
                                    className="h-3.5 w-3.5"
                                    weight="fill"
                                  />
                                )}
                                {chip.icon === "ops" && (
                                  <ShieldWarning
                                    className="h-3.5 w-3.5"
                                    weight="fill"
                                  />
                                )}
                                <span>{chip.label}</span>
                              </span>

                              <span className="rounded-ds-check bg-ds-secondary px-2 py-0.5 font-mono text-[11px] text-ds-supporting">
                                {action.targetType} #{action.targetId}
                              </span>

                              {action.locationName && (
                                <span className="text-ds-feedback text-ds-supporting">
                                  {action.locationName}
                                </span>
                              )}
                            </div>

                            <span className="font-mono text-[11px] text-ds-control">
                              {action.actionKind}
                            </span>
                          </div>

                          {/* Headline & Reasoning */}
                          <div className="space-y-1">
                            <h3 className="text-ds-reading font-semibold text-ds-ink">
                              {action.headline}
                            </h3>
                            <p className="text-ds-body text-ds-supporting">
                              {action.reasoning}
                            </p>
                          </div>

                          {/* Structured Before -> After field diff */}
                          {diffs.length > 0 ? (
                            <div className="overflow-hidden rounded-ds-field border border-ds-divider bg-ds-canvas">
                              <div className="border-b border-ds-divider bg-ds-secondary px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-ds-supporting">
                                Field changes (before → after)
                              </div>
                              <div className="divide-y divide-ds-divider/70">
                                {diffs.map((diff) => (
                                  <div
                                    key={diff.key}
                                    className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-[160px_1fr] sm:items-center sm:gap-3"
                                  >
                                    <span className="text-ds-feedback font-medium text-ds-supporting">
                                      {diff.label}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-2 text-ds-detail tabular-nums">
                                      <span
                                        className={cn(
                                          "font-mono text-ds-feedback",
                                          diff.beforeEmpty
                                            ? "italic text-ds-control"
                                            : "line-through text-ds-supporting"
                                        )}
                                      >
                                        {diff.beforeText}
                                      </span>
                                      <ArrowRight
                                        className="h-3.5 w-3.5 shrink-0 text-ds-control"
                                        weight="bold"
                                      />
                                      <span
                                        className={cn(
                                          "rounded-ds-check px-1.5 py-0.5 font-mono text-ds-feedback",
                                          diff.afterEmpty
                                            ? "bg-ds-secondary italic text-ds-supporting"
                                            : "bg-ds-selection font-medium text-ds-ink"
                                        )}
                                      >
                                        {diff.afterText}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-ds-field border border-dashed border-ds-divider bg-ds-canvas px-3 py-2 text-ds-feedback text-ds-supporting">
                              No record fields mutated — logged for review.
                            </div>
                          )}

                          {/* Disputed detail if already disputed */}
                          {action.disputedAt && (
                            <div className="rounded-ds-field border border-ds-context/20 bg-ds-bad-surface px-3 py-2 text-ds-feedback text-ds-context">
                              <span className="font-medium">
                                Disputed {formatShortDate(action.disputedAt)}
                              </span>
                              {action.disputeNote && (
                                <span> — {action.disputeNote}</span>
                              )}
                            </div>
                          )}

                          {/* Read-only notice on YELLOW assumptions */}
                          {isYellowAssumption && !action.disputedAt && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-ds-field border border-ds-warning/20 bg-ds-warning-surface/60 px-3 py-2 text-ds-feedback text-ds-warning">
                              <span className="inline-flex items-center gap-1.5">
                                <Info
                                  className="h-3.5 w-3.5 shrink-0"
                                  weight="fill"
                                />
                                <span>
                                  Applied under YELLOW assumption guardrails.
                                  This ledger is read-only — dispute or undo
                                  actions belong in Issues.
                                </span>
                              </span>
                              <Link
                                href="/issues"
                                className={cn(
                                  LINK,
                                  "text-ds-warning decoration-ds-warning/40 hover:text-ds-ink"
                                )}
                              >
                                Go to /issues
                              </Link>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
