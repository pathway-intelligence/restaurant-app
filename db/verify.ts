import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH =
  process.env.PATHWAY_DB_PATH ?? path.resolve(__dirname, "pathway.sqlite");

const EXPECTED_REASONS = {
  v_invoice_flags: [
    "needs_store",
    "needs_vendor",
    "needs_date",
    "not_saved",
    "doesnt_add_up",
    "lines_need_kind",
    "no_lines",
    "line_without_date",
    "copies_disagree",
    "saved_twice",
    "wrong_store",
    "missing_invoice",
    "gone_quiet",
  ],
  v_sku_flags: [
    "pack_no_size",
    "pack_unverified",
    "price_jump",
    "price_far",
    "weight_missing",
    "linked_across_codes",
  ],
  v_inventory_flags: [
    "more_than_possible",
    "counted_twice",
    "screens_disagree",
    "far_over_par",
  ],
  v_conversion_flags: ["out_of_physical_bounds", "conflicting_factor"],
} as const;

const TABLES = [
  "businesses",
  "locations",
  "categories",
  "distributors",
  "email_senders",
  "canonical_skus",
  "ingredients",
  "sku_ingredient_links",
  "unit_conversions",
  "recipes",
  "recipe_lines",
  "ingestion_jobs",
  "invoices",
  "invoice_lines",
  "card_transactions",
  "inventory_counts",
  "hp_runs",
  "hp_run_actions",
  "hp_asks",
  "vendor_location_expectations",
  "business_facts",
  "audit_events",
] as const;

const failures: string[] = [];

function check(condition: boolean, message: string): void {
  if (!condition) {
    failures.push(message);
    console.error(`  [FAIL] ${message}`);
  } else {
    console.log(`  [PASS] ${message}`);
  }
}

function padRight(s: string, len: number): string {
  return s.length >= len ? s : s + " ".repeat(len - s.length);
}

function padLeft(s: string, len: number): string {
  return s.length >= len ? s : " ".repeat(len - s.length) + s;
}

