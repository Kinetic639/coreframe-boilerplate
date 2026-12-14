-- ============================================================================
-- TEST: inventory count integrity (2026-12-14)
-- ============================================================================
-- One part, 5 pieces on one shelf of a fresh branch.
-- * T1  a receipt of 1 during counting: counting 6 books no difference and the
--       stock stays 6 (before: +1 was booked, stock 7).
-- * T2  counting 4 books a shortage of 2 against the stock at the moment of
--       counting, the result says the stock moved after counting.
-- * T3  expected_quantity cannot be changed through the API.
-- * T4  a count line cannot be moved to another variant.
-- * T5  counted_by is the caller, whatever the client sends.
-- * T6  a session cannot be set to approved without the RPC.
-- * T7  a session cannot be inserted without the RPC.
-- * T8  only an item found outside the list can be added directly, and it
--       gets the product's base unit.
-- * T9  scope cannot be changed through the API.
-- * T10 the SKU of a counted item cannot change, its name can.
-- * T11 cancelling needs a reason; after cancelling the lines are closed and
--       the SKU can change again.
-- Executed live against supabase-target via Supabase MCP; everything rolls back.

BEGIN;

INSERT INTO inventory_products (id, organization_id, name, base_unit_id)
VALUES ('00000000-0000-4000-8000-000000000155', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', 'COUNT155 part', '70672c45-7705-4b3f-91af-f892581246e1');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('00000000-0000-4000-8000-00000000155a', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-000000000155', 'COUNT155-A');
INSERT INTO inventory_variants (id, organization_id, product_id, sku)
VALUES ('00000000-0000-4000-8000-00000000155b', '50dc463a-0164-4ccb-b9aa-5e5511975bb9', '00000000-0000-4000-8000-000000000155', 'COUNT155-B');

SELECT plan(14);

CREATE TEMP TABLE fx (
  org uuid, branch uuid, e2e_user uuid, v_a uuid, v_b uuid, unit uuid, other_unit uuid,
  loc uuid, cs1 uuid, cs2 uuid, line1 uuid
);
GRANT SELECT, UPDATE ON fx TO authenticated;
INSERT INTO fx SELECT
  '50dc463a-0164-4ccb-b9aa-5e5511975bb9'::uuid,
  gen_random_uuid(),
  '3282eefa-5f29-4f60-9143-97ad3111dfc3'::uuid,
  '00000000-0000-4000-8000-00000000155a'::uuid,
  '00000000-0000-4000-8000-00000000155b'::uuid,
  '70672c45-7705-4b3f-91af-f892581246e1'::uuid,
  (SELECT id FROM inventory_units
    WHERE organization_id = '50dc463a-0164-4ccb-b9aa-5e5511975bb9'
      AND id <> '70672c45-7705-4b3f-91af-f892581246e1' LIMIT 1),
  gen_random_uuid(), null, null, null;

CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON test_log TO authenticated;
GRANT USAGE ON SEQUENCE test_log_seq_seq TO authenticated;

CREATE FUNCTION pg_temp.on_hand() RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE((SELECT on_hand_quantity FROM inventory_balances
                   WHERE location_id = (SELECT loc FROM fx) AND variant_id = (SELECT v_a FROM fx)
                     AND lot_id IS NULL AND serial_id IS NULL), 0);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.on_hand() TO authenticated;

INSERT INTO branches (id, organization_id, name, branch_number)
SELECT branch, org, '155-branch', 995 FROM fx;
INSERT INTO warehouse_locations (id, organization_id, branch_id, name, code, can_store_inventory)
SELECT loc, org, branch, '155 regał A', '155-A', true FROM fx;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_a FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 5, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '155-PZ1', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE fx SET cs1 = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '155 T1', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;
UPDATE fx SET line1 = (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs1 FROM fx));

-- T1: receipt during counting, counted 6 → no difference.
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_a FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 1, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '155-PZ2', NULL, NULL, (SELECT e2e_user FROM fx));

UPDATE inventory_count_lines SET counted_quantity = 6, status = 'counted' WHERE id = (SELECT line1 FROM fx);

INSERT INTO test_log(line) SELECT ok(
  (SELECT expected_quantity = 6 AND snapshot_quantity = 5 AND variance_quantity = 0
   FROM inventory_count_lines WHERE id = (SELECT line1 FROM fx)),
  'T1a: counting refreshes the expected stock to the stock at the moment of counting');

SELECT inventory_approve_count_session((SELECT cs1 FROM fx), (SELECT e2e_user FROM fx));
INSERT INTO test_log(line) SELECT ok(pg_temp.on_hand() = 6,
  'T1b: a receipt during counting is not booked twice, stock = ' || pg_temp.on_hand());

