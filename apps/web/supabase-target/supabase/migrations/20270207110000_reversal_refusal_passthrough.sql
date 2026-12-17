-- ============================================================================
-- Storno of a corrected document: say why it is refused
-- ============================================================================
-- 20270207090000 refuses a storno of a document with posted corrections
-- (KPZ / KWZ) with SQLSTATE 55000. inventory_reverse_movement re-raises only
-- the codes it knows and turns every other error into "Movement reversal
-- failed unexpectedly", so the user saw a generic error. 55000 is added to
-- the codes it passes through; nothing else in the function changes.
-- ============================================================================

DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.inventory_reverse_movement(uuid, uuid, text)'::regprocedure);
  IF position($a$'P0007', '55000')$a$ IN v_def) > 0 THEN
    RETURN;  -- already applied
  END IF;
  v_new := replace(v_def,
    $a$IF SQLSTATE IN ('28000', '22023', 'P0002', 'P0003', 'P0005', 'P0006', 'P0007') THEN$a$,
    $b$IF SQLSTATE IN ('28000', '22023', 'P0002', 'P0003', 'P0005', 'P0006', 'P0007', '55000') THEN$b$);
  IF v_new = v_def THEN
    RAISE EXCEPTION 'inventory_reverse_movement patch did not apply';
  END IF;
  EXECUTE v_new;
END
$do$;
