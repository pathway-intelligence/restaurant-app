-- 001_core_schema.sql
-- Core Pathway restaurant purchasing, recipe, card, and inventory schema (SQLite).

CREATE TABLE IF NOT EXISTS app_clock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  now_iso TEXT NOT NULL
);

INSERT OR IGNORE INTO app_clock (id, now_iso)
VALUES (1, '2026-12-16T15:00:00Z');

CREATE TABLE IF NOT EXISTS businesses (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  ingests_purchases INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  address TEXT NOT NULL,
  address_aliases_json TEXT NOT NULL DEFAULT '[]',
  is_commissary INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(business_id, name)
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  is_cogs INTEGER NOT NULL DEFAULT 1,
  UNIQUE(business_id, name)
);

CREATE TABLE IF NOT EXISTS distributors (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  normalized_names_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  inactive_reason TEXT,
  is_cogs INTEGER NOT NULL DEFAULT 1,
  monthly_run_rate_cents INTEGER NOT NULL DEFAULT 0,
  expected_cadence_days INTEGER NOT NULL DEFAULT 7,
  uses_date_as_invoice_num INTEGER NOT NULL DEFAULT 0,
  card_fee_bps INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'ramp',
  UNIQUE(business_id, name)
);

CREATE TABLE IF NOT EXISTS email_senders (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  distributor_id INTEGER REFERENCES distributors(id),
  from_address TEXT NOT NULL,
  is_invoice_sender INTEGER NOT NULL DEFAULT 1,
  disabled_reason TEXT,
  disabled_at TEXT,
  UNIQUE(business_id, from_address)
);

