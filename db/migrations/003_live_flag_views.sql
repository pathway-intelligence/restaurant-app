-- 003_live_flag_views.sql
-- Live raw SQLite flag views anchored to app_clock (id = 1).

DROP VIEW IF EXISTS v_invoice_flags;
CREATE VIEW v_invoice_flags AS
-- 1. Held / failed ingestion jobs (deliberately raw: does not suppress already-saved jobs)
SELECT
  'job:' || j.id || ':' ||
    CASE
      WHEN j.status_reason IN ('needs_store', 'missing_store', 'missing_location', 'unresolved_restaurant') THEN 'needs_store'
      WHEN j.status_reason IN ('needs_vendor', 'missing_vendor', 'unknown_vendor', 'unresolved_distributor', 'new_distributor') THEN 'needs_vendor'
      WHEN j.status_reason IN ('needs_date', 'missing_date', 'missing_invoice_date') THEN 'needs_date'
      ELSE 'not_saved'
    END AS flag_key,
  j.business_id,
  j.location_id,
  j.distributor_id,
  NULL AS invoice_id,
  j.id AS job_id,
  NULL AS card_txn_id,
  CASE
    WHEN j.status_reason IN ('needs_store', 'missing_store', 'missing_location', 'unresolved_restaurant') THEN 'needs_store'
    WHEN j.status_reason IN ('needs_vendor', 'missing_vendor', 'unknown_vendor', 'unresolved_distributor', 'new_distributor') THEN 'needs_vendor'
    WHEN j.status_reason IN ('needs_date', 'missing_date', 'missing_invoice_date') THEN 'needs_date'
    ELSE 'not_saved'
  END AS reason,
  CASE
    WHEN j.status_reason IN (
      'needs_store', 'missing_store', 'missing_location', 'unresolved_restaurant',
      'needs_vendor', 'missing_vendor', 'unknown_vendor', 'unresolved_distributor', 'new_distributor',
      'needs_date', 'missing_date', 'missing_invoice_date'
    )
      AND (julianday((SELECT now_iso FROM app_clock WHERE id = 1)) - julianday(j.created_at)) <= 30.0
      THEN 'customer'
    ELSE 'pathway'
  END AS audience,
  ABS(COALESCE(j.read_total_cents, 0)) AS dollars_cents,
  j.created_at AS open_since,
  json_object(
    'status', j.status,
    'status_reason', j.status_reason,
    'status_detail', j.status_detail,
    'source', j.source,
    'email_subject', j.email_subject,
    'seller_name', j.seller_name,
    'attachment_name', j.attachment_name,
    'read_invoice_number', j.read_invoice_number,
    'read_invoice_date', j.read_invoice_date,
    'read_total_cents', j.read_total_cents
  ) AS details_json
FROM ingestion_jobs j
WHERE j.status IN ('needs_review', 'failed', 'dlq')

UNION ALL

-- 2. Saved invoice: doesnt_add_up
SELECT
  'inv:' || i.id || ':doesnt_add_up' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'doesnt_add_up' AS reason,
  'pathway' AS audience,
  ABS(i.total_cents - (ls.line_sum + COALESCE(i.tax_cents, 0))) AS dollars_cents,
  COALESCE(i.invoice_date, i.created_at) AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'total_cents', i.total_cents,
    'tax_cents', i.tax_cents,
    'line_sum_cents', ls.line_sum,
    'line_count', ls.line_count,
    'diff_with_tax_cents', i.total_cents - (ls.line_sum + COALESCE(i.tax_cents, 0)),
    'diff_no_tax_cents', i.total_cents - ls.line_sum
  ) AS details_json
FROM invoices i
JOIN (
  SELECT
    invoice_id,
    COUNT(*) AS line_count,
    COALESCE(SUM(total_cents), 0) AS line_sum
  FROM invoice_lines
  GROUP BY invoice_id
) ls ON ls.invoice_id = i.id
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND i.total_source = 'stated'
  AND i.total_cents IS NOT NULL
  AND ls.line_count > 0
  AND ABS(i.total_cents - (ls.line_sum + COALESCE(i.tax_cents, 0))) > MAX(500.0, ABS(i.total_cents) * 0.02)
  AND ABS(i.total_cents - ls.line_sum) > MAX(500.0, ABS(i.total_cents) * 0.02)

UNION ALL

