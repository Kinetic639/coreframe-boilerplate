-- ============================================================================
-- ZWU: the magazyn comes from what the WU actually took
-- ============================================================================
-- A WU (261) line carries no warehouse_id: the magazyn of an issue to a
-- repair order comes from the order's reservations and is written to
-- inventory_warehouse_ledger. A ZWU copied only the line's warehouse_id, so
-- the returned parts came back to the shelf but not into the magazyn, and
-- the ZWU was numbered ZWU/rrrr/nnnnnn instead of ZWU(magazyn)/nr/rr/jedn.
-- Now the ZWU line takes the magazyn the WU line was booked from.
-- Test: supabase/tests/158_stage2_bo_zwu_free_stock_test.sql
-- ============================================================================

DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.inventory_post_repair_order_return(uuid,uuid,uuid,uuid,jsonb,text)'::regprocedure);
  IF position('inventory_warehouse_ledger' IN v_def) = 0 THEN
    v_new := replace(v_def,
      $a$'warehouse_id', v_ml.warehouse_id)));$a$,
      $b$'warehouse_id', COALESCE(v_ml.warehouse_id, (
        SELECT wl.warehouse_id FROM public.inventory_warehouse_ledger wl
        WHERE wl.movement_line_id = v_ml.id
        ORDER BY wl.created_at
        LIMIT 1)))));$b$);
    IF v_new = v_def THEN
      RAISE EXCEPTION 'inventory_post_repair_order_return patch did not apply';
    END IF;
    EXECUTE v_new;
  END IF;
END
$do$;