-- T2: count 4 → shortage of 2, then a receipt after counting.
UPDATE fx SET cs2 = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '155 T2', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;
UPDATE fx SET line1 = (SELECT id FROM inventory_count_lines WHERE count_session_id = (SELECT cs2 FROM fx));

UPDATE inventory_count_lines SET counted_quantity = 4, status = 'counted' WHERE id = (SELECT line1 FROM fx);
UPDATE inventory_count_lines SET status = 'approved', reason_code = 'placement_error' WHERE id = (SELECT line1 FROM fx);

-- T3: expected_quantity is not editable.
DO $$
BEGIN
  UPDATE inventory_count_lines SET expected_quantity = 100 WHERE id = (SELECT line1 FROM fx);
  INSERT INTO test_log(line) SELECT fail('T3: expected_quantity change was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Only the counted quantity', 'T3: ' || SQLERRM);
END $$;

-- T4: variant is not editable.
DO $$
BEGIN
  UPDATE inventory_count_lines SET variant_id = (SELECT v_b FROM fx) WHERE id = (SELECT line1 FROM fx);
  INSERT INTO test_log(line) SELECT fail('T4: variant change was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Only the counted quantity', 'T4: ' || SQLERRM);
END $$;

-- T5: counted_by is the caller.
UPDATE inventory_count_lines
SET counted_quantity = 4.000001, counted_by = (SELECT id FROM users WHERE id <> (SELECT e2e_user FROM fx) LIMIT 1)
WHERE id = (SELECT line1 FROM fx);
UPDATE inventory_count_lines SET counted_quantity = 4 WHERE id = (SELECT line1 FROM fx);
INSERT INTO test_log(line) SELECT ok(
  (SELECT counted_by = (SELECT e2e_user FROM fx) FROM inventory_count_lines WHERE id = (SELECT line1 FROM fx)),
  'T5: counted_by is the authenticated caller');