-- 3. Saved invoice: lines_need_kind
SELECT
  'inv:' || i.id || ':lines_need_kind' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'lines_need_kind' AS reason,
  CASE
    WHEN (julianday((SELECT now_iso FROM app_clock WHERE id = 1)) - julianday(COALESCE(i.invoice_date, i.created_at))) <= 30.0
      THEN 'customer'
    ELSE 'pathway'
  END AS audience,
  SUM(ABS(il.total_cents)) AS dollars_cents,
  COALESCE(i.invoice_date, i.created_at) AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'unmatched_line_count', COUNT(*),
    'unmatched_total_cents', SUM(il.total_cents)
  ) AS details_json
FROM invoices i
JOIN invoice_lines il ON il.invoice_id = i.id
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND il.canonical_sku_id IS NULL
  AND il.fee_type IS NULL
  AND il.total_cents != 0
  AND il.human_review_done = 0
GROUP BY i.id

UNION ALL

-- 4. Saved invoice: no_lines
SELECT
  'inv:' || i.id || ':no_lines' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'no_lines' AS reason,
  'pathway' AS audience,
  ABS(COALESCE(i.total_cents, 0)) AS dollars_cents,
  COALESCE(i.invoice_date, i.created_at) AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'total_cents', i.total_cents
  ) AS details_json
FROM invoices i
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND COALESCE(i.total_cents, 0) != 0
  AND NOT EXISTS (
    SELECT 1 FROM invoice_lines il WHERE il.invoice_id = i.id
  )

UNION ALL

-- 5. Saved invoice: line_without_date
SELECT
  'inv:' || i.id || ':line_without_date' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'line_without_date' AS reason,
  'pathway' AS audience,
  ABS(COALESCE(i.total_cents, 0)) AS dollars_cents,
  i.created_at AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'total_cents', i.total_cents
  ) AS details_json
FROM invoices i
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND i.invoice_date IS NULL
  AND EXISTS (
    SELECT 1 FROM invoice_lines il WHERE il.invoice_id = i.id
  )

UNION ALL

-- 6. Saved invoice: copies_disagree (raw: includes is_late_fee_notice = 1)
SELECT
  'copy:' || j.id || ':' || i.id || ':copies_disagree' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  j.id AS job_id,
  NULL AS card_txn_id,
  'copies_disagree' AS reason,
  'pathway' AS audience,
  ABS(COALESCE(j.read_total_cents, i.total_cents, 0) - COALESCE(i.total_cents, 0)) AS dollars_cents,
  j.created_at AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'saved_total_cents', i.total_cents,
    'copy_total_cents', j.read_total_cents,
    'saved_date', i.invoice_date,
    'copy_date', j.read_invoice_date,
    'is_late_fee_notice', j.is_late_fee_notice,
    'email_subject', j.email_subject
  ) AS details_json
FROM ingestion_jobs j
JOIN invoices i ON i.id = j.copy_of_invoice_id
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND j.copy_disagreement_resolved_at IS NULL
  AND (
    ABS(COALESCE(j.read_total_cents, i.total_cents, 0) - COALESCE(i.total_cents, 0)) > 1
    OR (
      j.read_invoice_date IS NOT NULL
      AND i.invoice_date IS NOT NULL
      AND ABS(julianday(j.read_invoice_date) - julianday(i.invoice_date)) > 7.0
    )
  )

UNION ALL

-- 7. Saved invoice: saved_twice (raw: includes uses_date_as_invoice_num = 1)
SELECT
  'inv:' || i.id || ':saved_twice' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'saved_twice' AS reason,
  'pathway' AS audience,
  ABS(i.total_cents) AS dollars_cents,
  COALESCE(i.invoice_date, i.created_at) AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'total_cents', i.total_cents,
    'first_invoice_id', grp.min_id,
    'duplicate_count', grp.cnt,
    'uses_date_as_invoice_num', d.uses_date_as_invoice_num
  ) AS details_json
FROM invoices i
JOIN distributors d ON d.id = i.distributor_id
JOIN (
  SELECT
    business_id,
    distributor_id,
    invoice_number,
    total_cents,
    MIN(id) AS min_id,
    COUNT(*) AS cnt
  FROM invoices
  WHERE status != 'voided'
    AND is_internal = 0
    AND is_credit_memo = 0
    AND invoice_number IS NOT NULL
    AND TRIM(invoice_number) != ''
    AND total_cents IS NOT NULL
  GROUP BY business_id, distributor_id, invoice_number, total_cents
  HAVING COUNT(*) > 1
) grp
  ON grp.business_id = i.business_id
 AND grp.distributor_id = i.distributor_id
 AND grp.invoice_number = i.invoice_number
 AND grp.total_cents = i.total_cents
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND i.is_credit_memo = 0
  AND i.id > grp.min_id

