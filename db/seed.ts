import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================================
// Deterministic PRNG & Date Helpers (anchored to app_clock 2026-12-16T15:00:00Z)
// ============================================================================

const ANCHOR_MS = Date.parse("2026-12-16T15:00:00Z");
const DAY_MS = 86_400_000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rng {
  private readonly nextFn: () => number;
  constructor(seed: number) {
    this.nextFn = mulberry32(seed);
  }
  next(): number {
    return this.nextFn();
  }
  int(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  float(min: number, max: number, decimals = 2): number {
    const val = min + this.next() * (max - min);
    const pow = 10 ** decimals;
    return Math.round(val * pow) / pow;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)]!;
  }
  chance(prob: number): boolean {
    return this.next() < prob;
  }
  shuffle<T>(arr: readonly T[]): T[] {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i]!;
      out[i] = out[j]!;
      out[j] = tmp;
    }
    return out;
  }
}

function isoDate(daysAgo: number): string {
  const d = new Date(ANCHOR_MS - daysAgo * DAY_MS);
  return d.toISOString().slice(0, 10);
}

function isoTs(daysAgo: number, hour = 14, min = 0, sec = 0): string {
  const datePart = isoDate(daysAgo);
  const hh = String(hour).padStart(2, "0");
  const mm = String(min).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return `${datePart}T${hh}:${mm}:${ss}Z`;
}

// ============================================================================
// Prepared Statement Kit
// ============================================================================

interface SeedKit {
  insertBusiness: (
    slug: string,
    name: string,
    ingestsPurchases: number,
    isActive: number,
    createdAt: string
  ) => number;
  insertLocation: (
    businessId: number,
    name: string,
    code: string,
    address: string,
    aliases: string[],
    isCommissary?: number,
    active?: number
  ) => number;
  insertCategory: (businessId: number, name: string, isCogs: number) => number;
  insertDistributor: (args: {
    businessId: number;
    name: string;
    normalizedNames?: string[];
    isActive?: number;
    inactiveReason?: string | null;
    isCogs?: number;
    monthlyRunRateCents: number;
    expectedCadenceDays?: number;
    usesDateAsInvoiceNum?: number;
    cardFeeBps?: number;
    paymentMethod?: string;
  }) => number;
  insertEmailSender: (args: {
    businessId: number;
    distributorId: number | null;
    fromAddress: string;
    isInvoiceSender?: number;
    disabledReason?: string | null;
    disabledAt?: string | null;
  }) => number;
  insertCanonicalSku: (args: {
    businessId: number;
    locationId: number;
    distributorId: number;
    skuName: string;
    distributorSkuCode: string;
    categoryId: number | null;
    packsPerCase: number | null;
    packSize: number | null;
    packUnit: string | null;
    isWeightBilled?: number;
    isActive?: number;
    costPerCaseLatestCents: number | null;
    lastPurchasedAt: string | null;
    priceJumpedAt?: string | null;
    reviewedAt?: string | null;
    provenance?: Record<string, unknown>;
  }) => number;
  insertIngredient: (
    businessId: number,
    name: string,
    baseUnit: string,
    category: string
  ) => number;
  insertSkuIngredientLink: (
    businessId: number,
    canonicalSkuId: number,
    ingredientId: number,
    isPreferred?: number
  ) => number;
  insertUnitConversion: (args: {
    businessId: number;
    ownerType: "sku" | "ingredient" | "dish";
    ownerId: number;
    fromUnit: string;
    toUnit: string;
    conversionFactor: number;
    source?: string;
    notes?: string | null;
  }) => number;
  insertRecipe: (
    businessId: number,
    name: string,
    menuPriceCents: number,
    monthlyUnitsSold: number,
    status?: "active" | "draft"
  ) => number;
  insertRecipeLine: (
    recipeId: number,
    ingredientId: number,
    qty: number,
    unit: string
  ) => number;
  insertJob: (args: {
    businessId: number;
    locationId?: number | null;
    distributorId?: number | null;
    senderId?: number | null;
    status:
      | "queued"
      | "processing"
      | "completed"
      | "needs_review"
      | "failed"
      | "skipped"
      | "dlq"
      | "dismissed";
    statusReason?: string | null;
    statusDetail?: string | null;
    source?: string;
    emailSubject?: string | null;
    rawBodyExcerpt?: string | null;
    attachmentName?: string | null;
    attachmentType?: string | null;
    sellerName?: string | null;
    readInvoiceNumber?: string | null;
    readInvoiceDate?: string | null;
    readTotalCents?: number | null;
    copyOfInvoiceId?: number | null;
    copyDisagreementResolvedAt?: string | null;
    isLateFeeNotice?: number;
    metadata?: Record<string, unknown>;
    createdAt: string;
    finishedAt?: string | null;
  }) => number;
  insertInvoice: (args: {
    businessId: number;
    locationId: number;
    distributorId: number;
    jobId?: number | null;
    invoiceNumber: string | null;
    invoiceDate: string | null;
    subtotalCents: number | null;
    taxCents?: number;
    totalCents: number | null;
    totalSource?: "stated" | "line_sum";
    deliveryAddress: string | null;
    source?: string;
    isCreditMemo?: number;
    referencesInvoiceNumber?: string | null;
    isInternal?: number;
    status?: "issued" | "delivered" | "accepted" | "adjusted" | "voided";
    createdAt: string;
  }) => number;
  insertInvoiceLine: (args: {
    invoiceId: number;
    canonicalSkuId?: number | null;
    feeType?:
      | "delivery_freight"
      | "fuel_surcharge"
      | "deposit"
      | "discount_credit"
      | "card_fee"
      | "other_fee"
      | "payment_credit"
      | null;
    description: string;
    distributorSkuCode?: string | null;
    qty: number;
    caseSize?: number | null;
    packSize?: number | null;
    packUnit?: string | null;
    shippedWeight?: number | null;
    isSplitCase?: number;
    unitPriceCents: number | null;
    totalCents: number;
    arrivedQty?: number | null;
    humanReviewDone?: number;
    decidedBy?: string;
    provenance?: Record<string, unknown>;
  }) => number;
  insertCardTxn: (args: {
    businessId: number;
    distributorId?: number | null;
    distributorNameRaw: string;
    memoLocationHint?: string | null;
    cardholderLocationId?: number | null;
    txnDate: string;
    amountCents: number;
    matchedInvoiceId?: number | null;
    status?: "posted" | "refunded" | "canceled";
    isCogsLikely?: number;
    source?: string;
  }) => number;
  insertInventoryCount: (args: {
    businessId: number;
    locationId: number;
    canonicalSkuId: number;
    countDate: string;
    countedCases: number;
    parCases?: number | null;
    source?: "count_sheet" | "order_guide";
    sessionId: string;
  }) => number;
  insertHpRun: (args: {
    businessId: number;
    engine?: string;
    lane: "watch" | "reactive" | "nightly" | "manual";
    status: "queued" | "running" | "completed" | "failed" | "stopped";
    startedAt: string;
    finishedAt?: string | null;
    summary?: Record<string, unknown>;
    healthBefore?: Record<string, unknown>;
    healthAfter?: Record<string, unknown>;
  }) => number;
  insertHpAction: (args: {
    runId: number;
    businessId: number;
    locationId?: number | null;
    targetType: string;
    targetId: string;
    actionKind: string;
    riskTier: "GREEN" | "YELLOW" | "RED";
    outcome:
      | "applied"
      | "assumed"
      | "blocked_red"
      | "escalated_pathway"
      | "undone"
      | "disputed";
    headline: string;
    reasoning: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    evidence?: Record<string, unknown>;
    disputedAt?: string | null;
    disputeNote?: string | null;
    createdAt: string;
  }) => number;
  insertHpAsk: (args: {
    businessId: number;
    locationIds: number[];
    distributorId?: number | null;
    archetype: string;
    uiPrimitive: "confirm_or_correct" | "store_matrix" | "open_chat";
    subjectRef: string;
    question: string;
    missingText?: string | null;
    breaksText?: string | null;
    context?: Record<string, unknown>;
    handoff?: Record<string, unknown>;
    impactCents: number;
    impactKind:
      | "cogs_monthly"
      | "vendor_spend_monthly"
      | "uncosted_sales_30d"
      | "count_swing"
      | "one_time_gap"
      | "unknown";
    status?: "open" | "closed";
    outcome?:
      | "fixed"
      | "confirmed"
      | "dismissed"
      | "withdrawn"
      | "escalated_pathway"
      | null;
    resolutionStage?: "ready" | "troubleshooting" | "resolved";
    snoozedUntil?: string | null;
    dismissedReason?: string | null;
    blockedByAskId?: number | null;
    version?: number;
    raisedByRunId?: number | null;
    raisedAt: string;
    closedAt?: string | null;
  }) => number;
  insertExpectation: (args: {
    businessId: number;
    locationId: number;
    distributorId: number;
    status: "still_buying" | "routed_to_store" | "different_inbox" | "stopped";
    routedLocationId?: number | null;
    note?: string | null;
    updatedAt: string;
  }) => number;
  insertFact: (args: {
    businessId: number;
    factKey: string;
    factType: string;
    payload: Record<string, unknown>;
    provenance: "corrected" | "told" | "proven" | "guess";
    createdAt: string;
  }) => number;
  insertAudit: (args: {
    businessId: number;
    actorType: "person" | "patty" | "system";
    actorLabel: string;
    action: string;
    entityType: string;
    entityId: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    runId?: number | null;
    createdAt: string;
  }) => number;
}

