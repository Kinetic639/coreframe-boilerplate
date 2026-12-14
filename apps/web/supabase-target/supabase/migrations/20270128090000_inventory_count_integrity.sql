-- ============================================================================
-- Inwentaryzacja: poprawne różnice i szczelność (2026-12-14)
--
-- 1. Stan księgowy w chwili liczenia. Dotąd różnica była liczona od stanu z
--    chwili utworzenia sesji, więc przyjęcie lub wydanie w trakcie liczenia
--    dawało złą korektę 401/402. Teraz przy każdym zapisie policzonej ilości
--    baza ustawia expected_quantity na aktualny stan salda (stan księgowy w
--    chwili liczenia), a stan z chwili utworzenia sesji zostaje w
--    snapshot_quantity. Korekta = policzone − stan w chwili liczenia; ruchy
--    po policzeniu zostają jak są.
-- 2. Pozycje i sesje zmieniają się tylko tak, jak pozwala proces:
--    * pozycji nie da się przenieść na inny towar, lokalizację, jednostkę ani
--      zmienić stanu oczekiwanego przez API; counted_by/counted_at ustawia
--      baza (auth.uid(), now());
--    * przez API można dodać tylko pozycję „znaleziono poza listą”, w
--      jednostce bazowej produktu;
--    * sesję tworzy, zatwierdza i anuluje tylko RPC; scope, numer, autor i
--      pola zatwierdzenia są niezmienne przez API.
-- 3. inventory_approve_count_session przyjmuje magazyn jako parametr (w tej
--    samej transakcji), odrzuca pozycje z partią / numerem seryjnym (silnik
--    ruchów ich jeszcze nie obsługuje) i zwraca liczbę pozycji z ruchem po
--    policzeniu.
-- 4. inventory_cancel_count_session: anulowanie z powodem.
-- 5. Towar liczony w otwartej inwentaryzacji: jednostki bazowej, przeliczników,
--    SKU, typu produktu, trybu obsługi, statusu, archiwizacji ani usunięcia nie
--    da się zmienić do jej zamknięcia. Reszta pól (nazwa, opisy, zdjęcia,
--    ceny, wymiary, kody) pozostaje edytowalna.
-- 6. updated_at na sesjach i pozycjach.
--
-- Do ręcznego wgrania w edytorze SQL.
-- Test: supabase/tests/155_inventory_count_integrity_test.sql
-- ============================================================================

-- 0. Kolumny --------------------------------------------------------------------

ALTER TABLE public.inventory_count_lines
  ADD COLUMN IF NOT EXISTS snapshot_quantity numeric(18,6);

UPDATE public.inventory_count_lines
SET snapshot_quantity = expected_quantity
WHERE snapshot_quantity IS NULL;

COMMENT ON COLUMN public.inventory_count_lines.snapshot_quantity IS
  'Stan salda w chwili utworzenia sesji (0 dla pozycji znalezionych poza listą). expected_quantity to stan księgowy w chwili liczenia.';

ALTER TABLE public.inventory_count_sessions
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

CREATE INDEX IF NOT EXISTS inventory_count_sessions_cancelled_by_idx
  ON public.inventory_count_sessions (cancelled_by);

-- 1. Przełącznik „to robi silnik inwentaryzacji” --------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_engine_active()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT coalesce(current_setting('ambra.inventory_count_engine', true), '') = 'on';
$function$;

-- 2. Pozycje: niezmienne pola i stan księgowy w chwili liczenia -----------------
-- Nazwa zaczyna się od „book”, żeby trigger szedł przed
-- inventory_count_lines_guard_session_trigger (triggery BEFORE idą
-- alfabetycznie), który liczy różnicę do wymogu powodu.

