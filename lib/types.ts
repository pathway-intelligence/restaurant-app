// Shared TypeScript types for Pathway database entities, live SQL flag views,
// Healing Patty state, personas, and summary DTOs.

// ---------------------------------------------------------------------------
// Personas & Auth Context
// ---------------------------------------------------------------------------

export type PersonaKey = "owner" | "store_gm" | "pathway_ops";

export interface PersonaContext {
  key: PersonaKey;
  label: string;
  role: string;
  email: string;
  businessId: number;
  businessSlug: string;
  businessName: string;
  /** Null means all locations in the business; array restricts to specific store IDs. */
  locationIds: number[] | null;
  isInternal: boolean;
}

// ---------------------------------------------------------------------------
// Core Schema Entities (001_core_schema.sql)
// ---------------------------------------------------------------------------

export interface BusinessRow {
  id: number;
  slug: string;
  name: string;
  ingests_purchases: number;
  is_active: number;
  created_at: string;
}

export interface LocationRow {
  id: number;
  business_id: number;
  name: string;
  code: string;
  address: string;
  address_aliases_json: string;
  is_commissary: number;
  active: number;
}

export interface CategoryRow {
  id: number;
  business_id: number;
  name: string;
  is_cogs: number;
}

export interface DistributorRow {
  id: number;
  business_id: number;
  name: string;
  normalized_names_json: string;
  is_active: number;
  inactive_reason: string | null;
  is_cogs: number;
  monthly_run_rate_cents: number;
  expected_cadence_days: number;
  uses_date_as_invoice_num: number;
  card_fee_bps: number;
  payment_method: string;
}

export interface EmailSenderRow {
  id: number;
  business_id: number;
  distributor_id: number | null;
  from_address: string;
  is_invoice_sender: number;
  disabled_reason: string | null;
  disabled_at: string | null;
}

export interface CanonicalSkuRow {
  id: number;
  business_id: number;
  location_id: number;
  distributor_id: number;
  sku_name: string;
  distributor_sku_code: string;
  category_id: number | null;
  packs_per_case: number | null;
  pack_size: number | null;
  pack_unit: string | null;
  is_weight_billed: number;
  is_active: number;
  cost_per_case_latest_cents: number | null;
  last_purchased_at: string | null;
  price_jumped_at: string | null;
  reviewed_at: string | null;
  provenance_json: string;
}

export interface IngredientRow {
  id: number;
  business_id: number;
  name: string;
  base_unit: string;
  category: string;
}

export interface SkuIngredientLinkRow {
  id: number;
  business_id: number;
  canonical_sku_id: number;
  ingredient_id: number;
  is_preferred: number;
}

export type UnitConversionOwnerType = "sku" | "ingredient" | "dish";

export interface UnitConversionRow {
  id: number;
  business_id: number;
  owner_type: UnitConversionOwnerType;
  owner_id: number;
  from_unit: string;
  to_unit: string;
  conversion_factor: number;
  source: string;
  notes: string | null;
}

export type RecipeStatus = "active" | "draft";

export interface RecipeRow {
  id: number;
  business_id: number;
  name: string;
  menu_price_cents: number;
  monthly_units_sold: number;
  status: RecipeStatus;
}

export interface RecipeLineRow {
  id: number;
  recipe_id: number;
  ingredient_id: number;
  qty: number;
  unit: string;
}

export type IngestionJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "needs_review"
  | "failed"
  | "skipped"
  | "dlq"
  | "dismissed";

export interface IngestionJobRow {
  id: number;
  business_id: number;
  location_id: number | null;
  distributor_id: number | null;
  sender_id: number | null;
  status: IngestionJobStatus;
  status_reason: string | null;
  status_detail: string | null;
  source: string;
  email_subject: string | null;
  raw_body_excerpt: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  seller_name: string | null;
  read_invoice_number: string | null;
  read_invoice_date: string | null;
  read_total_cents: number | null;
  copy_of_invoice_id: number | null;
  copy_disagreement_resolved_at: string | null;
  is_late_fee_notice: number;
  metadata_json: string;
  created_at: string;
  finished_at: string | null;
}