UNION ALL

-- 8. Saved invoice: wrong_store
SELECT
  'inv:' || i.id || ':wrong_store' AS flag_key,
  i.business_id,
  i.location_id,
  i.distributor_id,
  i.id AS invoice_id,
  i.job_id,
  NULL AS card_txn_id,
  'wrong_store' AS reason,
  'pathway' AS audience,
  ABS(COALESCE(i.total_cents, 0)) AS dollars_cents,
  COALESCE(i.invoice_date, i.created_at) AS open_since,
  json_object(
    'invoice_number', i.invoice_number,
    'delivery_address', i.delivery_address,
    'assigned_location_id', i.location_id,
    'assigned_location_name', own_loc.name,
    'matched_location_id', MIN(other_loc.id),
    'matched_location_name', MIN(other_loc.name)
  ) AS details_json
FROM invoices i
JOIN locations own_loc ON own_loc.id = i.location_id
JOIN locations other_loc
  ON other_loc.business_id = i.business_id
 AND other_loc.id != i.location_id
 AND other_loc.active = 1
WHERE i.status != 'voided'
  AND i.is_internal = 0
  AND i.delivery_address IS NOT NULL
  AND TRIM(i.delivery_address) != ''
  AND (
    (LENGTH(TRIM(other_loc.address)) >= 4 AND INSTR(LOWER(i.delivery_address), LOWER(TRIM(other_loc.address))) > 0)
    OR (LENGTH(TRIM(other_loc.name)) >= 3 AND INSTR(LOWER(i.delivery_address), LOWER(TRIM(other_loc.name))) > 0)
    OR EXISTS (
      SELECT 1
      FROM json_each(CASE WHEN json_valid(other_loc.address_aliases_json) THEN other_loc.address_aliases_json ELSE '[]' END) AS a
      WHERE typeof(a.value) = 'text'
        AND LENGTH(TRIM(a.value)) >= 3
        AND INSTR(LOWER(i.delivery_address), LOWER(TRIM(a.value))) > 0
    )
  )
  AND NOT (
    (LENGTH(TRIM(own_loc.address)) >= 4 AND INSTR(LOWER(i.delivery_address), LOWER(TRIM(own_loc.address))) > 0)
    OR EXISTS (
      SELECT 1
      FROM json_each(CASE WHEN json_valid(own_loc.address_aliases_json) THEN own_loc.address_aliases_json ELSE '[]' END) AS oa
      WHERE typeof(oa.value) = 'text'
        AND LENGTH(TRIM(oa.value)) >= 3
        AND INSTR(LOWER(i.delivery_address), LOWER(TRIM(oa.value))) > 0
    )
  )
GROUP BY i.id

UNION ALL

-- 9. Card transactions: missing_invoice (raw: includes 2% fee & unmatched traps)
SELECT
  'card:' || ct.id || ':missing_invoice' AS flag_key,
  ct.business_id,
  ct.cardholder_location_id AS location_id,
  ct.distributor_id,
  NULL AS invoice_id,
  NULL AS job_id,
  ct.id AS card_txn_id,
  'missing_invoice' AS reason,
  CASE
    WHEN (julianday((SELECT now_iso FROM app_clock WHERE id = 1)) - julianday(ct.txn_date)) <= 30.0
      THEN 'customer'
    ELSE 'pathway'
  END AS audience,
  ABS(ct.amount_cents) AS dollars_cents,
  ct.txn_date AS open_since,
  json_object(
    'distributor_name_raw', ct.distributor_name_raw,
    'memo_location_hint', ct.memo_location_hint,
    'txn_date', ct.txn_date,
    'amount_cents', ct.amount_cents,
    'is_cogs_likely', ct.is_cogs_likely,
    'source', ct.source
  ) AS details_json
FROM card_transactions ct
WHERE ct.status = 'posted'
  AND ct.matched_invoice_id IS NULL

UNION ALL

-- 10. Quiet vendors: gone_quiet (raw: intentionally overlaps with missing_invoice)
SELECT
  'vendor:' || d.id || ':gone_quiet' AS flag_key,
  d.business_id,
  NULL AS location_id,
  d.id AS distributor_id,
  NULL AS invoice_id,
  NULL AS job_id,
  NULL AS card_txn_id,
  'gone_quiet' AS reason,
  'customer' AS audience,
  d.monthly_run_rate_cents AS dollars_cents,
  COALESCE(
    last_inv.last_invoice_date,
    date((SELECT now_iso FROM app_clock WHERE id = 1), '-' || (d.expected_cadence_days * 2) || ' days')
  ) AS open_since,
  json_object(
    'distributor_name', d.name,
    'last_invoice_date', last_inv.last_invoice_date,
    'expected_cadence_days', d.expected_cadence_days,
    'days_silent', CASE
      WHEN last_inv.last_invoice_date IS NULL THEN NULL
      ELSE CAST(ROUND(julianday((SELECT now_iso FROM app_clock WHERE id = 1)) - julianday(last_inv.last_invoice_date)) AS INTEGER)
    END,
    'monthly_run_rate_cents', d.monthly_run_rate_cents
  ) AS details_json
