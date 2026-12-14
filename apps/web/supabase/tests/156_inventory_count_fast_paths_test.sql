-- ============================================================================
-- TEST: inventory count fast paths (2026-12-14)
-- ============================================================================
-- 1100 parts on one shelf of a fresh branch, one count session.
-- * F1 inventory_count_session_detail returns all 1100 lines with SKU, name,
--      unit and location (no 1000-row cap), in sequence order.
-- * F2 inventory_count_record_line saves a count and returns the line with the
--      book quantity at counting and counted_by.
-- * F3 an invalid status move and an approval without a reason are refused.
-- * F4 a line of another branch is not found.
-- * F5 movedAfterCount is set when the stock moved after counting.
-- * F6 inventory_count_bulk_approve_lines approves a zero difference and a
--      difference with a reason, skips one without a reason.
-- * F7 the detail of a session asked for with another branch is not found.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

SELECT plan(8);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, other_branch uuid, e2e_user uuid, product uuid, unit uuid,
  loc uuid, cs uuid, l1 uuid, l2 uuid, l3 uuid, t0 timestamptz, ms numeric
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx (org, branch, other_branch, e2e_user, product, unit, loc) SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  '00000000-0000-4000-8000-000000000156'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  gen_random_uuid();

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
SELECT product, org, 'COUNT156 part', unit FROM fx;
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
SELECT gen_random_uuid(), org, product, 'C156-' || lpad(n::text, 4, '0')
FROM fx, generate_series(1, 1100) AS n;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '156-branch', 996 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '156 regał A', '156-A', true FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- 5 of every part on the shelf.
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  (SELECT jsonb_agg(jsonb_build_object('variant_id', v.id, 'unit_id', (SELECT unit FROM fx),
     'quantity', 5, 'destination_location_id', (SELECT loc FROM fx)) ORDER BY v.sku)
   FROM inventory_variants v WHERE v.product_id = (SELECT product FROM fx)),
  NULL, NULL, NULL, '156-PZ1', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET cs = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '156', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;

UPDATE fx SET
  l1 = (SELECT l.id FROM inventory_count_lines l JOIN inventory_variants v ON v.id = l.variant_id
        WHERE l.count_session_id = (SELECT cs FROM fx) AND v.sku = 'C156-0001'),
  l2 = (SELECT l.id FROM inventory_count_lines l JOIN inventory_variants v ON v.id = l.variant_id
        WHERE l.count_session_id = (SELECT cs FROM fx) AND v.sku = 'C156-0002'),
  l3 = (SELECT l.id FROM inventory_count_lines l JOIN inventory_variants v ON v.id = l.variant_id
        WHERE l.count_session_id = (SELECT cs FROM fx) AND v.sku = 'C156-0003');

-- F1: the whole session in one call.
UPDATE fx SET t0 = clock_timestamp();
DO $$
DECLARE d jsonb; ms numeric;
BEGIN
  d := inventory_count_session_detail((SELECT cs FROM fx), (SELECT branch FROM fx));
  ms := round(extract(epoch FROM clock_timestamp() - (SELECT t0 FROM fx)) * 1000, 1);
  INSERT INTO test_log(line) SELECT ok(
    jsonb_array_length(d -> 'lines') = 1100
    AND d -> 'session' ->> 'id' = (SELECT cs FROM fx)::text
    AND (d -> 'lines' -> 0 ->> 'sku') LIKE 'C156-%'
    AND d -> 'lines' -> 0 ->> 'productName' = 'COUNT156 part'
    AND d -> 'lines' -> 0 ->> 'locationCode' = '156-A'
    AND coalesce(d -> 'lines' -> 0 ->> 'unitCode', '') <> ''
    AND (d -> 'lines' -> 0 ->> 'sequence_no')::int < (d -> 'lines' -> 1099 ->> 'sequence_no')::int
    AND (d -> 'lines' -> 0 ->> 'movedAfterCount')::boolean = false,
    'F1: detail returns all ' || jsonb_array_length(d -> 'lines') || ' lines with descriptions in ' || ms || ' ms');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('F1: ' || SQLERRM);
END $$;

-- F2: one call saves a count and returns the display-ready line.
DO $$
DECLARE r jsonb;
BEGIN
  r := inventory_count_record_line((SELECT l1 FROM fx),
    jsonb_build_object('counted_quantity', 5, 'status', 'counted'), (SELECT branch FROM fx));
  INSERT INTO test_log(line) SELECT ok(
    (r ->> 'counted_quantity')::numeric = 5 AND (r ->> 'expected_quantity')::numeric = 5
    AND (r ->> 'variance_quantity')::numeric = 0 AND r ->> 'status' = 'counted'
    AND r ->> 'counted_by' = (SELECT e2e_user FROM fx)::text AND r ->> 'sku' = 'C156-0001',
    'F2: record_line returns the saved line, ' || (r ->> 'sku') || ' variance ' || (r ->> 'variance_quantity'));
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('F2: ' || SQLERRM);
END $$;

