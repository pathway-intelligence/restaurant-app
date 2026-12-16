# Pathway Issues Challenge

Starter codebase for the **Pathway Issues** full-stack & product-engineering challenge. See [TASK.md](./TASK.md) for the problem statement and deliverable expectations.

## Quick Start

Requires **Node.js `>=22.13`** (uses built-in `node:sqlite` and `--experimental-strip-types`, with zero external services or native addons).

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). `npm run dev` automatically runs `npm run db:migrate` before starting Next.js.

### Useful Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Run migrations (and seed if empty), then start the Next.js dev server |
| `npm run db:reset` | Delete `db/pathway.sqlite`, re-apply all SQL migrations, and re-run the deterministic seed |
| `npm run db:migrate` | Apply any unapplied `.sql` migrations in `db/migrations/` (seeds if `businesses` is empty) |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Run migrations and create a production Next.js build |

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **Styling & Design System:** Tailwind CSS v4 with Pathway's `ds-*` tokens ([app/globals.css](./app/globals.css))
- **UI Primitives:** Radix UI (`Dialog`, `Sheet`, `Select`, `Tabs`, `Tooltip`, `Checkbox`) and `@phosphor-icons/react`, wrapped with Pathway recipes in [components/ds/](./components/ds)
- **Database:** Local SQLite (`db/pathway.sqlite`) via Node's built-in `node:sqlite` (`DatabaseSync`)
- **Validation:** `zod`

## Database Overview

### Connection, Transactions & Clock (`lib/db.ts`)

- `getDb()` returns a singleton `DatabaseSync` handle with `WAL` mode, `foreign_keys = ON`, and `busy_timeout = 5000`. Override the database path with `PATHWAY_DB_PATH` if needed (e.g., in tests).
- `withTx(fn)` wraps multi-statement mutations inside a `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` transaction.
- `getAppNow()` reads the anchored demo clock from `app_clock (id = 1)`, fixed at **`2026-12-16T15:00:00Z`**. All date-window math in the SQL views and formatting helpers (`lib/format.ts`) computes relative to `app_clock` so behavior is deterministic regardless of wall-clock time.

### Migrations (`db/migrations/`)

`db/migrate.ts` tracks applied files in `schema_migrations` and executes numbered `.sql` files in lexical order inside transactions. You may add new numbered migration files (e.g., `004_*.sql`) and re-run `npm run db:migrate` or `npm run db:reset`.

### Schema (23 Domain Tables + 4 Live SQL Views)

#### Core Purchasing, Catalog, Recipes, Cards & Inventory (`001_core_schema.sql`)

- **Clock & Org:** `app_clock`, `businesses`, `locations`, `categories`
- **Vendors & Ingestion:** `distributors`, `email_senders`, `ingestion_jobs`
- **Invoices & Payments:** `invoices`, `invoice_lines`, `card_transactions`
- **Catalog, Recipes & Inventory:** `canonical_skus`, `ingredients`, `sku_ingredient_links`, `unit_conversions`, `recipes`, `recipe_lines`, `inventory_counts`

#### Healing Patty, Workflow & Audit (`002_healing_patty_schema.sql`)

- **Agent Runs & Actions:** `hp_runs` (`watch`, `reactive`, `nightly`, `manual`), `hp_run_actions` (`GREEN` / `YELLOW` / `RED` risk tiers; `applied`, `assumed`, `blocked_red`, `escalated_pathway`, `undone`, `disputed`)
- **Human-in-the-Loop Workflow:** `hp_asks` (open/closed questions with `ui_primitive`, `impact_cents`, `impact_kind`, `blocked_by_ask_id`, and optimistic concurrency `version`), `vendor_location_expectations`
- **Durable Memory & Audit:** `business_facts` (`corrected`, `told`, `proven`, `guess`), `audit_events`

#### Live Computed Flag Views (`003_live_flag_views.sql`)

Flags are **computed live in SQL** from the underlying domain tables — fixing the source data clears the flag automatically. Raw reader helpers live in [lib/flags.ts](./lib/flags.ts).

| View | Computed Flag Reasons |
| --- | --- |
| `v_invoice_flags` | `needs_store`, `needs_vendor`, `needs_date`, `not_saved`, `doesnt_add_up`, `lines_need_kind`, `no_lines`, `line_without_date`, `copies_disagree`, `saved_twice`, `wrong_store`, `missing_invoice`, `gone_quiet` |
| `v_sku_flags` | `pack_no_size`, `pack_unverified`, `price_jump`, `price_far`, `weight_missing`, `linked_across_codes` |
| `v_inventory_flags` | `more_than_possible`, `counted_twice`, `screens_disagree`, `far_over_par` |
| `v_conversion_flags` | `out_of_physical_bounds`, `conflicting_factor` |

## Pre-Built Pages & Components

The surrounding application is already wired so you can inspect data, reuse UI primitives, and focus your effort on `/issues`:

- **`/invoices`** — Filterable invoice ledger with expandable line items and document previews
- **`/products`** — Canonical SKU catalog with pack specs, latest case cost, and recipe links
- **`/vendors`** — Distributor list with COGS/OpEx classification, monthly run-rates, cadence, and `email_senders`
- **`/healing-runs`** — Read-only log of Healing Patty runs, risk tiers, and action diffs
- **`/issues`** — Diagnostic stub showing raw flag counts — **replace and build your solution here**

### Reusable UI & Helpers

- **`components/ds/`** — Pathway class recipes (`recipes.ts`: `PAGE_TITLE`, `STRIP`, `CARD`, `TABLE*`, `BUTTON_*`, `CHIP*`, `FIELD`, `QUIET_STATE`) and Radix wrappers (`Dialog`, `Sheet`, `Select`, `Tabs`, `Tooltip`).
- **`components/invoice-doc-preview.tsx`** — `InvoiceDocPreview` component supporting both `mode="invoice"` (structured bill/credit memo preview with line highlights and discrepancy callouts) and `mode="email"` (raw email headers, body excerpt, and attachment badges).
- **`lib/current-context.ts`** & **`lib/session.ts`** — Server helpers `getAppContext()` and `getCurrentPersona()` for reading the active persona, business, and store scope.
- **`lib/format.ts`** — Currency (`formatCents`), date (`formatShortDate`, `formatRelativeDays`), numeric, and safe JSON helpers.

## Sidebar Persona Switcher

Use the persona switcher in the sidebar (backed by the `pathway_persona` cookie in [lib/session.ts](./lib/session.ts)) to test roles, store scoping, and tenant isolation without a login flow:

| Persona Key | Label | Role | Business | Scope |
| --- | --- | --- | --- | --- |
| `owner_verde` | Owner · Verde Provisions | `owner` | `verde-provisions` | All 4 stores |
| `gm_midtown` | Store GM · Midtown | `gm` | `verde-provisions` | Midtown only (`MID`) |
| `ops_verde` | Pathway Ops · Verde | `pathway_ops` | `verde-provisions` | All 4 stores · Ops |
| `owner_luna` | Owner · Luna Bakery | `owner` | `luna-bakery` | All 2 stores |
| `ops_harborline` | Pathway Ops · Harborline (Churned) | `pathway_ops` | `harborline-hospitality` | Churned · Ops |