-- T6: approved without the RPC.
DO $$
BEGIN
  UPDATE inventory_count_sessions
  SET status = 'approved', approved_at = now(), approved_by = (SELECT e2e_user FROM fx)
  WHERE id = (SELECT cs2 FROM fx);
  INSERT INTO test_log(line) SELECT fail('T6: approving without the RPC was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'can be changed directly|approved only by', 'T6: ' || SQLERRM);
END $$;

-- T7: session insert without the RPC.
DO $$
BEGIN
  INSERT INTO inventory_count_sessions (organization_id, branch_id, count_number, created_by)
  SELECT org, branch, 'CNT-FAKE-155', e2e_user FROM fx;
  INSERT INTO test_log(line) SELECT fail('T7: inserting a session directly was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'created only by', 'T7: ' || SQLERRM);
END $$;

-- T8: generated line refused, found-outside-list accepted with the base unit.
DO $$
BEGIN
  INSERT INTO inventory_count_lines (organization_id, branch_id, count_session_id, variant_id, location_id,
    expected_quantity, unit_id, status, source)
  SELECT org, branch, cs2, v_b, loc, 50, unit, 'pending', 'generated' FROM fx;
  INSERT INTO test_log(line) SELECT fail('T8a: inserting a generated line directly was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ '^Only items found outside', 'T8a: ' || SQLERRM);
END $$;

INSERT INTO inventory_count_lines (organization_id, branch_id, count_session_id, variant_id, location_id,
  expected_quantity, counted_quantity, unit_id, status, source, sequence_no)
SELECT org, branch, cs2, v_b, loc, 50, 2, coalesce(other_unit, unit), 'counted', 'unexpected_found', 99 FROM fx;
INSERT INTO test_log(line) SELECT ok(
  (SELECT unit_id = (SELECT unit FROM fx) AND expected_quantity = 0 AND variance_quantity = 2
   FROM inventory_count_lines WHERE count_session_id = (SELECT cs2 FROM fx) AND variant_id = (SELECT v_b FROM fx)),
  'T8b: an item found outside the list gets the base unit and the real stock as expected');
UPDATE inventory_count_lines SET status = 'approved', reason_code = 'unexpected_surplus'
WHERE count_session_id = (SELECT cs2 FROM fx) AND variant_id = (SELECT v_b FROM fx);

-- T9: scope is not editable.
DO $$
BEGIN
  UPDATE inventory_count_sessions SET scope = scope || '{"require_reason_for_variance": false}'::jsonb
  WHERE id = (SELECT cs2 FROM fx);
  INSERT INTO test_log(line) SELECT fail('T9: scope change was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'can be changed directly', 'T9: ' || SQLERRM);
END $$;

-- Receipt of 3 after counting (for T2). The whole test is one transaction,
-- so now() is the same everywhere: the count is moved a minute back to stand
-- before the receipt, as it would in real use.
RESET ROLE;
SELECT set_config('ambra.inventory_count_engine', 'on', true);
UPDATE inventory_count_lines SET counted_at = counted_at - interval '1 minute'
WHERE count_session_id = (SELECT cs2 FROM fx);
SELECT set_config('ambra.inventory_count_engine', 'off', true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);
SELECT inventory_create_and_finalize(
  (SELECT org FROM fx), (SELECT branch FROM fx), '101',
  jsonb_build_array(jsonb_build_object('variant_id', (SELECT v_a FROM fx), 'unit_id', (SELECT unit FROM fx),
    'quantity', 3, 'destination_location_id', (SELECT loc FROM fx))),
  NULL, NULL, NULL, '155-PZ3', NULL, NULL, (SELECT e2e_user FROM fx));

RESET ROLE;

-- T10: SKU locked, name free (as the owner of the tables, like a server action).
DO $$
BEGIN
  UPDATE inventory_variants SET sku = 'COUNT155-A2' WHERE id = (SELECT v_a FROM fx);
  INSERT INTO test_log(line) SELECT fail('T10a: SKU change during a count was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'is being counted in inventory count CNT-', 'T10a: ' || SQLERRM);
END $$;
UPDATE inventory_products SET name = 'COUNT155 part renamed', description = 'zdjęcia dodane'
WHERE id = '00000000-0000-4000-8000-000000000155';
INSERT INTO test_log(line) SELECT ok(
  (SELECT name = 'COUNT155 part renamed' FROM inventory_products WHERE id = '00000000-0000-4000-8000-000000000155'),
  'T10b: name and description can change during a count');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT e2e_user FROM fx)::text, 'role', 'authenticated')::text, true);

-- T2 result: shortage of 2 against the stock at counting (6), receipt of 3 after.
DO $$
DECLARE r jsonb;
BEGIN
  r := inventory_approve_count_session((SELECT cs2 FROM fx), (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT ok(pg_temp.on_hand() = 7 AND (r ->> 'lines_moved_after_count')::int = 1,
    'T2: 6 at counting, counted 4, then +3 → 7; result ' || r::text || ', stock ' || pg_temp.on_hand());
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT fail('T2: ' || SQLERRM);
END $$;

-- T11: cancel.
UPDATE fx SET cs1 = (inventory_create_count_session(
  (SELECT org FROM fx), (SELECT branch FROM fx),
  jsonb_build_object('count_type', 'location', 'location_ids', jsonb_build_array((SELECT loc FROM fx))),
  '155 T11', (SELECT e2e_user FROM fx)) ->> 'count_session_id')::uuid;
DO $$
BEGIN
  PERFORM inventory_cancel_count_session((SELECT cs1 FROM fx), '  ', (SELECT e2e_user FROM fx));
  INSERT INTO test_log(line) SELECT fail('T11a: cancelling without a reason was accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'A reason is required', 'T11a: ' || SQLERRM);
END $$;
SELECT inventory_cancel_count_session((SELECT cs1 FROM fx), 'Zła lokalizacja', (SELECT e2e_user FROM fx));
-- RLS hides the lines of a closed session from UPDATE (0 rows), the trigger
-- refuses them for anyone past RLS.
DO $$
DECLARE n integer;
BEGIN
  UPDATE inventory_count_lines SET counted_quantity = 1 WHERE count_session_id = (SELECT cs1 FROM fx);
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO test_log(line) SELECT ok(n = 0, 'T11b: no line of a cancelled session was changed (' || n || ' rows)');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test_log(line) SELECT ok(SQLERRM ~ 'cancelled and can no longer be changed', 'T11b: ' || SQLERRM);
END $$;

RESET ROLE;
UPDATE inventory_variants SET sku = 'COUNT155-A2' WHERE id = (SELECT v_a FROM fx);
INSERT INTO test_log(line) SELECT ok(
  (SELECT sku = 'COUNT155-A2' FROM inventory_variants WHERE id = (SELECT v_a FROM fx))
  AND (SELECT status = 'cancelled' AND cancel_reason = 'Zła lokalizacja' AND cancelled_by = e2e_user
       FROM inventory_count_sessions, fx WHERE id = (SELECT cs1 FROM fx)),
  'T11c: after the counts closed the SKU can change; the cancel keeps who and why');

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 155 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