CREATE OR REPLACE FUNCTION public.inventory_count_lines_book_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_engine boolean := public.inventory_count_engine_active();
  v_counted_changed boolean;
  v_book numeric;
  v_base_unit uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_engine THEN
      IF NEW.source IS DISTINCT FROM 'unexpected_found'
         OR NEW.counted_quantity IS NULL
         OR NEW.status IS DISTINCT FROM 'counted' THEN
        RAISE EXCEPTION 'Only items found outside the count list can be added to a count session directly'
          USING ERRCODE = '42501';
      END IF;

      SELECT p.base_unit_id INTO v_base_unit
      FROM public.inventory_variants v
      JOIN public.inventory_products p ON p.id = v.product_id
      WHERE v.id = NEW.variant_id AND v.organization_id = NEW.organization_id;
      IF v_base_unit IS NULL THEN
        RAISE EXCEPTION 'Variant not found in this organization' USING ERRCODE = '23514';
      END IF;
      NEW.unit_id := v_base_unit;
      NEW.snapshot_quantity := 0;
    ELSE
      NEW.snapshot_quantity := coalesce(NEW.snapshot_quantity, NEW.expected_quantity);
    END IF;
    v_counted_changed := NEW.counted_quantity IS NOT NULL;
  ELSE
    IF NOT v_engine AND (
         NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
      OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
      OR NEW.location_id IS DISTINCT FROM OLD.location_id
      OR NEW.lot_id IS DISTINCT FROM OLD.lot_id
      OR NEW.serial_id IS DISTINCT FROM OLD.serial_id
      OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
      OR NEW.source IS DISTINCT FROM OLD.source
      OR NEW.sequence_no IS DISTINCT FROM OLD.sequence_no
      OR NEW.snapshot_quantity IS DISTINCT FROM OLD.snapshot_quantity
      OR NEW.expected_quantity IS DISTINCT FROM OLD.expected_quantity
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
    ) THEN
      RAISE EXCEPTION 'Only the counted quantity, status, reason and note of a count line can be changed'
        USING ERRCODE = '42501';
    END IF;
    v_counted_changed := NEW.counted_quantity IS NOT NULL
      AND NEW.counted_quantity IS DISTINCT FROM OLD.counted_quantity;
    NEW.updated_at := now();
  END IF;

  IF NEW.counted_quantity IS NOT NULL AND NEW.counted_quantity < 0 THEN
    RAISE EXCEPTION 'Counted quantity cannot be negative' USING ERRCODE = '23514';
  END IF;

  IF v_counted_changed THEN
    -- Stan księgowy tego salda teraz, w chwili liczenia.
    SELECT b.on_hand_quantity INTO v_book
    FROM public.inventory_balances b
    WHERE b.organization_id = NEW.organization_id
      AND b.branch_id = NEW.branch_id
      AND b.location_id = NEW.location_id
      AND b.variant_id = NEW.variant_id
      AND b.lot_id IS NOT DISTINCT FROM NEW.lot_id
      AND b.serial_id IS NOT DISTINCT FROM NEW.serial_id;
    NEW.expected_quantity := coalesce(v_book, 0);
    NEW.counted_by := coalesce(auth.uid(), NEW.counted_by);
    NEW.counted_at := now();
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.counted_by := OLD.counted_by;
    NEW.counted_at := OLD.counted_at;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS inventory_count_lines_book_snapshot_trigger ON public.inventory_count_lines;
CREATE TRIGGER inventory_count_lines_book_snapshot_trigger
  BEFORE INSERT OR UPDATE ON public.inventory_count_lines
  FOR EACH ROW EXECUTE FUNCTION public.inventory_count_lines_book_snapshot();

-- 3. Sesje: tylko RPC tworzy, zatwierdza i anuluje ------------------------------

CREATE OR REPLACE FUNCTION public.inventory_count_sessions_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.inventory_count_engine_active() THEN
    IF TG_OP = 'UPDATE' THEN
      NEW.updated_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Count sessions are created only by inventory_create_count_session'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.count_number IS DISTINCT FROM OLD.count_number
     OR NEW.scope IS DISTINCT FROM OLD.scope
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
     OR NEW.cancelled_by IS DISTINCT FROM OLD.cancelled_by
     OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Only the status (draft, counting, submitted) and notes of a count session can be changed directly'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'cancelled') THEN
    RAISE EXCEPTION 'A count session is approved only by inventory_approve_count_session and cancelled only by inventory_cancel_count_session'
      USING ERRCODE = '42501';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS inventory_count_sessions_integrity_trigger ON public.inventory_count_sessions;
CREATE TRIGGER inventory_count_sessions_integrity_trigger
  BEFORE INSERT OR UPDATE ON public.inventory_count_sessions
  FOR EACH ROW EXECUTE FUNCTION public.inventory_count_sessions_integrity();