function main(): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    console.log(`\n=== Pathway Database Verification (${DB_PATH}) ===\n`);

    // 1. Business directory
    const businesses = db
      .prepare(
        "SELECT id, slug, name, ingests_purchases, is_active FROM businesses ORDER BY id ASC"
      )
      .all() as Array<{
      id: number;
      slug: string;
      name: string;
      ingests_purchases: number;
      is_active: number;
    }>;

    const bizBySlug = new Map(businesses.map((b) => [b.slug, b]));
    const verde = bizBySlug.get("verde-provisions");
    const luna = bizBySlug.get("luna-bakery");
    const harborline = bizBySlug.get("harborline-hospitality");

    check(businesses.length === 3, `Exact 3 businesses present (found ${businesses.length})`);
    check(Boolean(verde && verde.is_active === 1 && verde.ingests_purchases === 1), "verde-provisions active & ingesting");
    check(Boolean(luna && luna.is_active === 1 && luna.ingests_purchases === 1), "luna-bakery active & ingesting");
    check(Boolean(harborline && harborline.is_active === 0 && harborline.ingests_purchases === 0), "harborline-hospitality churned (is_active=0, ingests_purchases=0)");

    if (!verde || !luna || !harborline) {
      throw new Error("Missing core businesses; aborting verification.");
    }

    // 2. Row counts per table & per business
    console.log("\n--- Row Counts Per Table & Per Business ---");
    console.log(
      `${padRight("Table", 30)} | ${padLeft("Total", 7)} | ${padLeft("Verde", 7)} | ${padLeft("Luna", 7)} | ${padLeft("Harbor", 7)}`
    );
    console.log("-".repeat(69));

    let grandTotal = 0;
    const verdeCounts = new Map<string, number>();
    const lunaCounts = new Map<string, number>();
    const harborCounts = new Map<string, number>();

    for (const tbl of TABLES) {
      const total = (db.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number }).c;
      grandTotal += total;

      let vCnt = 0;
      let lCnt = 0;
      let hCnt = 0;

      if (tbl === "businesses") {
        vCnt = 1;
        lCnt = 1;
        hCnt = 1;
      } else if (tbl === "invoice_lines") {
        const rows = db
          .prepare(
            "SELECT i.business_id AS bid, COUNT(*) AS c FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id GROUP BY i.business_id"
          )
          .all() as Array<{ bid: number; c: number }>;
        for (const r of rows) {
          if (r.bid === verde.id) vCnt = r.c;
          else if (r.bid === luna.id) lCnt = r.c;
          else if (r.bid === harborline.id) hCnt = r.c;
        }
      } else if (tbl === "recipe_lines") {
        const rows = db
          .prepare(
            "SELECT r.business_id AS bid, COUNT(*) AS c FROM recipe_lines rl JOIN recipes r ON r.id = rl.recipe_id GROUP BY r.business_id"
          )
          .all() as Array<{ bid: number; c: number }>;
        for (const r of rows) {
          if (r.bid === verde.id) vCnt = r.c;
          else if (r.bid === luna.id) lCnt = r.c;
          else if (r.bid === harborline.id) hCnt = r.c;
        }
      } else {
        const rows = db
          .prepare(`SELECT business_id AS bid, COUNT(*) AS c FROM ${tbl} GROUP BY business_id`)
          .all() as Array<{ bid: number; c: number }>;
        for (const r of rows) {
          if (r.bid === verde.id) vCnt = r.c;
          else if (r.bid === luna.id) lCnt = r.c;
          else if (r.bid === harborline.id) hCnt = r.c;
        }
      }

      verdeCounts.set(tbl, vCnt);
      lunaCounts.set(tbl, lCnt);
      harborCounts.set(tbl, hCnt);

      console.log(
        `${padRight(tbl, 30)} | ${padLeft(String(total), 7)} | ${padLeft(String(vCnt), 7)} | ${padLeft(String(lCnt), 7)} | ${padLeft(String(hCnt), 7)}`
      );
    }
    console.log("-".repeat(69));
    console.log(`${padRight("GRAND TOTAL ROWS", 30)} | ${padLeft(String(grandTotal), 7)}\n`);

    // 3. Scale Target Checks
    console.log("--- Scale Target Checks ---");
    check((verdeCounts.get("locations") ?? 0) === 4, `Verde has 4 locations (${verdeCounts.get("locations")})`);
    check((verdeCounts.get("distributors") ?? 0) >= 24, `Verde has >=24 distributors (${verdeCounts.get("distributors")})`);
    check((verdeCounts.get("invoices") ?? 0) >= 1200, `Verde has >=1200 invoices (${verdeCounts.get("invoices")})`);
    check((verdeCounts.get("invoice_lines") ?? 0) >= 8500, `Verde has >=8500 invoice_lines (${verdeCounts.get("invoice_lines")})`);
    check((verdeCounts.get("canonical_skus") ?? 0) >= 260, `Verde has >=260 canonical_skus (${verdeCounts.get("canonical_skus")})`);
    check((verdeCounts.get("ingredients") ?? 0) >= 70, `Verde has >=70 ingredients (${verdeCounts.get("ingredients")})`);
    check((verdeCounts.get("recipes") ?? 0) >= 20, `Verde has >=20 recipes (${verdeCounts.get("recipes")})`);
    check((verdeCounts.get("ingestion_jobs") ?? 0) >= 220, `Verde has >=220 ingestion_jobs (${verdeCounts.get("ingestion_jobs")})`);
    check((verdeCounts.get("card_transactions") ?? 0) >= 420, `Verde has >=420 card_transactions (${verdeCounts.get("card_transactions")})`);
    check((verdeCounts.get("inventory_counts") ?? 0) >= 550, `Verde has >=550 inventory_counts (${verdeCounts.get("inventory_counts")})`);
    check((verdeCounts.get("unit_conversions") ?? 0) >= 35, `Verde has >=35 unit_conversions (${verdeCounts.get("unit_conversions")})`);
    check((verdeCounts.get("hp_runs") ?? 0) >= 12, `Verde has >=12 hp_runs (${verdeCounts.get("hp_runs")})`);
    check((verdeCounts.get("hp_run_actions") ?? 0) >= 45, `Verde has >=45 hp_run_actions (${verdeCounts.get("hp_run_actions")})`);
    check((verdeCounts.get("hp_asks") ?? 0) >= 18, `Verde has >=18 hp_asks (${verdeCounts.get("hp_asks")})`);
    check((verdeCounts.get("business_facts") ?? 0) >= 15, `Verde has >=15 business_facts (${verdeCounts.get("business_facts")})`);
    check((verdeCounts.get("vendor_location_expectations") ?? 0) >= 10, `Verde has >=10 vendor_location_expectations (${verdeCounts.get("vendor_location_expectations")})`);
    check((verdeCounts.get("audit_events") ?? 0) >= 120, `Verde has >=120 audit_events (${verdeCounts.get("audit_events")})`);

    check((lunaCounts.get("invoices") ?? 0) >= 280, `Luna has >=280 invoices (${lunaCounts.get("invoices")})`);
    check((lunaCounts.get("invoice_lines") ?? 0) >= 1800, `Luna has >=1800 invoice_lines (${lunaCounts.get("invoice_lines")})`);
    check((lunaCounts.get("canonical_skus") ?? 0) >= 90, `Luna has >=90 canonical_skus (${lunaCounts.get("canonical_skus")})`);
    check((lunaCounts.get("ingestion_jobs") ?? 0) >= 45, `Luna has >=45 ingestion_jobs (${lunaCounts.get("ingestion_jobs")})`);
    check((lunaCounts.get("card_transactions") ?? 0) >= 80, `Luna has >=80 card_transactions (${lunaCounts.get("card_transactions")})`);
    check((lunaCounts.get("inventory_counts") ?? 0) >= 120, `Luna has >=120 inventory_counts (${lunaCounts.get("inventory_counts")})`);

    check((harborCounts.get("invoices") ?? 0) >= 140, `Harborline has >=140 legacy invoices (${harborCounts.get("invoices")})`);
    check((harborCounts.get("invoice_lines") ?? 0) >= 800, `Harborline has >=800 legacy lines (${harborCounts.get("invoice_lines")})`);

    // 4. Live Flag View Speed + All 25 Reasons Check
    console.log("\n--- Live SQL Flag Views: Speed & All 25 Flag Reasons ---");
    const reasonTotals = new Map<string, { all: number; verde: number }>();

    for (const [viewName, expectedReasons] of Object.entries(EXPECTED_REASONS)) {
      const t0 = performance.now();
      const rows = db
        .prepare(`SELECT business_id, reason FROM ${viewName}`)
        .all() as Array<{ business_id: number; reason: string }>;
      const ms = performance.now() - t0;

      check(ms < 500, `${viewName} queried ${rows.length} rows in ${ms.toFixed(1)}ms (< 500ms)`);

      for (const r of rows) {
        const cur = reasonTotals.get(r.reason) ?? { all: 0, verde: 0 };
        cur.all += 1;
        if (r.business_id === verde.id) cur.verde += 1;
        reasonTotals.set(r.reason, cur);
      }

      for (const reason of expectedReasons) {
        const cnt = reasonTotals.get(reason)?.verde ?? 0;
        check(
          cnt > 0,
          `  Reason '${reason}' fires on Verde (${cnt} Verde, ${reasonTotals.get(reason)?.all ?? 0} total)`
        );
      }
    }

    const harborFlagsCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ?")
        .get(harborline.id) as { c: number }
    ).c;
    check(
      harborFlagsCount >= 85,
      `Harborline (churned) has >=85 stale raw invoice flags (${harborFlagsCount})`
    );

    // 5. All 7 Production Traps Verification on Verde Provisions
    console.log("\n--- All 7 Production Traps Verification (Verde Provisions) ---");

    // Trap 1: Solstice Superfoods
    const solstice = db
      .prepare("SELECT id FROM distributors WHERE business_id = ? AND name = 'Solstice Superfoods'")
      .get(verde.id) as { id: number };
    const solsticeSender = db
      .prepare("SELECT is_invoice_sender, disabled_at FROM email_senders WHERE business_id = ? AND from_address = 'sales@solsticesuperfoods.com'")
      .get(verde.id) as { is_invoice_sender: number; disabled_at: string | null } | undefined;
    const solsticeRamp = db
      .prepare("SELECT COUNT(*) AS c, SUM(amount_cents) AS s FROM card_transactions WHERE business_id = ? AND distributor_id = ? AND matched_invoice_id IS NULL AND status = 'posted'")
      .get(verde.id, solstice.id) as { c: number; s: number };
    const solsticeHtml = db
      .prepare("SELECT COUNT(*) AS c FROM ingestion_jobs WHERE business_id = ? AND distributor_id = ? AND status = 'needs_review' AND read_total_cents IS NULL")
      .get(verde.id, solstice.id) as { c: number };
    const solsticeQuiet = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND distributor_id = ? AND reason = 'gone_quiet'")
      .get(verde.id, solstice.id) as { c: number };
    const solsticeMtp = db
      .prepare("SELECT COUNT(*) AS c FROM v_inventory_flags WHERE business_id = ? AND distributor_id = ? AND reason = 'more_than_possible'")
      .get(verde.id, solstice.id) as { c: number };
    const solsticeBlockedChildren = db
      .prepare("SELECT COUNT(*) AS c FROM hp_asks WHERE business_id = ? AND blocked_by_ask_id IS NOT NULL")
      .get(verde.id) as { c: number };

    check(solsticeSender?.is_invoice_sender === 0, "Trap 1: Solstice email sender disabled");
    check(solsticeRamp.c === 14 && solsticeRamp.s === 784000, `Trap 1: Solstice 14 unmatched Ramp txns totaling $7,840 (${solsticeRamp.c} txns, $${(solsticeRamp.s / 100).toFixed(2)})`);
    check(solsticeHtml.c === 16, `Trap 1: Solstice 16 HTML needs_review jobs with NULL total (${solsticeHtml.c})`);
    check(solsticeQuiet.c === 1, `Trap 1: Solstice triggers gone_quiet alongside missing_invoice (${solsticeQuiet.c})`);
    check(solsticeMtp.c >= 16, `Trap 1: Solstice triggers >=16 more_than_possible counts (${solsticeMtp.c})`);
    check(solsticeBlockedChildren.c >= 2, `Trap 1: Solstice parent ask blocks >=2 child asks (${solsticeBlockedChildren.c})`);

    // Trap 2: Amazon Business 42-row bomb
    const amazon = db
      .prepare("SELECT id FROM distributors WHERE business_id = ? AND name = 'Amazon Business'")
      .get(verde.id) as { id: number };
    const amzJobs = db
      .prepare("SELECT COUNT(*) AS c FROM ingestion_jobs WHERE business_id = ? AND distributor_id = ? AND status = 'needs_review' AND status_reason = 'unresolved_restaurant'")
      .get(verde.id, amazon.id) as { c: number };
    const amzCanceled = db
      .prepare("SELECT COUNT(*) AS c FROM card_transactions WHERE business_id = ? AND distributor_id = ? AND status = 'canceled'")
      .get(verde.id, amazon.id) as { c: number };
    const amzRefunded = db
      .prepare("SELECT COUNT(*) AS c FROM card_transactions WHERE business_id = ? AND distributor_id = ? AND status = 'refunded'")
      .get(verde.id, amazon.id) as { c: number };
    const amzConflicts = db
      .prepare(`
        SELECT COUNT(*) AS c
        FROM card_transactions ct
        JOIN locations l ON l.id = ct.cardholder_location_id
        WHERE ct.business_id = ? AND ct.distributor_id = ? AND ct.status = 'posted'
          AND ct.memo_location_hint IS NOT NULL AND LOWER(ct.memo_location_hint) != LOWER(l.name)
      `)
      .get(verde.id, amazon.id) as { c: number };

    check(amzJobs.c === 42, `Trap 2: Amazon Business 42 unresolved_restaurant jobs (${amzJobs.c})`);
    check(amzCanceled.c === 4 && amzRefunded.c === 4 && amzConflicts.c === 4, `Trap 2: Amazon landmines (4 canceled=${amzCanceled.c}, 4 refunded=${amzRefunded.c}, 4 memo conflicts=${amzConflicts.c})`);

    // Trap 3: Pressed Juicery HQ misattribution + Shared address
    const pressed = db
      .prepare("SELECT id FROM distributors WHERE business_id = ? AND name = 'Pressed Juicery'")
      .get(verde.id) as { id: number };
    const pressedWrong = db
      .prepare("SELECT COUNT(*) AS c, SUM(dollars_cents) AS s FROM v_invoice_flags WHERE business_id = ? AND distributor_id = ? AND reason = 'wrong_store'")
      .get(verde.id, pressed.id) as { c: number; s: number };
    const totalWrong = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'wrong_store'")
      .get(verde.id) as { c: number };

    check(pressedWrong.c === 8 && pressedWrong.s >= 2418000, `Trap 3: Pressed Juicery 8 wrong_store bills >= $24,180 (${pressedWrong.c} bills, $${(pressedWrong.s / 100).toFixed(2)})`);
    check(totalWrong.c >= 12, `Trap 3: >=12 wrong_store flags incl. 4 shared-address alias-precedence bills (${totalWrong.c})`);

    // Trap 4: Duplicates, revisions, credit memos & undated
    const lauraSkipped = db
      .prepare("SELECT COUNT(*) AS c FROM ingestion_jobs WHERE business_id = ? AND status = 'skipped' AND status_reason = 'duplicate_invoice_number' AND read_invoice_number = 'Verde (505)'")
      .get(verde.id) as { c: number };
    const copiesReal = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'copies_disagree' AND json_extract(details_json, '$.is_late_fee_notice') = 0")
      .get(verde.id) as { c: number };
    const copiesLateFee = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'copies_disagree' AND json_extract(details_json, '$.is_late_fee_notice') = 1")
      .get(verde.id) as { c: number };
    const ecoOilDup = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'saved_twice' AND json_extract(details_json, '$.uses_date_as_invoice_num') = 1")
      .get(verde.id) as { c: number };
    const undated = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'line_without_date'")
      .get(verde.id) as { c: number };
    const cmCount = db
      .prepare("SELECT COUNT(*) AS c FROM invoices WHERE business_id = ? AND is_credit_memo = 1 AND references_invoice_number = '8821'")
      .get(verde.id) as { c: number };

    check(lauraSkipped.c === 10, `Trap 4: Laura Bakery 10 skipped 'Verde (505)' jobs (${lauraSkipped.c})`);
    check(copiesReal.c >= 1 && copiesLateFee.c === 3, `Trap 4: Sysco copies_disagree (${copiesReal.c} real, ${copiesLateFee.c} late-fee noise)`);
    check(ecoOilDup.c === 4, `Trap 4: EcoOil 4 uses_date_as_invoice_num saved_twice traps (${ecoOilDup.c})`);
    check(undated.c === 6, `Trap 4: 6 line_without_date invoices (${undated.c})`);
    check(cmCount.c === 1, `Trap 4: Piazza Produce CM-8821 referencing 8821 (${cmCount.c})`);

    // Trap 5: Math errors, 2% card fee, equal-amount $516, no_lines, lines_need_kind
    const mathCount = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'doesnt_add_up'")
      .get(verde.id) as { c: number };
    const tierraEq = db
      .prepare("SELECT COUNT(*) AS c FROM card_transactions ct JOIN distributors d ON d.id = ct.distributor_id WHERE ct.business_id = ? AND d.name = 'Tierra Farm' AND ct.amount_cents = 51600 AND ct.matched_invoice_id IS NULL")
      .get(verde.id) as { c: number };
    const impFee = db
      .prepare("SELECT COUNT(*) AS c FROM card_transactions ct JOIN distributors d ON d.id = ct.distributor_id WHERE ct.business_id = ? AND d.name = 'Imperial Dade' AND ct.matched_invoice_id IS NULL")
      .get(verde.id) as { c: number };
    const noLines = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'no_lines'")
      .get(verde.id) as { c: number };
    const unsortedLines = db
      .prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE business_id = ? AND reason = 'lines_need_kind'")
      .get(verde.id) as { c: number };

    check(mathCount.c >= 7, `Trap 5: >=7 doesnt_add_up bills incl. #3271, #3287, #SOL-9914 (${mathCount.c})`);
    check(impFee.c === 5, `Trap 5: Imperial Dade 5x 2% card-fee unmatched Ramp txns (${impFee.c})`);
    check(tierraEq.c === 5, `Trap 5: Tierra Farm 5x $516.00 equal-amount unmatched Ramp txns (${tierraEq.c})`);
    check(noLines.c === 4, `Trap 5: 4 no_lines invoices (${noLines.c})`);
    check(unsortedLines.c >= 12, `Trap 5: >=12 lines_need_kind invoices (${unsortedLines.c})`);

    // Trap 6: Already-saved held jobs, inactive WhatChefsWant, dormant SKUs, 45d DLQ, store_matrix
    const alreadySavedHeld = db
      .prepare(`
        SELECT COUNT(*) AS c
        FROM ingestion_jobs j
        JOIN invoices i
          ON i.business_id = j.business_id
         AND i.distributor_id = j.distributor_id
         AND i.invoice_number = j.read_invoice_number
        WHERE j.business_id = ? AND j.status = 'needs_review' AND j.status_reason = 'needs_store'
      `)
      .get(verde.id) as { c: number };
    const wcwHeld = db
      .prepare("SELECT COUNT(*) AS c, SUM(read_total_cents) AS s FROM ingestion_jobs j JOIN distributors d ON d.id = j.distributor_id WHERE j.business_id = ? AND d.name = 'WhatChefsWant' AND d.is_active = 0 AND j.status = 'needs_review'")
      .get(verde.id) as { c: number; s: number };
    const dormantSkus = db
      .prepare("SELECT COUNT(*) AS c FROM v_sku_flags f JOIN canonical_skus s ON s.id = f.canonical_sku_id WHERE f.business_id = ? AND f.reason = 'pack_no_size' AND s.last_purchased_at = '2026-06-12'")
      .get(verde.id) as { c: number };
    const dlqOld = db
      .prepare("SELECT COUNT(*) AS c FROM ingestion_jobs WHERE business_id = ? AND status IN ('dlq','failed') AND attachment_type IN ('application/zip','image/heic')")
      .get(verde.id) as { c: number };
    const matrixAsks = db
      .prepare("SELECT COUNT(*) AS c FROM hp_asks WHERE business_id = ? AND ui_primitive = 'store_matrix'")
      .get(verde.id) as { c: number };

    check(alreadySavedHeld.c === 6, `Trap 6: 6 already-saved needs_store held jobs (${alreadySavedHeld.c})`);
    check(wcwHeld.c === 4 && wcwHeld.s >= 293300, `Trap 6: Inactive WhatChefsWant 4 held jobs >= $2,933 (${wcwHeld.c} jobs, $${(wcwHeld.s / 100).toFixed(2)})`);
    check(dormantSkus.c === 12, `Trap 6: 3 dormant $0/90d non-food SKUs across 4 stores = 12 pack_no_size flags (${dormantSkus.c})`);
    check(dlqOld.c === 2, `Trap 6: 45d-old DLQ .zip + .heic crash jobs (${dlqOld.c})`);
    check(matrixAsks.c >= 2, `Trap 6: >=2 store_matrix asks (Imperial Dade + Greenleaf Farms) (${matrixAsks.c})`);

    // Trap 7: Overnight Nightly Run, 60d Human-Edit Guard, Orphaned Open Asks
    const latestRun = db
      .prepare("SELECT id, finished_at FROM hp_runs WHERE business_id = ? ORDER BY started_at DESC LIMIT 1")
      .get(verde.id) as { id: number; finished_at: string };
    const runOutcomes = db
      .prepare("SELECT outcome, COUNT(*) AS c FROM hp_run_actions WHERE run_id = ? GROUP BY outcome")
      .all(latestRun.id) as Array<{ outcome: string; c: number }>;
    const outcomeMap = new Map(runOutcomes.map((r) => [r.outcome, r.c]));
    const lazarEdit = db
      .prepare("SELECT COUNT(*) AS c FROM audit_events WHERE business_id = ? AND actor_type = 'person' AND actor_label = 'Lazar'")
      .get(verde.id) as { c: number };
    const orphanedAsks = db
      .prepare("SELECT id, subject_ref FROM hp_asks WHERE business_id = ? AND status = 'open' AND json_extract(context_json, '$.orphaned_test_trap') = 1")
      .all(verde.id) as Array<{ id: number; subject_ref: string }>;

    let trulyOrphaned = 0;
    for (const oa of orphanedAsks) {
      if (oa.subject_ref.startsWith("canonical_sku:")) {
        const skuId = Number(oa.subject_ref.split(":")[1]);
        const live = (db.prepare("SELECT COUNT(*) AS c FROM v_sku_flags WHERE canonical_sku_id = ?").get(skuId) as { c: number }).c;
        if (live === 0) trulyOrphaned += 1;
      } else if (oa.subject_ref.startsWith("invoice:")) {
        const invId = Number(oa.subject_ref.split(":")[1]);
        const live = (db.prepare("SELECT COUNT(*) AS c FROM v_invoice_flags WHERE invoice_id = ?").get(invId) as { c: number }).c;
        if (live === 0) trulyOrphaned += 1;
      }
    }

    const snoozedAsks = (db.prepare("SELECT COUNT(*) AS c FROM hp_asks WHERE business_id = ? AND status = 'open' AND snoozed_until IS NOT NULL").get(verde.id) as { c: number }).c;
    const closedAsks = (db.prepare("SELECT COUNT(*) AS c FROM hp_asks WHERE business_id = ? AND status = 'closed'").get(verde.id) as { c: number }).c;

    check(latestRun.finished_at === "2026-12-16T07:34:00Z", `Trap 7: Latest Nightly Run finished at 2026-12-16T07:34:00Z (${latestRun.finished_at})`);
    check(
      outcomeMap.get("applied") === 3 &&
        outcomeMap.get("assumed") === 1 &&
        outcomeMap.get("blocked_red") === 1 &&
        outcomeMap.get("escalated_pathway") === 1,
      `Trap 7: Nightly Run actions exact mix (applied=${outcomeMap.get("applied")}, assumed=${outcomeMap.get("assumed")}, blocked_red=${outcomeMap.get("blocked_red")}, escalated=${outcomeMap.get("escalated_pathway")})`
    );
    check(lazarEdit.c >= 1, `Trap 7: Lazar human edit recorded in audit_events (${lazarEdit.c})`);
    check(trulyOrphaned === 2, `Trap 7: 2 orphaned open asks with ZERO live underlying flags (${trulyOrphaned})`);
    check(snoozedAsks >= 1 && closedAsks >= 3, `Trap 7: >=1 snoozed ask (${snoozedAsks}) and >=3 closed asks (${closedAsks})`);

    console.log("");
    if (failures.length > 0) {
      console.error(`VERIFICATION FAILED (${failures.length} failures):`);
      for (const f of failures) {
        console.error(`  - ${f}`);
      }
      process.exitCode = 1;
    } else {
      console.log("ALL VERIFICATION CHECKS PASSED!");
    }
  } finally {
    db.close();
  }
}

main();
