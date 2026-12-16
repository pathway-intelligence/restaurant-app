# Pathway Engineering Challenge: The Issues Experience

## The Problem

Multi-unit restaurant groups — like **Verde Provisions** (4 stores, including a Production Kitchen commissary) and **Luna Bakery** (2 stores) — rely on Pathway to ingest hundreds of distributor invoices, card transactions, SKU pack specs, and inventory counts every month so food cost and margins stay accurate.

In the background, an AI agent called **Healing Patty** runs across multiple lanes (`watch`, `reactive`, and `nightly`) to keep purchasing data healthy:

- **`GREEN` actions** — obvious, low-risk fixes applied automatically.
- **`YELLOW` actions** — reasonable assumptions applied when evidence is decent, but still reviewable and reversible by a human.
- **`RED` actions** — risky or protected edits that Patty blocks instead of guessing.
- **Asks (`hp_asks`)** — structured questions Patty raises when human judgment or store context is required.

Right now, **`/issues` is an empty diagnostic stub**. Beneath it, the live SQL flag views (`v_invoice_flags`, `v_sku_flags`, `v_inventory_flags`, `v_conversion_flags`) return hundreds of raw, ungrouped, noisy signals mixed together with serious multi-thousand-dollar outages, autonomous overnight fixes, and multi-store questions.

Explore the pre-built `/invoices`, `/products`, `/vendors`, and `/healing-runs` pages — and inspect the SQLite data directly — to see what the real data looks like before you design.

---

## Your Goal

Design and build the **`/issues`** experience (UX/UI + backend logic) from scratch so that:

1. **Restaurant owners can triage with clarity and confidence.**
   - Immediately surface what actually matters instead of drowning the user in raw flags.
   - Show what Healing Patty did overnight — clearly distinguishing safe auto-fixes from assumptions — and let the owner inspect evidence and push back or undo if she assumed wrong.
   - Give operators the supporting evidence they need (documents, emails, line items, card charges, sibling store context, recipe/cost impact) right where they make the decision.

2. **Store GMs stay strictly scoped to their store.**
   - When switched to **Store GM · Midtown**, the user should only see and act on issues strictly scoped to Midtown — never other stores, unattributed cross-store items, or internal Pathway Ops problems.
   - Enforce scope and permissions server-side, not just visually in the UI.

3. **Pathway Ops can diagnose internal ingestion and parser problems cleanly.**
   - Switching to a **Pathway Ops** persona unlocks internal ingestion, parser, math, duplicate, stale hold, and escalated issues without leaking operational noise into customer views.
   - Handle inactive/churned accounts (**Harborline Hospitality**) cleanly and intentionally.

4. **Every resolution is real.**
   - Resolving an issue must mutate the underlying domain tables transactionally (`withTx`) so the **live SQL flag views clear on their own** — not just hide rows in a UI state flag.
   - Record durable memory (`business_facts`, `vendor_location_expectations`) and `audit_events` where appropriate so resolved issues stay resolved and future runs respect human decisions.
   - Guard against stale state, concurrent updates, and unsafe state transitions.

---

## What You Have Freedom Over

We deliberately leave product and architectural choices open so you can show your judgment:

- **Layout & interaction paradigm:** Grouped table, master-detail split view, card queue, tabbed workbench, or a hybrid — choose what serves operators best and explain why.
- **Database extensions:** Add new numbered SQL migrations, views, or indexes under `db/migrations/` whenever helpful. Add a short comment at the top of any new `.sql` file explaining why it exists.
- **Backend architecture:** Build with Next.js Route Handlers (`app/api/...`), Server Actions, or both.
- **Design system refinements:** Build inside Pathway's `ds-*` tokens (`app/globals.css`) and primitives (`components/ds/`, `InvoiceDocPreview`), and extend them cleanly where your UX calls for it.

---

## Deliverable

1. **Working code** in this repository:
   - `npm run db:reset` produces a clean working state.
   - `npm run typecheck` and `npm run build` succeed without errors.
2. **A brief `NOTES.md`** at the repo root covering:
   - Key UX tradeoffs and why you chose your layout and resolution flows
   - Your prioritization, grouping, and noise-suppression logic
   - Backend invariants and data edge cases you discovered while exploring the database
   - What you would build or refine next with more time
