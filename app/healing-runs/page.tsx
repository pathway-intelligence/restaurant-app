import type { SQLInputValue } from "node:sqlite";
import { getAppContext } from "@/lib/current-context";
import { getDb } from "@/lib/db";
import { safeJsonParse } from "@/lib/format";
import type {
  HpActionOutcome,
  HpRiskTier,
  HpRunActionRow,
  HpRunLane,
  HpRunRow,
  HpRunStatus,
} from "@/lib/types";
import {
  RunsClient,
  type HealthSnapshotSummary,
  type RunActionItem,
  type RunHistoryItem,
} from "./runs-client";

export const dynamic = "force-dynamic";

interface HealingRunsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

interface RawActionWithLocation extends HpRunActionRow {
  location_name: string | null;
  location_code: string | null;
}

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

function asRecord(val: unknown): Record<string, unknown> {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function readNumber(
  obj: Record<string, unknown>,
  keys: string[]
): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

function parseHealthSnapshot(rawJson: string): HealthSnapshotSummary {
  const obj = asRecord(safeJsonParse<unknown>(rawJson, {}));
  const score = readNumber(obj, [
    "health_score",
    "healthScore",
    "score",
    "health_pct",
    "healthPct",
  ]);
  let flagCount = readNumber(obj, [
    "total_flags",
    "totalRawFlags",
    "raw_flags",
    "open_flags",
    "flag_count",
    "flags",
  ]);
  if (flagCount === null) {
    let sum = 0;
    let found = false;
    for (const [k, v] of Object.entries(obj)) {
      if (
        (k.endsWith("_flags") || k.endsWith("Flags")) &&
        typeof v === "number" &&
        Number.isFinite(v)
      ) {
        sum += v;
        found = true;
      }
    }
    if (found) flagCount = sum;
  }
  const openAsks = readNumber(obj, ["open_asks", "openAsks", "asks"]);
  return { score, flagCount, openAsks };
}

function parseSummaryNote(rawJson: string): string | null {
  const obj = asRecord(safeJsonParse<unknown>(rawJson, {}));
  for (const key of ["note", "summary", "headline", "message", "description"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function computeDurationSeconds(
  startedAt: string,
  finishedAt: string | null
): number | null {
  if (!finishedAt) return null;
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(finishedAt);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return null;
  }
  return Math.round((endMs - startMs) / 1000);
}

export default async function HealingRunsPage({
  searchParams,
}: HealingRunsPageProps) {
  const sp = await searchParams;
  const { persona, business, scopedLocationIds, appNow } =
    await getAppContext();
  const db = getDb();

  const runRows = db
    .prepare(
      `SELECT *
       FROM hp_runs
       WHERE business_id = ?
       ORDER BY started_at DESC, id DESC
       LIMIT 30`
    )
    .all(business.id) as unknown as HpRunRow[];

  const runIds = runRows.map((r) => r.id);
  const actionsByRun = new Map<number, RunActionItem[]>();
  const asksRaisedByRun = new Map<number, number>();

  if (runIds.length > 0) {
    const runPlaceholders = runIds.map(() => "?").join(", ");
    const actionParams: SQLInputValue[] = [business.id, ...runIds];
    let actionSql = `
      SELECT
        a.*,
        l.name AS location_name,
        l.code AS location_code
      FROM hp_run_actions a
      LEFT JOIN locations l ON l.id = a.location_id
      WHERE a.business_id = ?
        AND a.run_id IN (${runPlaceholders})
    `;

    if (scopedLocationIds !== null) {
      const locPlaceholders = scopedLocationIds.map(() => "?").join(", ");
      actionSql += ` AND (a.location_id IS NULL OR a.location_id IN (${locPlaceholders}))`;
      actionParams.push(...scopedLocationIds);
    }

    if (!persona.isPathwayOps) {
      actionSql += ` AND a.outcome != 'escalated_pathway'`;
    }

    actionSql += `
      ORDER BY
        CASE a.outcome
          WHEN 'escalated_pathway' THEN 0
          WHEN 'blocked_red' THEN 1
          WHEN 'assumed' THEN 2
          WHEN 'disputed' THEN 2
          WHEN 'applied' THEN 3
          ELSE 4
        END ASC,
        a.created_at DESC,
        a.id ASC
    `;

    const rawActions = db
      .prepare(actionSql)
      .all(...actionParams) as unknown as RawActionWithLocation[];

    for (const row of rawActions) {
      const item: RunActionItem = {
        id: row.id,
        runId: row.run_id,
        locationId: row.location_id,
        locationName: row.location_name,
        locationCode: row.location_code,
        targetType: row.target_type,
        targetId: row.target_id,
        actionKind: row.action_kind,
        riskTier: row.risk_tier as HpRiskTier,
        outcome: row.outcome as HpActionOutcome,
        headline: row.headline,
        reasoning: row.reasoning,
        before: asRecord(safeJsonParse<unknown>(row.before_json, {})),
        after: asRecord(safeJsonParse<unknown>(row.after_json, {})),
        evidence: asRecord(safeJsonParse<unknown>(row.evidence_json, {})),
        disputedAt: row.disputed_at,
        disputeNote: row.dispute_note,
        createdAt: row.created_at,
      };
      const existing = actionsByRun.get(row.run_id);
      if (existing) existing.push(item);
      else actionsByRun.set(row.run_id, [item]);
    }

    // Count asks raised per run (scoped to location when Store GM)
    const askRows = db
      .prepare(
        `SELECT raised_by_run_id, location_ids_json
         FROM hp_asks
         WHERE business_id = ?
           AND raised_by_run_id IN (${runPlaceholders})`
      )
      .all(business.id, ...runIds) as unknown as Array<{
      raised_by_run_id: number;
      location_ids_json: string;
    }>;

    const allowedLocs =
      scopedLocationIds !== null ? new Set(scopedLocationIds) : null;

    for (const ask of askRows) {
      if (allowedLocs !== null) {
        const parsed = safeJsonParse<unknown>(ask.location_ids_json, []);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const matches = parsed.some(
            (id) => typeof id === "number" && allowedLocs.has(id)
          );
          if (!matches) continue;
        }
      }
      asksRaisedByRun.set(
        ask.raised_by_run_id,
        (asksRaisedByRun.get(ask.raised_by_run_id) ?? 0) + 1
      );
    }
  }

  const runs: RunHistoryItem[] = runRows.map((run) => {
    const actions = actionsByRun.get(run.id) ?? [];
    const summaryObj = asRecord(safeJsonParse<unknown>(run.summary_json, {}));

    let greenCount = 0;
    let yellowCount = 0;
    let redCount = 0;
    let escalatedCount = 0;

    for (const action of actions) {
      if (action.outcome === "escalated_pathway") {
        escalatedCount += 1;
      } else if (action.outcome === "blocked_red" || action.riskTier === "RED") {
        redCount += 1;
      } else if (action.riskTier === "YELLOW" || action.outcome === "assumed") {
        yellowCount += 1;
      } else if (action.riskTier === "GREEN" || action.outcome === "applied") {
        greenCount += 1;
      }
    }

    const asksRaised =
      asksRaisedByRun.get(run.id) ??
      readNumber(summaryObj, ["asks_raised", "asksRaised", "customer_asks"]) ??
      0;

    return {
      id: run.id,
      engine: run.engine,
      lane: run.lane as HpRunLane,
      status: run.status as HpRunStatus,
      startedAt: run.started_at,
      finishedAt: run.finished_at,
      durationSeconds: computeDurationSeconds(run.started_at, run.finished_at),
      summaryNote: parseSummaryNote(run.summary_json),
      healthBefore: parseHealthSnapshot(run.health_before_json),
      healthAfter: parseHealthSnapshot(run.health_after_json),
      counts: {
        green: greenCount,
        yellow: yellowCount,
        red: redCount,
        escalated: escalatedCount,
        asksRaised,
      },
      actions,
    };
  });

  const requestedRunIdRaw = firstParam(sp.runId);
  const requestedRunId = Number.parseInt(requestedRunIdRaw, 10);
  const initialRunId =
    Number.isFinite(requestedRunId) && runs.some((r) => r.id === requestedRunId)
      ? requestedRunId
      : (runs[0]?.id ?? null);

  return (
    <RunsClient
      businessName={business.name}
      scopeLabel={persona.scopeLabel}
      isPathwayOps={persona.isPathwayOps}
      appNow={appNow}
      runs={runs}
      initialRunId={initialRunId}
    />
  );
}