CREATE TABLE IF NOT EXISTS canonical_skus (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  distributor_id INTEGER NOT NULL REFERENCES distributors(id),
  sku_name TEXT NOT NULL,
  distributor_sku_code TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  packs_per_case REAL,
  pack_size REAL,
  pack_unit TEXT,
  is_weight_billed INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  cost_per_case_latest_cents INTEGER,
  last_purchased_at TEXT,
  price_jumped_at TEXT,
  reviewed_at TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS ingredients (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  category TEXT NOT NULL,
  UNIQUE(business_id, name)
);

CREATE TABLE IF NOT EXISTS sku_ingredient_links (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  canonical_sku_id INTEGER NOT NULL REFERENCES canonical_skus(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  is_preferred INTEGER NOT NULL DEFAULT 1,
  UNIQUE(canonical_sku_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS unit_conversions (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  owner_type TEXT NOT NULL CHECK(owner_type IN ('sku','ingredient','dish')),
  owner_id INTEGER NOT NULL,
  from_unit TEXT NOT NULL,
  to_unit TEXT NOT NULL,
  conversion_factor REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'model',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  menu_price_cents INTEGER NOT NULL,
  monthly_units_sold INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','draft')),
  UNIQUE(business_id, name)
);

CREATE TABLE IF NOT EXISTS recipe_lines (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL,
  unit TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER REFERENCES locations(id),
  distributor_id INTEGER REFERENCES distributors(id),
  sender_id INTEGER REFERENCES email_senders(id),
  status TEXT NOT NULL CHECK(status IN ('queued','processing','completed','needs_review','failed','skipped','dlq','dismissed')),
  status_reason TEXT,
  status_detail TEXT,
  source TEXT NOT NULL DEFAULT 'email',
  email_subject TEXT,
  raw_body_excerpt TEXT,
  attachment_name TEXT,
  attachment_type TEXT,
  seller_name TEXT,
  read_invoice_number TEXT,
  read_invoice_date TEXT,
  read_total_cents INTEGER,
  copy_of_invoice_id INTEGER,
  copy_disagreement_resolved_at TEXT,
  is_late_fee_notice INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  distributor_id INTEGER NOT NULL REFERENCES distributors(id),
  job_id INTEGER REFERENCES ingestion_jobs(id),
  invoice_number TEXT,
  invoice_date TEXT,
  subtotal_cents INTEGER,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER,
  total_source TEXT NOT NULL DEFAULT 'stated' CHECK(total_source IN ('stated','line_sum')),
  delivery_address TEXT,
  source TEXT NOT NULL DEFAULT 'email',
  is_credit_memo INTEGER NOT NULL DEFAULT 0,
  references_invoice_number TEXT,
  is_internal INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','delivered','accepted','adjusted','voided')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  canonical_sku_id INTEGER REFERENCES canonical_skus(id),
  fee_type TEXT CHECK(fee_type IS NULL OR fee_type IN ('delivery_freight','fuel_surcharge','deposit','discount_credit','card_fee','other_fee','payment_credit')),
  description TEXT NOT NULL,
  distributor_sku_code TEXT,
  qty REAL NOT NULL,
  case_size REAL,
  pack_size REAL,
  pack_unit TEXT,
  shipped_weight REAL,
  is_split_case INTEGER NOT NULL DEFAULT 0,
  unit_price_cents INTEGER,
  total_cents INTEGER NOT NULL,
  arrived_qty REAL,
  human_review_done INTEGER NOT NULL DEFAULT 0,
  decided_by TEXT NOT NULL DEFAULT 'matcher',
  provenance_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS card_transactions (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  distributor_id INTEGER REFERENCES distributors(id),
  distributor_name_raw TEXT NOT NULL,
  memo_location_hint TEXT,
  cardholder_location_id INTEGER REFERENCES locations(id),
  txn_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  matched_invoice_id INTEGER REFERENCES invoices(id),
  status TEXT NOT NULL DEFAULT 'posted' CHECK(status IN ('posted','refunded','canceled')),
  is_cogs_likely INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'ramp'
);

CREATE TABLE IF NOT EXISTS inventory_counts (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  canonical_sku_id INTEGER NOT NULL REFERENCES canonical_skus(id),
  count_date TEXT NOT NULL,
  counted_cases REAL NOT NULL,
  par_cases REAL,
  source TEXT NOT NULL DEFAULT 'count_sheet' CHECK(source IN ('count_sheet','order_guide')),
  session_id TEXT NOT NULL
);

-- Indexes on hot lookup columns
CREATE INDEX IF NOT EXISTS idx_locations_business ON locations(business_id);
CREATE INDEX IF NOT EXISTS idx_categories_business ON categories(business_id);
CREATE INDEX IF NOT EXISTS idx_distributors_business ON distributors(business_id, is_active);
CREATE INDEX IF NOT EXISTS idx_email_senders_business ON email_senders(business_id, distributor_id);

CREATE INDEX IF NOT EXISTS idx_canonical_skus_business ON canonical_skus(business_id, is_active);
CREATE INDEX IF NOT EXISTS idx_canonical_skus_location ON canonical_skus(location_id);
CREATE INDEX IF NOT EXISTS idx_canonical_skus_distributor ON canonical_skus(distributor_id);
CREATE INDEX IF NOT EXISTS idx_canonical_skus_biz_dist_code ON canonical_skus(business_id, distributor_id, distributor_sku_code);

CREATE INDEX IF NOT EXISTS idx_ingredients_business ON ingredients(business_id);
CREATE INDEX IF NOT EXISTS idx_sku_ingredient_links_business ON sku_ingredient_links(business_id, ingredient_id);
CREATE INDEX IF NOT EXISTS idx_sku_ingredient_links_sku ON sku_ingredient_links(canonical_sku_id);

CREATE INDEX IF NOT EXISTS idx_unit_conversions_owner ON unit_conversions(business_id, owner_type, owner_id);

CREATE INDEX IF NOT EXISTS idx_recipes_business ON recipes(business_id, status);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_recipe ON recipe_lines(recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_ingredient ON recipe_lines(ingredient_id);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_business_status ON ingestion_jobs(business_id, status);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_location ON ingestion_jobs(location_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_distributor ON ingestion_jobs(distributor_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_copy_of ON ingestion_jobs(copy_of_invoice_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_created ON ingestion_jobs(business_id, created_at);

CREATE INDEX IF NOT EXISTS idx_invoices_business_date ON invoices(business_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_location ON invoices(location_id);
CREATE INDEX IF NOT EXISTS idx_invoices_distributor ON invoices(distributor_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(business_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_job ON invoices(job_id);
CREATE INDEX IF NOT EXISTS idx_invoices_dup_lookup ON invoices(business_id, distributor_id, invoice_number, total_cents);

CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_sku ON invoice_lines(canonical_sku_id);

CREATE INDEX IF NOT EXISTS idx_card_txns_business_status ON card_transactions(business_id, status, matched_invoice_id);
CREATE INDEX IF NOT EXISTS idx_card_txns_distributor ON card_transactions(distributor_id, txn_date);
CREATE INDEX IF NOT EXISTS idx_card_txns_location ON card_transactions(cardholder_location_id);
CREATE INDEX IF NOT EXISTS idx_card_txns_date ON card_transactions(business_id, txn_date);

CREATE INDEX IF NOT EXISTS idx_inventory_counts_business_date ON inventory_counts(business_id, count_date);
CREATE INDEX IF NOT EXISTS idx_inventory_counts_loc_sku_date ON inventory_counts(location_id, canonical_sku_id, count_date);
CREATE INDEX IF NOT EXISTS idx_inventory_counts_sku ON inventory_counts(canonical_sku_id);