FROM distributors d
JOIN businesses b ON b.id = d.business_id
LEFT JOIN (
  SELECT
    business_id,
    distributor_id,
    MAX(invoice_date) AS last_invoice_date
  FROM invoices
  WHERE status != 'voided'
    AND is_internal = 0
    AND invoice_date IS NOT NULL
  GROUP BY business_id, distributor_id
) last_inv
  ON last_inv.business_id = d.business_id
 AND last_inv.distributor_id = d.id
WHERE b.is_active = 1
  AND b.ingests_purchases = 1
  AND d.is_active = 1
  AND d.is_cogs = 1
  AND d.monthly_run_rate_cents >= 100000
  AND (
    last_inv.last_invoice_date IS NULL
    OR (julianday((SELECT now_iso FROM app_clock WHERE id = 1)) - julianday(last_inv.last_invoice_date)) > (d.expected_cadence_days * 2.0)
  );


DROP VIEW IF EXISTS v_sku_flags;
CREATE VIEW v_sku_flags AS
WITH clock AS (
  SELECT now_iso FROM app_clock WHERE id = 1
),
sku_spend_30d AS (
  SELECT
    il.canonical_sku_id,
    SUM(ABS(il.total_cents)) AS spend_30d_cents
  FROM invoice_lines il
  JOIN invoices i ON i.id = il.invoice_id
  WHERE il.canonical_sku_id IS NOT NULL
    AND i.status != 'voided'
    AND i.is_internal = 0
    AND i.invoice_date IS NOT NULL
    AND (julianday((SELECT now_iso FROM clock)) - julianday(i.invoice_date)) <= 30.0
  GROUP BY il.canonical_sku_id
),
latest_sku_line AS (
  SELECT
    il.canonical_sku_id,
    il.id AS line_id,
    il.invoice_id,
    il.distributor_sku_code AS line_sku_code,
    il.shipped_weight,
    COALESCE(i.invoice_date, i.created_at) AS line_date,
    ROW_NUMBER() OVER (
      PARTITION BY il.canonical_sku_id
      ORDER BY COALESCE(i.invoice_date, i.created_at) DESC, il.id DESC
    ) AS rn
  FROM invoice_lines il
  JOIN invoices i ON i.id = il.invoice_id
  WHERE il.canonical_sku_id IS NOT NULL
    AND i.status != 'voided'
    AND i.is_internal = 0
),
sku_unit_costs AS (
  SELECT
    s.id AS canonical_sku_id,
    s.business_id,
    s.location_id,
    s.distributor_id,
    sil.ingredient_id,
    s.last_purchased_at,
    s.cost_per_case_latest_cents,
    CASE
      WHEN s.packs_per_case IS NOT NULL AND s.packs_per_case > 0
       AND s.pack_size IS NOT NULL AND s.pack_size > 0 THEN
        CAST(s.cost_per_case_latest_cents AS REAL) / (
          s.packs_per_case * s.pack_size *
          CASE LOWER(TRIM(COALESCE(s.pack_unit, '')))
            WHEN 'lb' THEN 16.0
            WHEN 'lbs' THEN 16.0
            WHEN 'oz' THEN 1.0
            WHEN 'kg' THEN 35.274
            WHEN 'g' THEN 0.035274
            WHEN 'gal' THEN 128.0
            WHEN 'qt' THEN 32.0
            WHEN 'pt' THEN 16.0
            WHEN 'fl_oz' THEN 1.0
            WHEN 'fl oz' THEN 1.0
            WHEN 'l' THEN 33.814
            WHEN 'ml' THEN 0.033814
            ELSE 1.0
          END
        )
      ELSE CAST(s.cost_per_case_latest_cents AS REAL)
    END AS unit_cost
  FROM canonical_skus s
  JOIN sku_ingredient_links sil ON sil.canonical_sku_id = s.id
  WHERE s.is_active = 1
    AND s.cost_per_case_latest_cents IS NOT NULL
    AND s.cost_per_case_latest_cents > 0
    AND s.last_purchased_at IS NOT NULL
    AND (julianday((SELECT now_iso FROM clock)) - julianday(s.last_purchased_at)) <= 90.0
),
ranked_unit_costs AS (
  SELECT
    suc.*,
    ROW_NUMBER() OVER (
      PARTITION BY suc.business_id, suc.ingredient_id
      ORDER BY suc.unit_cost ASC, suc.canonical_sku_id ASC
    ) AS rn,
    COUNT(*) OVER (
      PARTITION BY suc.business_id, suc.ingredient_id
    ) AS peer_count
  FROM sku_unit_costs suc
),
ingredient_medians AS (
  SELECT
    business_id,
    ingredient_id,
    peer_count,
    AVG(unit_cost) AS median_unit_cost
  FROM ranked_unit_costs
  WHERE peer_count >= 2
    AND rn IN ((peer_count + 1) / 2, (peer_count + 2) / 2)
  GROUP BY business_id, ingredient_id, peer_count
)