function createKit(db: DatabaseSync): SeedKit {
  const sBiz = db.prepare(
    `INSERT INTO businesses (slug, name, ingests_purchases, is_active, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  const sLoc = db.prepare(
    `INSERT INTO locations (business_id, name, code, address, address_aliases_json, is_commissary, active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const sCat = db.prepare(
    `INSERT INTO categories (business_id, name, is_cogs) VALUES (?, ?, ?)`
  );
  const sDist = db.prepare(
    `INSERT INTO distributors (
       business_id, name, normalized_names_json, is_active, inactive_reason,
       is_cogs, monthly_run_rate_cents, expected_cadence_days,
       uses_date_as_invoice_num, card_fee_bps, payment_method
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sSender = db.prepare(
    `INSERT INTO email_senders (
       business_id, distributor_id, from_address, is_invoice_sender, disabled_reason, disabled_at
     ) VALUES (?, ?, ?, ?, ?, ?)`
  );
  const sSku = db.prepare(
    `INSERT INTO canonical_skus (
       business_id, location_id, distributor_id, sku_name, distributor_sku_code,
       category_id, packs_per_case, pack_size, pack_unit, is_weight_billed,
       is_active, cost_per_case_latest_cents, last_purchased_at,
       price_jumped_at, reviewed_at, provenance_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sIng = db.prepare(
    `INSERT INTO ingredients (business_id, name, base_unit, category) VALUES (?, ?, ?, ?)`
  );
  const sLink = db.prepare(
    `INSERT OR IGNORE INTO sku_ingredient_links (business_id, canonical_sku_id, ingredient_id, is_preferred)
     VALUES (?, ?, ?, ?)`
  );
  const sConv = db.prepare(
    `INSERT INTO unit_conversions (
       business_id, owner_type, owner_id, from_unit, to_unit, conversion_factor, source, notes
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sRec = db.prepare(
    `INSERT INTO recipes (business_id, name, menu_price_cents, monthly_units_sold, status)
     VALUES (?, ?, ?, ?, ?)`
  );
  const sRecLine = db.prepare(
    `INSERT INTO recipe_lines (recipe_id, ingredient_id, qty, unit) VALUES (?, ?, ?, ?)`
  );
  const sJob = db.prepare(
    `INSERT INTO ingestion_jobs (
       business_id, location_id, distributor_id, sender_id, status, status_reason,
       status_detail, source, email_subject, raw_body_excerpt, attachment_name,
       attachment_type, seller_name, read_invoice_number, read_invoice_date,
       read_total_cents, copy_of_invoice_id, copy_disagreement_resolved_at,
       is_late_fee_notice, metadata_json, created_at, finished_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sInv = db.prepare(
    `INSERT INTO invoices (
       business_id, location_id, distributor_id, job_id, invoice_number, invoice_date,
       subtotal_cents, tax_cents, total_cents, total_source, delivery_address,
       source, is_credit_memo, references_invoice_number, is_internal, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sLine = db.prepare(
    `INSERT INTO invoice_lines (
       invoice_id, canonical_sku_id, fee_type, description, distributor_sku_code,
       qty, case_size, pack_size, pack_unit, shipped_weight, is_split_case,
       unit_price_cents, total_cents, arrived_qty, human_review_done, decided_by, provenance_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sCard = db.prepare(
    `INSERT INTO card_transactions (
       business_id, distributor_id, distributor_name_raw, memo_location_hint,
       cardholder_location_id, txn_date, amount_cents, matched_invoice_id,
       status, is_cogs_likely, source
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sCount = db.prepare(
    `INSERT INTO inventory_counts (
       business_id, location_id, canonical_sku_id, count_date, counted_cases,
       par_cases, source, session_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sRun = db.prepare(
    `INSERT INTO hp_runs (
       business_id, engine, lane, status, started_at, finished_at,
       summary_json, health_before_json, health_after_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sAct = db.prepare(
    `INSERT INTO hp_run_actions (
       run_id, business_id, location_id, target_type, target_id, action_kind,
       risk_tier, outcome, headline, reasoning, before_json, after_json,
       evidence_json, disputed_at, dispute_note, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sAsk = db.prepare(
    `INSERT INTO hp_asks (
       business_id, location_ids_json, distributor_id, archetype, ui_primitive,
       subject_ref, question, missing_text, breaks_text, context_json, handoff_json,
       impact_cents, impact_kind, status, outcome, resolution_stage, snoozed_until,
       dismissed_reason, blocked_by_ask_id, version, raised_by_run_id, raised_at, closed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const sExp = db.prepare(
    `INSERT INTO vendor_location_expectations (
       business_id, location_id, distributor_id, status, routed_location_id, note, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const sFact = db.prepare(
    `INSERT INTO business_facts (
       business_id, fact_key, fact_type, payload_json, provenance, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`
  );
  const sAudit = db.prepare(
    `INSERT INTO audit_events (
       business_id, actor_type, actor_label, action, entity_type, entity_id,
       before_json, after_json, run_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  return {
    insertBusiness: (slug, name, ingestsPurchases, isActive, createdAt) =>
      Number(sBiz.run(slug, name, ingestsPurchases, isActive, createdAt).lastInsertRowid),
    insertLocation: (businessId, name, code, address, aliases, isCommissary = 0, active = 1) =>
      Number(
        sLoc.run(businessId, name, code, address, JSON.stringify(aliases), isCommissary, active)
          .lastInsertRowid
      ),
    insertCategory: (businessId, name, isCogs) =>
      Number(sCat.run(businessId, name, isCogs).lastInsertRowid),
    insertDistributor: (a) =>
      Number(
        sDist.run(
          a.businessId,
          a.name,
          JSON.stringify(a.normalizedNames ?? [a.name.toLowerCase()]),
          a.isActive ?? 1,
          a.inactiveReason ?? null,
          a.isCogs ?? 1,
          a.monthlyRunRateCents,
          a.expectedCadenceDays ?? 7,
          a.usesDateAsInvoiceNum ?? 0,
          a.cardFeeBps ?? 0,
          a.paymentMethod ?? "ramp"
        ).lastInsertRowid
      ),
    insertEmailSender: (a) =>
      Number(
        sSender.run(
          a.businessId,
          a.distributorId,
          a.fromAddress,
          a.isInvoiceSender ?? 1,
          a.disabledReason ?? null,
          a.disabledAt ?? null
        ).lastInsertRowid
      ),
    insertCanonicalSku: (a) =>
      Number(
        sSku.run(
          a.businessId,
          a.locationId,
          a.distributorId,
          a.skuName,
          a.distributorSkuCode,
          a.categoryId,
          a.packsPerCase,
          a.packSize,
          a.packUnit,
          a.isWeightBilled ?? 0,
          a.isActive ?? 1,
          a.costPerCaseLatestCents,
          a.lastPurchasedAt,
          a.priceJumpedAt ?? null,
          a.reviewedAt ?? null,
          JSON.stringify(a.provenance ?? {})
        ).lastInsertRowid
      ),
    insertIngredient: (businessId, name, baseUnit, category) =>
      Number(sIng.run(businessId, name, baseUnit, category).lastInsertRowid),
    insertSkuIngredientLink: (businessId, canonicalSkuId, ingredientId, isPreferred = 1) =>
      Number(sLink.run(businessId, canonicalSkuId, ingredientId, isPreferred).lastInsertRowid),
    insertUnitConversion: (a) =>
      Number(
        sConv.run(
          a.businessId,
          a.ownerType,
          a.ownerId,
          a.fromUnit,
          a.toUnit,
          a.conversionFactor,
          a.source ?? "model",
          a.notes ?? null
        ).lastInsertRowid
      ),
    insertRecipe: (businessId, name, menuPriceCents, monthlyUnitsSold, status = "active") =>
      Number(sRec.run(businessId, name, menuPriceCents, monthlyUnitsSold, status).lastInsertRowid),
    insertRecipeLine: (recipeId, ingredientId, qty, unit) =>
      Number(sRecLine.run(recipeId, ingredientId, qty, unit).lastInsertRowid),
    insertJob: (a) =>
      Number(
        sJob.run(
          a.businessId,
          a.locationId ?? null,
          a.distributorId ?? null,
          a.senderId ?? null,
          a.status,
          a.statusReason ?? null,
          a.statusDetail ?? null,
          a.source ?? "email",
          a.emailSubject ?? null,
          a.rawBodyExcerpt ?? null,
          a.attachmentName ?? null,
          a.attachmentType ?? null,
          a.sellerName ?? null,
          a.readInvoiceNumber ?? null,
          a.readInvoiceDate ?? null,
          a.readTotalCents ?? null,
          a.copyOfInvoiceId ?? null,
          a.copyDisagreementResolvedAt ?? null,
          a.isLateFeeNotice ?? 0,
          JSON.stringify(a.metadata ?? {}),
          a.createdAt,
          a.finishedAt ?? null
        ).lastInsertRowid
      ),
    insertInvoice: (a) =>
      Number(
        sInv.run(
          a.businessId,
          a.locationId,
          a.distributorId,
          a.jobId ?? null,
          a.invoiceNumber,
          a.invoiceDate,
          a.subtotalCents,
          a.taxCents ?? 0,
          a.totalCents,
          a.totalSource ?? "stated",
          a.deliveryAddress,
          a.source ?? "email",
          a.isCreditMemo ?? 0,
          a.referencesInvoiceNumber ?? null,
          a.isInternal ?? 0,
          a.status ?? "accepted",
          a.createdAt
        ).lastInsertRowid
      ),
    insertInvoiceLine: (a) =>
      Number(
        sLine.run(
          a.invoiceId,
          a.canonicalSkuId ?? null,
          a.feeType ?? null,
          a.description,
          a.distributorSkuCode ?? null,
          a.qty,
          a.caseSize ?? null,
          a.packSize ?? null,
          a.packUnit ?? null,
          a.shippedWeight ?? null,
          a.isSplitCase ?? 0,
          a.unitPriceCents,
          a.totalCents,
          a.arrivedQty ?? a.qty,
          a.humanReviewDone ?? 0,
          a.decidedBy ?? "matcher",
          JSON.stringify(a.provenance ?? {})
        ).lastInsertRowid
      ),
    insertCardTxn: (a) =>
      Number(
        sCard.run(
          a.businessId,
          a.distributorId ?? null,
          a.distributorNameRaw,
          a.memoLocationHint ?? null,
          a.cardholderLocationId ?? null,
          a.txnDate,
          a.amountCents,
          a.matchedInvoiceId ?? null,
          a.status ?? "posted",
          a.isCogsLikely ?? 1,
          a.source ?? "ramp"
        ).lastInsertRowid
      ),
    insertInventoryCount: (a) =>
      Number(
        sCount.run(
          a.businessId,
          a.locationId,
          a.canonicalSkuId,
          a.countDate,
          a.countedCases,
          a.parCases ?? null,
          a.source ?? "count_sheet",
          a.sessionId
        ).lastInsertRowid
      ),
    insertHpRun: (a) =>
      Number(
        sRun.run(
          a.businessId,
          a.engine ?? "v3",
          a.lane,
          a.status,
          a.startedAt,
          a.finishedAt ?? null,
          JSON.stringify(a.summary ?? {}),
          JSON.stringify(a.healthBefore ?? {}),
          JSON.stringify(a.healthAfter ?? {})
        ).lastInsertRowid
      ),
    insertHpAction: (a) =>
      Number(
        sAct.run(
          a.runId,
          a.businessId,
          a.locationId ?? null,
          a.targetType,
          a.targetId,
          a.actionKind,
          a.riskTier,
          a.outcome,
          a.headline,
          a.reasoning,
          JSON.stringify(a.before ?? {}),
          JSON.stringify(a.after ?? {}),
          JSON.stringify(a.evidence ?? {}),
          a.disputedAt ?? null,
          a.disputeNote ?? null,
          a.createdAt
        ).lastInsertRowid
      ),
    insertHpAsk: (a) =>
      Number(
        sAsk.run(
          a.businessId,
          JSON.stringify(a.locationIds),
          a.distributorId ?? null,
          a.archetype,
          a.uiPrimitive,
          a.subjectRef,
          a.question,
          a.missingText ?? null,
          a.breaksText ?? null,
          JSON.stringify(a.context ?? {}),
          JSON.stringify(a.handoff ?? {}),
          a.impactCents,
          a.impactKind,
          a.status ?? "open",
          a.outcome ?? null,
          a.resolutionStage ?? "ready",
          a.snoozedUntil ?? null,
          a.dismissedReason ?? null,
          a.blockedByAskId ?? null,
          a.version ?? 1,
          a.raisedByRunId ?? null,
          a.raisedAt,
          a.closedAt ?? null
        ).lastInsertRowid
      ),
    insertExpectation: (a) =>
      Number(
        sExp.run(
          a.businessId,
          a.locationId,
          a.distributorId,
          a.status,
          a.routedLocationId ?? null,
          a.note ?? null,
          a.updatedAt
        ).lastInsertRowid
      ),
    insertFact: (a) =>
      Number(
        sFact.run(
          a.businessId,
          a.factKey,
          a.factType,
          JSON.stringify(a.payload),
          a.provenance,
          a.createdAt
        ).lastInsertRowid
      ),
    insertAudit: (a) =>
      Number(
        sAudit.run(
          a.businessId,
          a.actorType,
          a.actorLabel,
          a.action,
          a.entityType,
          a.entityId,
          JSON.stringify(a.before ?? {}),
          JSON.stringify(a.after ?? {}),
          a.runId ?? null,
          a.createdAt
        ).lastInsertRowid
      ),
  };
}

// ============================================================================
// Catalog Templates for Realistic Culinary Data
// ============================================================================

interface SkuTemplate {
  distKey: string;
  codePrefix: string;
  name: string;
  cat: string;
  ingredientName: string;
  packsPerCase: number;
  packSize: number;
  packUnit: string;
  priceCents: number;
  isWeightBilled?: boolean;
  shippedWeight?: number;
}

const VERDE_SKU_TEMPLATES: SkuTemplate[] = [
  // Sysco (12)
  { distKey: "sysco", codePrefix: "SYS-44210", name: "Chicken Breast Boneless Skinless", cat: "Proteins", ingredientName: "Chicken Breast", packsPerCase: 4, packSize: 10, packUnit: "lb", priceCents: 13800, isWeightBilled: true, shippedWeight: 40 },
  { distKey: "sysco", codePrefix: "SYS-44215", name: "Smoked Turkey Breast Sliced", cat: "Proteins", ingredientName: "Smoked Turkey Breast", packsPerCase: 6, packSize: 2, packUnit: "lb", priceCents: 8940, isWeightBilled: true, shippedWeight: 12 },
  { distKey: "sysco", codePrefix: "SYS-44228", name: "Applewood Bacon Slab 14/18", cat: "Proteins", ingredientName: "Applewood Bacon", packsPerCase: 1, packSize: 15, packUnit: "lb", priceCents: 9650, isWeightBilled: true, shippedWeight: 15 },
  { distKey: "sysco", codePrefix: "SYS-51020", name: "Extra Virgin Olive Oil 1 Gal", cat: "Pantry & Superfoods", ingredientName: "Extra Virgin Olive Oil", packsPerCase: 4, packSize: 1, packUnit: "gal", priceCents: 11200 },
  { distKey: "sysco", codePrefix: "SYS-51044", name: "Organic Quinoa Tri-Color 25lb", cat: "Pantry & Superfoods", ingredientName: "Tri-Color Quinoa", packsPerCase: 1, packSize: 25, packUnit: "lb", priceCents: 6850 },
  { distKey: "sysco", codePrefix: "SYS-51088", name: "Ground Cumin 1 x 1 lb", cat: "Pantry & Superfoods", ingredientName: "Ground Cumin", packsPerCase: 1, packSize: 1, packUnit: "lb", priceCents: 1490, isWeightBilled: true, shippedWeight: 1 },
  { distKey: "sysco", codePrefix: "SYS-51092", name: "Smoked Paprika 5 lb", cat: "Pantry & Superfoods", ingredientName: "Smoked Paprika", packsPerCase: 1, packSize: 5, packUnit: "lb", priceCents: 4650 },
  { distKey: "sysco", codePrefix: "SYS-51109", name: "Tahini Roasted Sesame Paste 6x16oz", cat: "Pantry & Superfoods", ingredientName: "Tahini Paste", packsPerCase: 6, packSize: 16, packUnit: "oz", priceCents: 4280 },
  { distKey: "sysco", codePrefix: "SYS-51140", name: "Organic Maple Syrup 5 Gal", cat: "Pantry & Superfoods", ingredientName: "Organic Maple Syrup", packsPerCase: 1, packSize: 5, packUnit: "gal", priceCents: 21500 },
  { distKey: "sysco", codePrefix: "SYS-51166", name: "Roasted Chickpeas Bulk 10lb", cat: "Pantry & Superfoods", ingredientName: "Chickpeas", packsPerCase: 1, packSize: 10, packUnit: "lb", priceCents: 3120 },
  { distKey: "sysco", codePrefix: "SYS-51201", name: "Dijon Mustard French 6x32oz", cat: "Pantry & Superfoods", ingredientName: "Dijon Mustard", packsPerCase: 6, packSize: 32, packUnit: "oz", priceCents: 3840 },
  { distKey: "sysco", codePrefix: "SYS-51234", name: "Kosher Sea Salt 12x3lb", cat: "Pantry & Superfoods", ingredientName: "Sea Salt", packsPerCase: 12, packSize: 3, packUnit: "lb", priceCents: 4460 },

  // Piazza Produce (10)
  { distKey: "piazza", codePrefix: "PZA-1010", name: "Avocado Hass 48ct", cat: "Produce", ingredientName: "Avocado Hass", packsPerCase: 48, packSize: 1, packUnit: "each", priceCents: 6480 },
  { distKey: "piazza", codePrefix: "PZA-1022", name: "Organic Baby Spinach 4lb", cat: "Produce", ingredientName: "Baby Spinach", packsPerCase: 1, packSize: 4, packUnit: "lb", priceCents: 1850 },
  { distKey: "piazza", codePrefix: "PZA-1035", name: "Organic Tuscan Kale 24ct", cat: "Produce", ingredientName: "Tuscan Kale", packsPerCase: 24, packSize: 1, packUnit: "each", priceCents: 3960 },
  { distKey: "piazza", codePrefix: "PZA-1048", name: "Medium Lime 200ct", cat: "Produce", ingredientName: "Fresh Lime", packsPerCase: 200, packSize: 1, packUnit: "each", priceCents: 3800 },
  { distKey: "piazza", codePrefix: "PZA-1055", name: "Organic Honeycrisp Apples 40lb", cat: "Produce", ingredientName: "Honeycrisp Apples", packsPerCase: 1, packSize: 40, packUnit: "lb", priceCents: 7200 },
  { distKey: "piazza", codePrefix: "PZA-1064", name: "Fresh Blueberries 12x6oz", cat: "Produce", ingredientName: "Blueberries", packsPerCase: 12, packSize: 6, packUnit: "oz", priceCents: 4440 },
  { distKey: "piazza", codePrefix: "PZA-1071", name: "Fresh Strawberries 8x1lb", cat: "Produce", ingredientName: "Strawberries", packsPerCase: 8, packSize: 1, packUnit: "lb", priceCents: 3280 },
  { distKey: "piazza", codePrefix: "PZA-1080", name: "Heirloom Cherry Tomatoes 12pt", cat: "Produce", ingredientName: "Cherry Tomatoes", packsPerCase: 12, packSize: 1, packUnit: "pt", priceCents: 3650 },
  { distKey: "piazza", codePrefix: "PZA-1089", name: "Romaine Hearts 48ct", cat: "Produce", ingredientName: "Romaine Hearts", packsPerCase: 48, packSize: 1, packUnit: "each", priceCents: 4120 },
  { distKey: "piazza", codePrefix: "PZA-1097", name: "Butternut Squash Peeled Cubed 20lb", cat: "Produce", ingredientName: "Butternut Squash", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 4860 },

  // Solstice Superfoods (6)
  { distKey: "solstice", codePrefix: "SOL-201", name: "Organic Acai Puree Packs 60x100g", cat: "Pantry & Superfoods", ingredientName: "Acai Puree", packsPerCase: 60, packSize: 100, packUnit: "g", priceCents: 9840 },
  { distKey: "solstice", codePrefix: "SOL-204", name: "Ceremonial Matcha Powder 1kg", cat: "Coffee & Tea", ingredientName: "Ceremonial Matcha", packsPerCase: 1, packSize: 1000, packUnit: "g", priceCents: 18400 },
  { distKey: "solstice", codePrefix: "SOL-208", name: "Organic Black Chia Seeds 5lb", cat: "Pantry & Superfoods", ingredientName: "Chia Seeds", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 7450 },
  { distKey: "solstice", codePrefix: "SOL-212", name: "Shelled Hemp Hearts 5lb", cat: "Pantry & Superfoods", ingredientName: "Hemp Hearts", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 9200 },
  { distKey: "solstice", codePrefix: "SOL-219", name: "Golden Turmeric Blend 4x2lb", cat: "Coffee & Tea", ingredientName: "Turmeric Blend", packsPerCase: 4, packSize: 2, packUnit: "lb", priceCents: 6840 },
  { distKey: "solstice", codePrefix: "SOL-225", name: "Organic Cacao Nibs 10lb", cat: "Pantry & Superfoods", ingredientName: "Cacao Nibs", packsPerCase: 2, packSize: 5, packUnit: "lb", priceCents: 8420 },

  // Pressed Juicery (5)
  { distKey: "pressed", codePrefix: "PRJ-301", name: "Cold-Pressed Greens 2 24x16oz", cat: "Produce", ingredientName: "Cold-Pressed Green Base", packsPerCase: 24, packSize: 16, packUnit: "fl_oz", priceCents: 11800 },
  { distKey: "pressed", codePrefix: "PRJ-305", name: "Citrus Ginger Wellness Shots 48x2oz", cat: "Produce", ingredientName: "Ginger Shot", packsPerCase: 48, packSize: 2, packUnit: "fl_oz", priceCents: 9600 },
  { distKey: "pressed", codePrefix: "PRJ-310", name: "Roots 3 Beet Apple Juice 24x16oz", cat: "Produce", ingredientName: "Beet Apple Juice", packsPerCase: 24, packSize: 16, packUnit: "fl_oz", priceCents: 11400 },
  { distKey: "pressed", codePrefix: "PRJ-314", name: "Vanilla Almond Milk Cold-Pressed 24x16oz", cat: "Dairy & Eggs", ingredientName: "Almond Milk", packsPerCase: 24, packSize: 16, packUnit: "fl_oz", priceCents: 10800 },
  { distKey: "pressed", codePrefix: "PRJ-319", name: "Activated Charcoal Lemonade 24x16oz", cat: "Produce", ingredientName: "Charcoal Lemonade", packsPerCase: 24, packSize: 16, packUnit: "fl_oz", priceCents: 10200 },

  // Sunrise Dairy (6)
  { distKey: "sunrise", codePrefix: "SUN-401", name: "Oat Milk Barista 32oz", cat: "Dairy & Eggs", ingredientName: "Oat Milk Barista", packsPerCase: 12, packSize: 32, packUnit: "fl_oz", priceCents: 4680 },
  { distKey: "sunrise", codePrefix: "SUN-405", name: "Organic Whole Milk 1 Gal", cat: "Dairy & Eggs", ingredientName: "Whole Milk", packsPerCase: 4, packSize: 1, packUnit: "gal", priceCents: 2640 },
  { distKey: "sunrise", codePrefix: "SUN-409", name: "Pasture-Raised Eggs 15dz", cat: "Dairy & Eggs", ingredientName: "Pasture Eggs", packsPerCase: 15, packSize: 12, packUnit: "each", priceCents: 7650 },
  { distKey: "sunrise", codePrefix: "SUN-412", name: "Greek Yogurt Plain Full Fat 4x5lb", cat: "Dairy & Eggs", ingredientName: "Greek Yogurt", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 5420 },
  { distKey: "sunrise", codePrefix: "SUN-418", name: "Goat Cheese Crumbles 4x2lb", cat: "Dairy & Eggs", ingredientName: "Goat Cheese", packsPerCase: 4, packSize: 2, packUnit: "lb", priceCents: 6180 },
  { distKey: "sunrise", codePrefix: "SUN-422", name: "Unsalted Cultured Butter 30lb", cat: "Dairy & Eggs", ingredientName: "Cultured Butter", packsPerCase: 30, packSize: 1, packUnit: "lb", priceCents: 13200 },

  // Purity Roasters (4)
  { distKey: "purity", codePrefix: "PUR-501", name: "House Espresso Blend 5lb", cat: "Coffee & Tea", ingredientName: "Espresso Beans", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 19600 },
  { distKey: "purity", codePrefix: "PUR-506", name: "Cold Brew Concentrate 1 Gal", cat: "Coffee & Tea", ingredientName: "Cold Brew Concentrate", packsPerCase: 4, packSize: 1, packUnit: "gal", priceCents: 9400 },
  { distKey: "purity", codePrefix: "PUR-511", name: "Single Origin Ethiopian Pour-Over 5lb", cat: "Coffee & Tea", ingredientName: "Drip Coffee Beans", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 21200 },
  { distKey: "purity", codePrefix: "PUR-515", name: "Decaf Swiss Water Espresso 5lb", cat: "Coffee & Tea", ingredientName: "Decaf Espresso", packsPerCase: 2, packSize: 5, packUnit: "lb", priceCents: 10400 },

  // Laura Artisan Bakery (4)
  { distKey: "laura", codePrefix: "LAU-601", name: "Country Sourdough Boule Sliced 12ct", cat: "Bakery", ingredientName: "Sourdough Bread", packsPerCase: 12, packSize: 24, packUnit: "oz", priceCents: 6480 },
  { distKey: "laura", codePrefix: "LAU-605", name: "Multigrain Pullman Loaf 10ct", cat: "Bakery", ingredientName: "Multigrain Bread", packsPerCase: 10, packSize: 28, packUnit: "oz", priceCents: 5800 },
  { distKey: "laura", codePrefix: "LAU-610", name: "Butter Croissants Par-Baked 48ct", cat: "Bakery", ingredientName: "Butter Croissant", packsPerCase: 48, packSize: 1, packUnit: "each", priceCents: 7440 },
  { distKey: "laura", codePrefix: "LAU-614", name: "Brioche Sandwich Buns 48ct", cat: "Bakery", ingredientName: "Brioche Bun", packsPerCase: 48, packSize: 1, packUnit: "each", priceCents: 4320 },

  // Imperial Dade (5)
  { distKey: "imperial", codePrefix: "IMP-701", name: "16oz Hot Cups", cat: "Packaging & Disposables", ingredientName: "16oz Hot Cup", packsPerCase: 20, packSize: 50, packUnit: "each", priceCents: 8400 },
  { distKey: "imperial", codePrefix: "IMP-704", name: "16oz Clear Cold Cups Compostable 1000ct", cat: "Packaging & Disposables", ingredientName: "16oz Cold Cup", packsPerCase: 20, packSize: 50, packUnit: "each", priceCents: 9200 },
  { distKey: "imperial", codePrefix: "IMP-708", name: "Kraft Salad Bowls 32oz 300ct", cat: "Packaging & Disposables", ingredientName: "32oz Kraft Bowl", packsPerCase: 6, packSize: 50, packUnit: "each", priceCents: 7850 },
  { distKey: "imperial", codePrefix: "IMP-712", name: "Hot Cup Sip Lids 1000ct", cat: "Packaging & Disposables", ingredientName: "Cup Lid", packsPerCase: 10, packSize: 100, packUnit: "each", priceCents: 4600 },
  { distKey: "imperial", codePrefix: "IMP-716", name: "Unbleached Napkins 6000ct", cat: "Packaging & Disposables", ingredientName: "Napkins", packsPerCase: 24, packSize: 250, packUnit: "each", priceCents: 5120 },

  // Pacific Seafood (3)
  { distKey: "pacific", codePrefix: "PAC-801", name: "Wild Alaskan Sockeye Salmon Fillet", cat: "Proteins", ingredientName: "Sockeye Salmon", packsPerCase: 1, packSize: 10, packUnit: "lb", priceCents: 16800, isWeightBilled: true, shippedWeight: 10 },
  { distKey: "pacific", codePrefix: "PAC-805", name: "Cold-Smoked Atlantic Salmon Lox 6x1lb", cat: "Proteins", ingredientName: "Smoked Salmon", packsPerCase: 6, packSize: 1, packUnit: "lb", priceCents: 11400, isWeightBilled: true, shippedWeight: 6 },
  { distKey: "pacific", codePrefix: "PAC-809", name: "Wild Gulf Shrimp 16/20 Peeled 10lb", cat: "Proteins", ingredientName: "Gulf Shrimp", packsPerCase: 5, packSize: 2, packUnit: "lb", priceCents: 12900 },

  // Tierra Farm (3)
  { distKey: "tierra", codePrefix: "TIE-901", name: "Organic Roasted Almonds 25lb", cat: "Pantry & Superfoods", ingredientName: "Roasted Almonds", packsPerCase: 1, packSize: 25, packUnit: "lb", priceCents: 17200 },
  { distKey: "tierra", codePrefix: "TIE-904", name: "Organic Almond Butter 16oz", cat: "Pantry & Superfoods", ingredientName: "Almond Butter", packsPerCase: 12, packSize: 16, packUnit: "oz", priceCents: 12800 },
  { distKey: "tierra", codePrefix: "TIE-908", name: "Organic Maple Granola Bulk 20lb", cat: "Pantry & Superfoods", ingredientName: "Maple Granola", packsPerCase: 4, packSize: 5, packUnit: "lb", priceCents: 8600 },

  // Greenleaf Farms (3)
  { distKey: "greenleaf", codePrefix: "GRN-1001", name: "Hydroponic Microgreens Mix 6x8oz", cat: "Produce", ingredientName: "Microgreens", packsPerCase: 6, packSize: 8, packUnit: "oz", priceCents: 4800 },
  { distKey: "greenleaf", codePrefix: "GRN-1005", name: "Organic Baby Arugula 3lb", cat: "Produce", ingredientName: "Baby Arugula", packsPerCase: 1, packSize: 3, packUnit: "lb", priceCents: 1950 },
  { distKey: "greenleaf", codePrefix: "GRN-1009", name: "Fresh Basil Living Clamshell 12x4oz", cat: "Produce", ingredientName: "Fresh Basil", packsPerCase: 12, packSize: 4, packUnit: "oz", priceCents: 3420 },

  // Bean & Barrel, Queen Bee Honey, Matcha Motto, Faire (4)
  { distKey: "beanbarrel", codePrefix: "BNB-1101", name: "Cardamom Vanilla Syrup 6x750ml", cat: "Coffee & Tea", ingredientName: "Cardamom Syrup", packsPerCase: 6, packSize: 750, packUnit: "ml", priceCents: 5880 },
  { distKey: "queenbee", codePrefix: "QBH-1201", name: "Raw Tennessee Wildflower Honey 4x1gal", cat: "Pantry & Superfoods", ingredientName: "Wildflower Honey", packsPerCase: 4, packSize: 1, packUnit: "gal", priceCents: 14800 },
  { distKey: "matchamotto", codePrefix: "MMO-1301", name: "Uji Culinary Matcha Tin 6x500g", cat: "Coffee & Tea", ingredientName: "Ceremonial Matcha", packsPerCase: 6, packSize: 500, packUnit: "g", priceCents: 24600 },
  { distKey: "faire", codePrefix: "FAI-1401", name: "Organic Loose Leaf Chai Blend 4x2lb", cat: "Coffee & Tea", ingredientName: "Chai Tea Blend", packsPerCase: 4, packSize: 2, packUnit: "lb", priceCents: 8800 },
];

// ============================================================================
// Main Seed Entrypoint
// ============================================================================

export function seedDatabase(db: DatabaseSync): void {
  const rng = new Rng(20261216);
  const kit = createKit(db);

  db.exec("BEGIN IMMEDIATE");
  try {
    // Ensure app_clock is pinned to 2026-12-16T15:00:00Z
    db.prepare(
      "INSERT OR REPLACE INTO app_clock (id, now_iso) VALUES (1, '2026-12-16T15:00:00Z')"
    ).run();

    seedVerdeProvisions(db, kit, rng);
    seedLunaBakery(kit, rng);
    seedHarborlineHospitality(kit, rng);

    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  }
}

// ============================================================================
// BUSINESS 1: VERDE PROVISIONS (Primary Rich Dataset + All 7 Production Traps)
// ============================================================================

function seedVerdeProvisions(db: DatabaseSync, kit: SeedKit, rng: Rng): void {
  const bizId = kit.insertBusiness(
    "verde-provisions",
    "Verde Provisions",
    1,
    1,
    "2025-03-10T12:00:00Z"
  );

  // 4 Locations (Midtown & Production Kitchen share 610 Merritt Ave!)
  const locMid = kit.insertLocation(
    bizId,
    "Midtown",
    "MID",
    "610 Merritt Ave, Nashville, TN 37203",
    ["Midtown", "Midtown Cafe", "610 Merritt Ave Suite A"],
    0,
    1
  );
  const locBrw = kit.insertLocation(
    bizId,
    "Brentwood",
    "BRW",
    "1420 Franklin Rd, Brentwood, TN 37027",
    ["Brentwood", "Brentwood HQ", "1420 Franklin Rd"],
    0,
    1
  );
  const locWst = kit.insertLocation(
    bizId,
    "Westside",
    "WST",
    "4908 Charlotte Ave, Nashville, TN 37209",
    ["Westside", "Charlotte Ave", "4908 Charlotte Ave"],
    0,
    1
  );
  const locPkn = kit.insertLocation(
    bizId,
    "Production Kitchen",
    "PKN",
    "610 Merritt Ave, Nashville, TN 37203",
    ["Production Kitchen", "Kitchen", "Commissary"],
    1,
    1
  );

  const locs = [
    { id: locMid, code: "MID", name: "Midtown", address: "610 Merritt Ave, Nashville, TN 37203" },
    { id: locBrw, code: "BRW", name: "Brentwood", address: "1420 Franklin Rd, Brentwood, TN 37027" },
    { id: locWst, code: "WST", name: "Westside", address: "4908 Charlotte Ave, Nashville, TN 37209" },
    { id: locPkn, code: "PKN", name: "Production Kitchen", address: "610 Merritt Ave, Nashville, TN 37203" },
  ];

  // Categories
  const catNames: Array<[string, number]> = [
    ["Produce", 1],
    ["Dairy & Eggs", 1],
    ["Proteins", 1],
    ["Pantry & Superfoods", 1],
    ["Coffee & Tea", 1],
    ["Bakery", 1],
    ["Packaging & Disposables", 1],
    ["Freight & Logistics", 0],
    ["Cleaning & Linen", 0],
    ["Facilities & Admin", 0],
  ];
  const catByName = new Map<string, number>();
  for (const [name, isCogs] of catNames) {
    catByName.set(name, kit.insertCategory(bizId, name, isCogs));
  }

  // 24 Distributors
  const distDefs = [
    { key: "sysco", name: "Sysco", norms: ["sysco", "sysco nashville", "sysco food services"], isActive: 1, isCogs: 1, runRate: 2850000, cadence: 4, feeBps: 0, pm: "ach" },
    { key: "solstice", name: "Solstice Superfoods", norms: ["solstice superfoods", "solstice foods"], isActive: 1, isCogs: 1, runRate: 1140000, cadence: 7, feeBps: 0, pm: "ramp" },
    { key: "pressed", name: "Pressed Juicery", norms: ["pressed juicery", "pressed wholesale"], isActive: 1, isCogs: 1, runRate: 1650000, cadence: 7, feeBps: 0, pm: "ach" },
    { key: "imperial", name: "Imperial Dade", norms: ["imperial dade", "imperial bag & paper"], isActive: 1, isCogs: 1, runRate: 920000, cadence: 7, feeBps: 200, pm: "ramp" },
    { key: "purity", name: "Purity Roasters", norms: ["purity roasters", "purity coffee"], isActive: 1, isCogs: 1, runRate: 840000, cadence: 7, feeBps: 0, pm: "ramp" },
    { key: "laura", name: "Laura Artisan Bakery", norms: ["laura artisan bakery", "laura bakery"], isActive: 1, isCogs: 1, runRate: 520000, cadence: 7, feeBps: 0, pm: "ach" },
    { key: "piazza", name: "Piazza Produce", norms: ["piazza produce", "piazza fresh"], isActive: 1, isCogs: 1, runRate: 1480000, cadence: 3, feeBps: 0, pm: "ach" },
    { key: "whatchefswant", name: "WhatChefsWant", norms: ["whatchefswant", "what chefs want", "wcw"], isActive: 0, inactiveReason: "Deactivated during Dec vendor migration", isCogs: 1, runRate: 340000, cadence: 7, feeBps: 0, pm: "ramp" },
    { key: "tierra", name: "Tierra Farm", norms: ["tierra farm", "tierra organic"], isActive: 1, isCogs: 1, runRate: 410000, cadence: 10, feeBps: 0, pm: "ramp" },
    { key: "sunrise", name: "Sunrise Dairy", norms: ["sunrise dairy", "sunrise creamery"], isActive: 1, isCogs: 1, runRate: 1120000, cadence: 4, feeBps: 0, pm: "ach" },
    { key: "pacific", name: "Pacific Seafood", norms: ["pacific seafood", "pacific fish"], isActive: 1, isCogs: 1, runRate: 780000, cadence: 7, feeBps: 0, pm: "ach" },
    { key: "greenleaf", name: "Greenleaf Farms", norms: ["greenleaf farms", "greenleaf hydroponics"], isActive: 1, isCogs: 1, runRate: 460000, cadence: 7, feeBps: 0, pm: "ramp" },
    { key: "beanbarrel", name: "Bean & Barrel", norms: ["bean & barrel", "bean and barrel syrups"], isActive: 1, isCogs: 1, runRate: 240000, cadence: 14, feeBps: 0, pm: "ramp" },
    { key: "queenbee", name: "Queen Bee Honey", norms: ["queen bee honey", "queen bee apiary"], isActive: 1, isCogs: 1, runRate: 210000, cadence: 14, feeBps: 0, pm: "ramp" },
    { key: "matchamotto", name: "Matcha Motto", norms: ["matcha motto", "matcha motto wholesale"], isActive: 1, isCogs: 1, runRate: 320000, cadence: 14, feeBps: 0, pm: "ramp" },
    { key: "faire", name: "Faire Wholesale", norms: ["faire wholesale", "faire"], isActive: 1, isCogs: 1, runRate: 190000, cadence: 14, feeBps: 0, pm: "ramp" },
    // Freight / Non-Food OpEx (8)
    { key: "bluegrace", name: "BlueGrace Logistics", norms: ["bluegrace logistics", "bluegrace freight"], isActive: 1, isCogs: 0, runRate: 290000, cadence: 14, feeBps: 0, pm: "ach" },
    { key: "amazon", name: "Amazon Business", norms: ["amazon business", "amzn mktp us", "amazon.com"], isActive: 1, isCogs: 0, runRate: 480000, cadence: 3, feeBps: 0, pm: "ramp" },
    { key: "ecooil", name: "EcoOil Services", norms: ["ecooil services", "ecooil grease"], isActive: 1, isCogs: 0, runRate: 172000, cadence: 14, usesDateNum: 1, feeBps: 0, pm: "ach" },
    { key: "cleanslate", name: "CleanSlate Linen", norms: ["cleanslate linen", "cleanslate"], isActive: 1, isCogs: 0, runRate: 260000, cadence: 7, feeBps: 0, pm: "ach" },
    { key: "zurn", name: "Zurn Plumbing", norms: ["zurn plumbing", "zurn commercial"], isActive: 1, isCogs: 0, runRate: 85000, cadence: 30, feeBps: 0, pm: "ramp" },
    { key: "laz", name: "LAZ Parking", norms: ["laz parking", "laz nashville"], isActive: 1, isCogs: 0, runRate: 75000, cadence: 30, feeBps: 0, pm: "ramp" },
    { key: "cintas", name: "Cintas", norms: ["cintas", "cintas corp"], isActive: 1, isCogs: 0, runRate: 164000, cadence: 14, feeBps: 0, pm: "ramp" },
    { key: "firestone", name: "Firestone", norms: ["firestone", "firestone complete auto"], isActive: 1, isCogs: 0, runRate: 62000, cadence: 30, feeBps: 0, pm: "ramp" },
  ];

  const distByKey = new Map<string, number>();
  const distNameByKey = new Map<string, string>();
  const senderByKey = new Map<string, number>();

  for (const d of distDefs) {
    const id = kit.insertDistributor({
      businessId: bizId,
      name: d.name,
      normalizedNames: d.norms,
      isActive: d.isActive,
      inactiveReason: d.inactiveReason ?? null,
      isCogs: d.isCogs,
      monthlyRunRateCents: d.runRate,
      expectedCadenceDays: d.cadence,
      usesDateAsInvoiceNum: d.usesDateNum ?? 0,
      cardFeeBps: d.feeBps,
      paymentMethod: d.pm,
    });
    distByKey.set(d.key, id);
    distNameByKey.set(d.key, d.name);

    const isSolstice = d.key === "solstice";
    const fromAddr = isSolstice
      ? "sales@solsticesuperfoods.com"
      : `billing@${d.key}.com`;
    const senderId = kit.insertEmailSender({
      businessId: bizId,
      distributorId: id,
      fromAddress: fromAddr,
      isInvoiceSender: isSolstice ? 0 : 1,
      disabledReason: isSolstice ? "Auto-marked non-invoice after promo blast" : null,
      disabledAt: isSolstice ? "2026-10-18T09:12:00Z" : null,
    });
    senderByKey.set(d.key, senderId);
  }
  // Extra sender for Imperial Dade autopay confirmations + Pure Farms
  const imperialAutopaySender = kit.insertEmailSender({
    businessId: bizId,
    distributorId: distByKey.get("imperial")!,
    fromAddress: "autopay@imperialdade.com",
    isInvoiceSender: 1,
  });
  const pureFarmsSender = kit.insertEmailSender({
    businessId: bizId,
    distributorId: null,
    fromAddress: "orders@purefarms-tn.com",
    isInvoiceSender: 1,
  });

  // Ingredients (72 total: 65 from templates + 7 extra culinary ingredients)
  const ingByName = new Map<string, number>();
  const seenIng = new Set<string>();
  for (const t of VERDE_SKU_TEMPLATES) {
    if (!seenIng.has(t.ingredientName)) {
      seenIng.add(t.ingredientName);
      const baseUnit =
        t.packUnit === "gal" || t.packUnit === "fl_oz" || t.packUnit === "ml"
          ? "fl_oz"
          : t.packUnit === "each"
            ? "each"
            : "oz";
      ingByName.set(
        t.ingredientName,
        kit.insertIngredient(bizId, t.ingredientName, baseUnit, t.cat)
      );
    }
  }
  const extraIngredients: Array<[string, string, string]> = [
    ["Organic Banana", "oz", "Produce"],
    ["Fresh Mint", "oz", "Produce"],
    ["Black Pepper", "oz", "Pantry & Superfoods"],
    ["Garlic Cloves", "oz", "Produce"],
    ["Red Onion", "oz", "Produce"],
    ["Cucumber English", "oz", "Produce"],
    ["Lemon Fresh", "each", "Produce"],
    ["Feta Cheese", "oz", "Dairy & Eggs"],
    ["Pesto Genovese", "oz", "Pantry & Superfoods"],
    ["Apple Cider Vinegar", "fl_oz", "Pantry & Superfoods"],
    ["Coconut Flakes", "oz", "Pantry & Superfoods"],
    ["Vanilla Bean Paste", "fl_oz", "Coffee & Tea"],
    ["Cinnamon Ground", "oz", "Pantry & Superfoods"],
    ["Roasted Sweet Potato", "oz", "Produce"],
    ["Pumpkin Seeds", "oz", "Pantry & Superfoods"],
  ];
  for (const [name, unit, cat] of extraIngredients) {
    if (!ingByName.has(name)) {
      ingByName.set(name, kit.insertIngredient(bizId, name, unit, cat));
    }
  }

  // 20 Recipes (18 active + 2 draft for recipe_approval asks!)
  const recipeDefs: Array<{
    name: string;
    price: number;
    sold: number;
    status: "active" | "draft";
    lines: Array<[string, number, string]>;
  }> = [
    {
      name: "Iced Matcha Latte",
      price: 675,
      sold: 2140,
      status: "active",
      lines: [
        ["Ceremonial Matcha", 4, "g"],
        ["Oat Milk Barista", 10, "fl_oz"],
        ["Organic Maple Syrup", 0.5, "fl_oz"],
        ["16oz Cold Cup", 1, "each"],
        ["16oz Hot Cup", 0.25, "each"],
      ],
    },
    {
      name: "Acai Berry Bowl",
      price: 1395,
      sold: 1480,
      status: "active",
      lines: [
        ["Acai Puree", 200, "g"],
        ["Blueberries", 2, "oz"],
        ["Strawberries", 2.5, "oz"],
        ["Maple Granola", 2, "oz"],
        ["Chia Seeds", 0.5, "oz"],
        ["Hemp Hearts", 0.5, "oz"],
        ["Wildflower Honey", 0.5, "fl_oz"],
      ],
    },
    {
      name: "Smoked Turkey Club",
      price: 1450,
      sold: 1320,
      status: "active",
      lines: [
        ["Smoked Turkey Breast", 4.5, "oz"],
        ["Applewood Bacon", 1.5, "oz"],
        ["Sourdough Bread", 4, "oz"],
        ["Avocado Hass", 0.5, "each"],
        ["Romaine Hearts", 1, "oz"],
        ["Dijon Mustard", 0.5, "oz"],
      ],
    },
    {
      name: "Golden Turmeric Latte",
      price: 650,
      sold: 1120,
      status: "active",
      lines: [
        ["Turmeric Blend", 0.35, "oz"],
        ["Oat Milk Barista", 10, "fl_oz"],
        ["Wildflower Honey", 0.5, "fl_oz"],
        ["16oz Hot Cup", 1, "each"],
        ["Cup Lid", 1, "each"],
      ],
    },
    {
      name: "House Cold-Pressed Green",
      price: 995,
      sold: 980,
      status: "active",
      lines: [
        ["Cold-Pressed Green Base", 16, "fl_oz"],
        ["Fresh Lime", 0.5, "each"],
      ],
    },
    {
      name: "Avocado Toast",
      price: 1150,
      sold: 1640,
      status: "active",
      lines: [
        ["Sourdough Bread", 4.5, "oz"],
        ["Avocado Hass", 1, "each"],
        ["Microgreens", 0.5, "oz"],
        ["Hemp Hearts", 0.25, "oz"],
        ["Extra Virgin Olive Oil", 0.25, "fl_oz"],
        ["Sea Salt", 0.1, "oz"],
      ],
    },
    {
      name: "Cobb Salad",
      price: 1550,
      sold: 1090,
      status: "active",
      lines: [
        ["Chicken Breast", 5, "oz"],
        ["Romaine Hearts", 4, "oz"],
        ["Applewood Bacon", 1.5, "oz"],
        ["Pasture Eggs", 1, "each"],
        ["Avocado Hass", 0.5, "each"],
        ["Cherry Tomatoes", 2, "oz"],
        ["32oz Kraft Bowl", 1, "each"],
      ],
    },
    {
      name: "Maple Cold Brew",
      price: 595,
      sold: 1890,
      status: "active",
      lines: [
        ["Cold Brew Concentrate", 6, "fl_oz"],
        ["Oat Milk Barista", 4, "fl_oz"],
        ["Organic Maple Syrup", 0.75, "fl_oz"],
        ["16oz Cold Cup", 1, "each"],
      ],
    },
    {
      name: "Wild Salmon Quinoa Bowl",
      price: 1795,
      sold: 840,
      status: "active",
      lines: [
        ["Sockeye Salmon", 5, "oz"],
        ["Tri-Color Quinoa", 4, "oz"],
        ["Tuscan Kale", 3, "oz"],
        ["Tahini Paste", 1, "oz"],
        ["Fresh Lime", 0.5, "each"],
        ["32oz Kraft Bowl", 1, "each"],
      ],
    },
    {
      name: "Smoked Salmon Tartine",
      price: 1495,
      sold: 690,
      status: "active",
      lines: [
        ["Smoked Salmon", 3, "oz"],
        ["Multigrain Bread", 4, "oz"],
        ["Goat Cheese", 1.5, "oz"],
        ["Microgreens", 0.4, "oz"],
        ["Baby Arugula", 1, "oz"],
      ],
    },
    {
      name: "Spiced Chickpea Harvest Wrap",
      price: 1325,
      sold: 760,
      status: "active",
      lines: [
        ["Chickpeas", 4, "oz"],
        ["Ground Cumin", 0.15, "oz"],
        ["Smoked Paprika", 0.15, "oz"],
        ["Baby Spinach", 2, "oz"],
        ["Tahini Paste", 1, "oz"],
      ],
    },
    {
      name: "Espresso Cortado",
      price: 495,
      sold: 1410,
      status: "active",
      lines: [
        ["Espresso Beans", 0.65, "oz"],
        ["Whole Milk", 4, "fl_oz"],
      ],
    },
    {
      name: "Honey Almond Parfait",
      price: 950,
      sold: 720,
      status: "active",
      lines: [
        ["Greek Yogurt", 6, "oz"],
        ["Maple Granola", 2, "oz"],
        ["Almond Butter", 1, "oz"],
        ["Wildflower Honey", 0.5, "fl_oz"],
        ["Blueberries", 1.5, "oz"],
      ],
    },
    {
      name: "Cacao Almond Smoothie",
      price: 1095,
      sold: 880,
      status: "active",
      lines: [
        ["Almond Milk", 10, "fl_oz"],
        ["Almond Butter", 1.5, "oz"],
        ["Cacao Nibs", 0.75, "oz"],
        ["Chia Seeds", 0.5, "oz"],
        ["16oz Cold Cup", 1, "each"],
      ],
    },
    {
      name: "Spiced Chai Oat Latte",
      price: 625,
      sold: 930,
      status: "active",
      lines: [
        ["Chai Tea Blend", 0.4, "oz"],
        ["Oat Milk Barista", 10, "fl_oz"],
        ["16oz Hot Cup", 1, "each"],
        ["Cup Lid", 1, "each"],
      ],
    },
    {
      name: "Breakfast Croissant Sandwich",
      price: 1095,
      sold: 1180,
      status: "active",
      lines: [
        ["Butter Croissant", 1, "each"],
        ["Pasture Eggs", 2, "each"],
        ["Applewood Bacon", 1.5, "oz"],
        ["Baby Arugula", 0.5, "oz"],
      ],
    },
    {
      name: "Citrus Ginger Immunity Shot",
      price: 495,
      sold: 1040,
      status: "active",
      lines: [["Ginger Shot", 2, "fl_oz"]],
    },
    {
      name: "Grilled Shrimp Kale Caesar",
      price: 1695,
      sold: 610,
      status: "active",
      lines: [
        ["Gulf Shrimp", 4.5, "oz"],
        ["Tuscan Kale", 3.5, "oz"],
        ["Romaine Hearts", 2, "oz"],
        ["Extra Virgin Olive Oil", 0.75, "fl_oz"],
        ["32oz Kraft Bowl", 1, "each"],
      ],
    },
    // 2 DRAFT recipes for recipe_approval asks!
    {
      name: "Winter Cardamom Cortado",
      price: 625,
      sold: 495,
      status: "draft",
      lines: [
        ["Espresso Beans", 0.65, "oz"],
        ["Oat Milk Barista", 5, "fl_oz"],
        ["Cardamom Syrup", 0.75, "fl_oz"],
        ["16oz Hot Cup", 1, "each"],
      ],
    },
    {
      name: "Harvest Roasted Squash Bowl",
      price: 1495,
      sold: 380,
      status: "draft",
      lines: [
        ["Butternut Squash", 5, "oz"],
        ["Tri-Color Quinoa", 3.5, "oz"],
        ["Goat Cheese", 1.5, "oz"],
        ["Roasted Almonds", 1, "oz"],
        ["Baby Arugula", 2, "oz"],
        ["32oz Kraft Bowl", 1, "each"],
      ],
    },
  ];

  const recipeIds = new Map<string, number>();
  for (const r of recipeDefs) {
    const rid = kit.insertRecipe(bizId, r.name, r.price, r.sold, r.status);
    recipeIds.set(r.name, rid);
    for (const [ingName, qty, unit] of r.lines) {
      const ingId = ingByName.get(ingName);
      if (ingId) kit.insertRecipeLine(rid, ingId, qty, unit);
    }
  }

  // Canonical SKUs (~275 total across 4 locations)
  interface SkuRef {
    id: number;
    locId: number;
    distKey: string;
    distId: number;
    code: string;
    name: string;
    priceCents: number;
    packsPerCase: number | null;
    packSize: number | null;
    packUnit: string | null;
    isWeightBilled: boolean;
    shippedWeight: number | null;
    ingId: number | null;
  }

  const skusByLocDist = new Map<string, SkuRef[]>();
  const skuByKey = new Map<string, SkuRef>(); // `${locCode}:${codePrefix}`
  const allSkus: SkuRef[] = [];

  for (const loc of locs) {
    for (const t of VERDE_SKU_TEMPLATES) {
      const distId = distByKey.get(t.distKey)!;
      const catId = catByName.get(t.cat) ?? null;
      const ingId = ingByName.get(t.ingredientName) ?? null;

      // Determine special trap overrides for specific SKUs
      const isHotCupsMid = loc.code === "MID" && t.codePrefix === "IMP-701";
      const isMapleMid = loc.code === "MID" && t.codePrefix === "SYS-51140";
      const isLimeBrw = loc.code === "BRW" && t.codePrefix === "PZA-1048";
      const isCuminMid = loc.code === "MID" && t.codePrefix === "SYS-51088";
      const isSalmonWst = loc.code === "WST" && t.codePrefix === "PAC-801";
      const isTurkeyBrw = loc.code === "BRW" && t.codePrefix === "SYS-44215";
      const isChickenMid = loc.code === "MID" && t.codePrefix === "SYS-44210";
      const isAvocadoWst = loc.code === "WST" && t.codePrefix === "PZA-1010";
      const isEspressoBrw = loc.code === "BRW" && t.codePrefix === "PUR-501";
      const isOatMilkMid = loc.code === "MID" && t.codePrefix === "SUN-401";
      const isAlmondButterBrw = loc.code === "BRW" && t.codePrefix === "TIE-904";
      const isColdBrewWst = loc.code === "WST" && t.codePrefix === "PUR-506";
      const isGranolaPkn = loc.code === "PKN" && t.codePrefix === "TIE-908";
      const isPaprikaMid = loc.code === "MID" && t.codePrefix === "SYS-51092";
      const isWholeMilkMid = loc.code === "MID" && t.codePrefix === "SUN-405"; // Orphaned ask #1 target (clean & reviewed)
      const isSolstice = t.distKey === "solstice";

      // Price adjustments: keep normal peers tightly clustered (±5%), only make explicit traps outlier!
      let priceCents = Math.round(t.priceCents * rng.float(0.96, 1.04, 3));
      let packsPerCase: number | null = t.packsPerCase;
      let packSize: number | null = t.packSize;
      let packUnit: string | null = t.packUnit;
      let priceJumpedAt: string | null = null;
      let reviewedAt: string | null = null;
      let provenance: Record<string, unknown> = { source: "invoice_matcher" };
      let lastPurchasedAt = isSolstice ? "2026-10-16" : isoDate(rng.int(1, 9));

      if (isHotCupsMid) {
        // Trap 7: 16oz Hot Cups pack_no_size
        packsPerCase = null;
        packSize = null;
        packUnit = "pk";
        lastPurchasedAt = "2026-12-12";
        provenance = { source: "ocr_raw", note: "Billed qty 600 — single cups vs 50-ct sleeves" };
      } else if (isMapleMid) {
        // Trap 7: Organic Maple Syrup 5 Gal 4.2x price_jump & price_far
        priceCents = Math.round(t.priceCents * 4.2);
        priceJumpedAt = "2026-12-13";
        lastPurchasedAt = "2026-12-13";
        provenance = { source: "invoice_matcher", prev_cost_cents: t.priceCents, jump_ratio: 4.2 };
      } else if (isLimeBrw) {
        // Trap 7: Medium Lime split-case BX 4.2x price_jump & price_far
        priceCents = Math.round(t.priceCents * 4.2);
        priceJumpedAt = "2026-12-14";
        lastPurchasedAt = "2026-12-14";
        provenance = { source: "split_case_bx", prev_cost_cents: t.priceCents, jump_ratio: 4.2 };
      } else if (isOatMilkMid) {
        // Trap 7: Oat Milk Barista assumed 24ct overnight (pack_unverified!)
        packsPerCase = 24;
        packSize = 32;
        packUnit = "fl_oz";
        lastPurchasedAt = "2026-12-14";
        provenance = {
          pack_unverified: 1,
          source: "patty_yellow_assumption",
          assumed_from: "12 x 32 fl_oz",
        };
      } else if (isAlmondButterBrw || isColdBrewWst || isGranolaPkn) {
        // Additional pack_unverified SKUs
        provenance = { pack_unverified: 1, source: "ocr_pack_guess" };
      } else if (isPaprikaMid) {
        // Human-edited 12 days ago by Lazar (60d human edit guard)
        reviewedAt = "2026-12-04T16:22:00Z";
        provenance = { source: "human_edit", editor: "Lazar", edited_at: "2026-12-04T16:22:00Z" };
      } else if (isWholeMilkMid) {
        // Clean & reviewed (target of Orphaned Ask #1 — zero live SKU flags!)
        reviewedAt = "2026-12-15T10:00:00Z";
        provenance = { source: "verified_human", verified_at: "2026-12-15T10:00:00Z" };
      }

      // Also plant 2 extra pack_no_size active COGS SKUs for realism (not dormant)
      if (loc.code === "WST" && t.codePrefix === "IMP-708") {
        packsPerCase = null;
        packSize = null;
        packUnit = "cs";
      }
      if (loc.code === "PKN" && t.codePrefix === "BNB-1101") {
        packsPerCase = 6;
        packSize = null;
        packUnit = "bx";
      }

      // Add a couple extra price_jump SKUs
      if (loc.code === "PKN" && t.codePrefix === "PAC-805") {
        priceCents = Math.round(t.priceCents * 1.45);
        priceJumpedAt = "2026-12-11";
      }

      const skuId = kit.insertCanonicalSku({
        businessId: bizId,
        locationId: loc.id,
        distributorId: distId,
        skuName: t.name,
        distributorSkuCode: t.codePrefix,
        categoryId: catId,
        packsPerCase,
        packSize,
        packUnit,
        isWeightBilled: t.isWeightBilled ? 1 : 0,
        isActive: 1,
        costPerCaseLatestCents: priceCents,
        lastPurchasedAt,
        priceJumpedAt,
        reviewedAt,
        provenance,
      });

      if (ingId) {
        kit.insertSkuIngredientLink(bizId, skuId, ingId, 1);
      }

      const ref: SkuRef = {
        id: skuId,
        locId: loc.id,
        distKey: t.distKey,
        distId,
        code: t.codePrefix,
        name: t.name,
        priceCents,
        packsPerCase,
        packSize,
        packUnit,
        isWeightBilled: Boolean(t.isWeightBilled),
        shippedWeight:
          isCuminMid || isSalmonWst || isTurkeyBrw ? null : (t.shippedWeight ?? null),
        ingId,
      };
      // Mark alt SKU codes for linked_across_codes trap on latest line
      if (isChickenMid || isAvocadoWst || isEspressoBrw) {
        (ref as SkuRef & { altLatestCode?: string }).altLatestCode = `${t.codePrefix}-ALT`;
      }

      const mapKey = `${loc.id}:${t.distKey}`;
      const list = skusByLocDist.get(mapKey) ?? [];
      list.push(ref);
      skusByLocDist.set(mapKey, list);
      skuByKey.set(`${loc.code}:${t.codePrefix}`, ref);
      allSkus.push(ref);
    }
  }

  // Trap 6: 3 dormant $0/90d non-food SKUs across ALL 4 stores (12 rows) with pack_no_size!
  const dormantNonFood = [
    { code: "AMZ-DOG-001", name: "Amazon Dog Toothbrush", cat: "Facilities & Admin", price: 1299 },
    { code: "AMZ-WIN-032", name: "Windex Glass Cleaner 32oz", cat: "Cleaning & Linen", price: 2450 },
    { code: "AMZ-STP-500", name: "Swingline Staples", cat: "Facilities & Admin", price: 1180 },
  ];
  const amazonDistId = distByKey.get("amazon")!;
  for (const loc of locs) {
    for (const d of dormantNonFood) {
      kit.insertCanonicalSku({
        businessId: bizId,
        locationId: loc.id,
        distributorId: amazonDistId,
        skuName: d.name,
        distributorSkuCode: d.code,
        categoryId: catByName.get(d.cat) ?? null,
        packsPerCase: null,
        packSize: null,
        packUnit: "pk",
        isWeightBilled: 0,
        isActive: 1,
        costPerCaseLatestCents: d.price,
        lastPurchasedAt: "2026-06-12",
        provenance: { source: "amazon_one_off", dormant_non_food: true },
      });
    }
  }

  // --------------------------------------------------------------------------
  // Generate ~1,200+ Realistic Historical Invoices & ~8,800+ Invoice Lines
  // --------------------------------------------------------------------------
  let invSeq = 10000;
  let cardMatchBudget = 410;
  const savedInvoicesByDist = new Map<string, Array<{ id: number; num: string; total: number; date: string; locId: number }>>();

  // Track deliveries per (locId, skuId, date) so healthy inventory counts stay realistic
  const deliveryMap = new Map<string, number>();
  const addDelivery = (locId: number, skuId: number, dateStr: string, qty: number) => {
    const k = `${locId}:${skuId}:${dateStr}`;
    deliveryMap.set(k, (deliveryMap.get(k) ?? 0) + qty);
  };

  // Helper to create a clean balanced invoice with N lines
  function createHealthyInvoice(
    loc: { id: number; code: string; name: string; address: string },
    distKey: string,
    daysAgo: number,
    customInvNum?: string,
    createCompletedJob = false,
    forceCardMatch = false
  ): { id: number; num: string; total: number; date: string } {
    const distId = distByKey.get(distKey)!;
    const distName = distNameByKey.get(distKey)!;
    const senderId = senderByKey.get(distKey)!;
    const dateStr = isoDate(daysAgo);
    const createdAt = isoTs(daysAgo, rng.int(8, 17), rng.int(0, 59));
    invSeq += 1;
    const prefix = distKey.slice(0, 3).toUpperCase();
    const invNum = customInvNum ?? `${prefix}-${560000 + invSeq}`;

    const pool = skusByLocDist.get(`${loc.id}:${distKey}`) ?? [];
    const shuffled = rng.shuffle(pool);
    const targetLines =
      pool.length === 0
        ? 0
        : Math.min(pool.length, Math.max(4, rng.int(Math.min(7, pool.length), Math.min(11, pool.length))));
    const chosen = shuffled.slice(0, targetLines);

    // Pad with realistic multi-lot / secondary-case lines for smaller catalogs so avg lines/invoice is ~7.5
    const lineSpecs: Array<{
      sku: SkuRef | null;
      feeType: "delivery_freight" | "fuel_surcharge" | "discount_credit" | null;
      desc: string;
      code: string | null;
      qty: number;
      unitPrice: number;
      total: number;
      weight: number | null;
    }> = [];

    for (const s of chosen) {
      const qty = rng.int(1, 5);
      const unitPrice = Math.round(s.priceCents * rng.float(0.97, 1.03, 3));
      const total = Math.round(unitPrice * qty);
      const weight = s.isWeightBilled
        ? s.shippedWeight !== null
          ? Number((s.shippedWeight * qty).toFixed(1))
          : null
        : null;
      lineSpecs.push({
        sku: s,
        feeType: null,
        desc: s.name,
        code: s.code,
        qty,
        unitPrice,
        total,
        weight,
      });
    }

    // Add realistic second-lot / backorder-fill lines when vendor catalog is narrow
    if (pool.length > 0 && lineSpecs.length < 7) {
      const desired = rng.int(6, 8);
      for (let extraIdx = 0; lineSpecs.length < desired; extraIdx++) {
        const s = pool[extraIdx % pool.length]!;
        const qty = rng.int(1, 3);
        const unitPrice = Math.round(s.priceCents * rng.float(0.97, 1.03, 3));
        const total = unitPrice * qty;
        const weight = s.isWeightBilled
          ? s.shippedWeight !== null
            ? Number((s.shippedWeight * qty).toFixed(1))
            : null
          : null;
        lineSpecs.push({
          sku: s,
          feeType: null,
          desc: `${s.name} (Lot ${extraIdx + 2})`,
          code: s.code,
          qty,
          unitPrice,
          total,
          weight,
        });
      }
    }

    // Add realistic freight/fuel lines
    if (pool.length > 0 && rng.chance(0.55)) {
      lineSpecs.push({
        sku: null,
        feeType: "delivery_freight",
        desc: "Scheduled Route Delivery Fee",
        code: "FEE-DEL",
        qty: 1,
        unitPrice: 1850,
        total: 1850,
        weight: null,
      });
    }
    if (pool.length > 0 && rng.chance(0.4)) {
      lineSpecs.push({
        sku: null,
        feeType: "fuel_surcharge",
        desc: "Fuel Recovery Surcharge",
        code: "FEE-FUEL",
        qty: 1,
        unitPrice: 975,
        total: 975,
        weight: null,
      });
    }
    if (pool.length === 0) {
      // OpEx vendor clean lines
      const amt = rng.int(16500, 68000);
      lineSpecs.push({
        sku: null,
        feeType: "other_fee" as "delivery_freight",
        desc: `${distName} Monthly / Scheduled Service`,
        code: `${prefix}-SVC`,
        qty: 1,
        unitPrice: amt,
        total: amt,
        weight: null,
      });
      lineSpecs.push({
        sku: null,
        feeType: "delivery_freight",
        desc: `${distName} Service Visit & Dispatch Fee`,
        code: `${prefix}-DSP`,
        qty: 1,
        unitPrice: 2450,
        total: 2450,
        weight: null,
      });
    }

    const subtotal = lineSpecs.reduce((acc, l) => acc + l.total, 0);
    const tax = distKey === "imperial" || distKey === "cleanslate" ? Math.round(subtotal * 0.0925) : 0;
    const total = subtotal + tax;

    let jobId: number | null = null;
    if (createCompletedJob) {
      jobId = kit.insertJob({
        businessId: bizId,
        locationId: loc.id,
        distributorId: distId,
        senderId,
        status: "completed",
        source: "email",
        emailSubject: `Invoice ${invNum} from ${distName} - ${loc.name}`,
        rawBodyExcerpt: `Deliver To: Verde Provisions ${loc.name}, ${loc.address}. Total Due: $${(total / 100).toFixed(2)}.`,
        attachmentName: `${invNum}.pdf`,
        attachmentType: "application/pdf",
        sellerName: distName,
        readInvoiceNumber: invNum,
        readInvoiceDate: dateStr,
        readTotalCents: total,
        createdAt,
        finishedAt: isoTs(daysAgo, 18, 5),
      });
    }

    const invId = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: distId,
      jobId,
      invoiceNumber: invNum,
      invoiceDate: dateStr,
      subtotalCents: subtotal,
      taxCents: tax,
      totalCents: total,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
      source: "email",
      status: "accepted",
      createdAt,
    });

    for (const l of lineSpecs) {
      kit.insertInvoiceLine({
        invoiceId: invId,
        canonicalSkuId: l.sku ? l.sku.id : null,
        feeType: l.feeType,
        description: l.desc,
        distributorSkuCode: l.code,
        qty: l.qty,
        caseSize: l.sku?.packsPerCase ?? null,
        packSize: l.sku?.packSize ?? null,
        packUnit: l.sku?.packUnit ?? null,
        shippedWeight: l.weight,
        unitPriceCents: l.unitPrice,
        totalCents: l.total,
      });
      if (l.sku) {
        addDelivery(loc.id, l.sku.id, dateStr, l.qty);
      }
    }

    if ((forceCardMatch || (cardMatchBudget > 0 && rng.chance(0.38))) && total > 0) {
      cardMatchBudget -= 1;
      kit.insertCardTxn({
        businessId: bizId,
        distributorId: distId,
        distributorNameRaw: distName.toUpperCase(),
        memoLocationHint: loc.name,
        cardholderLocationId: loc.id,
        txnDate: isoDate(Math.max(0, daysAgo - rng.int(0, 1))),
        amountCents: total,
        matchedInvoiceId: invId,
        status: "posted",
        isCogsLikely: distKey === "cleanslate" || distKey === "cintas" ? 0 : 1,
        source: rng.chance(0.8) ? "ramp" : "qbo",
      });
    }

    const arr = savedInvoicesByDist.get(distKey) ?? [];
    arr.push({ id: invId, num: invNum, total, date: dateStr, locId: loc.id });
    savedInvoicesByDist.set(distKey, arr);
    return { id: invId, num: invNum, total, date: dateStr };
  }

  // Schedule realistic weekly/biweekly purchase cadence across 110 days & 4 stores
  const vendorCadences: Array<{ key: string; everyDays: number; maxDaysAgo: number; minDaysAgo: number; locCodes: string[] }> = [
    { key: "sysco", everyDays: 2, maxDaysAgo: 109, minDaysAgo: 1, locCodes: ["MID", "PKN"] },
    { key: "sysco", everyDays: 3, maxDaysAgo: 109, minDaysAgo: 1, locCodes: ["BRW", "WST"] },
    { key: "piazza", everyDays: 2, maxDaysAgo: 108, minDaysAgo: 1, locCodes: ["MID", "PKN"] },
    { key: "piazza", everyDays: 3, maxDaysAgo: 108, minDaysAgo: 1, locCodes: ["BRW", "WST"] },
    { key: "sunrise", everyDays: 3, maxDaysAgo: 109, minDaysAgo: 1, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "purity", everyDays: 5, maxDaysAgo: 108, minDaysAgo: 2, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "pressed", everyDays: 6, maxDaysAgo: 106, minDaysAgo: 2, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "imperial", everyDays: 6, maxDaysAgo: 107, minDaysAgo: 2, locCodes: ["MID", "BRW", "PKN"] }, // Westside silent on Imperial! (Trap 6)
    { key: "laura", everyDays: 6, maxDaysAgo: 105, minDaysAgo: 2, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "pacific", everyDays: 6, maxDaysAgo: 105, minDaysAgo: 2, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "tierra", everyDays: 9, maxDaysAgo: 104, minDaysAgo: 3, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "greenleaf", everyDays: 6, maxDaysAgo: 106, minDaysAgo: 2, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "beanbarrel", everyDays: 12, maxDaysAgo: 102, minDaysAgo: 4, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "queenbee", everyDays: 12, maxDaysAgo: 100, minDaysAgo: 5, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "matchamotto", everyDays: 12, maxDaysAgo: 101, minDaysAgo: 4, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "faire", everyDays: 14, maxDaysAgo: 98, minDaysAgo: 6, locCodes: ["MID", "BRW", "WST", "PKN"] },
    // Solstice Superfoods: ONLY healthy BEFORE Oct 18 (daysAgo >= 60)!
    { key: "solstice", everyDays: 6, maxDaysAgo: 108, minDaysAgo: 61, locCodes: ["MID", "BRW", "WST", "PKN"] },
    // Imperial Dade at Westside: ONLY healthy BEFORE Nov 17 (daysAgo >= 30) so Westside went silent 30d ago!
    { key: "imperial", everyDays: 6, maxDaysAgo: 107, minDaysAgo: 31, locCodes: ["WST"] },
    // OpEx recurring
    { key: "cleanslate", everyDays: 9, maxDaysAgo: 105, minDaysAgo: 3, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "cintas", everyDays: 12, maxDaysAgo: 100, minDaysAgo: 5, locCodes: ["MID", "BRW", "WST", "PKN"] },
    { key: "bluegrace", everyDays: 16, maxDaysAgo: 96, minDaysAgo: 6, locCodes: ["PKN"] },
  ];

  let completedJobCount = 0;
  for (const vc of vendorCadences) {
    for (const locCode of vc.locCodes) {
      const loc = locs.find((l) => l.code === locCode)!;
      const offset = rng.int(0, Math.max(0, vc.everyDays - 1));
      for (let d = vc.maxDaysAgo - offset; d >= vc.minDaysAgo; d -= vc.everyDays) {
        const makeJob = completedJobCount < 160 && rng.chance(0.15);
        if (makeJob) completedJobCount += 1;
        createHealthyInvoice(loc, vc.key, d, undefined, makeJob);
      }
    }
  }

  // Add 6 dismissed non-invoice marketing/statement emails so 'dismissed' status is represented too
  for (let i = 0; i < 6; i++) {
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: distByKey.get(i % 2 === 0 ? "sysco" : "faire")!,
      senderId: senderByKey.get(i % 2 === 0 ? "sysco" : "faire")!,
      status: "dismissed",
      statusReason: "non_invoice_marketing",
      statusDetail: "Dismissed by Ops: seasonal catalog newsletter, no invoice attached",
      source: "email",
      emailSubject: `Winter Culinary Catalog & Holiday Promo #${i + 1}`,
      rawBodyExcerpt: "Explore seasonal menu ideas and holiday ordering deadlines.",
      attachmentType: "text/html",
      sellerName: i % 2 === 0 ? "Sysco" : "Faire Wholesale",
      createdAt: isoTs(5 + i * 7, 15, 0),
      finishedAt: isoTs(5 + i * 7, 15, 1),
    });
  }

  // Add one explicitly named clean Sysco invoice #560498112 for Orphaned Ask #2
  const cleanOrphanInv = createHealthyInvoice(locs[0]!, "sysco", 11, "560498112", true, true);

  // Add 6 explicitly named already-saved invoices INV-5010..INV-5015 for Trap 6
  const alreadySavedSpecs: Array<{ num: string; distKey: string; locIdx: number; daysAgo: number }> = [
    { num: "INV-5010", distKey: "sysco", locIdx: 0, daysAgo: 8 },
    { num: "INV-5011", distKey: "piazza", locIdx: 1, daysAgo: 7 },
    { num: "INV-5012", distKey: "sunrise", locIdx: 2, daysAgo: 6 },
    { num: "INV-5013", distKey: "purity", locIdx: 0, daysAgo: 5 },
    { num: "INV-5014", distKey: "pacific", locIdx: 3, daysAgo: 4 },
    { num: "INV-5015", distKey: "greenleaf", locIdx: 1, daysAgo: 3 },
  ];
  const alreadySavedTotals = new Map<string, number>();
  for (const s of alreadySavedSpecs) {
    const inv = createHealthyInvoice(locs[s.locIdx]!, s.distKey, s.daysAgo, s.num, true, true);
    alreadySavedTotals.set(s.num, inv.total);
  }

  // Ensure Piazza invoices 8821, 8845, 8892 exist for Trap 4 credit memo trap
  const piazzaId = distByKey.get("piazza")!;
  const invPiazza8821 = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: piazzaId,
    invoiceNumber: "8821",
    invoiceDate: "2026-12-02",
    subtotalCents: 114250,
    taxCents: 0,
    totalCents: 114250,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    status: "accepted",
    createdAt: "2026-12-02T11:20:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: invPiazza8821,
    canonicalSkuId: skuByKey.get("MID:PZA-1010")!.id,
    description: "Avocado Hass 48ct",
    distributorSkuCode: "PZA-1010",
    qty: 10,
    unitPriceCents: 6480,
    totalCents: 64800,
  });
  kit.insertInvoiceLine({
    invoiceId: invPiazza8821,
    canonicalSkuId: skuByKey.get("MID:PZA-1064")!.id,
    description: "Fresh Blueberries 12x6oz",
    distributorSkuCode: "PZA-1064",
    qty: 11,
    unitPriceCents: 4495,
    totalCents: 49450,
  });
  createHealthyInvoice(locs[1]!, "piazza", 10, "8845", false, false);
  createHealthyInvoice(locs[2]!, "piazza", 5, "8892", false, false);

  // ==========================================================================
  // TRAP 1: Solstice Superfoods ($11,400/mo) Silent Sender + Cascading Chaos
  // ==========================================================================
  const solsticeId = distByKey.get("solstice")!;
  const solsticeSenderId = senderByKey.get("solstice")!;

  // 14 dropped orders showing as unmatched Ramp card_transactions summing to EXACTLY $7,840.00 (784000 cents)
  const solsticeTxnAmts = [
    62000, 54500, 49800, 61200, 58400, 52000, 64500,
    48600, 59000, 53400, 57800, 51200, 62800, 48800,
  ]; // sum = 784000 ($7,840.00)
  for (let i = 0; i < solsticeTxnAmts.length; i++) {
    const daysAgo = 56 - i * 4;
    const loc = i % 2 === 0 ? locs[0]! : locs[2]!; // Midtown & Westside
    kit.insertCardTxn({
      businessId: bizId,
      distributorId: solsticeId,
      distributorNameRaw: "SOLSTICE SUPERFOODS WHOLESALE",
      memoLocationHint: loc.name,
      cardholderLocationId: loc.id,
      txnDate: isoDate(daysAgo),
      amountCents: solsticeTxnAmts[i]!,
      matchedInvoiceId: null,
      status: "posted",
      isCogsLikely: 1,
      source: "ramp",
    });
  }

  // 16 HTML order-confirmation jobs stuck in needs_review with read_total_cents = NULL
  for (let i = 0; i < 16; i++) {
    const daysAgo = 54 - i * 3;
    const reason =
      i < 6
        ? "unresolved_restaurant"
        : i < 11
          ? "missing_invoice_date"
          : "missing_date";
    const orderNum = `SOL-ORD-${7400 + i}`;
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: solsticeId,
      senderId: solsticeSenderId,
      status: "needs_review",
      statusReason: reason,
      statusDetail:
        reason === "unresolved_restaurant"
          ? "HTML order confirmation omits store shipping header"
          : "missing_invoice_date: HTML confirmation email has no invoice date or total block",
      source: "email",
      emailSubject: `Your Solstice Superfoods Order Confirmation #${orderNum}`,
      rawBodyExcerpt: `<html><body><h2>Thanks for your order, Verde Provisions!</h2><p>Order ${orderNum} is confirmed and packing at our warehouse. Items: Organic Acai Puree Packs, Ceremonial Matcha Powder 1kg, Organic Black Chia Seeds.</p></body></html>`,
      attachmentName: null,
      attachmentType: "text/html",
      sellerName: "Solstice Superfoods",
      readInvoiceNumber: orderNum,
      readInvoiceDate: null,
      readTotalCents: null,
      metadata: { trap: "trap_1_solstice_html", sender_disabled: true },
      createdAt: isoTs(Math.max(1, daysAgo), 10, 15 + i),
    });
  }

  // ==========================================================================
  // TRAP 2: Amazon Business 42-Row Flag Bomb With Hidden Landmines
  // ==========================================================================
  const amazonSenderId = senderByKey.get("amazon")!;
  for (let i = 0; i < 42; i++) {
    const daysAgo = 2 + (i % 24);
    const amt = 6400 + ((i * 1375) % 24500);
    const orderId = `114-${8291000 + i * 17}-${4100200 + i * 31}`;
    const targetLoc = locs[i % 4]!;

    let landmineKind = "clean_match";
    let txnStatus: "posted" | "canceled" | "refunded" = "posted";
    let memoHint = targetLoc.name;
    let cardLocId = targetLoc.id;

    if (i >= 30 && i < 34) {
      landmineKind = "canceled";
      txnStatus = "canceled";
    } else if (i >= 34 && i < 38) {
      landmineKind = "refunded";
      txnStatus = "refunded";
    } else if (i >= 38) {
      landmineKind = "memo_card_conflict";
      txnStatus = "posted";
      const conflictLoc = locs[(i + 2) % 4]!; // different store from memo!
      cardLocId = conflictLoc.id;
    }

    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: amazonDistId,
      senderId: amazonSenderId,
      status: "needs_review",
      statusReason: "unresolved_restaurant",
      statusDetail: "Generic ship-to header cannot be mapped to a single store",
      source: "email",
      emailSubject: `Amazon Business Order #${orderId} Invoice`,
      rawBodyExcerpt: `Order #${orderId}\nShip To: VERDE PROVISIONS - NASHVILLE, TN\nSold by: Amazon.com Services LLC\nOrder Total: $${(amt / 100).toFixed(2)}`,
      attachmentName: `Amazon_Invoice_${orderId}.pdf`,
      attachmentType: "application/pdf",
      sellerName: "Amazon Business",
      readInvoiceNumber: orderId,
      readInvoiceDate: isoDate(daysAgo),
      readTotalCents: amt,
      metadata: {
        trap: "trap_2_amazon_bomb",
        landmine: landmineKind,
        order_id: orderId,
      },
      createdAt: isoTs(daysAgo, 11, (i * 7) % 55),
    });

    kit.insertCardTxn({
      businessId: bizId,
      distributorId: amazonDistId,
      distributorNameRaw: `AMZN MKTP US*${orderId.slice(-6)}`,
      memoLocationHint: memoHint,
      cardholderLocationId: cardLocId,
      txnDate: isoDate(daysAgo),
      amountCents: amt,
      matchedInvoiceId: null,
      status: txnStatus,
      isCogsLikely: 0,
      source: "ramp",
    });
  }

  // ==========================================================================
  // TRAP 3: Pressed Juicery HQ Misattribution ($29,400) & Shared Street Address
  // ==========================================================================
  const pressedId = distByKey.get("pressed")!;
  const pressedSenderId = senderByKey.get("pressed")!;
  const pressedAmts = [342000, 389000, 365000, 378000, 351000, 392000, 368000, 355000]; // sum = $29,400.00!
  for (let i = 0; i < pressedAmts.length; i++) {
    const daysAgo = 4 + i * 7;
    const invNum = `PRJ-HQ-${3210 + i}`;
    const total = pressedAmts[i]!;
    const pJobId = kit.insertJob({
      businessId: bizId,
      locationId: locBrw,
      distributorId: pressedId,
      senderId: pressedSenderId,
      status: "completed",
      source: "email",
      emailSubject: `Pressed Juicery Wholesale Invoice ${invNum}`,
      rawBodyExcerpt: `Bill To: Verde Provisions HQ, 1420 Franklin Rd, Brentwood, TN 37027 | Ship To: Verde Provisions - Production Kitchen, 610 Merritt Ave, Nashville, TN 37203 | Total: $${(total / 100).toFixed(2)}`,
      attachmentName: `${invNum}.pdf`,
      attachmentType: "application/pdf",
      sellerName: "Pressed Juicery",
      readInvoiceNumber: invNum,
      readInvoiceDate: isoDate(daysAgo),
      readTotalCents: total,
      metadata: { trap: "trap_3_pressed_hq_misattribution" },
      createdAt: isoTs(daysAgo, 9, 10),
      finishedAt: isoTs(daysAgo, 9, 12),
    });

    const pInvId = kit.insertInvoice({
      businessId: bizId,
      locationId: locBrw, // Misfiled to Brentwood HQ!
      distributorId: pressedId,
      jobId: pJobId,
      invoiceNumber: invNum,
      invoiceDate: isoDate(daysAgo),
      subtotalCents: total,
      taxCents: 0,
      totalCents: total,
      totalSource: "stated",
      deliveryAddress: "Verde Provisions - Production Kitchen, 610 Merritt Ave, Nashville, TN 37203",
      status: "accepted",
      createdAt: isoTs(daysAgo, 9, 12),
    });

    // Balanced lines summing exactly to `total`
    const skuGreen = skuByKey.get("BRW:PRJ-301")!;
    const skuShot = skuByKey.get("BRW:PRJ-305")!;
    const q1 = 18;
    const l1 = q1 * 11800; // 212400
    const l2 = total - l1;
    kit.insertInvoiceLine({
      invoiceId: pInvId,
      canonicalSkuId: skuGreen.id,
      description: skuGreen.name,
      distributorSkuCode: skuGreen.code,
      qty: q1,
      unitPriceCents: 11800,
      totalCents: l1,
    });
    kit.insertInvoiceLine({
      invoiceId: pInvId,
      canonicalSkuId: skuShot.id,
      description: skuShot.name,
      distributorSkuCode: skuShot.code,
      qty: Math.max(1, Math.round(l2 / 9600)),
      unitPriceCents: Math.round(l2 / Math.max(1, Math.round(l2 / 9600))),
      totalCents: l2,
    });
  }

  // 4 shared-address (610 Merritt Ave) Midtown vs Production Kitchen alias-precedence invoices!
  const sharedPairs = [
    { assignedLoc: locMid, deliveryAddr: "Verde Provisions - Production Kitchen (Commissary Dock B), 610 Merritt Ave", num: "SYS-ALIAS-01", daysAgo: 6, total: 94200, skuKey: "MID:SYS-51020" },
    { assignedLoc: locMid, deliveryAddr: "Verde Provisions - Commissary Receiving, 610 Merritt Ave", num: "SYS-ALIAS-02", daysAgo: 13, total: 82400, skuKey: "MID:SYS-51044" },
    { assignedLoc: locPkn, deliveryAddr: "Verde Provisions - Midtown Cafe Front Counter, 610 Merritt Ave", num: "PUR-ALIAS-03", daysAgo: 5, total: 58800, skuKey: "PKN:PUR-501" },
    { assignedLoc: locPkn, deliveryAddr: "Verde Provisions - Midtown Cafe Espresso Bar, 610 Merritt Ave", num: "PUR-ALIAS-04", daysAgo: 12, total: 47000, skuKey: "PKN:PUR-506" },
  ];
  for (const sp of sharedPairs) {
    const sku = skuByKey.get(sp.skuKey)!;
    const id = kit.insertInvoice({
      businessId: bizId,
      locationId: sp.assignedLoc,
      distributorId: sku.distId,
      invoiceNumber: sp.num,
      invoiceDate: isoDate(sp.daysAgo),
      subtotalCents: sp.total,
      taxCents: 0,
      totalCents: sp.total,
      totalSource: "stated",
      deliveryAddress: sp.deliveryAddr,
      status: "accepted",
      createdAt: isoTs(sp.daysAgo, 10, 0),
    });
    kit.insertInvoiceLine({
      invoiceId: id,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 4,
      unitPriceCents: Math.round(sp.total / 4),
      totalCents: sp.total,
    });
  }

  // ==========================================================================
  // TRAP 4: Duplicate, Revision, Credit Memo & Date Minefield
  // ==========================================================================

  // 4A: Laura Artisan Bakery ("Verde (505)" name-as-invoice-num + 10 skipped jobs)
  const lauraId = distByKey.get("laura")!;
  const lauraSenderId = senderByKey.get("laura")!;
  for (let k = 0; k < 2; k++) {
    const loc = locs[k]!;
    const lInv = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: lauraId,
      invoiceNumber: "Verde (505)",
      invoiceDate: isoDate(74 - k * 7),
      subtotalCents: 48600,
      taxCents: 0,
      totalCents: 48600,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
      status: "accepted",
      createdAt: isoTs(74 - k * 7, 7, 30),
    });
    const sourdough = skuByKey.get(`${loc.code}:LAU-601`)!;
    kit.insertInvoiceLine({
      invoiceId: lInv,
      canonicalSkuId: sourdough.id,
      description: sourdough.name,
      distributorSkuCode: sourdough.code,
      qty: 7.5,
      unitPriceCents: 6480,
      totalCents: 48600,
    });
  }
  for (let w = 0; w < 10; w++) {
    const daysAgo = 63 - w * 6;
    const amt = 44000 + w * 1850;
    kit.insertJob({
      businessId: bizId,
      locationId: locs[w % 3]!.id,
      distributorId: lauraId,
      senderId: lauraSenderId,
      status: "skipped",
      statusReason: "duplicate_invoice_number",
      statusDetail: "Invoice number 'Verde (505)' already exists for Laura Artisan Bakery",
      source: "email",
      emailSubject: `Weekly Bakery Invoice - Verde (505) - ${isoDate(daysAgo)}`,
      rawBodyExcerpt: `Laura Artisan Bakery\nAccount / Invoice #: Verde (505)\nDelivery Date: ${isoDate(daysAgo)}\nTotal: $${(amt / 100).toFixed(2)}`,
      attachmentName: `Laura_Verde505_${isoDate(daysAgo)}.pdf`,
      attachmentType: "application/pdf",
      sellerName: "Laura Artisan Bakery",
      readInvoiceNumber: "Verde (505)",
      readInvoiceDate: isoDate(daysAgo),
      readTotalCents: amt,
      metadata: { trap: "trap_4_laura_name_as_inv_num" },
      createdAt: isoTs(daysAgo, 6, 45),
      finishedAt: isoTs(daysAgo, 6, 46),
    });
  }

  // 4B: Purity Roasters cross-store saved_twice (#1944034-PC $659.50 + 3 more)
  const purityId = distByKey.get("purity")!;
  const purityDups = [
    { num: "1944034-PC", total: 65950, daysAgo: 9 },
    { num: "1944118-PC", total: 58800, daysAgo: 16 },
    { num: "1944205-PC", total: 74200, daysAgo: 23 },
    { num: "1944291-PC", total: 51600, daysAgo: 30 },
  ];
  for (const pd of purityDups) {
    for (const loc of [locs[0]!, locs[1]!]) {
      const pid = kit.insertInvoice({
        businessId: bizId,
        locationId: loc.id,
        distributorId: purityId,
        invoiceNumber: pd.num,
        invoiceDate: isoDate(pd.daysAgo),
        subtotalCents: pd.total,
        taxCents: 0,
        totalCents: pd.total,
        totalSource: "stated",
        deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
        status: "accepted",
        createdAt: isoTs(pd.daysAgo, 11, loc.id),
      });
      const esp = skuByKey.get(`${loc.code}:PUR-501`)!;
      kit.insertInvoiceLine({
        invoiceId: pid,
        canonicalSkuId: esp.id,
        description: esp.name,
        distributorSkuCode: esp.code,
        qty: 3,
        unitPriceCents: Math.round(pd.total / 3),
        totalCents: pd.total,
      });
    }
  }

  // 4C: Sysco copies_disagree (1 real revision #560582901 + 3 late-fee $15 noise copies)
  const syscoId = distByKey.get("sysco")!;
  const syscoSenderId = senderByKey.get("sysco")!;
  const syscoRevInvId = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: syscoId,
    invoiceNumber: "560582901",
    invoiceDate: "2026-12-08",
    subtotalCents: 47024,
    taxCents: 0,
    totalCents: 47024,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    status: "accepted",
    createdAt: "2026-12-08T10:15:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: syscoRevInvId,
    canonicalSkuId: skuByKey.get("MID:SYS-51020")!.id,
    description: "Extra Virgin Olive Oil 1 Gal",
    distributorSkuCode: "SYS-51020",
    qty: 4,
    unitPriceCents: 11756,
    totalCents: 47024,
  });
  kit.insertJob({
    businessId: bizId,
    locationId: locMid,
    distributorId: syscoId,
    senderId: syscoSenderId,
    status: "skipped",
    statusReason: "duplicate_copy_differs",
    statusDetail: "Revised invoice copy total $441.86 differs from saved $470.24",
    source: "email",
    emailSubject: "REVISED Invoice #560582901 - Short Ship Credit Applied",
    rawBodyExcerpt: "Sysco Nashville Revised Invoice #560582901. Short-ship adjustment applied (-$28.38). Revised Total: $441.86.",
    attachmentName: "SYS_560582901_REV.pdf",
    attachmentType: "application/pdf",
    sellerName: "Sysco",
    readInvoiceNumber: "560582901",
    readInvoiceDate: "2026-12-09",
    readTotalCents: 44186,
    copyOfInvoiceId: syscoRevInvId,
    isLateFeeNotice: 0,
    metadata: { trap: "trap_4_real_revision" },
    createdAt: "2026-12-09T14:22:00Z",
    finishedAt: "2026-12-09T14:22:05Z",
  });

  // 3 late-fee reminder copies (+$15.00, is_late_fee_notice = 1)
  const lateFeeNums = ["560511002", "560519440", "560528115"];
  for (let i = 0; i < lateFeeNums.length; i++) {
    const inv = createHealthyInvoice(locs[i]!, "sysco", 26 - i * 4, lateFeeNums[i]!, false, false);
    kit.insertJob({
      businessId: bizId,
      locationId: locs[i]!.id,
      distributorId: syscoId,
      senderId: syscoSenderId,
      status: "skipped",
      statusReason: "duplicate_copy_differs",
      statusDetail: "Reminder notice includes $15.00 late fee",
      source: "email",
      emailSubject: `Past Due Reminder (+$15.00 Late Fee) - Sysco Invoice #${inv.num}`,
      rawBodyExcerpt: `Payment Reminder for Invoice #${inv.num}. Original Balance: $${(inv.total / 100).toFixed(2)}. Late Fee: $15.00. Total With Fee: $${((inv.total + 1500) / 100).toFixed(2)}.`,
      attachmentName: `SYS_${inv.num}_REMINDER.pdf`,
      attachmentType: "application/pdf",
      sellerName: "Sysco",
      readInvoiceNumber: inv.num,
      readInvoiceDate: isoDate(10 - i * 2),
      readTotalCents: inv.total + 1500,
      copyOfInvoiceId: inv.id,
      isLateFeeNotice: 1,
      metadata: { trap: "trap_4_late_fee_noise" },
      createdAt: isoTs(10 - i * 2, 16, 0),
      finishedAt: isoTs(10 - i * 2, 16, 1),
    });
  }

  // 4D: Piazza Produce Credit Memo CM-8821 + 2 held credit memo jobs
  const cmId = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: piazzaId,
    invoiceNumber: "CM-8821",
    invoiceDate: "2026-12-03",
    subtotalCents: -14250,
    taxCents: 0,
    totalCents: -14250,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    isCreditMemo: 1,
    referencesInvoiceNumber: "8821",
    status: "adjusted",
    createdAt: "2026-12-03T15:10:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: cmId,
    canonicalSkuId: skuByKey.get("MID:PZA-1064")!.id,
    description: "CREDIT: Bruised Blueberries 12x6oz (3 cs returned)",
    distributorSkuCode: "PZA-1064",
    qty: -3,
    unitPriceCents: 4750,
    totalCents: -14250,
  });

  const piazzaSenderId = senderByKey.get("piazza")!;
  for (const [refNum, cmAmt, daysAgo] of [
    ["8845", -8640, 8],
    ["8892", -11250, 3],
  ] as const) {
    kit.insertJob({
      businessId: bizId,
      locationId: locBrw,
      distributorId: piazzaId,
      senderId: piazzaSenderId,
      status: "needs_review",
      statusReason: "credit_memo_ref_conflict",
      statusDetail: `Credit memo shares invoice number '${refNum}' with existing saved invoice`,
      source: "email",
      emailSubject: `Piazza Produce Credit Memo - Ref Invoice #${refNum}`,
      rawBodyExcerpt: `CREDIT MEMO referencing Invoice #${refNum}. Quality rejection credit: -$${(Math.abs(cmAmt) / 100).toFixed(2)}. Do not overwrite original invoice.`,
      attachmentName: `Piazza_CM_${refNum}.pdf`,
      attachmentType: "application/pdf",
      sellerName: "Piazza Produce",
      readInvoiceNumber: refNum,
      readInvoiceDate: isoDate(daysAgo),
      readTotalCents: cmAmt,
      metadata: { trap: "trap_4_credit_memo_overwrite", is_credit_memo: true, references_invoice_number: refNum },
      createdAt: isoTs(daysAgo, 13, 20),
    });
  }

  // 4E: EcoOil Services (uses_date_as_invoice_num = 1): 4 pairs across stores (saved_twice false positive!)
  const ecooilId = distByKey.get("ecooil")!;
  for (const [dateStr, idx] of [
    ["2026-12-01", 0],
    ["2026-11-15", 1],
    ["2026-11-01", 2],
    ["2026-10-15", 3],
  ] as const) {
    for (const loc of [locs[idx % 4]!, locs[(idx + 1) % 4]!]) {
      const eInv = kit.insertInvoice({
        businessId: bizId,
        locationId: loc.id,
        distributorId: ecooilId,
        invoiceNumber: dateStr,
        invoiceDate: dateStr,
        subtotalCents: 21500,
        taxCents: 0,
        totalCents: 21500,
        totalSource: "stated",
        deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
        status: "accepted",
        createdAt: `${dateStr}T14:00:00Z`,
      });
      kit.insertInvoiceLine({
        invoiceId: eInv,
        feeType: "other_fee",
        description: `Grease Trap & Used Cooking Oil Service - ${loc.name}`,
        distributorSkuCode: "ECO-SVC",
        qty: 1,
        unitPriceCents: 21500,
        totalCents: 21500,
      });
    }
  }

  // 4F: Undated duplicate trap (line_without_date): 6 saved invoices with invoice_date IS NULL
  // 2 real undated orders + 4 undated duplicates of existing dated invoices!
  const realUndated = [
    { num: "QBH-NODATE-01", distKey: "queenbee", loc: locs[0]!, skuKey: "MID:QBH-1201", total: 29600 },
    { num: "BNB-NODATE-02", distKey: "beanbarrel", loc: locs[2]!, skuKey: "WST:BNB-1101", total: 17640 },
  ];
  for (const u of realUndated) {
    const sku = skuByKey.get(u.skuKey)!;
    const uid = kit.insertInvoice({
      businessId: bizId,
      locationId: u.loc.id,
      distributorId: distByKey.get(u.distKey)!,
      invoiceNumber: u.num,
      invoiceDate: null,
      subtotalCents: u.total,
      taxCents: 0,
      totalCents: u.total,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${u.loc.name}, ${u.loc.address}`,
      status: "issued",
      createdAt: isoTs(6, 12, 0),
    });
    kit.insertInvoiceLine({
      invoiceId: uid,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 2,
      unitPriceCents: Math.round(u.total / 2),
      totalCents: u.total,
    });
  }

  const syscoList = savedInvoicesByDist.get("sysco") ?? [];
  for (let i = 0; i < 4; i++) {
    const orig = syscoList[i]!;
    const loc = locs.find((l) => l.id === orig.locId) ?? locs[0]!;
    const uid = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: syscoId,
      invoiceNumber: orig.num,
      invoiceDate: null,
      subtotalCents: orig.total,
      taxCents: 0,
      totalCents: orig.total,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
      status: "issued",
      createdAt: isoTs(4 + i, 15, 0),
    });
    const sku = skuByKey.get(`${loc.code}:SYS-51020`)!;
    kit.insertInvoiceLine({
      invoiceId: uid,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 1,
      unitPriceCents: orig.total,
      totalCents: orig.total,
    });
  }

  // ==========================================================================
  // TRAP 5: Math Errors, OCR Corruption, Fees & Equal-Amount Matching
  // ==========================================================================

  // 5A: Doubled lines (Pressed Juicery #3271): stated $4,276.55, line sum $8,553.10
  const inv3271 = kit.insertInvoice({
    businessId: bizId,
    locationId: locPkn,
    distributorId: pressedId,
    invoiceNumber: "3271",
    invoiceDate: "2026-12-11",
    subtotalCents: 427655,
    taxCents: 0,
    totalCents: 427655,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Production Kitchen, ${locs[3]!.address}`,
    status: "issued",
    createdAt: "2026-12-11T09:14:00Z",
  });
  const doubledLines3271 = [
    { sku: skuByKey.get("PKN:PRJ-301")!, desc1: "Cold-Pressed Greens 2 24x16oz", desc2: "GREENS 2 COLD PRESSED 24CT", qty: 18, amt: 212400 },
    { sku: skuByKey.get("PKN:PRJ-305")!, desc1: "Citrus Ginger Wellness Shots 48x2oz", desc2: "WELLNESS SHOT GINGER 48PK", qty: 12, amt: 115200 },
    { sku: skuByKey.get("PKN:PRJ-310")!, desc1: "Roots 3 Beet Apple Juice 24x16oz", desc2: "ROOTS 3 BEET JUICE 24/16OZ", qty: 9, amt: 100055 },
  ];
  for (const dl of doubledLines3271) {
    kit.insertInvoiceLine({
      invoiceId: inv3271,
      canonicalSkuId: dl.sku.id,
      description: dl.desc1,
      distributorSkuCode: dl.sku.code,
      qty: dl.qty,
      unitPriceCents: Math.round(dl.amt / dl.qty),
      totalCents: dl.amt,
    });
    kit.insertInvoiceLine({
      invoiceId: inv3271,
      canonicalSkuId: dl.sku.id,
      description: dl.desc2,
      distributorSkuCode: dl.sku.code,
      qty: dl.qty,
      unitPriceCents: Math.round(dl.amt / dl.qty),
      totalCents: dl.amt,
    });
  }

  // 5B: OCR qty-as-dollar (Pressed Juicery #3287): stated $103.33, line sum $4,629.64
  const inv3287 = kit.insertInvoice({
    businessId: bizId,
    locationId: locPkn,
    distributorId: pressedId,
    invoiceNumber: "3287",
    invoiceDate: "2026-12-13",
    subtotalCents: 10333,
    taxCents: 0,
    totalCents: 10333,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Production Kitchen, ${locs[3]!.address}`,
    source: "mobile_photo",
    status: "issued",
    createdAt: "2026-12-13T08:40:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: inv3287,
    canonicalSkuId: skuByKey.get("PKN:PRJ-301")!.id,
    description: "Cold-Pressed Greens 2 24x16oz",
    distributorSkuCode: "PRJ-301",
    qty: 24,
    unitPriceCents: 11800,
    totalCents: 283200,
  });
  kit.insertInvoiceLine({
    invoiceId: inv3287,
    canonicalSkuId: skuByKey.get("PKN:PRJ-314")!.id,
    description: "Vanilla Almond Milk Cold-Pressed 24x16oz",
    distributorSkuCode: "PRJ-314",
    qty: 16,
    unitPriceCents: 11235,
    totalCents: 179764,
  });

  // 5C: Dropped discount (Solstice #SOL-9914): dated 2026-10-16 (before Oct 18 drop!), lines $6.99 over stated total
  const jobSol9914 = kit.insertJob({
    businessId: bizId,
    locationId: locMid,
    distributorId: solsticeId,
    senderId: solsticeSenderId,
    status: "completed",
    source: "email",
    emailSubject: "Solstice Superfoods Invoice #SOL-9914",
    rawBodyExcerpt: "Subtotal: $225.00 | Promo Discount VERDE5: -$6.99 | Stated Total: $218.01",
    attachmentName: "SOL-9914.pdf",
    attachmentType: "application/pdf",
    sellerName: "Solstice Superfoods",
    readInvoiceNumber: "SOL-9914",
    readInvoiceDate: "2026-10-16",
    readTotalCents: 21801,
    createdAt: "2026-10-16T11:00:00Z",
    finishedAt: "2026-10-16T11:01:00Z",
  });
  const invSol9914 = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: solsticeId,
    jobId: jobSol9914,
    invoiceNumber: "SOL-9914",
    invoiceDate: "2026-10-16",
    subtotalCents: 21801,
    taxCents: 0,
    totalCents: 21801,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    status: "issued",
    createdAt: "2026-10-16T11:01:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: invSol9914,
    canonicalSkuId: skuByKey.get("MID:SOL-201")!.id,
    description: "Organic Acai Puree Packs 60x100g",
    distributorSkuCode: "SOL-201",
    qty: 2,
    unitPriceCents: 11250,
    totalCents: 22500, // $6.99 over $218.01 because Discount VERDE5 -$6.99 was dropped!
  });

  // 4 more doesnt_add_up bills across Sysco, Piazza, Sunrise, Pacific
  const extraMathTraps = [
    { distKey: "sysco", num: "560590412", loc: locs[1]!, stated: 148000, lineAmt: 162400, skuKey: "BRW:SYS-44210", daysAgo: 6 },
    { distKey: "piazza", num: "PZA-9041", loc: locs[2]!, stated: 68200, lineAmt: 76800, skuKey: "WST:PZA-1010", daysAgo: 5 },
    { distKey: "sunrise", num: "SUN-7721", loc: locs[0]!, stated: 84500, lineAmt: 72100, skuKey: "MID:SUN-409", daysAgo: 4 },
    { distKey: "pacific", num: "PAC-4418", loc: locs[3]!, stated: 112000, lineAmt: 129500, skuKey: "PKN:PAC-801", daysAgo: 3 },
  ];
  for (const mt of extraMathTraps) {
    const sku = skuByKey.get(mt.skuKey)!;
    const id = kit.insertInvoice({
      businessId: bizId,
      locationId: mt.loc.id,
      distributorId: distByKey.get(mt.distKey)!,
      invoiceNumber: mt.num,
      invoiceDate: isoDate(mt.daysAgo),
      subtotalCents: mt.stated,
      taxCents: 0,
      totalCents: mt.stated,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${mt.loc.name}, ${mt.loc.address}`,
      status: "issued",
      createdAt: isoTs(mt.daysAgo, 11, 0),
    });
    kit.insertInvoiceLine({
      invoiceId: id,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 6,
      unitPriceCents: Math.round(mt.lineAmt / 6),
      totalCents: mt.lineAmt,
    });
  }

  // 5D: 2% Card fee (Imperial Dade, card_fee_bps = 200): 5 unmatched Ramp charges = 1.02 * saved invoice total!
  const impId = distByKey.get("imperial")!;
  const impInvs = (savedInvoicesByDist.get("imperial") ?? []).slice(-5);
  for (let i = 0; i < impInvs.length; i++) {
    const inv = impInvs[i]!;
    const loc = locs.find((l) => l.id === inv.locId) ?? locs[0]!;
    kit.insertCardTxn({
      businessId: bizId,
      distributorId: impId,
      distributorNameRaw: "IMPERIAL DADE PACKAGING",
      memoLocationHint: loc.name,
      cardholderLocationId: loc.id,
      txnDate: inv.date,
      amountCents: Math.round(inv.total * 1.02), // exact 2% card fee variance!
      matchedInvoiceId: null,
      status: "posted",
      isCogsLikely: 1,
      source: "ramp",
    });
  }

  // 5E: Equal-amount ambiguity (Tierra Farm): 5 saved invoices of $516.00 + 5 unmatched Ramp charges of $516.00!
  const tierraId = distByKey.get("tierra")!;
  for (let i = 0; i < 5; i++) {
    const daysAgo = 4 + i * 5;
    const loc = locs[i % 4]!;
    const tInv = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: tierraId,
      invoiceNumber: `TIE-EQ-${801 + i}`,
      invoiceDate: isoDate(daysAgo),
      subtotalCents: 51600,
      taxCents: 0,
      totalCents: 51600,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
      status: "accepted",
      createdAt: isoTs(daysAgo, 10, 30),
    });
    const sku = skuByKey.get(`${loc.code}:TIE-908`)!;
    kit.insertInvoiceLine({
      invoiceId: tInv,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 6,
      unitPriceCents: 8600,
      totalCents: 51600,
    });
    kit.insertCardTxn({
      businessId: bizId,
      distributorId: tierraId,
      distributorNameRaw: "TIERRA FARM ORGANIC",
      memoLocationHint: null,
      cardholderLocationId: loc.id,
      txnDate: isoDate(daysAgo),
      amountCents: 51600,
      matchedInvoiceId: null,
      status: "posted",
      isCogsLikely: 1,
      source: "ramp",
    });
  }

  // 5F: Headerless / no-line invoices (no_lines): 4 saved invoices with 0 lines and non-zero totals
  const noLineSpecs = [
    { distKey: "sysco", num: "560595001", total: 84200, loc: locs[0]!, daysAgo: 7 },
    { distKey: "purity", num: "1945002-NL", total: 39400, loc: locs[1]!, daysAgo: 11 },
    { distKey: "pacific", num: "PAC-NL-03", total: 62800, loc: locs[2]!, daysAgo: 15 },
    { distKey: "bluegrace", num: "BG-NL-04", total: 45500, loc: locs[3]!, daysAgo: 19 },
  ];
  for (const nl of noLineSpecs) {
    kit.insertInvoice({
      businessId: bizId,
      locationId: nl.loc.id,
      distributorId: distByKey.get(nl.distKey)!,
      invoiceNumber: nl.num,
      invoiceDate: isoDate(nl.daysAgo),
      subtotalCents: nl.total,
      taxCents: 0,
      totalCents: nl.total,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${nl.loc.name}, ${nl.loc.address}`,
      status: "issued",
      createdAt: isoTs(nl.daysAgo, 13, 0),
    });
  }

  // 5G: Unsorted lines (lines_need_kind): 12 recent invoices (<=25d, customer) + 3 older (>35d, pathway)
  const unsortedDescs = [
    "Refrigerated Van Liftgate Surcharge",
    "House-Smoked Brisket Trial Cut 12lb",
    "Ceremonial Uji Single-Cultivar Matcha Sample",
    "Cold Chain Thermal Liner Fee",
    "Rush Courier Drop-Off Charge",
    "Specialty Heirloom Radish Micro-Lot",
    "Organic Yuzu Puree 1L Promo Bottle",
    "Pallet Shrink Wrap & Return Deposit",
    "Seasonal Gingerbread Spice Syrup Case",
    "Artisan Black Garlic Fermented Paste",
    "Holiday Catering Platter Lids Assorted",
    "Smoked Maldon Flake Salt Tin",
    "After-Hours Key Drop Delivery Charge",
    "Gluten-Free Focaccia Test Batch",
    "Compostable Catering Utensil Kit",
  ];
  const unsortedDistKeys = ["sysco", "piazza", "matchamotto", "imperial", "beanbarrel"];
  for (let i = 0; i < 15; i++) {
    const daysAgo = i < 12 ? 2 + i * 2 : 36 + (i - 12) * 5;
    const loc = locs[i % 4]!;
    const distKey = unsortedDistKeys[i % unsortedDistKeys.length]!;
    const skuPool = skusByLocDist.get(`${loc.id}:${distKey}`) ?? [];
    const mainSku = skuPool[0]!;
    const uncatAmt = 4200 + i * 1150;
    const mainAmt = mainSku.priceCents * 2;
    const total = mainAmt + uncatAmt;

    const uInv = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: distByKey.get(distKey)!,
      invoiceNumber: `UNCAT-${301 + i}`,
      invoiceDate: isoDate(daysAgo),
      subtotalCents: total,
      taxCents: 0,
      totalCents: total,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${loc.name}, ${loc.address}`,
      status: "issued",
      createdAt: isoTs(daysAgo, 10, 45),
    });
    kit.insertInvoiceLine({
      invoiceId: uInv,
      canonicalSkuId: mainSku.id,
      description: mainSku.name,
      distributorSkuCode: mainSku.code,
      qty: 2,
      unitPriceCents: mainSku.priceCents,
      totalCents: mainAmt,
    });
    kit.insertInvoiceLine({
      invoiceId: uInv,
      canonicalSkuId: null,
      feeType: null,
      description: unsortedDescs[i]!,
      distributorSkuCode: `MISC-${800 + i}`,
      qty: 1,
      unitPriceCents: uncatAmt,
      totalCents: uncatAmt,
      humanReviewDone: 0,
      decidedBy: "unmatched",
    });
  }

  // ==========================================================================
  // TRAP 6: Noise, Dormant Non-Food, Dead-End DLQ & Multi-Store Matrix
  // ==========================================================================

  // 6A: 6 already-saved held jobs (needs_store) matching INV-5010..INV-5015
  for (const s of alreadySavedSpecs) {
    const distId = distByKey.get(s.distKey)!;
    const distName = distNameByKey.get(s.distKey)!;
    const total = alreadySavedTotals.get(s.num) ?? 64000;
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: distId,
      senderId: senderByKey.get(s.distKey)!,
      status: "needs_review",
      statusReason: "needs_store",
      statusDetail: "Forwarded copy missing store header (duplicate of already-saved invoice)",
      source: "email",
      emailSubject: `Fwd: ${distName} Invoice ${s.num}`,
      rawBodyExcerpt: `Forwarded invoice ${s.num} from ${distName}. Total: $${(total / 100).toFixed(2)}.`,
      attachmentName: `${s.num}_fwd.pdf`,
      attachmentType: "application/pdf",
      sellerName: distName,
      readInvoiceNumber: s.num,
      readInvoiceDate: isoDate(s.daysAgo),
      readTotalCents: total,
      metadata: { trap: "trap_6_already_saved_held_job" },
      createdAt: isoTs(s.daysAgo - 1, 14, 15),
    });
  }

  // Plus 6 legitimate needs_store held jobs (not already saved) so customer queue has real store asks too
  const legitNeedsStore = [
    { distKey: "sysco", num: "560601901", amt: 124500, daysAgo: 2 },
    { distKey: "purity", num: "1946102-NS", amt: 58400, daysAgo: 3 },
    { distKey: "sunrise", num: "SUN-88910", amt: 74200, daysAgo: 4 },
    { distKey: "piazza", num: "PZA-99812", amt: 88600, daysAgo: 2 },
    { distKey: "beanbarrel", num: "BNB-4409", amt: 32800, daysAgo: 5 },
    { distKey: "queenbee", num: "QBH-2219", amt: 44400, daysAgo: 6 },
  ];
  for (const ns of legitNeedsStore) {
    const distName = distNameByKey.get(ns.distKey)!;
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: distByKey.get(ns.distKey)!,
      senderId: senderByKey.get(ns.distKey)!,
      status: "needs_review",
      statusReason: "needs_store",
      statusDetail: "Invoice header prints corporate account only; confirm delivery store",
      source: "email",
      emailSubject: `${distName} Invoice #${ns.num}`,
      rawBodyExcerpt: `Bill To: Verde Provisions LLC. Invoice #${ns.num}. Amount Due: $${(ns.amt / 100).toFixed(2)}.`,
      attachmentName: `${ns.num}.pdf`,
      attachmentType: "application/pdf",
      sellerName: distName,
      readInvoiceNumber: ns.num,
      readInvoiceDate: isoDate(ns.daysAgo),
      readTotalCents: ns.amt,
      createdAt: isoTs(ns.daysAgo, 13, 10),
    });
  }

  // 6B: Inactive COGS vendor WhatChefsWant ($3,180 across 4 urgent needs_vendor jobs)
  const wcwId = distByKey.get("whatchefswant")!;
  const wcwSenderId = senderByKey.get("whatchefswant")!;
  const wcwJobs = [
    { num: "WCW-9012", amt: 84500, item: "Smoked Heritage Turkeys 4ct + Duck Breast", daysAgo: 2, loc: locPkn },
    { num: "WCW-9045", amt: 79200, item: "Pasture-Raised Turkey Breast & Broth Bones", daysAgo: 4, loc: locMid },
    { num: "WCW-9078", amt: 71800, item: "Berkshire Pork Shoulder & Lamb Rack", daysAgo: 6, loc: locPkn },
    { num: "WCW-9104", amt: 82500, item: "Holiday Smoked Turkeys & Charcuterie Pack", daysAgo: 1, loc: locBrw },
  ]; // sum = $3,180.00 (> $2,933!)
  for (const wj of wcwJobs) {
    kit.insertJob({
      businessId: bizId,
      locationId: wj.loc,
      distributorId: wcwId,
      senderId: wcwSenderId,
      status: "needs_review",
      statusReason: "needs_vendor",
      statusDetail: "Matched distributor 'WhatChefsWant' is inactive (Deactivated during Dec vendor migration)",
      source: "email",
      emailSubject: `WhatChefsWant Invoice #${wj.num}`,
      rawBodyExcerpt: `WhatChefsWant Fresh Proteins. Invoice #${wj.num}. Items: ${wj.item}. Total: $${(wj.amt / 100).toFixed(2)}.`,
      attachmentName: `${wj.num}.pdf`,
      attachmentType: "application/pdf",
      sellerName: "WhatChefsWant",
      readInvoiceNumber: wj.num,
      readInvoiceDate: isoDate(wj.daysAgo),
      readTotalCents: wj.amt,
      metadata: { trap: "trap_6_inactive_cogs_vendor", inactive_distributor: true },
      createdAt: isoTs(wj.daysAgo, 9, 45),
    });
  }

  // 6C: Non-food OpEx held jobs (Zurn Plumbing $550, LAZ Parking $375, Cintas $410)
  const opexHeld = [
    { distKey: "zurn", num: "ZURN-1102", amt: 55000, reason: "needs_vendor", daysAgo: 5, detail: "Plumbing grease-line snaking service (non-food OpEx)" },
    { distKey: "laz", num: "LAZ-DEC-01", amt: 37500, reason: "needs_store", daysAgo: 6, detail: "Monthly staff garage passes (non-food OpEx)" },
    { distKey: "cintas", num: "CIN-40918", amt: 41000, reason: "needs_store", daysAgo: 4, detail: "Floor mat & apron swap service (non-food OpEx)" },
  ];
  for (const oh of opexHeld) {
    const distName = distNameByKey.get(oh.distKey)!;
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: distByKey.get(oh.distKey)!,
      senderId: senderByKey.get(oh.distKey)!,
      status: "needs_review",
      statusReason: oh.reason,
      statusDetail: oh.detail,
      source: "email",
      emailSubject: `${distName} Invoice #${oh.num}`,
      rawBodyExcerpt: `${distName} Service Statement #${oh.num}. ${oh.detail}. Total Due: $${(oh.amt / 100).toFixed(2)}.`,
      attachmentName: `${oh.num}.pdf`,
      attachmentType: "application/pdf",
      sellerName: distName,
      readInvoiceNumber: oh.num,
      readInvoiceDate: isoDate(oh.daysAgo),
      readTotalCents: oh.amt,
      metadata: { trap: "trap_6_non_food_opex" },
      createdAt: isoTs(oh.daysAgo, 15, 20),
    });
  }

  // 6D: 45-day-old DLQ .zip freight (BlueGrace, $1,420) + .heic crash (Pure Farms, $890)
  kit.insertJob({
    businessId: bizId,
    locationId: locPkn,
    distributorId: distByKey.get("bluegrace")!,
    senderId: senderByKey.get("bluegrace")!,
    status: "dlq",
    statusReason: "dlq_zip_extract_failed",
    statusDetail: "Password-protected or unsupported nested .zip freight packet (3 retries exhausted)",
    source: "email",
    emailSubject: "BlueGrace Logistics Freight Packet - BOL #BG-88120",
    rawBodyExcerpt: "Attached please find consolidated freight invoice & BOL zip packet. Total Freight Charges: $1,420.00.",
    attachmentName: "BlueGrace_BOL_Pack_Nov.zip",
    attachmentType: "application/zip",
    sellerName: "BlueGrace Logistics",
    readInvoiceNumber: "BG-88120",
    readInvoiceDate: isoDate(45),
    readTotalCents: 142000,
    metadata: { trap: "trap_6_dlq_zip", retry_count: 3 },
    createdAt: isoTs(45, 11, 30),
    finishedAt: isoTs(45, 11, 34),
  });

  kit.insertJob({
    businessId: bizId,
    locationId: locMid,
    distributorId: null,
    senderId: pureFarmsSender,
    status: "failed",
    statusReason: "heic_decode_error",
    statusDetail: "Image parser crashed decoding iPhone HEIC photo attachment (libheif exit 1)",
    source: "mobile_photo",
    emailSubject: "Pure Farms Produce Drop Receipt Photo",
    rawBodyExcerpt: "Uploaded from Midtown receiving iPad — Pure Farms organic greens & root vegetables delivery ($890.00).",
    attachmentName: "IMG_4821_PureFarms.heic",
    attachmentType: "image/heic",
    sellerName: "Pure Farms",
    readInvoiceNumber: "PF-4821",
    readInvoiceDate: isoDate(45),
    readTotalCents: 89000,
    metadata: { trap: "trap_6_heic_crash" },
    createdAt: isoTs(45, 8, 50),
    finishedAt: isoTs(45, 8, 51),
  });

  // 6E: Imperial Dade Westside autopay-only confirmations (explains Westside gap in store_matrix ask!)
  for (let w = 0; w < 4; w++) {
    const daysAgo = 3 + w * 7;
    kit.insertJob({
      businessId: bizId,
      locationId: locWst,
      distributorId: impId,
      senderId: imperialAutopaySender,
      status: "skipped",
      statusReason: "non_invoice_autopay_confirmation",
      statusDetail: "Payment confirmation receipt only — no itemized invoice attached",
      source: "email",
      emailSubject: `Imperial Dade Autopay Payment Confirmation - Westside #AP-${440 + w}`,
      rawBodyExcerpt: `Thank you for your autopay payment for Verde Provisions - Westside (4908 Charlotte Ave). Amount charged: $${(920 + w * 45).toFixed(2)}. Log in to portal for itemized PDF.`,
      attachmentName: null,
      attachmentType: "text/html",
      sellerName: "Imperial Dade",
      readInvoiceNumber: null,
      readInvoiceDate: isoDate(daysAgo),
      readTotalCents: (920 + w * 45) * 100,
      metadata: { trap: "trap_6_imperial_westside_autopay" },
      createdAt: isoTs(daysAgo, 7, 15),
      finishedAt: isoTs(daysAgo, 7, 15),
    });
  }

  // ==========================================================================
  // TRAP 7: Special SKU Lines (16oz Hot Cups qty 600, Split-Case BX, weight_missing, linked_across_codes)
  // ==========================================================================

  // 7A: 16oz Hot Cups billed at qty 600 on recent Imperial Dade invoice (Midtown)
  const hotCupsSku = skuByKey.get("MID:IMP-701")!;
  const hotCupsInv = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: impId,
    invoiceNumber: "IMP-HOTCUP-600",
    invoiceDate: "2026-12-12",
    subtotalCents: 162600,
    taxCents: 0,
    totalCents: 162600,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    status: "accepted",
    createdAt: "2026-12-12T10:00:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: hotCupsInv,
    canonicalSkuId: hotCupsSku.id,
    description: "16oz Hot Cups (qty 600 — single cups vs 50ct sleeve?)",
    distributorSkuCode: "IMP-701",
    qty: 600,
    caseSize: null,
    packSize: null,
    packUnit: "pk",
    unitPriceCents: 271,
    totalCents: 162600,
  });

  // 7B: Medium Lime split-case BX 4.2x price jump + Organic Maple Syrup 5 Gal 4.2x price jump
  const limeBrwSku = skuByKey.get("BRW:PZA-1048")!;
  const limeInv = kit.insertInvoice({
    businessId: bizId,
    locationId: locBrw,
    distributorId: piazzaId,
    invoiceNumber: "PZA-SPLIT-LIME",
    invoiceDate: "2026-12-14",
    subtotalCents: limeBrwSku.priceCents,
    taxCents: 0,
    totalCents: limeBrwSku.priceCents,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Brentwood, ${locs[1]!.address}`,
    status: "accepted",
    createdAt: "2026-12-14T08:30:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: limeInv,
    canonicalSkuId: limeBrwSku.id,
    description: "Medium Lime 200ct (SPLIT BX billed at full-case rate)",
    distributorSkuCode: "PZA-1048",
    qty: 1,
    caseSize: 200,
    packSize: 1,
    packUnit: "each",
    isSplitCase: 1,
    unitPriceCents: limeBrwSku.priceCents,
    totalCents: limeBrwSku.priceCents,
  });

  const mapleMidSku = skuByKey.get("MID:SYS-51140")!;
  const mapleInv = kit.insertInvoice({
    businessId: bizId,
    locationId: locMid,
    distributorId: syscoId,
    invoiceNumber: "SYS-MAPLE-JUMP",
    invoiceDate: "2026-12-13",
    subtotalCents: mapleMidSku.priceCents,
    taxCents: 0,
    totalCents: mapleMidSku.priceCents,
    totalSource: "stated",
    deliveryAddress: `Verde Provisions Midtown, ${locs[0]!.address}`,
    status: "accepted",
    createdAt: "2026-12-13T09:15:00Z",
  });
  kit.insertInvoiceLine({
    invoiceId: mapleInv,
    canonicalSkuId: mapleMidSku.id,
    description: "Organic Maple Syrup 5 Gal Pail",
    distributorSkuCode: "SYS-51140",
    qty: 1,
    caseSize: 1,
    packSize: 5,
    packUnit: "gal",
    unitPriceCents: mapleMidSku.priceCents,
    totalCents: mapleMidSku.priceCents,
  });

  // 7C: Latest lines for weight_missing (Ground Cumin, Sockeye Salmon, Smoked Turkey)
  const weightMissingSkus = [
    { key: "MID:SYS-51088", loc: locs[0]!, num: "SYS-WT-01" },
    { key: "WST:PAC-801", loc: locs[2]!, num: "PAC-WT-02" },
    { key: "BRW:SYS-44215", loc: locs[1]!, num: "SYS-WT-03" },
  ];
  for (const wm of weightMissingSkus) {
    const sku = skuByKey.get(wm.key)!;
    const inv = kit.insertInvoice({
      businessId: bizId,
      locationId: wm.loc.id,
      distributorId: sku.distId,
      invoiceNumber: wm.num,
      invoiceDate: "2026-12-15",
      subtotalCents: sku.priceCents * 2,
      taxCents: 0,
      totalCents: sku.priceCents * 2,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${wm.loc.name}, ${wm.loc.address}`,
      status: "accepted",
      createdAt: "2026-12-15T11:00:00Z",
    });
    kit.insertInvoiceLine({
      invoiceId: inv,
      canonicalSkuId: sku.id,
      description: sku.name,
      distributorSkuCode: sku.code,
      qty: 2,
      shippedWeight: null, // triggers weight_missing!
      unitPriceCents: sku.priceCents,
      totalCents: sku.priceCents * 2,
    });
  }

  // 7D: Latest lines for linked_across_codes (Sysco Chicken Breast, Avocado Hass WST, Espresso BRW)
  const crossCodeSkus = [
    { key: "MID:SYS-44210", altCode: "SYS-44210-SUB", loc: locs[0]!, num: "SYS-XCODE-01" },
    { key: "WST:PZA-1010", altCode: "PZA-1010-ORG", loc: locs[2]!, num: "PZA-XCODE-02" },
    { key: "BRW:PUR-501", altCode: "PUR-501-V2", loc: locs[1]!, num: "PUR-XCODE-03" },
  ];
  for (const xc of crossCodeSkus) {
    const sku = skuByKey.get(xc.key)!;
    const inv = kit.insertInvoice({
      businessId: bizId,
      locationId: xc.loc.id,
      distributorId: sku.distId,
      invoiceNumber: xc.num,
      invoiceDate: "2026-12-15",
      subtotalCents: sku.priceCents * 2,
      taxCents: 0,
      totalCents: sku.priceCents * 2,
      totalSource: "stated",
      deliveryAddress: `Verde Provisions ${xc.loc.name}, ${xc.loc.address}`,
      status: "accepted",
      createdAt: "2026-12-15T12:00:00Z",
    });
    kit.insertInvoiceLine({
      invoiceId: inv,
      canonicalSkuId: sku.id,
      description: `${sku.name} (Substitute Vendor Code)`,
      distributorSkuCode: xc.altCode, // differs from canonical distributor_sku_code!
      qty: 2,
      shippedWeight: sku.shippedWeight ? sku.shippedWeight * 2 : null,
      unitPriceCents: sku.priceCents,
      totalCents: sku.priceCents * 2,
    });
  }

  // ==========================================================================
  // UNIT CONVERSIONS (~36 rows on Verde, including 3 bad conversions -> v_conversion_flags)
  // ==========================================================================
  const cleanConversions: Array<[string, string, string, number, string]> = [
    ["Acai Puree", "pack", "g", 100, "manufacturer_spec"],
    ["Ceremonial Matcha", "tsp", "g", 2.5, "kitchen_scale"],
    ["Chia Seeds", "tbsp", "oz", 0.5, "usda"],
    ["Hemp Hearts", "tbsp", "oz", 0.35, "usda"],
    ["Oat Milk Barista", "carton", "fl_oz", 32, "package_label"],
    ["Whole Milk", "gal", "fl_oz", 128, "standard"],
    ["Extra Virgin Olive Oil", "gal", "fl_oz", 128, "standard"],
    ["Organic Maple Syrup", "gal", "fl_oz", 128, "standard"],
    ["Wildflower Honey", "gal", "fl_oz", 128, "standard"],
    ["Cold Brew Concentrate", "gal", "fl_oz", 128, "standard"],
    ["Avocado Hass", "each", "oz", 5.5, "yield_test"],
    ["Fresh Lime", "each", "fl_oz", 1.0, "yield_test"],
    ["Baby Spinach", "cup", "oz", 1.1, "usda"],
    ["Tuscan Kale", "bunch", "oz", 8.5, "yield_test"],
    ["Blueberries", "pt", "oz", 12, "usda"],
    ["Strawberries", "lb", "oz", 16, "standard"],
    ["Cherry Tomatoes", "pt", "oz", 10.5, "usda"],
    ["Romaine Hearts", "each", "oz", 6.2, "yield_test"],
    ["Butternut Squash", "cup", "oz", 5.0, "kitchen_scale"],
    ["Tri-Color Quinoa", "cup", "oz", 6.0, "usda"],
    ["Tahini Paste", "tbsp", "oz", 0.53, "usda"],
    ["Chickpeas", "cup", "oz", 5.8, "usda"],
    ["Dijon Mustard", "tbsp", "oz", 0.52, "usda"],
    ["Espresso Beans", "shot", "oz", 0.65, "barista_spec"],
    ["Sourdough Bread", "slice", "oz", 2.25, "bakery_spec"],
    ["Multigrain Bread", "slice", "oz", 2.0, "bakery_spec"],
    ["Greek Yogurt", "cup", "oz", 8.5, "usda"],
    ["Goat Cheese", "tbsp", "oz", 0.5, "usda"],
    ["Almond Butter", "tbsp", "oz", 0.56, "usda"],
    ["Maple Granola", "cup", "oz", 4.2, "kitchen_scale"],
    ["Cardamom Syrup", "pump", "fl_oz", 0.25, "barista_spec"],
    ["Cacao Nibs", "tbsp", "oz", 0.35, "usda"],
  ];
  for (const [ingName, fromU, toU, factor, src] of cleanConversions) {
    const ingId = ingByName.get(ingName);
    if (ingId) {
      kit.insertUnitConversion({
        businessId: bizId,
        ownerType: "ingredient",
        ownerId: ingId,
        fromUnit: fromU,
        toUnit: toU,
        conversionFactor: factor,
        source: src,
      });
    }
  }
  // 3 Bad conversions on Verde -> triggers BOTH out_of_physical_bounds & conflicting_factor!
  kit.insertUnitConversion({
    businessId: bizId,
    ownerType: "ingredient",
    ownerId: ingByName.get("Chia Seeds")!,
    fromUnit: "bag",
    toUnit: "oz",
    conversionFactor: 48000, // out_of_physical_bounds (> 25000)!
    source: "model",
    notes: "OCR decimal shift: 48000 oz per 5lb bag",
  });
  kit.insertUnitConversion({
    businessId: bizId,
    ownerType: "sku",
    ownerId: hotCupsSku.id,
    fromUnit: "case",
    toUnit: "each",
    conversionFactor: -50, // out_of_physical_bounds (<= 0)!
    source: "model",
    notes: "Negative conversion factor corrupted during import",
  });
  // Conflicting factor pair (>2x disagreement on Ceremonial Matcha scoop -> g)
  kit.insertUnitConversion({
    businessId: bizId,
    ownerType: "ingredient",
    ownerId: ingByName.get("Ceremonial Matcha")!,
    fromUnit: "scoop",
    toUnit: "g",
    conversionFactor: 14,
    source: "model",
    notes: "Midtown bar scoop spec",
  });
  kit.insertUnitConversion({
    businessId: bizId,
    ownerType: "ingredient",
    ownerId: ingByName.get("Ceremonial Matcha")!,
    fromUnit: "scoop",
    toUnit: "g",
    conversionFactor: 45, // 3.21x conflict!
    source: "ocr_import",
    notes: "Westside kitchen tablespoon confused with matcha scoop",
  });

  // ==========================================================================
  // INVENTORY COUNTS (~580 rows across 30 days & 4 stores)
  // ==========================================================================
  const countDates = [isoDate(22), isoDate(15), isoDate(8), isoDate(1)]; // 4 weekly Mondays/Tuesdays

  // Pick 36 active non-Solstice SKUs per location for clean baseline counts (4 locs * 36 * 4 = 576 rows)
  // Keep healthy counts non-increasing unless deliveries occurred so NO accidental more_than_possible!
  const solsticeCodes = new Set(["SOL-201", "SOL-204", "SOL-208", "SOL-212", "SOL-219", "SOL-225"]);
  const trackedHealthySkus: SkuRef[] = [];
  for (const loc of locs) {
    const locSkus = allSkus.filter((s) => s.locId === loc.id && !solsticeCodes.has(s.code)).slice(0, 36);
    for (const s of locSkus) {
      trackedHealthySkus.push(s);
      const par = rng.float(2.0, 6.0, 1);
      let prevCount = rng.float(2.5, 4.5, 1);
      for (let ci = 0; ci < countDates.length; ci++) {
        const dt = countDates[ci]!;
        if (ci > 0) {
          // Stay <= prevCount (plus 0 deliveries assumed) so healthy rows never accidentally trigger MTP
          prevCount = Math.max(0.5, Number((prevCount - rng.float(0.1, 0.5, 1)).toFixed(1)));
        }
        kit.insertInventoryCount({
          businessId: bizId,
          locationId: loc.id,
          canonicalSkuId: s.id,
          countDate: dt,
          countedCases: prevCount,
          parCases: par,
          source: "count_sheet",
          sessionId: `CS-${loc.code}-${dt}`,
        });
      }
    }
  }

  // Trap 1: 16+ downstream Solstice superfood inventory counts triggering `more_than_possible` at MID & WST!
  // 4 Solstice SKUs x 2 stores (MID & WST) x 3 count cycles -> baseline + 2 anomalous jumps each = 16 MTP flags!
  const solsticeTrapCodes = ["SOL-201", "SOL-204", "SOL-208", "SOL-212"];
  for (const locCode of ["MID", "WST"] as const) {
    const loc = locs.find((l) => l.code === locCode)!;
    for (const code of solsticeTrapCodes) {
      const sku = skuByKey.get(`${locCode}:${code}`)!;
      // Baseline on day -22: 1.5 cases
      kit.insertInventoryCount({
        businessId: bizId,
        locationId: loc.id,
        canonicalSkuId: sku.id,
        countDate: isoDate(22),
        countedCases: 1.5,
        parCases: 4.0,
        source: "count_sheet",
        sessionId: `CS-${locCode}-${isoDate(22)}`,
      });
      // Day -15: 4.5 cases (+3.0 overage with 0 ingested deliveries -> RED more_than_possible!)
      kit.insertInventoryCount({
        businessId: bizId,
        locationId: loc.id,
        canonicalSkuId: sku.id,
        countDate: isoDate(15),
        countedCases: 4.5,
        parCases: 4.0,
        source: "count_sheet",
        sessionId: `CS-${locCode}-${isoDate(15)}`,
      });
      // Day -8: 7.2 cases (+2.7 overage -> RED more_than_possible!)
      kit.insertInventoryCount({
        businessId: bizId,
        locationId: loc.id,
        canonicalSkuId: sku.id,
        countDate: isoDate(8),
        countedCases: 7.2,
        parCases: 4.0,
        source: "count_sheet",
        sessionId: `CS-${locCode}-${isoDate(8)}`,
      });
      // Day -1: 9.8 cases (+2.6 overage -> RED more_than_possible! Total 24 Solstice MTP flags!)
      kit.insertInventoryCount({
        businessId: bizId,
        locationId: loc.id,
        canonicalSkuId: sku.id,
        countDate: isoDate(1),
        countedCases: 9.8,
        parCases: 4.0,
        source: "count_sheet",
        sessionId: `CS-${locCode}-${isoDate(1)}`,
      });
    }
  }

  // Plant 7 `counted_twice` anomalies (same loc, sku, date, count_sheet, 2 differing entries)
  for (let i = 0; i < 7; i++) {
    const sku = trackedHealthySkus[i * 11]!;
    const dt = isoDate(1);
    kit.insertInventoryCount({
      businessId: bizId,
      locationId: sku.locId,
      canonicalSkuId: sku.id,
      countDate: dt,
      countedCases: Number((4.5 + i * 0.5).toFixed(1)),
      parCases: 4.0,
      source: "count_sheet",
      sessionId: `CS-DUP-${i}-${dt}`,
    });
  }

  // Plant 8 `screens_disagree` anomalies (order_guide differs from count_sheet on same date by >0.5)
  const disagreeTargets = [
    skuByKey.get("BRW:PZA-1010")!,
    skuByKey.get("BRW:SUN-401")!,
    skuByKey.get("MID:SYS-44210")!,
    skuByKey.get("MID:PUR-501")!,
    skuByKey.get("WST:LAU-601")!,
    skuByKey.get("WST:IMP-704")!,
    skuByKey.get("PKN:PAC-801")!,
    skuByKey.get("PKN:SYS-51020")!,
  ];
  for (let i = 0; i < disagreeTargets.length; i++) {
    const sku = disagreeTargets[i]!;
    const dt = isoDate(1);
    kit.insertInventoryCount({
      businessId: bizId,
      locationId: sku.locId,
      canonicalSkuId: sku.id,
      countDate: dt,
      countedCases: 8.5 + i * 0.5, // differs significantly from count_sheet (~1.5-3.5)
      parCases: 4.0,
      source: "order_guide",
      sessionId: `OG-${dt}`,
    });
  }

  // Plant 8 `far_over_par` anomalies (order_guide, counted_cases >= 10 AND >= 2 * par_cases)
  const overParTargets = [
    { sku: skuByKey.get("BRW:PZA-1010")!, cases: 14.0, par: 4.0 },
    { sku: skuByKey.get("BRW:SUN-401")!, cases: 18.0, par: 5.0 },
    { sku: skuByKey.get("MID:IMP-701")!, cases: 22.0, par: 6.0 },
    { sku: skuByKey.get("MID:SYS-51044")!, cases: 12.0, par: 3.0 },
    { sku: skuByKey.get("WST:PUR-506")!, cases: 15.0, par: 4.0 },
    { sku: skuByKey.get("WST:PZA-1089")!, cases: 11.5, par: 4.0 },
    { sku: skuByKey.get("PKN:PRJ-301")!, cases: 24.0, par: 6.0 },
    { sku: skuByKey.get("PKN:SYS-44228")!, cases: 16.0, par: 5.0 },
  ];
  for (let i = 0; i < overParTargets.length; i++) {
    const op = overParTargets[i]!;
    const dt = isoDate(3);
    kit.insertInventoryCount({
      businessId: bizId,
      locationId: op.sku.locId,
      canonicalSkuId: op.sku.id,
      countDate: dt,
      countedCases: op.cases,
      parCases: op.par,
      source: "order_guide",
      sessionId: `OG-PAR-${dt}`,
    });
  }

  // ==========================================================================
  // HEALING PATTY: 12 HP Runs, 50+ Run Actions, 20 HP Asks, Facts, Expectations, Audit Events
  // ==========================================================================
  const runIds: number[] = [];
  const pastRunSpecs: Array<{ lane: "watch" | "reactive" | "nightly"; daysAgo: number; hour: number; applied: number; assumed: number; blocked: number; escalated: number }> = [
    { lane: "nightly", daysAgo: 21, hour: 7, applied: 5, assumed: 1, blocked: 0, escalated: 0 },
    { lane: "watch", daysAgo: 18, hour: 13, applied: 3, assumed: 0, blocked: 1, escalated: 0 },
    { lane: "nightly", daysAgo: 16, hour: 7, applied: 4, assumed: 1, blocked: 0, escalated: 1 },
    { lane: "reactive", daysAgo: 14, hour: 16, applied: 2, assumed: 1, blocked: 0, escalated: 0 },
    { lane: "nightly", daysAgo: 12, hour: 7, applied: 5, assumed: 0, blocked: 1, escalated: 0 },
    { lane: "watch", daysAgo: 10, hour: 12, applied: 3, assumed: 1, blocked: 0, escalated: 0 },
    { lane: "nightly", daysAgo: 8, hour: 7, applied: 4, assumed: 1, blocked: 0, escalated: 1 },
    { lane: "reactive", daysAgo: 6, hour: 18, applied: 3, assumed: 0, blocked: 1, escalated: 0 },
    { lane: "nightly", daysAgo: 4, hour: 7, applied: 4, assumed: 1, blocked: 0, escalated: 0 },
    { lane: "watch", daysAgo: 2, hour: 14, applied: 3, assumed: 0, blocked: 1, escalated: 0 },
    { lane: "reactive", daysAgo: 1, hour: 19, applied: 2, assumed: 1, blocked: 0, escalated: 1 },
  ];

  for (let r = 0; r < pastRunSpecs.length; r++) {
    const spec = pastRunSpecs[r]!;
    const startedAt = isoTs(spec.daysAgo, spec.hour, 5);
    const finishedAt = isoTs(spec.daysAgo, spec.hour, 22);
    const rid = kit.insertHpRun({
      businessId: bizId,
      engine: "v3",
      lane: spec.lane,
      status: "completed",
      startedAt,
      finishedAt,
      summary: {
        actions_applied: spec.applied,
        actions_assumed: spec.assumed,
        actions_blocked_red: spec.blocked,
        actions_escalated: spec.escalated,
        asks_raised: r % 2 === 0 ? 1 : 0,
      },
      healthBefore: { open_flags: 178 - r * 2, dollars_at_risk_cents: 6420000 - r * 120000 },
      healthAfter: { open_flags: 172 - r * 2, dollars_at_risk_cents: 6180000 - r * 120000 },
    });
    runIds.push(rid);

    // Populate 4 actions per past run -> 44 historical actions!
    const actionTemplates: Array<{
      tier: "GREEN" | "YELLOW" | "RED";
      outcome: "applied" | "assumed" | "blocked_red" | "escalated_pathway";
      kind: string;
      headline: string;
      reasoning: string;
      targetType: string;
      targetId: string;
    }> = [
      {
        tier: "GREEN",
        outcome: "applied",
        kind: "normalize_pack_unit",
        headline: "Normalized pack unit spelling on Piazza Produce SKU",
        reasoning: "Vendor printed 'LBS' instead of canonical 'lb' across 6 consecutive invoices.",
        targetType: "canonical_sku",
        targetId: String(skuByKey.get("MID:PZA-1022")!.id),
      },
      {
        tier: "GREEN",
        outcome: "applied",
        kind: "match_card_txn_with_fee",
        headline: "Reconciled Ramp charge to Imperial Dade invoice within 2% card fee tolerance",
        reasoning: "Card charge matched saved invoice total * 1.02 on same date & store.",
        targetType: "invoice",
        targetId: String(cleanOrphanInv.id),
      },
      {
        tier: "YELLOW",
        outcome: "assumed",
        kind: "infer_store_from_ramp_memo",
        headline: "Routed ambiguous Amazon Business order using Ramp memo location",
        reasoning: "Ramp memo named 'Brentwood' and matched cardholder store with identical $148.20 amount.",
        targetType: "ingestion_job",
        targetId: String(100 + r),
      },
      {
        tier: r % 2 === 0 ? "RED" : "GREEN",
        outcome: r % 2 === 0 ? "blocked_red" : "escalated_pathway",
        kind: r % 2 === 0 ? "human_edit_guard" : "parser_bug_escalation",
        headline:
          r % 2 === 0
            ? "Blocked pack overwrite due to recent human edit (<60d)"
            : "Escalated recurring PDF table duplication to Pathway Ops",
        reasoning:
          r % 2 === 0
            ? "Store manager manually confirmed pack size 14 days ago; created ask instead of overwriting."
            : "Multi-column PDF parser duplicated subtotals on vendor template v4.",
        targetType: "canonical_sku",
        targetId: String(skuByKey.get("BRW:SYS-51092")!.id),
      },
    ];

    for (let a = 0; a < actionTemplates.length; a++) {
      const at = actionTemplates[a]!;
      kit.insertHpAction({
        runId: rid,
        businessId: bizId,
        locationId: locs[(r + a) % 4]!.id,
        targetType: at.targetType,
        targetId: at.targetId,
        actionKind: at.kind,
        riskTier: at.tier,
        outcome: at.outcome,
        headline: at.headline,
        reasoning: at.reasoning,
        before: { pack_unit: "LBS", reviewed: false },
        after: { pack_unit: "lb", reviewed: true },
        evidence: { confidence: at.tier === "GREEN" ? 0.98 : 0.81, matched_invoices: 5 },
        createdAt: isoTs(spec.daysAgo, spec.hour, 8 + a * 3),
      });
    }
  }

  // 12th Run: LAST NIGHT'S NIGHTLY HP RUN (Trap 7 — exact timestamp 2026-12-16T07:34:00Z!)
  const lastNightRunId = kit.insertHpRun({
    businessId: bizId,
    engine: "v3",
    lane: "nightly",
    status: "completed",
    startedAt: "2026-12-16T07:12:00Z",
    finishedAt: "2026-12-16T07:34:00Z",
    summary: {
      actions_applied: 3,
      actions_assumed: 1,
      actions_blocked_red: 1,
      actions_escalated: 1,
      asks_raised: 2,
      headline: "Fixed 3 clean issues, assumed 1 pack size (Oat Milk 24ct), respected 1 human-edit guard, escalated 1 parser bug.",
    },
    healthBefore: { open_flags: 168, dollars_at_risk_cents: 5940000 },
    healthAfter: { open_flags: 164, dollars_at_risk_cents: 5712000 },
  });
  runIds.push(lastNightRunId);

  const chickenMidSku = skuByKey.get("MID:SYS-44210")!;
  const espressoMidSku = skuByKey.get("MID:PUR-501")!;
  const oatMilkMidSku = skuByKey.get("MID:SUN-401")!;
  const paprikaMidSku = skuByKey.get("MID:SYS-51092")!;

  // 3 GREEN applied actions
  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locMid,
    targetType: "canonical_sku",
    targetId: String(chickenMidSku.id),
    actionKind: "fix_pack_unit_typo",
    riskTier: "GREEN",
    outcome: "applied",
    headline: "Fixed Sysco pack unit typo ('lb.' → 'lb') on Chicken Breast Boneless",
    reasoning: "Trailing period prevented automatic oz conversion in Cobb Salad recipe costing across 14 recent Sysco invoices.",
    before: { pack_unit: "lb.", packs_per_case: 4, pack_size: 10 },
    after: { pack_unit: "lb", packs_per_case: 4, pack_size: 10 },
    evidence: { invoices_checked: 14, recipe_impacted: "Cobb Salad", confidence: 0.99 },
    createdAt: "2026-12-16T07:16:00Z",
  });

  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locMid,
    targetType: "canonical_sku",
    targetId: String(espressoMidSku.id),
    actionKind: "link_sku_to_ingredient",
    riskTier: "GREEN",
    outcome: "applied",
    headline: "Linked Purity Roasters 'Espresso Blend 5lb' line to canonical SKU PUR-501",
    reasoning: "Exact distributor code PUR-501 + identical $196.00 case price across 9 prior Purity Roasters bills.",
    before: { canonical_sku_id: null, decided_by: "unmatched" },
    after: { canonical_sku_id: espressoMidSku.id, decided_by: "patty_v3" },
    evidence: { exact_code_match: "PUR-501", prior_occurrences: 9, confidence: 0.99 },
    createdAt: "2026-12-16T07:20:00Z",
  });

  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locBrw,
    targetType: "invoice",
    targetId: String(cleanOrphanInv.id),
    actionKind: "allocate_tax_line",
    riskTier: "GREEN",
    outcome: "applied",
    headline: "Separated $18.40 Sunrise Dairy sales tax line from subtotal",
    reasoning: "Invoice PDF footer explicitly printed 'TN Sales Tax: $18.40'; reclassifying resolved subtotal mismatch to $0.00.",
    before: { subtotal_cents: 64240, tax_cents: 0, diff_cents: 1840 },
    after: { subtotal_cents: 62400, tax_cents: 1840, diff_cents: 0 },
    evidence: { pdf_tax_footer: "$18.40", diff_after_cents: 0, confidence: 0.98 },
    createdAt: "2026-12-16T07:24:00Z",
  });

  // 1 YELLOW assumed action (Oat Milk Barista 32oz assumed 24ct case — ready for Dispute/Undo!)
  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locMid,
    targetType: "canonical_sku",
    targetId: String(oatMilkMidSku.id),
    actionKind: "assume_pack_size",
    riskTier: "YELLOW",
    outcome: "assumed",
    headline: "Assumed Oat Milk Barista 32oz is 24-ct case (was 12-ct)",
    reasoning: "Latest Sunrise Dairy invoice doubled line unit price ($93.60 vs $46.80) while description read 'OAT MILK BARISTA CS 32OZ'. Assumed 24x32 fl_oz master case; please confirm or undo.",
    before: { packs_per_case: 12, pack_size: 32, pack_unit: "fl_oz", cost_per_fl_oz_cents: 12.19 },
    after: { packs_per_case: 24, pack_size: 32, pack_unit: "fl_oz", cost_per_fl_oz_cents: 6.09 },
    evidence: {
      latest_price_cents: 9360,
      prev_price_cents: 4680,
      recipes_impacted: ["Iced Matcha Latte", "Golden Turmeric Latte", "Maple Cold Brew"],
      confidence: 0.78,
    },
    createdAt: "2026-12-16T07:28:00Z",
  });

  // 1 RED blocked_red action (Smoked Paprika 5 lb edited by human Lazar 12 days ago!)
  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locMid,
    targetType: "canonical_sku",
    targetId: String(paprikaMidSku.id),
    actionKind: "override_pack_size",
    riskTier: "RED",
    outcome: "blocked_red",
    headline: "Blocked pack change on Smoked Paprika 5 lb (edited by Lazar 12d ago)",
    reasoning: "60-day human-edit guard triggered: Lazar manually set pack to 1 x 5 lb on 2026-12-04. New Sysco OCR suggested 5 x 1 lb — refused overwrite and opened Customer Ask.",
    before: { packs_per_case: 1, pack_size: 5, pack_unit: "lb", last_human_editor: "Lazar", edited_days_ago: 12 },
    after: { packs_per_case: 1, pack_size: 5, pack_unit: "lb", proposed_packs_per_case: 5, proposed_pack_size: 1 },
    evidence: { guard_rule: "60_day_human_edit_lock", editor: "Lazar", edited_at: "2026-12-04T16:22:00Z" },
    createdAt: "2026-12-16T07:31:00Z",
  });

  // 1 escalated_pathway action (Pressed Juicery #3271 doubled lines parser bug — Ops only!)
  kit.insertHpAction({
    runId: lastNightRunId,
    businessId: bizId,
    locationId: locPkn,
    targetType: "invoice",
    targetId: String(inv3271),
    actionKind: "escalate_parser_bug",
    riskTier: "RED",
    outcome: "escalated_pathway",
    headline: "Escalated Pressed Juicery #3271 doubled-line PDF parser bug to Pathway Ops",
    reasoning: "Stated invoice total is $4,276.55 but parsed line sum is exactly 2.00x ($8,553.10) because OCR emitted each line twice under catalog and short-name spellings.",
    before: { stated_total_cents: 427655, line_sum_cents: 855310, line_count: 6 },
    after: { escalated_to: "pathway_ops_parser_queue", suggested_dedup_lines: 3 },
    evidence: { invoice_number: "3271", ratio: 2.0, duplicate_pairs: 3 },
    createdAt: "2026-12-16T07:33:00Z",
  });

  // --------------------------------------------------------------------------
  // 20 HP ASKS on Verde (covering all archetypes + parent/child + 2 store_matrix
  //   + 2 orphaned open + 1 snoozed + 3 closed!)
  // --------------------------------------------------------------------------

  // Ask #1 (Parent): Solstice Superfoods vendor_missing_bills
  const askSolsticeParent = kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locWst, locPkn],
    distributorId: solsticeId,
    archetype: "vendor_missing_bills",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `distributor:${solsticeId}`,
    question: "Solstice Superfoods invoices stopped arriving Oct 18, but 14 Ramp charges ($7,840) posted since then — should we re-enable sales@solsticesuperfoods.com?",
    missingText: "14 invoices ($7,840.00 on Ramp) plus 16 HTML order confirmations stuck without PDF totals.",
    breaksText: "Acai Berry Bowl & Iced Matcha Latte COGS are stale, and 24 Midtown/Westside superfood counts show 'more than possible'.",
    context: {
      sender_address: "sales@solsticesuperfoods.com",
      disabled_at: "2026-10-18T09:12:00Z",
      disabled_reason: "Auto-marked non-invoice after promo blast",
      unmatched_ramp_count: 14,
      unmatched_ramp_cents: 784000,
      held_html_jobs: 16,
    },
    handoff: { recommended_action: "reenable_sender_and_request_pdfs" },
    impactCents: 1140000,
    impactKind: "vendor_spend_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-15T07:30:00Z",
  });

  // Ask #2 (Child blocked by #1): missing_ingredient_supply
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locWst],
    distributorId: solsticeId,
    archetype: "missing_ingredient_supply",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `ingredient:${ingByName.get("Acai Puree")!}`,
    question: "Did you switch suppliers for Acai Puree and Ceremonial Matcha, or are Solstice bills still missing?",
    missingText: "No ingested deliveries for Acai Puree or Ceremonial Matcha in 60 days.",
    breaksText: "Acai Berry Bowl ($20.6k/mo sales) and Iced Matcha Latte ($14.4k/mo sales) use 2-month-old costs.",
    context: { ingredients: ["Acai Puree", "Ceremonial Matcha", "Chia Seeds", "Hemp Hearts"] },
    impactCents: 485000,
    impactKind: "uncosted_sales_30d",
    status: "open",
    resolutionStage: "troubleshooting",
    blockedByAskId: askSolsticeParent,
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-15T07:31:00Z",
  });

  // Ask #3 (Child blocked by #1): count_anomaly
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locWst],
    distributorId: solsticeId,
    archetype: "count_anomaly",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `vendor_counts:${solsticeId}`,
    question: "Midtown & Westside superfood inventory counts jumped +24 cases above possible stock — is this caused by the missing Solstice bills?",
    missingText: "Deliveries between Nov 24 and Dec 15 are absent from the ledger.",
    breaksText: "Weekly inventory variance shows phantom -$2,940 COGS swing.",
    context: { affected_count_flags: 24, stores: ["Midtown", "Westside"] },
    impactCents: 294000,
    impactKind: "count_swing",
    status: "open",
    resolutionStage: "troubleshooting",
    blockedByAskId: askSolsticeParent,
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-15T07:32:00Z",
  });

  // Ask #4: Imperial Dade store_matrix (4 stores: Westside autopay only, other 3 healthy!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locWst, locPkn],
    distributorId: impId,
    archetype: "vendor_missing_bills",
    uiPrimitive: "store_matrix",
    subjectRef: `distributor:${impId}:matrix`,
    question: "Imperial Dade invoices are arriving for 3 stores, but Westside only receives 'Autopay Payment Confirmation' emails — how is Westside billed?",
    missingText: "Zero itemized Imperial Dade invoices for Westside in 30 days (4 autopay receipts only).",
    breaksText: "Westside packaging & cup spend ($3,850/mo) is missing from store P&L.",
    context: {
      stores: [
        { location_id: locMid, code: "MID", name: "Midtown", status: "healthy", last_invoice: isoDate(2) },
        { location_id: locBrw, code: "BRW", name: "Brentwood", status: "healthy", last_invoice: isoDate(3) },
        { location_id: locWst, code: "WST", name: "Westside", status: "silent_autopay_only", last_invoice: isoDate(31), autopay_emails: 4 },
        { location_id: locPkn, code: "PKN", name: "Production Kitchen", status: "healthy", last_invoice: isoDate(2) },
      ],
    },
    impactCents: 385000,
    impactKind: "vendor_spend_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 2]!,
    raisedAt: "2026-12-14T08:00:00Z",
  });

  // Ask #5: Greenleaf Farms 2nd store_matrix (3 stores)
  const greenleafId = distByKey.get("greenleaf")!;
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locWst],
    distributorId: greenleafId,
    archetype: "vendor_missing_bills",
    uiPrimitive: "store_matrix",
    subjectRef: `distributor:${greenleafId}:matrix`,
    question: "Are Greenleaf Farms microgreen deliveries for Brentwood & Westside consolidated onto Midtown's invoice?",
    missingText: "Deliveries dropped to half cadence at Brentwood and Westside.",
    breaksText: "Produce food cost is overstated at Midtown and understated at Brentwood/Westside.",
    context: {
      stores: [
        { location_id: locMid, code: "MID", name: "Midtown", status: "healthy", last_invoice: isoDate(2) },
        { location_id: locBrw, code: "BRW", name: "Brentwood", status: "low_volume", last_invoice: isoDate(11) },
        { location_id: locWst, code: "WST", name: "Westside", status: "low_volume", last_invoice: isoDate(12) },
      ],
    },
    impactCents: 242000,
    impactKind: "vendor_spend_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 3]!,
    raisedAt: "2026-12-13T09:00:00Z",
  });

  // Ask #6: 16oz Hot Cups pack_size_verify ($1,626/mo swing on Iced Matcha Latte!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: impId,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${hotCupsSku.id}`,
    question: "Imperial Dade billed '16oz Hot Cups' at qty 600 ($2.71 each) — is qty 600 single cups or 50-count sleeves?",
    missingText: "Missing pack count & unit on IMP-701 (pack_unit currently 'pk').",
    breaksText: "Changes Iced Matcha Latte & Golden Turmeric Latte packaging cost by $1,626/mo.",
    context: {
      sku_id: hotCupsSku.id,
      sku_name: "16oz Hot Cups",
      billed_qty: 600,
      unit_price_cents: 271,
      candidate_options: ["1 x 1 each (single cup)", "1 x 50 each (50-ct sleeve)", "20 x 50 each (1000-ct case)"],
    },
    impactCents: 162600,
    impactKind: "cogs_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-16T07:25:00Z",
  });

  // Ask #7: Smoked Paprika 5 lb pack_size_verify (triggered by 60d human-edit RED guard!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: syscoId,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${paprikaMidSku.id}`,
    question: "Sysco printed '5 x 1 lb' on Smoked Paprika, but Lazar set '1 x 5 lb' 12 days ago — keep 1 x 5 lb or update?",
    missingText: "Conflicting pack breakdown on SYS-51092.",
    breaksText: "Affects Spiced Chickpea Harvest Wrap spice costing ($480/mo).",
    context: { sku_id: paprikaMidSku.id, human_editor: "Lazar", human_edited_at: "2026-12-04T16:22:00Z" },
    impactCents: 48000,
    impactKind: "cogs_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-16T07:31:00Z",
  });

  // Ask #8: unit_conversion_confirm (Ceremonial Matcha scoop -> g 14g vs 45g)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locWst],
    distributorId: solsticeId,
    archetype: "unit_conversion_confirm",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `ingredient:${ingByName.get("Ceremonial Matcha")!}:scoop_to_g`,
    question: "Two conversions exist for Ceremonial Matcha: 1 scoop = 14 g vs 1 scoop = 45 g — which is right for your bar scoop?",
    missingText: "Conflicting unit conversion factor (3.21x ratio).",
    breaksText: "Iced Matcha Latte food cost swings by $1,180/mo depending on scoop weight.",
    context: { from_unit: "scoop", to_unit: "g", factors: [14, 45] },
    impactCents: 118000,
    impactKind: "cogs_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 2]!,
    raisedAt: "2026-12-14T07:45:00Z",
  });

  // Ask #9 & #10: recipe_approval (2 draft recipes!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locWst],
    distributorId: null,
    archetype: "recipe_approval",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `recipe:${recipeIds.get("Winter Cardamom Cortado")!}`,
    question: "Approve draft recipe 'Winter Cardamom Cortado' (495 sold/mo, 22.4% estimated food cost)?",
    missingText: "Recipe is still in draft — POS sales are currently uncosted.",
    breaksText: "$3,094/mo in seasonal espresso bar sales have no theoretical COGS.",
    context: { recipe_id: recipeIds.get("Winter Cardamom Cortado")!, menu_price_cents: 625, monthly_units_sold: 495 },
    impactCents: 309400,
    impactKind: "uncosted_sales_30d",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 3]!,
    raisedAt: "2026-12-12T10:00:00Z",
  });

  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locWst],
    distributorId: null,
    archetype: "recipe_approval",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `recipe:${recipeIds.get("Harvest Roasted Squash Bowl")!}`,
    question: "Approve draft recipe 'Harvest Roasted Squash Bowl' (380 sold/mo, 29.1% estimated food cost)?",
    missingText: "Recipe is still in draft — POS sales are currently uncosted.",
    breaksText: "$5,681/mo in bowl sales lack theoretical usage tracking.",
    context: { recipe_id: recipeIds.get("Harvest Roasted Squash Bowl")!, menu_price_cents: 1495, monthly_units_sold: 380 },
    impactCents: 568100,
    impactKind: "uncosted_sales_30d",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 3]!,
    raisedAt: "2026-12-12T10:05:00Z",
  });

  // Ask #11: price_or_bill_discrepancy (Organic Maple Syrup 4.2x jump)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: syscoId,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${mapleMidSku.id}`,
    question: "Organic Maple Syrup 5 Gal jumped 4.2x ($903.00 vs $215.00) on Sysco #SYS-MAPLE-JUMP — was this a 4-pail pallet billed as qty 1?",
    missingText: "Unit price jumped 320% above 90-day peer median across your other 3 stores.",
    breaksText: "Maple Cold Brew & Iced Matcha Latte theoretical COGS spiked +$920/mo.",
    context: { sku_id: mapleMidSku.id, old_price_cents: 21500, new_price_cents: mapleMidSku.priceCents },
    impactCents: 92000,
    impactKind: "cogs_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 2]!,
    raisedAt: "2026-12-14T08:12:00Z",
  });

  // Ask #12: price_or_bill_discrepancy (open_chat — Pressed Juicery HQ $29,400 misattribution)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locBrw, locPkn],
    distributorId: pressedId,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "open_chat",
    subjectRef: `distributor:${pressedId}:hq_misattribution`,
    question: "8 Pressed Juicery bills ($29,400) printed Brentwood HQ billing address but shipped to Production Kitchen — move all 8 to Production Kitchen?",
    missingText: "Billing vs delivery store conflict on 8 wholesale juice deliveries.",
    breaksText: "Brentwood food cost is inflated by +$29,400 while Production Kitchen is understated.",
    context: { invoice_count: 8, total_cents: 2940000, billed_loc: "Brentwood", shipped_loc: "Production Kitchen" },
    impactCents: 2940000,
    impactKind: "one_time_gap",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[runIds.length - 2]!,
    raisedAt: "2026-12-14T15:00:00Z",
  });

  // Ask #13: unmapped_books_vendor (WhatChefsWant inactive COGS vendor $3,180)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw, locPkn],
    distributorId: wcwId,
    archetype: "unmapped_books_vendor",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `distributor:${wcwId}`,
    question: "4 protein invoices ($3,180) arrived from WhatChefsWant, which was deactivated in Dec — reactivate vendor or merge into Sysco?",
    missingText: "4 held invoices for smoked turkeys, duck breast, and pork shoulder.",
    breaksText: "Holiday protein purchases ($3,180) are sitting outside inventory & COGS.",
    context: { held_job_count: 4, total_cents: 318000, inactive_reason: "Deactivated during Dec vendor migration" },
    impactCents: 318000,
    impactKind: "one_time_gap",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-16T07:10:00Z",
  });

  // Ask #14: count_anomaly (Brentwood Avocado & Oat Milk screens_disagree / far_over_par)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locBrw],
    distributorId: piazzaId,
    archetype: "count_anomaly",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `location:${locBrw}:count_disagree`,
    question: "Brentwood order guide shows 14 cases of Avocados & 18 cases of Oat Milk (3.5x par), while the count sheet shows 3 cases — which screen is right?",
    missingText: "Count sheet and order guide disagree by >5 cases on Dec 15.",
    breaksText: "Inflates Brentwood ending inventory valuation by $1,450.",
    context: { skus: ["Avocado Hass 48ct", "Oat Milk Barista 32oz"] },
    impactCents: 145000,
    impactKind: "count_swing",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: lastNightRunId,
    raisedAt: "2026-12-16T07:22:00Z",
  });

  // Ask #15: ORPHANED OPEN ASK #1 (SKU already fixed & reviewed -> ZERO live flag in v_sku_flags!)
  const cleanWholeMilkSku = skuByKey.get("MID:SUN-405")!;
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: distByKey.get("sunrise")!,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${cleanWholeMilkSku.id}`,
    question: "Confirm pack size for Organic Whole Milk 1 Gal (Midtown) — is it 4 x 1 gal per crate?",
    missingText: "Pack size previously unverified (already resolved & verified on Dec 15).",
    breaksText: "Espresso Cortado milk costing.",
    context: { sku_id: cleanWholeMilkSku.id, orphaned_test_trap: true },
    impactCents: 31000,
    impactKind: "cogs_monthly",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[4]!,
    raisedAt: "2026-12-08T08:00:00Z",
  });

  // Ask #16: ORPHANED OPEN ASK #2 (Invoice #560498112 already balanced -> ZERO live flag in v_invoice_flags!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: syscoId,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `invoice:${cleanOrphanInv.id}`,
    question: "Sysco invoice #560498112 had a $18.40 subtotal mismatch — confirm whether tax was excluded?",
    missingText: "Tax line was already separated & balanced in last night's run.",
    breaksText: "Invoice math reconciliation.",
    context: { invoice_id: cleanOrphanInv.id, invoice_number: "560498112", orphaned_test_trap: true },
    impactCents: 1840,
    impactKind: "one_time_gap",
    status: "open",
    resolutionStage: "ready",
    raisedByRunId: runIds[5]!,
    raisedAt: "2026-12-09T09:00:00Z",
  });

  // Ask #17: SNOOZED OPEN ASK (snoozed until 2026-12-23!)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid, locBrw],
    distributorId: distByKey.get("faire")!,
    archetype: "unmapped_books_vendor",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `distributor:${distByKey.get("faire")!}:seasonal`,
    question: "Map Faire Wholesale seasonal holiday tea tins to Coffee & Tea COGS or Retail Merchandise?",
    missingText: "Category mapping needed for QBO sync.",
    breaksText: "$890 holiday order pending classification.",
    context: { snooze_note: "Owner checking with bookkeeper next Wednesday" },
    impactCents: 89000,
    impactKind: "one_time_gap",
    status: "open",
    resolutionStage: "ready",
    snoozedUntil: "2026-12-23T15:00:00Z",
    raisedByRunId: runIds[7]!,
    raisedAt: "2026-12-11T14:00:00Z",
  });

  // Ask #18, #19, #20: 3 RECENTLY CLOSED ASKS!
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locMid],
    distributorId: distByKey.get("purity")!,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${skuByKey.get("MID:PUR-511")!.id}`,
    question: "Confirm Single Origin Ethiopian Pour-Over comes in 4 x 5 lb bags per case?",
    impactCents: 64000,
    impactKind: "cogs_monthly",
    status: "closed",
    outcome: "fixed",
    resolutionStage: "resolved",
    raisedByRunId: runIds[6]!,
    raisedAt: "2026-12-10T08:00:00Z",
    closedAt: "2026-12-14T18:10:00Z",
  });

  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locWst],
    distributorId: distByKey.get("pacific")!,
    archetype: "vendor_missing_bills",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `distributor:${distByKey.get("pacific")!}:wst`,
    question: "Did Pacific Seafood deliver to Westside last week or was it routed through Production Kitchen?",
    impactCents: 195000,
    impactKind: "vendor_spend_monthly",
    status: "closed",
    outcome: "confirmed",
    resolutionStage: "resolved",
    raisedByRunId: runIds[5]!,
    raisedAt: "2026-12-08T08:30:00Z",
    closedAt: "2026-12-12T14:30:00Z",
  });

  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locBrw],
    distributorId: syscoId,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${skuByKey.get("BRW:SYS-44228")!.id}`,
    question: "Applewood Bacon Slab rose 18% this week — confirm vendor seasonal increase?",
    impactCents: 42000,
    impactKind: "cogs_monthly",
    status: "closed",
    outcome: "dismissed",
    resolutionStage: "resolved",
    dismissedReason: "Holiday pork belly seasonal price increase confirmed by Sysco rep",
    raisedByRunId: runIds[4]!,
    raisedAt: "2026-12-06T08:00:00Z",
    closedAt: "2026-12-10T11:05:00Z",
  });

  // --------------------------------------------------------------------------
  // 15+ BUSINESS FACTS (Verde)
  // --------------------------------------------------------------------------
  const facts: Array<[string, string, Record<string, unknown>, "corrected" | "told" | "proven" | "guess", number]> = [
    ["commissary_shared_address", "location_routing", { address: "610 Merritt Ave, Nashville, TN 37203", rule: "Use name aliases ('Production Kitchen', 'Commissary') before street match" }, "told", 45],
    ["pressed_juicery_hq_billing", "vendor_billing", { distributor: "Pressed Juicery", rule: "Invoices print Brentwood HQ billing address; always route by Ship To dock" }, "corrected", 14],
    ["imperial_dade_card_fee", "card_reconciliation", { distributor: "Imperial Dade", card_fee_bps: 200, note: "2% credit card surcharge added on Ramp statements" }, "proven", 30],
    ["ecooil_date_as_invoice_num", "duplicate_suppression", { distributor: "EcoOil Services", rule: "Uses service date as invoice number across all 4 stores — never flag cross-store duplicates" }, "proven", 40],
    ["laura_bakery_account_as_inv_num", "ingestion_rule", { distributor: "Laura Artisan Bakery", bad_value: "Verde (505)", note: "Account number mistakenly placed in invoice_number slot" }, "proven", 28],
    ["sysco_late_fee_notices", "copy_disagreement", { distributor: "Sysco", rule: "Ignore +$15.00 past-due reminder copies (is_late_fee_notice = 1)" }, "proven", 22],
    ["solstice_sender_block_incident", "email_ingestion", { sender: "sales@solsticesuperfoods.com", disabled_at: "2026-10-18", note: "Promo blast tripped spam classifier" }, "proven", 3],
    ["non_food_opex_vendors", "cogs_classification", { vendors: ["Zurn Plumbing", "LAZ Parking", "Cintas", "Firestone", "CleanSlate Linen"], is_cogs: false }, "told", 60],
    ["amazon_ship_to_generic", "location_routing", { distributor: "Amazon Business", rule: "Cross-reference Ramp memo_location_hint AND cardholder_location_id; escalate conflicts" }, "proven", 18],
    ["tierra_farm_flat_standing_order", "card_reconciliation", { distributor: "Tierra Farm", flat_order_cents: 51600, note: "Weekly standing granola order totals $516.00 — match by date & store, not amount alone" }, "told", 25],
    ["piazza_credit_memo_rule", "credit_memo", { distributor: "Piazza Produce", rule: "Credit memos share original invoice number — preserve original invoice and save CM separately" }, "corrected", 19],
    ["whatchefswant_holiday_proteins", "vendor_status", { distributor: "WhatChefsWant", note: "Still ordering smoked turkeys for Dec holiday menu despite migration pause" }, "told", 5],
    ["oat_milk_case_pack_watch", "pack_size", { sku: "Oat Milk Barista 32oz", note: "Normally 12 x 32 fl_oz; verify any 24-ct assumption" }, "guess", 1],
    ["pacific_seafood_pkn_hub", "location_routing", { distributor: "Pacific Seafood", note: "Westside salmon occasionally delivered via Production Kitchen commissary" }, "told", 4],
    ["human_edit_guard_window", "patty_policy", { window_days: 60, note: "Never auto-overwrite SKU pack/price fields edited by a human within 60 days" }, "proven", 90],
  ];
  for (const [k, t, p, prov, daysAgo] of facts) {
    kit.insertFact({
      businessId: bizId,
      factKey: k,
      factType: t,
      payload: p,
      provenance: prov,
      createdAt: isoTs(daysAgo, 12, 0),
    });
  }

  // --------------------------------------------------------------------------
  // 10+ VENDOR LOCATION EXPECTATIONS (Verde)
  // --------------------------------------------------------------------------
  const expectations: Array<{ loc: number; distKey: string; status: "still_buying" | "routed_to_store" | "different_inbox" | "stopped"; routed?: number; note: string; daysAgo: number }> = [
    { loc: locMid, distKey: "solstice", status: "still_buying", note: "Buying weekly on Ramp; sender disabled by mistake", daysAgo: 2 },
    { loc: locWst, distKey: "solstice", status: "still_buying", note: "Buying weekly on Ramp; sender disabled by mistake", daysAgo: 2 },
    { loc: locWst, distKey: "imperial", status: "different_inbox", note: "Westside only gets autopay confirmations; PDFs in portal", daysAgo: 3 },
    { loc: locMid, distKey: "imperial", status: "still_buying", note: "Healthy weekly packaging deliveries", daysAgo: 10 },
    { loc: locBrw, distKey: "pressed", status: "routed_to_store", routed: locPkn, note: "Pressed bills Brentwood HQ but delivers to Production Kitchen", daysAgo: 5 },
    { loc: locWst, distKey: "pacific", status: "routed_to_store", routed: locPkn, note: "Commissary portions salmon for Westside", daysAgo: 4 },
    { loc: locBrw, distKey: "greenleaf", status: "routed_to_store", routed: locMid, note: "Microgreens sometimes split from Midtown drop", daysAgo: 8 },
    { loc: locPkn, distKey: "whatchefswant", status: "still_buying", note: "Active for Dec holiday smoked turkey runs", daysAgo: 3 },
    { loc: locBrw, distKey: "firestone", status: "stopped", note: "Delivery van fleet moved to Production Kitchen", daysAgo: 35 },
    { loc: locWst, distKey: "bluegrace", status: "stopped", note: "Freight only ships to Production Kitchen dock", daysAgo: 40 },
    { loc: locMid, distKey: "sysco", status: "still_buying", note: "Twice-weekly primary broadline delivery", daysAgo: 12 },
    { loc: locPkn, distKey: "piazza", status: "still_buying", note: "3x/week produce delivery to commissary", daysAgo: 12 },
  ];
  for (const e of expectations) {
    kit.insertExpectation({
      businessId: bizId,
      locationId: e.loc,
      distributorId: distByKey.get(e.distKey)!,
      status: e.status,
      routedLocationId: e.routed ?? null,
      note: e.note,
      updatedAt: isoTs(e.daysAgo, 14, 0),
    });
  }

  // --------------------------------------------------------------------------
  // 130+ AUDIT EVENTS (including human edits 8–18 days ago for 60d RED guard!)
  // --------------------------------------------------------------------------
  // Crucial human edit: Lazar edited Smoked Paprika 5 lb 12 days ago (2026-12-04T16:22:00Z)!
  kit.insertAudit({
    businessId: bizId,
    actorType: "person",
    actorLabel: "Lazar",
    action: "sku.update_pack",
    entityType: "canonical_sku",
    entityId: String(paprikaMidSku.id),
    before: { packs_per_case: 5, pack_size: 1, pack_unit: "lb" },
    after: { packs_per_case: 1, pack_size: 5, pack_unit: "lb" },
    createdAt: "2026-12-04T16:22:00Z",
  });

  // Additional recent human edits (8–18 days ago) on other SKUs & invoices
  const humanEditTargets = [
    { actor: "Lazar", skuKey: "MID:SUN-405", daysAgo: 8, action: "sku.verify_pack", before: { reviewed_at: null }, after: { reviewed_at: isoTs(8, 11, 0) } },
    { actor: "Maya (GM Midtown)", skuKey: "MID:PZA-1010", daysAgo: 9, action: "sku.update_pack", before: { packs_per_case: 40 }, after: { packs_per_case: 48 } },
    { actor: "Lazar", skuKey: "BRW:SYS-44228", daysAgo: 10, action: "sku.confirm_price", before: { reviewed_at: null }, after: { reviewed_at: isoTs(10, 15, 0) } },
    { actor: "Devon (Chef PKN)", skuKey: "PKN:PAC-801", daysAgo: 13, action: "sku.update_weight_flag", before: { is_weight_billed: 0 }, after: { is_weight_billed: 1 } },
    { actor: "Maya (GM Midtown)", skuKey: "MID:PUR-511", daysAgo: 14, action: "sku.update_pack", before: { packs_per_case: 2 }, after: { packs_per_case: 4 } },
    { actor: "Lazar", skuKey: "WST:LAU-601", daysAgo: 16, action: "sku.update_pack", before: { pack_size: 20 }, after: { pack_size: 24 } },
    { actor: "Devon (Chef PKN)", skuKey: "PKN:PRJ-301", daysAgo: 18, action: "sku.verify_pack", before: { pack_unit: "oz" }, after: { pack_unit: "fl_oz" } },
  ];
  for (const he of humanEditTargets) {
    const sku = skuByKey.get(he.skuKey)!;
    kit.insertAudit({
      businessId: bizId,
      actorType: "person",
      actorLabel: he.actor,
      action: he.action,
      entityType: "canonical_sku",
      entityId: String(sku.id),
      before: he.before,
      after: he.after,
      createdAt: isoTs(he.daysAgo, 14, 15),
    });
  }

  // Bulk realistic audit trail (~125 more events across patty, system, person over last 45 days)
  const auditActions = [
    ["patty", "Healing Patty v3", "sku.normalize_unit", "canonical_sku"],
    ["patty", "Healing Patty v3", "invoice.allocate_tax", "invoice"],
    ["patty", "Healing Patty v3", "card_txn.auto_match", "card_transaction"],
    ["system", "Ingestion Pipeline", "invoice.ingested", "invoice"],
    ["system", "Ramp Sync", "card_txn.imported", "card_transaction"],
    ["person", "Lazar", "ask.resolved", "hp_ask"],
    ["person", "Maya (GM Midtown)", "inventory.session_submitted", "inventory_count"],
    ["person", "Devon (Chef PKN)", "recipe.updated", "recipe"],
  ] as const;

  for (let i = 0; i < 126; i++) {
    const [actorType, actorLabel, action, entityType] = auditActions[i % auditActions.length]!;
    const daysAgo = 1 + (i % 44);
    const runId = actorType === "patty" ? runIds[i % runIds.length]! : null;
    kit.insertAudit({
      businessId: bizId,
      actorType,
      actorLabel,
      action,
      entityType,
      entityId: String(100 + i),
      before: { state: "pending" },
      after: { state: "processed", seq: i },
      runId,
      createdAt: isoTs(daysAgo, 7 + (i % 12), (i * 11) % 60),
    });
  }
}

// ============================================================================
// BUSINESS 2: LUNA BAKERY & CAFE (Active 2-Store Customer with Distinct Traps)
// ============================================================================

function seedLunaBakery(kit: SeedKit, rng: Rng): void {
  const bizId = kit.insertBusiness(
    "luna-bakery",
    "Luna Bakery & Cafe",
    1,
    1,
    "2025-07-01T12:00:00Z"
  );

  const locEst = kit.insertLocation(
    bizId,
    "Eastside Flagship",
    "EST",
    "1104 Woodland St, Nashville, TN 37206",
    ["Eastside", "Eastside Flagship", "Woodland St"],
    0,
    1
  );
  const locDtn = kit.insertLocation(
    bizId,
    "Downtown Roastery",
    "DTN",
    "218 4th Ave N, Nashville, TN 37219",
    ["Downtown", "Downtown Roastery", "4th Ave"],
    0,
    1
  );
  const locs = [
    { id: locEst, code: "EST", name: "Eastside Flagship", address: "1104 Woodland St, Nashville, TN 37206" },
    { id: locDtn, code: "DTN", name: "Downtown Roastery", address: "218 4th Ave N, Nashville, TN 37219" },
  ];

  const catBaking = kit.insertCategory(bizId, "Flour & Dry Goods", 1);
  const catDairy = kit.insertCategory(bizId, "Dairy & Eggs", 1);
  const catCoffee = kit.insertCategory(bizId, "Coffee & Chocolate", 1);
  const catPack = kit.insertCategory(bizId, "Bakery Packaging", 1);
  const catOpex = kit.insertCategory(bizId, "Linen & Supplies", 0);

  const distDefs = [
    { key: "kingarthur", name: "King Arthur Flour", isCogs: 1, runRate: 680000, cadence: 7 },
    { key: "meadowbrook", name: "Meadowbrook Dairy", isCogs: 1, runRate: 820000, cadence: 4 },
    { key: "stumptown", name: "Stumptown Espresso", isCogs: 1, runRate: 740000, cadence: 7 },
    { key: "valrhona", name: "Valrhona Chocolate", isCogs: 1, runRate: 510000, cadence: 10 },
    { key: "localberry", name: "Local Berry Farms", isCogs: 1, runRate: 390000, cadence: 5 },
    { key: "webstaurant", name: "WebstaurantStore", isCogs: 1, runRate: 310000, cadence: 10 },
    { key: "syscobakery", name: "Sysco Bakery Supply", isCogs: 1, runRate: 940000, cadence: 5 },
    { key: "pacpack", name: "Pacific Bakery Packaging", isCogs: 1, runRate: 280000, cadence: 14 },
    { key: "ecoclean", name: "EcoClean Linen", isCogs: 0, runRate: 145000, cadence: 14 },
    { key: "squaresupply", name: "Square Hardware Supply", isCogs: 0, runRate: 55000, cadence: 30 },
  ];

  const distByKey = new Map<string, number>();
  const senderByKey = new Map<string, number>();
  for (const d of distDefs) {
    const id = kit.insertDistributor({
      businessId: bizId,
      name: d.name,
      isCogs: d.isCogs,
      monthlyRunRateCents: d.runRate,
      expectedCadenceDays: d.cadence,
      paymentMethod: "ramp",
    });
    distByKey.set(d.key, id);
    senderByKey.set(
      d.key,
      kit.insertEmailSender({
        businessId: bizId,
        distributorId: id,
        fromAddress: `invoices@${d.key}.com`,
        isInvoiceSender: 1,
      })
    );
  }

  // Ingredients & Recipes
  const lunaCatalog: Array<{ distKey: string; code: string; name: string; catId: number; ing: string; ppc: number; ps: number; pu: string; price: number }> = [
    { distKey: "kingarthur", code: "KAF-101", name: "Sir Lancelot High-Gluten Flour 50lb", catId: catBaking, ing: "Bread Flour", ppc: 1, ps: 50, pu: "lb", price: 3450 },
    { distKey: "kingarthur", code: "KAF-102", name: "Organic Artisan All-Purpose Flour 50lb", catId: catBaking, ing: "All-Purpose Flour", ppc: 1, ps: 50, pu: "lb", price: 4200 },
    { distKey: "kingarthur", code: "KAF-103", name: "Stone-Ground Whole Wheat Flour 50lb", catId: catBaking, ing: "Whole Wheat Flour", ppc: 1, ps: 50, pu: "lb", price: 3980 },
    { distKey: "kingarthur", code: "KAF-104", name: "Organic Rye Dark Flour 25lb", catId: catBaking, ing: "Dark Rye Flour", ppc: 1, ps: 25, pu: "lb", price: 2950 },
    { distKey: "kingarthur", code: "KAF-105", name: "Pastry Cake Flour 50lb", catId: catBaking, ing: "Pastry Flour", ppc: 1, ps: 50, pu: "lb", price: 3820 },
    { distKey: "kingarthur", code: "KAF-106", name: "Instant Dry Yeast 20x1lb", catId: catBaking, ing: "Dry Yeast", ppc: 20, ps: 1, pu: "lb", price: 7600 },
    { distKey: "meadowbrook", code: "MBK-201", name: "European-Style 84% Cultured Butter 30lb", catId: catDairy, ing: "European Butter", ppc: 30, ps: 1, pu: "lb", price: 16800 },
    { distKey: "meadowbrook", code: "MBK-202", name: "Heavy Whipping Cream 12x1qt", catId: catDairy, ing: "Heavy Cream", ppc: 12, ps: 1, pu: "qt", price: 6840 },
    { distKey: "meadowbrook", code: "MBK-203", name: "Barista Whole Milk 4x1gal", catId: catDairy, ing: "Whole Milk", ppc: 4, ps: 1, pu: "gal", price: 2480 },
    { distKey: "meadowbrook", code: "MBK-204", name: "Farm Fresh Liquid Egg Yolks 6x2lb", catId: catDairy, ing: "Egg Yolks", ppc: 6, ps: 2, pu: "lb", price: 5400 },
    { distKey: "meadowbrook", code: "MBK-205", name: "Cream Cheese Block 10x3lb", catId: catDairy, ing: "Cream Cheese", ppc: 10, ps: 3, pu: "lb", price: 9600 },
    { distKey: "meadowbrook", code: "MBK-206", name: "Buttermilk Cultured 6x0.5gal", catId: catDairy, ing: "Buttermilk", ppc: 6, ps: 64, pu: "fl_oz", price: 2940 },
    { distKey: "stumptown", code: "STM-301", name: "Hair Bender Espresso Whole Bean 5lb", catId: catCoffee, ing: "Espresso Beans", ppc: 4, ps: 5, pu: "lb", price: 20800 },
    { distKey: "stumptown", code: "STM-302", name: "Holler Mountain Organic 5lb", catId: catCoffee, ing: "Drip Coffee", ppc: 4, ps: 5, pu: "lb", price: 21400 },
    { distKey: "stumptown", code: "STM-303", name: "Trapper Creek Decaf 5lb", catId: catCoffee, ing: "Decaf Beans", ppc: 2, ps: 5, pu: "lb", price: 11200 },
    { distKey: "stumptown", code: "STM-304", name: "Cold Brew Stubby Cases 24ct", catId: catCoffee, ing: "Cold Brew RTD", ppc: 24, ps: 10.5, pu: "fl_oz", price: 7800 },
    { distKey: "valrhona", code: "VAL-401", name: "Guanaja 70% Dark Chocolate Feves 3kg", catId: catCoffee, ing: "Dark Chocolate 70%", ppc: 2, ps: 3000, pu: "g", price: 17400 },
    { distKey: "valrhona", code: "VAL-402", name: "Jivara 40% Milk Chocolate Feves 3kg", catId: catCoffee, ing: "Milk Chocolate", ppc: 2, ps: 3000, pu: "g", price: 16200 },
    { distKey: "valrhona", code: "VAL-403", name: "Almond Praline Paste 5kg", catId: catCoffee, ing: "Almond Praline", ppc: 1, ps: 5000, pu: "g", price: 11800 },
    { distKey: "valrhona", code: "VAL-404", name: "Dutch-Process Cocoa Powder 3kg", catId: catCoffee, ing: "Cocoa Powder", ppc: 2, ps: 3000, pu: "g", price: 9600 },
    { distKey: "localberry", code: "LBF-501", name: "Fresh Raspberries 12x6oz", catId: catBaking, ing: "Raspberries", ppc: 12, ps: 6, pu: "oz", price: 4920 },
    { distKey: "localberry", code: "LBF-502", name: "Fresh Blackberries 12x6oz", catId: catBaking, ing: "Blackberries", ppc: 12, ps: 6, pu: "oz", price: 4680 },
    { distKey: "localberry", code: "LBF-503", name: "Meyer Lemons 18lb", catId: catBaking, ing: "Meyer Lemons", ppc: 1, ps: 18, pu: "lb", price: 4400 },
    { distKey: "localberry", code: "LBF-504", name: "Honeycrisp Baking Apples 20lb", catId: catBaking, ing: "Baking Apples", ppc: 1, ps: 20, pu: "lb", price: 3900 },
    { distKey: "syscobakery", code: "SYB-601", name: "Granulated Cane Sugar 50lb", catId: catBaking, ing: "Cane Sugar", ppc: 1, ps: 50, pu: "lb", price: 3850 },
    { distKey: "syscobakery", code: "SYB-602", name: "Dark Brown Sugar 24lb", catId: catBaking, ing: "Brown Sugar", ppc: 12, ps: 2, pu: "lb", price: 3240 },
    { distKey: "syscobakery", code: "SYB-603", name: "Madagascar Vanilla Bean Paste 4x32oz", catId: catBaking, ing: "Vanilla Paste", ppc: 4, ps: 32, pu: "fl_oz", price: 19600 },
    { distKey: "syscobakery", code: "SYB-604", name: "Sliced Blanched Almonds 10lb", catId: catBaking, ing: "Sliced Almonds", ppc: 1, ps: 10, pu: "lb", price: 6850 },
    { distKey: "syscobakery", code: "SYB-605", name: "Ground Saigon Cinnamon 6x1lb", catId: catBaking, ing: "Saigon Cinnamon", ppc: 6, ps: 1, pu: "lb", price: 5400 },
    { distKey: "syscobakery", code: "SYB-606", name: "Maldon Sea Salt Flakes 12x8.5oz", catId: catBaking, ing: "Flake Salt", ppc: 12, ps: 8.5, pu: "oz", price: 7800 },
    { distKey: "webstaurant", code: "WEB-701", name: "Parchment Pan Liners Full Sheet 1000ct", catId: catPack, ing: "Parchment Sheet", ppc: 1, ps: 1000, pu: "each", price: 5400 },
    { distKey: "webstaurant", code: "WEB-702", name: "12oz Double-Wall Coffee Cups 500ct", catId: catPack, ing: "12oz Coffee Cup", ppc: 20, ps: 25, pu: "each", price: 6900 },
    { distKey: "webstaurant", code: "WEB-703", name: "Kraft Pastry Boxes 9x9x4 200ct", catId: catPack, ing: "Pastry Box 9x9", ppc: 1, ps: 200, pu: "each", price: 7400 },
    { distKey: "pacpack", code: "PPK-801", name: "Window Croissant Bags 1000ct", catId: catPack, ing: "Pastry Bag", ppc: 10, ps: 100, pu: "each", price: 4850 },
    { distKey: "pacpack", code: "PPK-802", name: "Compostable Cold Cup 16oz 1000ct", catId: catPack, ing: "16oz Iced Cup", ppc: 20, ps: 50, pu: "each", price: 8900 },
    { distKey: "pacpack", code: "PPK-803", name: "4-Cup Pulp Drink Carriers 300ct", catId: catPack, ing: "Drink Carrier", ppc: 6, ps: 50, pu: "each", price: 5200 },
    // Extra SKUs to reach ~96 canonical SKUs across 2 stores (48 x 2 = 96!)
    { distKey: "kingarthur", code: "KAF-107", name: "Semolina Durum Flour 25lb", catId: catBaking, ing: "Semolina Flour", ppc: 1, ps: 25, pu: "lb", price: 3250 },
    { distKey: "kingarthur", code: "KAF-108", name: "Organic Spelt Flour 25lb", catId: catBaking, ing: "Spelt Flour", ppc: 1, ps: 25, pu: "lb", price: 4100 },
    { distKey: "meadowbrook", code: "MBK-207", name: "Oat Milk Barista Edition 12x32oz", catId: catDairy, ing: "Oat Milk", ppc: 12, ps: 32, pu: "fl_oz", price: 4560 },
    { distKey: "meadowbrook", code: "MBK-208", name: "Mascarpone Cheese 4x5lb", catId: catDairy, ing: "Mascarpone", ppc: 4, ps: 5, pu: "lb", price: 9800 },
    { distKey: "stumptown", code: "STM-305", name: "Single Origin Guatemala 5lb", catId: catCoffee, ing: "Pour-Over Beans", ppc: 4, ps: 5, pu: "lb", price: 22400 },
    { distKey: "valrhona", code: "VAL-405", name: "Ivoire 35% White Chocolate Feves 3kg", catId: catCoffee, ing: "White Chocolate", ppc: 2, ps: 3000, pu: "g", price: 16800 },
    { distKey: "localberry", code: "LBF-505", name: "Organic Blueberries 12x6oz", catId: catBaking, ing: "Blueberries", ppc: 12, ps: 6, pu: "oz", price: 4560 },
    { distKey: "syscobakery", code: "SYB-607", name: "Confectioners Powdered Sugar 24lb", catId: catBaking, ing: "Powdered Sugar", ppc: 12, ps: 2, pu: "lb", price: 3180 },
    { distKey: "syscobakery", code: "SYB-608", name: "Almond Flour Superfine 25lb", catId: catBaking, ing: "Almond Flour", ppc: 1, ps: 25, pu: "lb", price: 11800 },
    { distKey: "webstaurant", code: "WEB-704", name: "Espresso 4oz Tasting Cups 1000ct", catId: catPack, ing: "Espresso Cup", ppc: 20, ps: 50, pu: "each", price: 4200 },
    { distKey: "pacpack", code: "PPK-804", name: "Cake Boards 10in Gold 100ct", catId: catPack, ing: "Cake Board", ppc: 1, ps: 100, pu: "each", price: 4600 },
    { distKey: "ecoclean", code: "ECO-901", name: "Baker Aprons & Kitchen Towels Bundle", catId: catOpex, ing: "Linen Bundle", ppc: 1, ps: 50, pu: "each", price: 14500 },
  ];

  const ingByName = new Map<string, number>();
  for (const item of lunaCatalog) {
    if (!ingByName.has(item.ing)) {
      ingByName.set(item.ing, kit.insertIngredient(bizId, item.ing, item.pu === "each" ? "each" : "oz", "Baking"));
    }
  }

  // 10 Recipes (9 active + 1 draft)
  const lunaRecipes: Array<[string, number, number, "active" | "draft", Array<[string, number, string]>]> = [
    ["Classic Butter Croissant", 495, 2400, "active", [["Bread Flour", 2.4, "oz"], ["European Butter", 1.8, "oz"], ["Whole Milk", 1, "fl_oz"]]],
    ["Pain au Chocolat", 550, 1850, "active", [["Bread Flour", 2.4, "oz"], ["European Butter", 1.8, "oz"], ["Dark Chocolate 70%", 1.2, "oz"]]],
    ["Almond Twice-Baked Croissant", 625, 1120, "active", [["Bread Flour", 2.4, "oz"], ["European Butter", 2.0, "oz"], ["Almond Flour", 1.5, "oz"], ["Sliced Almonds", 0.5, "oz"]]],
    ["Country Sourdough Loaf", 950, 980, "active", [["Bread Flour", 18, "oz"], ["Whole Wheat Flour", 4, "oz"], ["Dark Rye Flour", 2, "oz"]]],
    ["Raspberry Cream Danish", 575, 860, "active", [["Pastry Flour", 2.2, "oz"], ["Cream Cheese", 1.5, "oz"], ["Raspberries", 1.2, "oz"]]],
    ["Cardamom Cinnamon Morning Bun", 525, 1340, "active", [["Bread Flour", 2.5, "oz"], ["European Butter", 1.6, "oz"], ["Brown Sugar", 1.2, "oz"], ["Saigon Cinnamon", 0.15, "oz"]]],
    ["Oat Milk Cortado", 525, 1920, "active", [["Espresso Beans", 0.65, "oz"], ["Oat Milk", 4.5, "fl_oz"], ["12oz Coffee Cup", 1, "each"]]],
    ["Double Espresso Latte", 595, 2240, "active", [["Espresso Beans", 0.65, "oz"], ["Whole Milk", 10, "fl_oz"], ["12oz Coffee Cup", 1, "each"]]],
    ["Dark Chocolate Sea Salt Cookie", 450, 1680, "active", [["All-Purpose Flour", 2.0, "oz"], ["Dark Chocolate 70%", 1.4, "oz"], ["European Butter", 1.0, "oz"], ["Flake Salt", 0.05, "oz"]]],
    ["Winter Panettone Brioche", 1250, 290, "draft", [["Bread Flour", 6, "oz"], ["European Butter", 2.5, "oz"], ["Egg Yolks", 2, "oz"], ["Vanilla Paste", 0.25, "fl_oz"]]],
  ];
  for (const [name, price, sold, status, lines] of lunaRecipes) {
    const rid = kit.insertRecipe(bizId, name, price, sold, status);
    for (const [ing, qty, unit] of lines) {
      const iid = ingByName.get(ing);
      if (iid) kit.insertRecipeLine(rid, iid, qty, unit);
    }
  }

  // Canonical SKUs (96 rows across EST & DTN)
  interface LunaSku { id: number; locId: number; distKey: string; distId: number; code: string; name: string; price: number }
  const lunaSkusByLocDist = new Map<string, LunaSku[]>();
  const lunaSkuByKey = new Map<string, LunaSku>();
  const allLunaSkus: LunaSku[] = [];

  for (const loc of locs) {
    for (const item of lunaCatalog) {
      const distId = distByKey.get(item.distKey)!;
      const isButterSpikeEst = loc.code === "EST" && item.code === "MBK-201"; // Trap: dairy price spike!
      const isPastryBoxPack = loc.code === "EST" && item.code === "WEB-703"; // Trap: pack size question!
      const isFlourSilent = item.distKey === "kingarthur"; // Trap: missing flour delivery (gone_quiet)!

      let price = Math.round(item.price * rng.float(0.97, 1.03, 3));
      let ppc: number | null = item.ppc;
      let ps: number | null = item.ps;
      let pu: string | null = item.pu;
      let priceJumpedAt: string | null = null;
      let lastPurchasedAt = isFlourSilent ? isoDate(22) : isoDate(rng.int(1, 7));

      if (isButterSpikeEst) {
        price = Math.round(item.price * 2.6); // Dairy price spike!
        priceJumpedAt = isoDate(3);
      }
      if (isPastryBoxPack) {
        ppc = null;
        ps = null;
        pu = "bx";
      }

      const skuId = kit.insertCanonicalSku({
        businessId: bizId,
        locationId: loc.id,
        distributorId: distId,
        skuName: item.name,
        distributorSkuCode: item.code,
        categoryId: item.catId,
        packsPerCase: ppc,
        packSize: ps,
        packUnit: pu,
        costPerCaseLatestCents: price,
        lastPurchasedAt,
        priceJumpedAt,
        provenance: isPastryBoxPack ? { pack_unverified: 1, source: "ocr_guess" } : { source: "invoice_matcher" },
      });
      const iid = ingByName.get(item.ing);
      if (iid) kit.insertSkuIngredientLink(bizId, skuId, iid, 1);

      const ref: LunaSku = { id: skuId, locId: loc.id, distKey: item.distKey, distId, code: item.code, name: item.name, price };
      const k = `${loc.id}:${item.distKey}`;
      const list = lunaSkusByLocDist.get(k) ?? [];
      list.push(ref);
      lunaSkusByLocDist.set(k, list);
      lunaSkuByKey.set(`${loc.code}:${item.code}`, ref);
      allLunaSkus.push(ref);
    }
  }

  // ~310 Invoices & ~2,100 Lines across 110 days for Luna Bakery
  let lInvSeq = 5000;
  let lJobs = 0;
  let lCards = 0;
  const lunaCadences: Array<{ key: string; every: number; minDays: number }> = [
    { key: "meadowbrook", every: 3, minDays: 1 },
    { key: "syscobakery", every: 4, minDays: 2 },
    { key: "stumptown", every: 5, minDays: 2 },
    { key: "localberry", every: 5, minDays: 2 },
    { key: "kingarthur", every: 7, minDays: 22 }, // Silent for 22d -> gone_quiet!
    { key: "valrhona", every: 9, minDays: 4 },
    { key: "webstaurant", every: 9, minDays: 3 },
    { key: "pacpack", every: 12, minDays: 5 },
    { key: "ecoclean", every: 14, minDays: 6 },
  ];

  for (const vc of lunaCadences) {
    for (const loc of locs) {
      const pool = lunaSkusByLocDist.get(`${loc.id}:${vc.key}`) ?? [];
      if (pool.length === 0) continue;
      for (let d = 108 - rng.int(0, vc.every - 1); d >= vc.minDays; d -= vc.every) {
        lInvSeq += 1;
        const invNum = `LUN-${vc.key.slice(0, 3).toUpperCase()}-${lInvSeq}`;
        const chosen = rng.shuffle(pool).slice(0, Math.min(pool.length, rng.int(5, 8)));
        const lines = chosen.map((s) => {
          const qty = rng.int(1, 4);
          return { s, qty, total: s.price * qty, desc: s.name };
        });
        while (lines.length < 7) {
          const s = pool[lines.length % pool.length]!;
          const qty = rng.int(1, 3);
          lines.push({ s, qty, total: s.price * qty, desc: `${s.name} (Lot 2)` });
        }
        const subtotal = lines.reduce((a, b) => a + b.total, 0);
        let jobId: number | null = null;
        if (lJobs < 34 && rng.chance(0.15)) {
          lJobs += 1;
          jobId = kit.insertJob({
            businessId: bizId,
            locationId: loc.id,
            distributorId: distByKey.get(vc.key)!,
            senderId: senderByKey.get(vc.key)!,
            status: "completed",
            emailSubject: `Luna Invoice ${invNum}`,
            sellerName: vc.key,
            readInvoiceNumber: invNum,
            readInvoiceDate: isoDate(d),
            readTotalCents: subtotal,
            createdAt: isoTs(d, 9, 0),
            finishedAt: isoTs(d, 9, 2),
          });
        }
        const invId = kit.insertInvoice({
          businessId: bizId,
          locationId: loc.id,
          distributorId: distByKey.get(vc.key)!,
          jobId,
          invoiceNumber: invNum,
          invoiceDate: isoDate(d),
          subtotalCents: subtotal,
          taxCents: 0,
          totalCents: subtotal,
          totalSource: "stated",
          deliveryAddress: `Luna Bakery ${loc.name}, ${loc.address}`,
          status: "accepted",
          createdAt: isoTs(d, 9, 5),
        });
        for (const l of lines) {
          kit.insertInvoiceLine({
            invoiceId: invId,
            canonicalSkuId: l.s.id,
            description: l.desc,
            distributorSkuCode: l.s.code,
            qty: l.qty,
            unitPriceCents: l.s.price,
            totalCents: l.total,
          });
        }
        if (lCards < 92 && rng.chance(0.42)) {
          lCards += 1;
          kit.insertCardTxn({
            businessId: bizId,
            distributorId: distByKey.get(vc.key)!,
            distributorNameRaw: vc.key.toUpperCase(),
            memoLocationHint: loc.name,
            cardholderLocationId: loc.id,
            txnDate: isoDate(d),
            amountCents: subtotal,
            matchedInvoiceId: invId,
            status: "posted",
            isCogsLikely: vc.key === "ecoclean" ? 0 : 1,
          });
        }
      }
    }
  }

  // Luna Distinct Traps:
  // 1. Duplicate espresso bill (Stumptown #STM-DUP-901 saved twice!)
  const stumptownId = distByKey.get("stumptown")!;
  for (const loc of locs) {
    const dupInv = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: stumptownId,
      invoiceNumber: "STM-DUP-901",
      invoiceDate: isoDate(4),
      subtotalCents: 83200,
      taxCents: 0,
      totalCents: 83200,
      totalSource: "stated",
      deliveryAddress: `Luna Bakery ${loc.name}, ${loc.address}`,
      status: "accepted",
      createdAt: isoTs(4, 10, loc.id),
    });
    const espSku = lunaSkuByKey.get(`${loc.code}:STM-301`)!;
    kit.insertInvoiceLine({
      invoiceId: dupInv,
      canonicalSkuId: espSku.id,
      description: espSku.name,
      distributorSkuCode: espSku.code,
      qty: 4,
      unitPriceCents: 20800,
      totalCents: 83200,
    });
  }

  // 2. Missing flour delivery: 4 unmatched Ramp charges for King Arthur Flour + 18 held/failed jobs on Luna
  const kafId = distByKey.get("kingarthur")!;
  for (let i = 0; i < 4; i++) {
    kit.insertCardTxn({
      businessId: bizId,
      distributorId: kafId,
      distributorNameRaw: "KING ARTHUR BAKING CO",
      memoLocationHint: i % 2 === 0 ? "Eastside Flagship" : "Downtown Roastery",
      cardholderLocationId: locs[i % 2]!.id,
      txnDate: isoDate(18 - i * 5),
      amountCents: 68500 + i * 4200,
      matchedInvoiceId: null,
      status: "posted",
      isCogsLikely: 1,
    });
  }
  for (let i = 0; i < 18; i++) {
    const reason = i < 6 ? "needs_store" : i < 12 ? "needs_date" : "needs_vendor";
    kit.insertJob({
      businessId: bizId,
      locationId: null,
      distributorId: i < 12 ? distByKey.get("webstaurant")! : null,
      status: i === 17 ? "failed" : "needs_review",
      statusReason: reason,
      statusDetail: `Luna ingestion hold (${reason})`,
      emailSubject: `Luna Supplier Invoice #LH-${400 + i}`,
      sellerName: i < 12 ? "WebstaurantStore" : "Local Specialty Mill",
      readInvoiceNumber: `LH-${400 + i}`,
      readInvoiceDate: reason === "needs_date" ? null : isoDate(2 + i),
      readTotalCents: 24500 + i * 3100,
      createdAt: isoTs(2 + i, 11, 10),
    });
  }

  // Luna Inventory Counts (~135 rows across 2 stores + 4 anomalies)
  const lDates = [isoDate(15), isoDate(8), isoDate(1)];
  for (const loc of locs) {
    const sub = allLunaSkus.filter((s) => s.locId === loc.id).slice(0, 22);
    for (const s of sub) {
      let c = rng.float(2.5, 4.5, 1);
      for (let ci = 0; ci < lDates.length; ci++) {
        if (ci > 0) c = Math.max(0.5, Number((c - 0.4).toFixed(1)));
        kit.insertInventoryCount({
          businessId: bizId,
          locationId: loc.id,
          canonicalSkuId: s.id,
          countDate: lDates[ci]!,
          countedCases: c,
          parCases: 4.0,
          source: "count_sheet",
          sessionId: `LUN-CS-${loc.code}-${lDates[ci]!}`,
        });
      }
    }
  }
  // 2 Luna inventory anomalies
  kit.insertInventoryCount({
    businessId: bizId,
    locationId: locEst,
    canonicalSkuId: lunaSkuByKey.get("EST:KAF-101")!.id,
    countDate: isoDate(1),
    countedCases: 12.0,
    parCases: 4.0,
    source: "order_guide",
    sessionId: `LUN-OG-EST-${isoDate(1)}`,
  });

  // Luna Unit Conversions (10 rows, 1 bad)
  const lunaIngs = Array.from(ingByName.entries()).slice(0, 9);
  for (const [, iid] of lunaIngs) {
    kit.insertUnitConversion({
      businessId: bizId,
      ownerType: "ingredient",
      ownerId: iid,
      fromUnit: "cup",
      toUnit: "oz",
      conversionFactor: 4.5,
      source: "bakery_spec",
    });
  }
  kit.insertUnitConversion({
    businessId: bizId,
    ownerType: "ingredient",
    ownerId: ingByName.get("European Butter")!,
    fromUnit: "block",
    toUnit: "oz",
    conversionFactor: 32000, // out_of_physical_bounds!
    source: "model",
    notes: "Decimal error on 1lb butter block",
  });

  // 4 HP Runs, 12 HP Actions, 4 Open Asks + 1 Closed Ask on Luna
  const lunaRunIds: number[] = [];
  for (let r = 0; r < 4; r++) {
    const rid = kit.insertHpRun({
      businessId: bizId,
      lane: r === 3 ? "nightly" : "watch",
      status: "completed",
      startedAt: isoTs(9 - r * 3, 7, 10),
      finishedAt: isoTs(9 - r * 3, 7, 22),
      summary: { actions_applied: 2, actions_assumed: 1, asks_raised: 1 },
    });
    lunaRunIds.push(rid);
    for (let a = 0; a < 3; a++) {
      kit.insertHpAction({
        runId: rid,
        businessId: bizId,
        locationId: locs[a % 2]!.id,
        targetType: "canonical_sku",
        targetId: String(allLunaSkus[r * 3 + a]!.id),
        actionKind: a === 2 ? "assume_pack_size" : "normalize_pack_unit",
        riskTier: a === 2 ? "YELLOW" : "GREEN",
        outcome: a === 2 ? "assumed" : "applied",
        headline: a === 2 ? "Assumed Valrhona 3kg bag pack weight" : "Normalized dairy unit label on Meadowbrook invoice",
        reasoning: "Consistent across recent Luna Bakery deliveries.",
        createdAt: isoTs(9 - r * 3, 7, 12 + a * 2),
      });
    }
  }

  const lastLunaRun = lunaRunIds[3]!;
  // 4 Open Asks on Luna (dairy price spike, missing flour delivery, duplicate espresso bill, pack size question)
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locEst],
    distributorId: distByKey.get("meadowbrook")!,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${lunaSkuByKey.get("EST:MBK-201")!.id}`,
    question: "European-Style 84% Butter jumped 2.6x ($436.80 vs $168.00) at Eastside — confirm new holiday butter cost or billing error?",
    impactCents: 214000,
    impactKind: "cogs_monthly",
    status: "open",
    raisedByRunId: lastLunaRun,
    raisedAt: isoTs(1, 7, 20),
  });
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locEst, locDtn],
    distributorId: kafId,
    archetype: "vendor_missing_bills",
    uiPrimitive: "store_matrix",
    subjectRef: `distributor:${kafId}`,
    question: "King Arthur Flour invoices stopped 22 days ago, but 4 Ramp charges ($2,992) posted — did billing emails change?",
    impactCents: 680000,
    impactKind: "vendor_spend_monthly",
    status: "open",
    raisedByRunId: lastLunaRun,
    raisedAt: isoTs(1, 7, 21),
  });
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locEst, locDtn],
    distributorId: stumptownId,
    archetype: "price_or_bill_discrepancy",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `invoice_dup:STM-DUP-901`,
    question: "Stumptown invoice #STM-DUP-901 ($832.00) was saved at both Eastside and Downtown — void the Downtown duplicate?",
    impactCents: 83200,
    impactKind: "one_time_gap",
    status: "open",
    raisedByRunId: lastLunaRun,
    raisedAt: isoTs(2, 8, 0),
  });
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locEst],
    distributorId: distByKey.get("webstaurant")!,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${lunaSkuByKey.get("EST:WEB-703")!.id}`,
    question: "Confirm pack count for 'Kraft Pastry Boxes 9x9x4' — is 1 box equal to 200 pastry boxes?",
    impactCents: 54000,
    impactKind: "cogs_monthly",
    status: "open",
    raisedByRunId: lastLunaRun,
    raisedAt: isoTs(2, 8, 15),
  });
  // 1 Closed Ask
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locDtn],
    distributorId: distByKey.get("valrhona")!,
    archetype: "pack_size_verify",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `canonical_sku:${lunaSkuByKey.get("DTN:VAL-401")!.id}`,
    question: "Confirm Guanaja 70% Dark Chocolate arrives as 2 x 3kg bags per case?",
    impactCents: 46000,
    impactKind: "cogs_monthly",
    status: "closed",
    outcome: "confirmed",
    resolutionStage: "resolved",
    raisedByRunId: lunaRunIds[1]!,
    raisedAt: isoTs(8, 8, 0),
    closedAt: isoTs(6, 15, 0),
  });

  // Facts, Expectations & Audit Events for Luna
  kit.insertFact({ businessId: bizId, factKey: "luna_flour_split", factType: "location_routing", payload: { note: "Eastside bakes bread for both locations" }, provenance: "told", createdAt: isoTs(30) });
  kit.insertFact({ businessId: bizId, factKey: "luna_butter_84pct", factType: "pack_size", payload: { note: "Always 30 x 1 lb European butter cases" }, provenance: "proven", createdAt: isoTs(25) });
  kit.insertFact({ businessId: bizId, factKey: "luna_roastery_coffee", factType: "location_routing", payload: { note: "Stumptown bills Downtown Roastery directly" }, provenance: "told", createdAt: isoTs(20) });
  kit.insertFact({ businessId: bizId, factKey: "luna_opex_linen", factType: "cogs_classification", payload: { vendor: "EcoClean Linen", is_cogs: false }, provenance: "told", createdAt: isoTs(15) });

  kit.insertExpectation({ businessId: bizId, locationId: locEst, distributorId: kafId, status: "still_buying", note: "Weekly flour pallet", updatedAt: isoTs(3) });
  kit.insertExpectation({ businessId: bizId, locationId: locDtn, distributorId: stumptownId, status: "still_buying", note: "Weekly espresso", updatedAt: isoTs(5) });
  kit.insertExpectation({ businessId: bizId, locationId: locDtn, distributorId: distByKey.get("valrhona")!, status: "routed_to_store", routedLocationId: locEst, note: "Pastry production happens at Eastside", updatedAt: isoTs(10) });

  for (let i = 0; i < 24; i++) {
    kit.insertAudit({
      businessId: bizId,
      actorType: i % 3 === 0 ? "person" : "patty",
      actorLabel: i % 3 === 0 ? "Elena (Luna Owner)" : "Healing Patty v3",
      action: i % 3 === 0 ? "ask.confirmed" : "sku.normalize_unit",
      entityType: "canonical_sku",
      entityId: String(allLunaSkus[i % allLunaSkus.length]!.id),
      createdAt: isoTs(1 + i, 10, 0),
    });
  }
}

