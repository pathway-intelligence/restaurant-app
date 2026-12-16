-- 002_healing_patty_schema.sql
-- Healing Patty runs, actions, asks, expectations, facts, and audit log (SQLite).

CREATE TABLE IF NOT EXISTS hp_runs (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  engine TEXT NOT NULL DEFAULT 'v3',
  lane TEXT NOT NULL CHECK(lane IN ('watch','reactive','nightly','manual')),
  status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed','stopped')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  summary_json TEXT NOT NULL DEFAULT '{}',
  health_before_json TEXT NOT NULL DEFAULT '{}',
  health_after_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS hp_run_actions (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES hp_runs(id),
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER REFERENCES locations(id),
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  risk_tier TEXT NOT NULL CHECK(risk_tier IN ('GREEN','YELLOW','RED')),
  outcome TEXT NOT NULL CHECK(outcome IN ('applied','assumed','blocked_red','escalated_pathway','undone','disputed')),
  headline TEXT NOT NULL,
  reasoning TEXT NOT NULL,
  before_json TEXT NOT NULL DEFAULT '{}',
  after_json TEXT NOT NULL DEFAULT '{}',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  disputed_at TEXT,
  dispute_note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hp_asks (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_ids_json TEXT NOT NULL DEFAULT '[]',
  distributor_id INTEGER REFERENCES distributors(id),
  archetype TEXT NOT NULL,
  ui_primitive TEXT NOT NULL CHECK(ui_primitive IN ('confirm_or_correct','store_matrix','open_chat')),
  subject_ref TEXT NOT NULL,
  question TEXT NOT NULL,
  missing_text TEXT,
  breaks_text TEXT,
  context_json TEXT NOT NULL DEFAULT '{}',
  handoff_json TEXT NOT NULL DEFAULT '{}',
  impact_cents INTEGER NOT NULL DEFAULT 0,
  impact_kind TEXT NOT NULL CHECK(impact_kind IN ('cogs_monthly','vendor_spend_monthly','uncosted_sales_30d','count_swing','one_time_gap','unknown')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  outcome TEXT CHECK(outcome IS NULL OR outcome IN ('fixed','confirmed','dismissed','withdrawn','escalated_pathway')),
  resolution_stage TEXT NOT NULL DEFAULT 'ready' CHECK(resolution_stage IN ('ready','troubleshooting','resolved')),
  snoozed_until TEXT,
  dismissed_reason TEXT,
  blocked_by_ask_id INTEGER REFERENCES hp_asks(id),
  version INTEGER NOT NULL DEFAULT 1,
  raised_by_run_id INTEGER REFERENCES hp_runs(id),
  raised_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS vendor_location_expectations (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  distributor_id INTEGER NOT NULL REFERENCES distributors(id),
  status TEXT NOT NULL CHECK(status IN ('still_buying','routed_to_store','different_inbox','stopped')),
  routed_location_id INTEGER REFERENCES locations(id),
  note TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, location_id, distributor_id)
);

CREATE TABLE IF NOT EXISTS business_facts (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  fact_key TEXT NOT NULL,
  fact_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  provenance TEXT NOT NULL CHECK(provenance IN ('corrected','told','proven','guess')),
  created_at TEXT NOT NULL,
  UNIQUE(business_id, fact_key)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  actor_type TEXT NOT NULL CHECK(actor_type IN ('person','patty','system')),
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT NOT NULL DEFAULT '{}',
  after_json TEXT NOT NULL DEFAULT '{}',
  run_id INTEGER REFERENCES hp_runs(id),
  created_at TEXT NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_hp_runs_business_status ON hp_runs(business_id, status);
CREATE INDEX IF NOT EXISTS idx_hp_runs_business_started ON hp_runs(business_id, started_at);

CREATE INDEX IF NOT EXISTS idx_hp_run_actions_run ON hp_run_actions(run_id);
CREATE INDEX IF NOT EXISTS idx_hp_run_actions_business ON hp_run_actions(business_id, created_at);
CREATE INDEX IF NOT EXISTS idx_hp_run_actions_target ON hp_run_actions(target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_hp_asks_business_status ON hp_asks(business_id, status);
CREATE INDEX IF NOT EXISTS idx_hp_asks_blocked_by ON hp_asks(blocked_by_ask_id);
CREATE INDEX IF NOT EXISTS idx_hp_asks_distributor ON hp_asks(distributor_id);
CREATE INDEX IF NOT EXISTS idx_hp_asks_raised_by_run ON hp_asks(raised_by_run_id);

CREATE INDEX IF NOT EXISTS idx_vle_business_status ON vendor_location_expectations(business_id, status);
CREATE INDEX IF NOT EXISTS idx_business_facts_business ON business_facts(business_id, fact_type);

CREATE INDEX IF NOT EXISTS idx_audit_events_entity ON audit_events(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_run ON audit_events(run_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_business_created ON audit_events(business_id, created_at);