-- 4. Tworzenie sesji ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_create_count_session(
  p_organization_id uuid,
  p_branch_id uuid,
  p_scope jsonb DEFAULT '{}'::jsonb,
  p_notes text DEFAULT NULL::text,
  p_actor_user_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_count_id uuid;
  v_number text;
  v_count_type text;
  v_include_zero_stock boolean;
  v_location_ids uuid[];
  v_location_filter_ids uuid[];
  v_supplier_id uuid;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  IF NOT public.has_branch_permission(p_organization_id, p_branch_id, 'warehouse.audits.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.audits.manage permission';
  END IF;

  v_count_type := coalesce(p_scope ->> 'count_type', 'location');
  IF v_count_type NOT IN ('location', 'supplier') THEN
    RAISE EXCEPTION 'scope.count_type must be location or supplier';
  END IF;

  v_include_zero_stock := coalesce((p_scope ->> 'include_zero_stock')::boolean, false);

  SELECT coalesce(array_agg(elem::uuid), ARRAY[]::uuid[])
  INTO v_location_ids
  FROM jsonb_array_elements_text(coalesce(p_scope -> 'location_ids', '[]'::jsonb)) AS elem;

  SELECT coalesce(array_agg(elem::uuid), ARRAY[]::uuid[])
  INTO v_location_filter_ids
  FROM jsonb_array_elements_text(coalesce(p_scope -> 'location_filter_ids', '[]'::jsonb)) AS elem;

  v_supplier_id := nullif(p_scope ->> 'supplier_id', '')::uuid;

  IF v_count_type = 'supplier' AND v_supplier_id IS NULL THEN
    RAISE EXCEPTION 'scope.supplier_id is required when count_type is supplier';
  END IF;
  IF v_count_type = 'location' AND array_length(v_location_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'scope.location_ids must not be empty when count_type is location';
  END IF;

  v_number := 'CNT-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || substr(gen_random_uuid()::text, 1, 6);

  PERFORM set_config('ambra.inventory_count_engine', 'on', true);

  INSERT INTO public.inventory_count_sessions (
    organization_id, branch_id, count_number, scope, notes, created_by
  )
  VALUES (
    p_organization_id, p_branch_id, upper(v_number), coalesce(p_scope, '{}'::jsonb), p_notes, p_actor_user_id
  )
  RETURNING id INTO v_count_id;

  INSERT INTO public.inventory_count_lines (
    organization_id, branch_id, count_session_id, variant_id, location_id,
    lot_id, serial_id, expected_quantity, snapshot_quantity, unit_id, status, source, sequence_no
  )
  SELECT
    b.organization_id, b.branch_id, v_count_id, b.variant_id, b.location_id,
    b.lot_id, b.serial_id, b.on_hand_quantity, b.on_hand_quantity, p.base_unit_id, 'pending', 'generated',
    row_number() OVER (ORDER BY b.location_id, b.variant_id)
  FROM public.inventory_balances b
  JOIN public.inventory_variants v
    ON v.id = b.variant_id AND v.organization_id = b.organization_id
  JOIN public.inventory_products p
    ON p.id = v.product_id AND p.organization_id = b.organization_id
  WHERE b.organization_id = p_organization_id
    AND b.branch_id = p_branch_id
    AND (v_include_zero_stock OR b.on_hand_quantity > 0)
    AND (
      (v_count_type = 'location' AND b.location_id = ANY (v_location_ids))
      OR (
        v_count_type = 'supplier'
        AND public.inventory_variant_matches_audit_supplier(
          p_organization_id,
          v.id,
          p.id,
          v.default_supplier_id,
          v_supplier_id
        )
        AND (array_length(v_location_filter_ids, 1) IS NULL OR b.location_id = ANY (v_location_filter_ids))
      )
    );

  PERFORM set_config('ambra.inventory_count_engine', 'off', true);

  RETURN jsonb_build_object('count_session_id', v_count_id, 'count_number', upper(v_number), 'status', 'draft');
END;
$function$;

-- 5. Zatwierdzenie: magazyn jako parametr, partie odrzucane, ruch po liczeniu ---

DROP FUNCTION IF EXISTS public.inventory_approve_count_session(uuid, uuid);

CREATE OR REPLACE FUNCTION public.inventory_approve_count_session(
  p_count_session_id uuid,
  p_actor_user_id uuid DEFAULT NULL::uuid,
  p_warehouse_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.inventory_count_sessions%ROWTYPE;
  v_require_reason boolean;
  v_line record;
  v_short record;
  v_increase_lines jsonb := '[]'::jsonb;
  v_decrease_lines jsonb := '[]'::jsonb;
  v_result jsonb;
  v_wh uuid;
  v_moved_after_count integer;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  SELECT *
  INTO v_session
  FROM public.inventory_count_sessions
  WHERE id = p_count_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count session not found';
  END IF;

  IF NOT public.has_branch_permission(v_session.organization_id, v_session.branch_id, 'warehouse.inventory.adjust') THEN
    RAISE EXCEPTION 'Missing warehouse.inventory.adjust permission';
  END IF;

  IF v_session.status NOT IN ('draft', 'counting', 'submitted') THEN
    RAISE EXCEPTION 'Inventory count cannot be approved in current status';
  END IF;

  v_require_reason := coalesce((v_session.scope ->> 'require_reason_for_variance')::boolean, true);

  -- The magazyn the differences are booked to: the parameter, else the one
  -- already kept in the session's scope.
  v_wh := coalesce(p_warehouse_id, NULLIF(v_session.scope ->> 'warehouse_id', '')::uuid);
  IF v_wh IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.unit_warehouses w
    WHERE w.id = v_wh AND w.organization_id = v_session.organization_id
      AND w.branch_id = v_session.branch_id AND w.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The magazyn is not a magazyn of this branch' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Cannot post: session has unresolved pending lines';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id AND status = 'needs_recount'
  ) THEN
    RAISE EXCEPTION 'Cannot post: session has lines flagged for recount';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id AND status = 'counted' AND variance_quantity <> 0
  ) THEN
    RAISE EXCEPTION 'Cannot post: session has counted variance lines that were not reviewed and approved';
  END IF;

  IF v_require_reason AND EXISTS (
    SELECT 1 FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id
      AND status = 'approved'
      AND variance_quantity <> 0
      AND reason_code IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot post: session has approved variance lines missing a required reason code';
  END IF;

  -- The movement engine does not carry lots / serials yet: booking such a
  -- difference would land on the stock without a lot.
  IF EXISTS (
    SELECT 1 FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id
      AND status = 'approved'
      AND variance_quantity <> 0
      AND (lot_id IS NOT NULL OR serial_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Cannot post: differences on lots or serial numbers cannot be booked yet'
      USING ERRCODE = '0A000';
  END IF;

  SELECT l.variance_quantity, b.available_quantity,
         b.reserved_quantity + b.allocated_quantity AS reserved, b.blocked,
         v.sku, w.code AS location_code
  INTO v_short
  FROM public.inventory_count_lines l
  JOIN public.inventory_balances b
    ON b.organization_id = v_session.organization_id AND b.branch_id = v_session.branch_id
   AND b.location_id = l.location_id AND b.variant_id = l.variant_id
   AND b.lot_id IS NOT DISTINCT FROM l.lot_id AND b.serial_id IS NOT DISTINCT FROM l.serial_id
  LEFT JOIN public.inventory_variants v ON v.id = l.variant_id
  LEFT JOIN public.warehouse_locations w ON w.id = l.location_id
  WHERE l.count_session_id = v_session.id AND l.status = 'approved'
    AND l.variance_quantity < 0 AND abs(l.variance_quantity) > b.available_quantity
  ORDER BY w.code, v.sku
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Count shortage of % for % at % exceeds the free stock (D %): % reserved (R) and % blocked (B) there. Release those reservations or unblock first, then approve.',
      abs(v_short.variance_quantity), COALESCE(v_short.sku, '?'), COALESCE(v_short.location_code, '?'),
      v_short.available_quantity, v_short.reserved, v_short.blocked
      USING ERRCODE = '22023';
  END IF;

  -- Lines whose stock moved after they were counted: the difference is
  -- still right (it is taken against the stock at the moment of counting),
  -- reported so the reviewer knows.
  SELECT count(*) INTO v_moved_after_count
  FROM public.inventory_count_lines l
  JOIN public.inventory_balances b
    ON b.organization_id = v_session.organization_id AND b.branch_id = v_session.branch_id
   AND b.location_id = l.location_id AND b.variant_id = l.variant_id
   AND b.lot_id IS NOT DISTINCT FROM l.lot_id AND b.serial_id IS NOT DISTINCT FROM l.serial_id
  WHERE l.count_session_id = v_session.id
    AND l.counted_at IS NOT NULL
    AND b.last_movement_at > l.counted_at;

  PERFORM public.inventory_seed_movement_types(v_session.organization_id, p_actor_user_id);

  FOR v_line IN
    SELECT *
    FROM public.inventory_count_lines
    WHERE count_session_id = v_session.id
      AND status = 'approved'
      AND variance_quantity <> 0
    ORDER BY location_id, variant_id
  LOOP
    IF v_line.variance_quantity > 0 THEN
      v_increase_lines := v_increase_lines || jsonb_build_array(jsonb_build_object(
        'variant_id', v_line.variant_id,
        'destination_location_id', v_line.location_id,
        'unit_id', v_line.unit_id,
        'quantity', v_line.variance_quantity,
        'warehouse_id', v_wh
      ));
    ELSE
      v_decrease_lines := v_decrease_lines || jsonb_build_array(jsonb_build_object(
        'variant_id', v_line.variant_id,
        'source_location_id', v_line.location_id,
        'unit_id', v_line.unit_id,
        'quantity', abs(v_line.variance_quantity),
        'warehouse_id', v_wh
      ));
    END IF;
  END LOOP;

  IF jsonb_array_length(v_increase_lines) > 0 THEN
    v_result := public.inventory_create_draft(
      v_session.organization_id, v_session.branch_id, '401', v_increase_lines,
      NULL, NULL, NULL, v_session.count_number,
      'Inventory count ' || v_session.count_number,
      'count-increase-' || v_session.id::text, p_actor_user_id
    );
    PERFORM public.inventory_finalize_posting((v_result ->> 'movement_id')::uuid, p_actor_user_id);
  END IF;

  IF jsonb_array_length(v_decrease_lines) > 0 THEN
    v_result := public.inventory_create_draft(
      v_session.organization_id, v_session.branch_id, '402', v_decrease_lines,
      NULL, NULL, NULL, v_session.count_number,
      'Inventory count ' || v_session.count_number,
      'count-decrease-' || v_session.id::text, p_actor_user_id
    );
    PERFORM public.inventory_finalize_posting((v_result ->> 'movement_id')::uuid, p_actor_user_id);
  END IF;

  PERFORM set_config('ambra.inventory_count_engine', 'on', true);
  UPDATE public.inventory_count_sessions
  SET status = 'approved',
      approved_at = now(),
      approved_by = p_actor_user_id,
      scope = CASE WHEN v_wh IS NULL THEN scope
                   ELSE scope || jsonb_build_object('warehouse_id', v_wh) END
  WHERE id = v_session.id;
  PERFORM set_config('ambra.inventory_count_engine', 'off', true);

  RETURN jsonb_build_object(
    'count_session_id', v_session.id,
    'count_number', v_session.count_number,
    'status', 'approved',
    'increase_lines', jsonb_array_length(v_increase_lines),
    'decrease_lines', jsonb_array_length(v_decrease_lines),
    'lines_moved_after_count', v_moved_after_count
  );
END;
$function$;

-- 6. Anulowanie --------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_cancel_count_session(
  p_count_session_id uuid,
  p_reason text,
  p_actor_user_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.inventory_count_sessions%ROWTYPE;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_session
  FROM public.inventory_count_sessions
  WHERE id = p_count_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory count session not found';
  END IF;

  IF NOT public.has_branch_permission(v_session.organization_id, v_session.branch_id, 'warehouse.audits.manage') THEN
    RAISE EXCEPTION 'Missing warehouse.audits.manage permission';
  END IF;

  IF v_session.status NOT IN ('draft', 'counting', 'submitted') THEN
    RAISE EXCEPTION 'Inventory count session is % and can no longer be cancelled', v_session.status
      USING ERRCODE = '23514';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to cancel an inventory count session' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('ambra.inventory_count_engine', 'on', true);
  UPDATE public.inventory_count_sessions
  SET status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_user_id, cancel_reason = v_reason
  WHERE id = v_session.id;
  PERFORM set_config('ambra.inventory_count_engine', 'off', true);

  RETURN jsonb_build_object(
    'count_session_id', v_session.id,
    'count_number', v_session.count_number,
    'status', 'cancelled'
  );
END;
$function$;

-- 7. Towar w otwartej inwentaryzacji -----------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_open_count_number_for_variants(
  p_variant_ids uuid[],
  p_branch_id uuid DEFAULT NULL::uuid
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT s.count_number
  FROM public.inventory_count_lines l
  JOIN public.inventory_count_sessions s ON s.id = l.count_session_id
  WHERE l.variant_id = ANY (p_variant_ids)
    AND s.status IN ('draft', 'counting', 'submitted')
    AND s.deleted_at IS NULL
    AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
  ORDER BY s.created_at
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.inventory_guard_counted_product_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_variant_ids uuid[];
  v_branch_id uuid;
  v_number text;
  v_fields text;
BEGIN
  IF public.inventory_count_engine_active() THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'inventory_products' THEN
    IF NEW.base_unit_id IS NOT DISTINCT FROM OLD.base_unit_id
       AND NEW.product_type IS NOT DISTINCT FROM OLD.product_type
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
       AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
      RETURN NEW;
    END IF;
    v_fields := 'base unit, product type, status, archiving or deletion';
    SELECT array_agg(id) INTO v_variant_ids FROM public.inventory_variants WHERE product_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'inventory_variants' THEN
    IF NEW.sku IS NOT DISTINCT FROM OLD.sku
       AND NEW.product_id IS NOT DISTINCT FROM OLD.product_id
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
       AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
      RETURN NEW;
    END IF;
    v_fields := 'SKU, product, status, archiving or deletion';
    v_variant_ids := ARRAY[OLD.id];
  ELSIF TG_TABLE_NAME = 'inventory_product_unit_conversions' THEN
    IF NEW.from_unit_id IS NOT DISTINCT FROM OLD.from_unit_id
       AND NEW.to_unit_id IS NOT DISTINCT FROM OLD.to_unit_id
       AND NEW.factor IS NOT DISTINCT FROM OLD.factor
       AND NEW.rounding_mode IS NOT DISTINCT FROM OLD.rounding_mode
       AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
      RETURN NEW;
    END IF;
    v_fields := 'unit conversions';
    SELECT array_agg(id) INTO v_variant_ids FROM public.inventory_variants WHERE product_id = OLD.product_id;
  ELSIF TG_TABLE_NAME = 'inventory_product_branch_settings' THEN
    IF NEW.handling_mode IS NOT DISTINCT FROM OLD.handling_mode THEN
      RETURN NEW;
    END IF;
    v_fields := 'handling mode';
    v_branch_id := OLD.branch_id;
    SELECT array_agg(id) INTO v_variant_ids FROM public.inventory_variants WHERE product_id = OLD.product_id;
  ELSE
    RETURN NEW;
  END IF;

  IF v_variant_ids IS NULL THEN
    RETURN NEW;
  END IF;

  v_number := public.inventory_open_count_number_for_variants(v_variant_ids, v_branch_id);
  IF v_number IS NOT NULL THEN
    RAISE EXCEPTION 'This item is being counted in inventory count %. Its % cannot change until the count is approved or cancelled.',
      v_number, v_fields
      USING ERRCODE = '55006';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS inventory_products_count_guard_trigger ON public.inventory_products;
CREATE TRIGGER inventory_products_count_guard_trigger
  BEFORE UPDATE ON public.inventory_products
  FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_counted_product_fields();

DROP TRIGGER IF EXISTS inventory_variants_count_guard_trigger ON public.inventory_variants;
CREATE TRIGGER inventory_variants_count_guard_trigger
  BEFORE UPDATE ON public.inventory_variants
  FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_counted_product_fields();

DROP TRIGGER IF EXISTS inventory_product_unit_conversions_count_guard_trigger ON public.inventory_product_unit_conversions;
CREATE TRIGGER inventory_product_unit_conversions_count_guard_trigger
  BEFORE UPDATE ON public.inventory_product_unit_conversions
  FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_counted_product_fields();

DROP TRIGGER IF EXISTS inventory_product_branch_settings_count_guard_trigger ON public.inventory_product_branch_settings;
CREATE TRIGGER inventory_product_branch_settings_count_guard_trigger
  BEFORE UPDATE ON public.inventory_product_branch_settings
  FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_counted_product_fields();

-- 8. Uprawnienia ---------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.inventory_count_engine_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_engine_active() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_count_lines_book_snapshot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inventory_count_sessions_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inventory_guard_counted_product_fields() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.inventory_create_count_session(uuid, uuid, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_create_count_session(uuid, uuid, jsonb, text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_approve_count_session(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_approve_count_session(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_cancel_count_session(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_cancel_count_session(uuid, text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.inventory_open_count_number_for_variants(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_open_count_number_for_variants(uuid[], uuid) TO authenticated, service_role;