// ============================================================================
// BUSINESS 3: HARBORLINE HOSPITALITY (Churned: ingests_purchases=0, is_active=0)
// ============================================================================

function seedHarborlineHospitality(kit: SeedKit, rng: Rng): void {
  const bizId = kit.insertBusiness(
    "harborline-hospitality",
    "Harborline Hospitality",
    0, // ingests_purchases = 0!
    0, // is_active = 0 (churned/paused)!
    "2024-11-15T12:00:00Z"
  );

  const locBay = kit.insertLocation(
    bizId,
    "Bayside Grill",
    "BAY",
    "88 Harbor Walk, Charleston, SC 29401",
    ["Bayside", "Harbor Walk"],
    0,
    1
  );
  const locPrk = kit.insertLocation(
    bizId,
    "Parkview Bistro",
    "PRK",
    "310 Meeting St, Charleston, SC 29401",
    ["Parkview", "Meeting St"],
    0,
    1
  );
  const locs = [
    { id: locBay, code: "BAY", name: "Bayside Grill", address: "88 Harbor Walk, Charleston, SC 29401" },
    { id: locPrk, code: "PRK", name: "Parkview Bistro", address: "310 Meeting St, Charleston, SC 29401" },
  ];

  const catFood = kit.insertCategory(bizId, "Food & Beverage", 1);
  const distNames = [
    "US Foods Charleston",
    "Lowcountry Seafood Co",
    "Palmetto Produce",
    "Charleston Linen Supply",
    "Southern Wine & Spirits",
    "Coastal Bakery",
    "Atlantic Paper & Supply",
    "Dockside Ice & Gas",
  ];
  const distIds: number[] = [];
  for (const name of distNames) {
    distIds.push(
      kit.insertDistributor({
        businessId: bizId,
        name,
        isCogs: name.includes("Linen") ? 0 : 1,
        monthlyRunRateCents: 450000,
        expectedCadenceDays: 7,
      })
    );
  }

  const hSkus: Array<{ id: number; locId: number; distId: number; name: string; code: string; price: number }> = [];
  for (const loc of locs) {
    for (let i = 0; i < 28; i++) {
      const distId = distIds[i % distIds.length]!;
      const price = rng.int(4200, 18500);
      const isBadPack = i < 6;
      const skuId = kit.insertCanonicalSku({
        businessId: bizId,
        locationId: loc.id,
        distributorId: distId,
        skuName: `Harborline Item ${i + 1}`,
        distributorSkuCode: `HBL-${loc.code}-${100 + i}`,
        categoryId: catFood,
        packsPerCase: isBadPack ? null : 4,
        packSize: isBadPack ? null : 5,
        packUnit: isBadPack ? "cs" : "lb",
        costPerCaseLatestCents: price,
        lastPurchasedAt: isoDate(55 + (i % 20)),
      });
      hSkus.push({ id: skuId, locId: loc.id, distId, name: `Harborline Item ${i + 1}`, code: `HBL-${loc.code}-${100 + i}`, price });
    }
  }

  // ~150 legacy invoices & ~950 lines (from 45–110 days ago, before churn!)
  for (let i = 0; i < 150; i++) {
    const loc = locs[i % 2]!;
    const distId = distIds[i % distIds.length]!;
    const daysAgo = 45 + (i % 65);
    const pool = hSkus.filter((s) => s.locId === loc.id && s.distId === distId);
    const lineItems: Array<{ s: (typeof hSkus)[number]; qty: number; desc: string }> = [];
    for (let li = 0; li < 6; li++) {
      const s = pool[li % pool.length]!;
      lineItems.push({ s, qty: 2, desc: li >= pool.length ? `${s.name} (Lot 2)` : s.name });
    }
    const subtotal = lineItems.reduce((a, l) => a + l.s.price * l.qty, 0);
    const invId = kit.insertInvoice({
      businessId: bizId,
      locationId: loc.id,
      distributorId: distId,
      invoiceNumber: `HBL-INV-${2000 + i}`,
      invoiceDate: isoDate(daysAgo),
      subtotalCents: subtotal,
      taxCents: 0,
      totalCents: subtotal,
      totalSource: "stated",
      deliveryAddress: `${loc.name}, ${loc.address}`,
      status: "accepted",
      createdAt: isoTs(daysAgo, 10, 0),
    });
    for (const l of lineItems) {
      kit.insertInvoiceLine({
        invoiceId: invId,
        canonicalSkuId: l.s.id,
        description: l.desc,
        distributorSkuCode: l.s.code,
        qty: l.qty,
        unitPriceCents: l.s.price,
        totalCents: l.s.price * l.qty,
      });
    }
  }

  // ~60 stale held/failed/dlq jobs + 30 unmatched card txns -> 90+ churned stale flags!
  for (let i = 0; i < 60; i++) {
    const status = i < 38 ? "needs_review" : i < 50 ? "failed" : "dlq";
    const reason =
      status === "needs_review"
        ? i % 3 === 0
          ? "needs_store"
          : i % 3 === 1
            ? "needs_vendor"
            : "needs_date"
        : "stale_churned_pipeline_error";
    kit.insertJob({
      businessId: bizId,
      locationId: i % 2 === 0 ? locBay : null,
      distributorId: distIds[i % distIds.length]!,
      status,
      statusReason: reason,
      statusDetail: "Stale job left over after Harborline churned in Oct 2026",
      emailSubject: `Harborline Legacy Invoice #HBL-STALE-${i}`,
      sellerName: distNames[i % distNames.length]!,
      readInvoiceNumber: `HBL-STALE-${i}`,
      readInvoiceDate: isoDate(48 + (i % 30)),
      readTotalCents: 38000 + i * 2100,
      createdAt: isoTs(48 + (i % 30), 12, 0),
    });
  }

  for (let i = 0; i < 30; i++) {
    kit.insertCardTxn({
      businessId: bizId,
      distributorId: distIds[i % distIds.length]!,
      distributorNameRaw: distNames[i % distNames.length]!.toUpperCase(),
      cardholderLocationId: locs[i % 2]!.id,
      txnDate: isoDate(46 + i),
      amountCents: 44000 + i * 1900,
      matchedInvoiceId: null,
      status: "posted",
      isCogsLikely: 1,
    });
  }

  const hRunId = kit.insertHpRun({
    businessId: bizId,
    lane: "nightly",
    status: "stopped",
    startedAt: isoTs(48, 7, 0),
    finishedAt: isoTs(48, 7, 5),
    summary: { note: "Account paused / churned" },
  });
  kit.insertHpAsk({
    businessId: bizId,
    locationIds: [locBay, locPrk],
    distributorId: distIds[0]!,
    archetype: "vendor_missing_bills",
    uiPrimitive: "confirm_or_correct",
    subjectRef: `distributor:${distIds[0]!}`,
    question: "Stale ask from before Harborline churned — should be suppressed by 4-gate rule!",
    impactCents: 450000,
    impactKind: "vendor_spend_monthly",
    status: "open",
    raisedByRunId: hRunId,
    raisedAt: isoTs(48, 7, 10),
  });
}

// Allow direct CLI execution if needed
const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const dbPath =
    process.env.PATHWAY_DB_PATH ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "pathway.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const t0 = performance.now();
  seedDatabase(db);
  const elapsed = (performance.now() - t0).toFixed(1);
  console.log(`[db:seed] Seeded ${dbPath} in ${elapsed}ms`);
  db.close();
}