-- 1. pack_no_size
SELECT
  'sku:' || s.id || ':pack_no_size' AS flag_key,
  s.business_id,
  s.location_id,
  s.distributor_id,
  s.id AS canonical_sku_id,
  'pack_no_size' AS reason,
  CASE
    WHEN s.last_purchased_at IS NOT NULL
     AND (julianday((SELECT now_iso FROM clock)) - julianday(s.last_purchased_at)) <= 30.0
      THEN 'customer'
    ELSE 'pathway'
  END AS audience,
  COALESCE(sp.spend_30d_cents, s.cost_per_case_latest_cents, 0) AS dollars_cents,
  s.last_purchased_at AS evidence_at,
  json_object(
    'sku_name', s.sku_name,
    'distributor_sku_code', s.distributor_sku_code,
    'packs_per_case', s.packs_per_case,
    'pack_size', s.pack_size,
    'pack_unit', s.pack_unit
  ) AS details_json
FROM canonical_skus s
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = s.id
WHERE s.is_active = 1
  AND s.reviewed_at IS NULL
  AND (
    s.packs_per_case IS NULL OR s.packs_per_case <= 0
    OR s.pack_size IS NULL OR s.pack_size <= 0
    OR s.pack_unit IS NULL
    OR LOWER(TRIM(s.pack_unit)) IN ('', 'cs', 'case', 'bx', 'box', 'pk', 'pack', 'unknown')
  )

UNION ALL

-- 2. pack_unverified
SELECT
  'sku:' || s.id || ':pack_unverified' AS flag_key,
  s.business_id,
  s.location_id,
  s.distributor_id,
  s.id AS canonical_sku_id,
  'pack_unverified' AS reason,
  CASE
    WHEN s.last_purchased_at IS NOT NULL
     AND (julianday((SELECT now_iso FROM clock)) - julianday(s.last_purchased_at)) <= 30.0
      THEN 'customer'
    ELSE 'pathway'
  END AS audience,
  COALESCE(sp.spend_30d_cents, s.cost_per_case_latest_cents, 0) AS dollars_cents,
  s.last_purchased_at AS evidence_at,
  json_object(
    'sku_name', s.sku_name,
    'distributor_sku_code', s.distributor_sku_code,
    'packs_per_case', s.packs_per_case,
    'pack_size', s.pack_size,
    'pack_unit', s.pack_unit,
    'provenance', CASE WHEN json_valid(s.provenance_json) THEN json(s.provenance_json) ELSE json('{}') END
  ) AS details_json
FROM canonical_skus s
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = s.id
WHERE s.is_active = 1
  AND json_valid(s.provenance_json)
  AND json_extract(s.provenance_json, '$.pack_unverified') = 1
  AND (
    s.reviewed_at IS NULL
    OR (s.last_purchased_at IS NOT NULL AND s.last_purchased_at > s.reviewed_at)
  )

UNION ALL

-- 3. price_jump
SELECT
  'sku:' || s.id || ':price_jump' AS flag_key,
  s.business_id,
  s.location_id,
  s.distributor_id,
  s.id AS canonical_sku_id,
  'price_jump' AS reason,
  'pathway' AS audience,
  COALESCE(sp.spend_30d_cents, s.cost_per_case_latest_cents, 0) AS dollars_cents,
  s.price_jumped_at AS evidence_at,
  json_object(
    'sku_name', s.sku_name,
    'distributor_sku_code', s.distributor_sku_code,
    'cost_per_case_latest_cents', s.cost_per_case_latest_cents,
    'price_jumped_at', s.price_jumped_at
  ) AS details_json