export type InvoiceTotalSource = "stated" | "line_sum";
export type InvoiceStatus =
  | "issued"
  | "delivered"
  | "accepted"
  | "adjusted"
  | "voided";

export interface InvoiceRow {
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
  total_source: InvoiceTotalSource;
  delivery_address: string | null;
  source: string;
  is_credit_memo: number;
  references_invoice_number: string | null;
  is_internal: number;
  status: InvoiceStatus;
  created_at: string;
}

export type InvoiceLineFeeType =
  | "delivery_freight"
  | "fuel_surcharge"
  | "deposit"
  | "discount_credit"
  | "card_fee"
  | "other_fee"
  | "payment_credit";

export interface InvoiceLineRow {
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
  provenance_json: string;
}

export type CardTransactionStatus = "posted" | "refunded" | "canceled";

export interface CardTransactionRow {
  id: number;
  business_id: number;
  distributor_id: number | null;
  distributor_name_raw: string;
  memo_location_hint: string | null;
  cardholder_location_id: number | null;
  txn_date: string;
  amount_cents: number;
  matched_invoice_id: number | null;
  status: CardTransactionStatus;
  is_cogs_likely: number;
  source: string;
}

export type InventoryCountSource = "count_sheet" | "order_guide";

export interface InventoryCountRow {
  id: number;
  business_id: number;
  location_id: number;
  canonical_sku_id: number;
  count_date: string;
  counted_cases: number;
  par_cases: number | null;
  source: InventoryCountSource;
  session_id: string;
}

// ---------------------------------------------------------------------------
// Healing Patty Entities (002_healing_patty_schema.sql)
// ---------------------------------------------------------------------------

export type HpRunLane = "watch" | "reactive" | "nightly" | "manual";
export type HpRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "stopped";

export interface HpRunRow {
  id: number;
  business_id: number;
  engine: string;
  lane: HpRunLane;
  status: HpRunStatus;
  started_at: string;
  finished_at: string | null;
  summary_json: string;
  health_before_json: string;
  health_after_json: string;
}

export type HpRiskTier = "GREEN" | "YELLOW" | "RED";
export type HpActionOutcome =
  | "applied"
  | "assumed"
  | "blocked_red"
  | "escalated_pathway"
  | "undone"
  | "disputed";

export interface HpRunActionRow {
  id: number;
  run_id: number;
  business_id: number;
  location_id: number | null;
  target_type: string;
  target_id: string;
  action_kind: string;
  risk_tier: HpRiskTier;
  outcome: HpActionOutcome;
  headline: string;
  reasoning: string;
  before_json: string;
  after_json: string;
  evidence_json: string;
  disputed_at: string | null;
  dispute_note: string | null;
  created_at: string;
}

export type HpAskUiPrimitive =
  | "confirm_or_correct"
  | "store_matrix"
  | "open_chat";
export type HpAskImpactKind =
  | "cogs_monthly"
  | "vendor_spend_monthly"
  | "uncosted_sales_30d"
  | "count_swing"
  | "one_time_gap"
  | "unknown";
export type HpAskStatus = "open" | "closed";
export type HpAskOutcome =
  | "fixed"
  | "confirmed"
  | "dismissed"
  | "withdrawn"
  | "escalated_pathway";
export type HpAskResolutionStage = "ready" | "troubleshooting" | "resolved";

export interface HpAskRow {
  id: number;
  business_id: number;
  location_ids_json: string;
  distributor_id: number | null;
  archetype: string;
  ui_primitive: HpAskUiPrimitive;
  subject_ref: string;
  question: string;
  missing_text: string | null;
  breaks_text: string | null;
  context_json: string;
  handoff_json: string;
  impact_cents: number;
  impact_kind: HpAskImpactKind;
  status: HpAskStatus;
  outcome: HpAskOutcome | null;
  resolution_stage: HpAskResolutionStage;
  snoozed_until: string | null;
  dismissed_reason: string | null;
  blocked_by_ask_id: number | null;
  version: number;
  raised_by_run_id: number | null;
  raised_at: string;
  closed_at: string | null;
}