-- F3a: pending → approved is not a valid move.
DO $$
BEGIN
  PERFORM inventory_count_record_line((SELECT l2 FROM fx), '{"status": "approved"}'::jsonb, (SELECT branch FROM fx));
  INSERT INTO test_log(line) SELECT fail('F3a: pending → approved was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Cannot move a count line from "pending" to "approved"', 'F3a: ' || SQLERRM);
END $$;

-- F3b: approving a difference without a reason.
SELECT inventory_count_record_line((SELECT l2 FROM fx),
  '{"counted_quantity": 3, "status": "counted"}'::jsonb, (SELECT branch FROM fx));
DO $$
BEGIN
  PERFORM inventory_count_record_line((SELECT l2 FROM fx), '{"status": "approved"}'::jsonb, (SELECT branch FROM fx));
  INSERT INTO test_log(line) SELECT fail('F3b: approving a difference without a reason was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'A reason is required', 'F3b: ' || SQLERRM);
END $$;

-- F4: a line asked for with another branch.
DO $$
BEGIN
  PERFORM inventory_count_record_line((SELECT l3 FROM fx), '{"status": "skipped"}'::jsonb, (SELECT other_branch FROM fx));
  INSERT INTO test_log(line) SELECT fail('F4: a line of another branch was changed');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'line not found', 'F4: ' || SQLERRM);
END $$;

-- F5: stock moved after counting l1. The whole test is one transaction, so
-- now() is the same everywhere: the count is moved a minute back.
RESET ROLE;
SELECT set_config('ambra.inventory_count_engine', 'on', true);
UPDATE inventory_count_lines SET counted_at = counted_at - interval '1 minute' WHERE id = (SELECT l1 FROM fx);
SELECT set_config('ambra.inventory_count_engine', 'off', true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object(
    'variant_id', (SELECT variant_id FROM inventory_count_lines WHERE id = (SELECT l1 FROM fx)),
    'unit_id', (SELECT unit FROM fx), 'quantity', 1, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '156-PZ2', NULL, NULL, (SELECT e2e_user FROM fx));
INSERT INTO test_log(line) SELECT ok(
  (inventory_count_lines_json((SELECT cs FROM fx), ARRAY[(SELECT l1 FROM fx)]) -> 0 ->> 'movedAfterCount')::boolean
  AND NOT (inventory_count_lines_json((SELECT cs FROM fx), ARRAY[(SELECT l2 FROM fx)]) -> 0 ->> 'movedAfterCount')::boolean,
  'F5: movedAfterCount marks only the line whose stock moved after counting');

-- F6: bulk approve. l1 has no difference, l2 a difference with no reason,
-- l3 a difference with a reason.
SELECT inventory_count_record_line((SELECT l3 FROM fx),
  '{"counted_quantity": 7, "status": "counted", "reason_code": "placement_error"}'::jsonb, (SELECT branch FROM fx));
DO $$
DECLARE r jsonb;
BEGIN
  r := inventory_count_bulk_approve_lines(ARRAY[(SELECT l1 FROM fx), (SELECT l2 FROM fx), (SELECT l3 FROM fx)], (SELECT branch FROM fx));
  INSERT INTO test_log(line) SELECT ok(
    r -> 'approved_ids' @> to_jsonb(ARRAY[(SELECT l1 FROM fx), (SELECT l3 FROM fx)])
    AND jsonb_array_length(r -> 'approved_ids') = 2
    AND r -> 'skipped_ids' = to_jsonb(ARRAY[(SELECT l2 FROM fx)])
    AND (SELECT status FROM inventory_count_lines WHERE id = (SELECT l2 FROM fx)) = 'counted',
    'F6: bulk approve ' || r::text);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('F6: ' || SQLERRM);
END $$;

-- F7: the detail asked for with another branch.
DO $$
BEGIN
  PERFORM inventory_count_session_detail((SELECT cs FROM fx), (SELECT other_branch FROM fx));
  INSERT INTO test_log(line) SELECT fail('F7: a session of another branch was returned');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'session not found', 'F7: ' || SQLERRM);
END $$;

RESET ROLE;

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 156 (rolled back): not ok = %, total = %. Log: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    (SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq) FROM test_log);
END $$;

ROLLBACK;