FROM canonical_skus s
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = s.id
WHERE s.is_active = 1
  AND s.price_jumped_at IS NOT NULL
  AND (
    s.reviewed_at IS NULL
    OR s.price_jumped_at > s.reviewed_at
  )

UNION ALL

-- 4. price_far
SELECT
  'sku:' || suc.canonical_sku_id || ':price_far' AS flag_key,
  suc.business_id,
  suc.location_id,
  suc.distributor_id,
  suc.canonical_sku_id,
  'price_far' AS reason,
  'pathway' AS audience,
  COALESCE(sp.spend_30d_cents, suc.cost_per_case_latest_cents, 0) AS dollars_cents,
  suc.last_purchased_at AS evidence_at,
  json_object(
    'ingredient_id', MIN(suc.ingredient_id),
    'unit_cost', ROUND(MAX(suc.unit_cost), 4),
    'median_unit_cost', ROUND(MAX(im.median_unit_cost), 4),
    'ratio', ROUND(MAX(suc.unit_cost / im.median_unit_cost), 2),
    'peer_count', MAX(im.peer_count)
  ) AS details_json
FROM sku_unit_costs suc
JOIN ingredient_medians im
  ON im.business_id = suc.business_id
 AND im.ingredient_id = suc.ingredient_id
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = suc.canonical_sku_id
WHERE im.median_unit_cost > 0
  AND (
    suc.unit_cost > (im.median_unit_cost * 2.0)
    OR suc.unit_cost < (im.median_unit_cost * 0.5)
  )
GROUP BY suc.canonical_sku_id

UNION ALL

-- 5. weight_missing
SELECT
  'sku:' || s.id || ':weight_missing' AS flag_key,
  s.business_id,
  s.location_id,
  s.distributor_id,
  s.id AS canonical_sku_id,
  'weight_missing' AS reason,
  'pathway' AS audience,
  COALESCE(sp.spend_30d_cents, s.cost_per_case_latest_cents, 0) AS dollars_cents,
  ll.line_date AS evidence_at,
  json_object(
    'sku_name', s.sku_name,
    'distributor_sku_code', s.distributor_sku_code,
    'latest_invoice_id', ll.invoice_id,
    'latest_line_id', ll.line_id
  ) AS details_json
FROM canonical_skus s
JOIN latest_sku_line ll
  ON ll.canonical_sku_id = s.id
 AND ll.rn = 1
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = s.id
WHERE s.is_active = 1
  AND s.is_weight_billed = 1
  AND (ll.shipped_weight IS NULL OR ll.shipped_weight <= 0)

UNION ALL

-- 6. linked_across_codes
SELECT
  'sku:' || s.id || ':linked_across_codes' AS flag_key,
  s.business_id,
  s.location_id,
  s.distributor_id,
  s.id AS canonical_sku_id,
  'linked_across_codes' AS reason,
  'pathway' AS audience,
  COALESCE(sp.spend_30d_cents, s.cost_per_case_latest_cents, 0) AS dollars_cents,
  ll.line_date AS evidence_at,
  json_object(
    'sku_name', s.sku_name,
    'canonical_sku_code', s.distributor_sku_code,
    'line_sku_code', ll.line_sku_code,
    'latest_invoice_id', ll.invoice_id,
    'latest_line_id', ll.line_id
  ) AS details_json
FROM canonical_skus s
JOIN latest_sku_line ll
  ON ll.canonical_sku_id = s.id
 AND ll.rn = 1
LEFT JOIN sku_spend_30d sp ON sp.canonical_sku_id = s.id
WHERE s.is_active = 1
  AND ll.line_sku_code IS NOT NULL
  AND TRIM(ll.line_sku_code) != ''
  AND LOWER(TRIM(ll.line_sku_code)) != LOWER(TRIM(s.distributor_sku_code));