export type VendorLocationExpectationStatus =
  | "still_buying"
  | "routed_to_store"
  | "different_inbox"
  | "stopped";

export interface VendorLocationExpectationRow {
  id: number;
  business_id: number;
  location_id: number;
  distributor_id: number;
  status: VendorLocationExpectationStatus;
  routed_location_id: number | null;
  note: string | null;
  updated_at: string;
}

export type BusinessFactProvenance = "corrected" | "told" | "proven" | "guess";

export interface BusinessFactRow {
  id: number;
  business_id: number;
  fact_key: string;
  fact_type: string;
  payload_json: string;
  provenance: BusinessFactProvenance;
  created_at: string;
}

export type AuditActorType = "person" | "patty" | "system";

export interface AuditEventRow {
  id: number;
  business_id: number;
  actor_type: AuditActorType;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_json: string;
  after_json: string;
  run_id: number | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Live SQL Flag View Rows (003_live_flag_views.sql)
// ---------------------------------------------------------------------------

export type FlagAudience = "customer" | "pathway";

export type InvoiceFlagReason =
  | "needs_store"
  | "needs_vendor"
  | "needs_date"
  | "not_saved"
  | "doesnt_add_up"
  | "lines_need_kind"
  | "no_lines"
  | "line_without_date"
  | "copies_disagree"
  | "saved_twice"
  | "wrong_store"
  | "missing_invoice"
  | "gone_quiet";

export interface InvoiceFlagRow {
  flag_key: string;
  business_id: number;
  location_id: number | null;
  distributor_id: number | null;
  invoice_id: number | null;
  job_id: number | null;
  card_txn_id: number | null;
  reason: InvoiceFlagReason;
  audience: FlagAudience;
  dollars_cents: number;
  open_since: string | null;
  details_json: string;
}

export type SkuFlagReason =
  | "pack_no_size"
  | "pack_unverified"
  | "price_jump"
  | "price_far"
  | "weight_missing"
  | "linked_across_codes";

export interface SkuFlagRow {
  flag_key: string;
  business_id: number;
  location_id: number;
  distributor_id: number;
  canonical_sku_id: number;
  reason: SkuFlagReason;
  audience: FlagAudience;
  dollars_cents: number;
  evidence_at: string | null;
  details_json: string;
}

export type InventoryFlagReason =
  | "more_than_possible"
  | "counted_twice"
  | "screens_disagree"
  | "far_over_par";

export type InventoryFlagSeverity = "red" | "yellow";

export interface InventoryFlagRow {
  flag_key: string;
  business_id: number;
  location_id: number;
  distributor_id: number;
  canonical_sku_id: number;
  count_id: number;
  reason: InventoryFlagReason;
  severity: InventoryFlagSeverity;
  audience: FlagAudience;
  dollars_cents: number;
  open_since: string;
  details_json: string;
}

export type ConversionFlagReason =
  | "out_of_physical_bounds"
  | "conflicting_factor";

export interface ConversionFlagRow {
  flag_key: string;
  business_id: number;
  conversion_id: number;
  owner_type: UnitConversionOwnerType;
  owner_id: number;
  reason: ConversionFlagReason;
  audience: FlagAudience;
  details_json: string;
}

// ---------------------------------------------------------------------------
// Summary DTOs
// ---------------------------------------------------------------------------

export interface FlagReasonCount {
  reason: string;
  count: number;
  dollarsCents: number;
}

export interface RawIssuesCounts {
  businessId: number;
  invoiceFlags: number;
  skuFlags: number;
  inventoryFlags: number;
  conversionFlags: number;
  totalRawFlags: number;
  customerAudienceFlags: number;
  pathwayAudienceFlags: number;
  openAsks: number;
  totalDollarsAtRiskCents: number;
  byReason: FlagReasonCount[];
}

export interface RawFlagsBundle {
  invoiceFlags: InvoiceFlagRow[];
  skuFlags: SkuFlagRow[];
  inventoryFlags: InventoryFlagRow[];
  conversionFlags: ConversionFlagRow[];
}