DROP VIEW IF EXISTS v_inventory_flags;
CREATE VIEW v_inventory_flags AS
WITH prev_counts AS (
  SELECT
    c.id AS count_id,
    c.business_id,
    c.location_id,
    c.canonical_sku_id,
    c.count_date,
    c.counted_cases,
    c.source,
    (
      SELECT MAX(p.count_date)
      FROM inventory_counts p
      WHERE p.business_id = c.business_id
        AND p.location_id = c.location_id
        AND p.canonical_sku_id = c.canonical_sku_id
        AND p.count_date < c.count_date
    ) AS prev_date
  FROM inventory_counts c
),
mtp_calc AS (
  SELECT
    pc.count_id,
    pc.business_id,
    pc.location_id,
    pc.canonical_sku_id,
    pc.count_date,
    pc.counted_cases,
    pc.source,
    pc.prev_date,
    (
      SELECT MAX(p.counted_cases)
      FROM inventory_counts p
      WHERE p.business_id = pc.business_id
        AND p.location_id = pc.location_id
        AND p.canonical_sku_id = pc.canonical_sku_id
        AND p.count_date = pc.prev_date
    ) AS prev_cases,
    COALESCE((
      SELECT SUM(COALESCE(il.arrived_qty, il.qty))
      FROM invoice_lines il
      JOIN invoices inv ON inv.id = il.invoice_id
      WHERE inv.business_id = pc.business_id
        AND inv.location_id = pc.location_id
        AND il.canonical_sku_id = pc.canonical_sku_id
        AND inv.status != 'voided'
        AND inv.is_internal = 0
        AND inv.is_credit_memo = 0
        AND inv.invoice_date IS NOT NULL
        AND inv.invoice_date > pc.prev_date
        AND inv.invoice_date <= pc.count_date
    ), 0.0) AS deliveries_cases
  FROM prev_counts pc
  WHERE pc.prev_date IS NOT NULL
)

-- 1. more_than_possible
SELECT
  'inv_cnt:' || m.count_id || ':more_than_possible' AS flag_key,
  m.business_id,
  m.location_id,
  s.distributor_id,
  m.canonical_sku_id,
  m.count_id,
  'more_than_possible' AS reason,
  CASE
    WHEN (m.counted_cases - (m.prev_cases + m.deliveries_cases)) >= 2.0 THEN 'red'
    ELSE 'yellow'
  END AS severity,
  'customer' AS audience,
  CAST(ROUND((m.counted_cases - (m.prev_cases + m.deliveries_cases)) * COALESCE(s.cost_per_case_latest_cents, 0)) AS INTEGER) AS dollars_cents,
  m.count_date AS open_since,
  json_object(
    'counted_cases', m.counted_cases,
    'prev_cases', m.prev_cases,
    'prev_date', m.prev_date,
    'deliveries_cases', ROUND(m.deliveries_cases, 2),
    'max_possible_cases', ROUND(m.prev_cases + m.deliveries_cases, 2),
    'overage_cases', ROUND(m.counted_cases - (m.prev_cases + m.deliveries_cases), 2),
    'source', m.source
  ) AS details_json
FROM mtp_calc m
JOIN canonical_skus s ON s.id = m.canonical_sku_id
WHERE m.prev_cases IS NOT NULL
  AND (m.counted_cases - (m.prev_cases + m.deliveries_cases)) > 0.5

UNION ALL

-- 2. counted_twice
SELECT
  'inv_cnt:' || MAX(c.id) || ':counted_twice' AS flag_key,
  c.business_id,
  c.location_id,
  s.distributor_id,
  c.canonical_sku_id,
  MAX(c.id) AS count_id,
  'counted_twice' AS reason,
  CASE
    WHEN (MAX(c.counted_cases) - MIN(c.counted_cases)) >= 2.0 THEN 'red'
    ELSE 'yellow'
  END AS severity,
  'customer' AS audience,
  CAST(ROUND((MAX(c.counted_cases) - MIN(c.counted_cases)) * COALESCE(s.cost_per_case_latest_cents, 0)) AS INTEGER) AS dollars_cents,
  c.count_date AS open_since,
  json_object(
    'count_date', c.count_date,
    'entry_count', COUNT(*),
    'min_cases', MIN(c.counted_cases),
    'max_cases', MAX(c.counted_cases),
    'diff_cases', ROUND(MAX(c.counted_cases) - MIN(c.counted_cases), 2)
  ) AS details_json
FROM inventory_counts c
JOIN canonical_skus s ON s.id = c.canonical_sku_id
WHERE c.source = 'count_sheet'
GROUP BY c.business_id, c.location_id, c.canonical_sku_id, c.count_date
HAVING COUNT(*) > 1
   AND (MAX(c.counted_cases) - MIN(c.counted_cases)) > 0.001

UNION ALL

-- 3. screens_disagree
SELECT
  'inv_cnt:' || MAX(cs.id) || ':screens_disagree' AS flag_key,
  cs.business_id,
  cs.location_id,
  s.distributor_id,
  cs.canonical_sku_id,
  MAX(cs.id) AS count_id,
  'screens_disagree' AS reason,
  CASE
    WHEN MAX(ABS(cs.counted_cases - og.counted_cases)) >= 2.0 THEN 'red'
    ELSE 'yellow'
  END AS severity,
  'customer' AS audience,
  CAST(ROUND(MAX(ABS(cs.counted_cases - og.counted_cases)) * COALESCE(s.cost_per_case_latest_cents, 0)) AS INTEGER) AS dollars_cents,
  cs.count_date AS open_since,
  json_object(
    'count_date', cs.count_date,
    'count_sheet_cases', MAX(cs.counted_cases),
    'order_guide_cases', MAX(og.counted_cases),
    'diff_cases', ROUND(MAX(ABS(cs.counted_cases - og.counted_cases)), 2)
  ) AS details_json
FROM inventory_counts cs
JOIN inventory_counts og
  ON og.business_id = cs.business_id
 AND og.location_id = cs.location_id
 AND og.canonical_sku_id = cs.canonical_sku_id
 AND og.count_date = cs.count_date
 AND og.source = 'order_guide'
JOIN canonical_skus s ON s.id = cs.canonical_sku_id
WHERE cs.source = 'count_sheet'
  AND ABS(cs.counted_cases - og.counted_cases) > 0.5
GROUP BY cs.business_id, cs.location_id, cs.canonical_sku_id, cs.count_date

UNION ALL

-- 4. far_over_par
SELECT
  'inv_cnt:' || c.id || ':far_over_par' AS flag_key,
  c.business_id,
  c.location_id,
  s.distributor_id,
  c.canonical_sku_id,
  c.id AS count_id,
  'far_over_par' AS reason,
  CASE
    WHEN c.counted_cases >= (3.0 * COALESCE(c.par_cases, 1.0)) THEN 'red'
    ELSE 'yellow'
  END AS severity,
  'customer' AS audience,
  CAST(ROUND(MAX(0.0, c.counted_cases - COALESCE(c.par_cases, 1.0)) * COALESCE(s.cost_per_case_latest_cents, 0)) AS INTEGER) AS dollars_cents,
  c.count_date AS open_since,
  json_object(
    'count_date', c.count_date,
    'counted_cases', c.counted_cases,
    'par_cases', c.par_cases,
    'ratio', ROUND(c.counted_cases / CASE WHEN COALESCE(c.par_cases, 1.0) <= 0 THEN 1.0 ELSE COALESCE(c.par_cases, 1.0) END, 2)
  ) AS details_json
FROM inventory_counts c
JOIN canonical_skus s ON s.id = c.canonical_sku_id
WHERE c.source = 'order_guide'
  AND c.counted_cases >= 10.0
  AND c.counted_cases >= (2.0 * COALESCE(c.par_cases, 1.0));


DROP VIEW IF EXISTS v_conversion_flags;
CREATE VIEW v_conversion_flags AS
-- 1. out_of_physical_bounds
SELECT
  'conv:' || uc.id || ':out_of_physical_bounds' AS flag_key,
  uc.business_id,
  uc.id AS conversion_id,
  uc.owner_type,
  uc.owner_id,
  'out_of_physical_bounds' AS reason,
  'pathway' AS audience,
  json_object(
    'from_unit', uc.from_unit,
    'to_unit', uc.to_unit,
    'conversion_factor', uc.conversion_factor,
    'source', uc.source,
    'notes', uc.notes
  ) AS details_json
FROM unit_conversions uc
WHERE uc.conversion_factor <= 0
   OR uc.conversion_factor > 25000

UNION ALL

-- 2. conflicting_factor (>2x disagreement on same owner + unit pair)
SELECT
  'conv:' || MAX(uc.id) || ':conflicting_factor' AS flag_key,
  uc.business_id,
  MAX(uc.id) AS conversion_id,
  uc.owner_type,
  uc.owner_id,
  'conflicting_factor' AS reason,
  'pathway' AS audience,
  json_object(
    'from_unit', MIN(uc.from_unit),
    'to_unit', MIN(uc.to_unit),
    'min_factor', MIN(uc.conversion_factor),
    'max_factor', MAX(uc.conversion_factor),
    'ratio', ROUND(MAX(uc.conversion_factor) / MIN(uc.conversion_factor), 2),
    'entry_count', COUNT(*)
  ) AS details_json
FROM unit_conversions uc
WHERE uc.conversion_factor > 0
GROUP BY uc.business_id, uc.owner_type, uc.owner_id, LOWER(TRIM(uc.from_unit)), LOWER(TRIM(uc.to_unit))
HAVING COUNT(*) > 1
   AND (MAX(uc.conversion_factor) / MIN(uc.conversion_factor)) > 2.0;
