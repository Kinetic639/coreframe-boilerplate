-- ============================================================================
-- Wydanie z blokady i inwentaryzacja z magazynu (2026-12-10)
--
-- Po 20261229090000 każdy rozchód jest z jednego magazynu, poza dwoma
-- wyjątkami, które nie miały gdzie go wskazać: zwrot do dostawcy i likwidacja
-- zablokowanego towaru (122 / 551) oraz niedobór z inwentaryzacji (402).
-- Teraz:
-- 1. inventory_issue_blocked_stock przyjmuje p_warehouse_id i zapisuje go na
--    pozycjach dokumentu: baza pilnuje stanu tego magazynu.
-- 2. inventory_approve_count_session bierze magazyn z scope.warehouse_id
--    sesji (ustawiany przy zatwierdzaniu) i zapisuje go na pozycjach
--    nadwyżki (401) i niedoboru (402).
-- 3. inventory_warehouse_stock_apply: koniec wyjątku dla 122 / 551 / 402.
--    Rozchód bez magazynu w oddziale z magazynami może zabrać tylko towar
--    „bez magazynu”, jak każdy inny.
-- Numeracja dokumentów się nie zmienia (magazyn jest na pozycjach, nie w
-- nagłówku).
--
-- Do ręcznego wgrania w edytorze SQL.
-- Test: supabase/tests/152_warehouse_blocked_and_count_test.sql
-- ============================================================================

-- 1. Wydanie zablokowanego towaru z magazynu ------------------------------------

DROP FUNCTION IF EXISTS public.inventory_issue_blocked_stock(uuid, uuid, uuid, text, jsonb, text, text);

CREATE OR REPLACE FUNCTION public.inventory_issue_blocked_stock(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_branch_id uuid,
  p_kind text,
  p_lines jsonb,
  p_reason text,
  p_counterparty_name text DEFAULT NULL::text,
  p_warehouse_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_code text;
  v_type_id uuid;
  v_event text;
  v_movement_id uuid := gen_random_uuid();
  v_line jsonb;
  v_index integer := 0;
  v_bl public.inventory_stock_block_lines%ROWTYPE;
  v_qty numeric;
  v_unit uuid;
  v_meta jsonb := '[]'::jsonb;
  v_posted jsonb;
  v_ml_ids uuid[];
  v_i integer;
  v_blocks uuid[] := ARRAY[]::uuid[];
  v_b uuid;
  v_reason text := NULLIF(trim(p_reason), '');
  v_block_ref uuid;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_branch_permission(p_organization_id, p_branch_id, 'warehouse.inventory.operate') THEN
    RAISE EXCEPTION 'Missing warehouse.inventory.operate permission' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'return_to_supplier' THEN
    v_code := '122'; v_event := 'returned_to_supplier';
  ELSIF p_kind = 'scrap' THEN
    v_code := '551'; v_event := 'scrapped';
  ELSE
    RAISE EXCEPTION 'Kind must be return_to_supplier or scrap' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one line is required' USING ERRCODE = '22023';
  END IF;
  IF p_warehouse_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.unit_warehouses w
    WHERE w.id = p_warehouse_id AND w.organization_id = p_organization_id
      AND w.branch_id = p_branch_id AND w.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The magazyn is not a magazyn of this branch' USING ERRCODE = '22023';
  END IF;

  PERFORM public.inventory_ensure_blocked_stock_types_internal(p_organization_id);
  SELECT id INTO v_type_id FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = v_code AND deleted_at IS NULL;

  PERFORM set_config('ambra.inventory_movement_engine', 'on', true);

  INSERT INTO public.inventory_movement_headers (
    id, organization_id, branch_id, movement_type_id, movement_type_code,
    status, reference_type, counterparty_name, note, created_by
  ) VALUES (
    v_movement_id, p_organization_id, p_branch_id, v_type_id, v_code,
    'draft', 'stock_block', NULLIF(trim(p_counterparty_name), ''), v_reason, p_actor_user_id
  );

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_index := v_index + 1;
    SELECT * INTO v_bl FROM public.inventory_stock_block_lines
    WHERE id = NULLIF(v_line->>'block_line_id', '')::uuid
      AND organization_id = p_organization_id AND branch_id = p_branch_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Line %: block not found', v_index USING ERRCODE = 'P0002';
    END IF;
    v_qty := COALESCE(NULLIF(v_line->>'quantity', '')::numeric,
                      v_bl.blocked_quantity - v_bl.unblocked_quantity - v_bl.moved_quantity - v_bl.consumed_quantity);

    PERFORM public.inventory_stock_block_take_internal(v_bl.id, v_qty, 'consumed');

    SELECT p.base_unit_id INTO v_unit
    FROM public.inventory_variants v JOIN public.inventory_products p ON p.id = v.product_id
    WHERE v.id = v_bl.variant_id;

    INSERT INTO public.inventory_movement_lines (
      id, movement_id, organization_id, branch_id, line_number, variant_id, unit_id, quantity,
      source_location_id, destination_location_id, note, warehouse_id)
    VALUES (
      gen_random_uuid(), v_movement_id, p_organization_id, p_branch_id, v_index, v_bl.variant_id, v_unit, v_qty,
      v_bl.location_id, NULL, NULL, p_warehouse_id);

    v_meta := v_meta || jsonb_build_array(jsonb_build_object('block_line_id', v_bl.id, 'quantity', v_qty));
    v_blocks := array_append(v_blocks, v_bl.block_id);
    v_block_ref := COALESCE(v_block_ref, v_bl.block_id);
  END LOOP;

  UPDATE public.inventory_movement_headers SET reference_id = v_block_ref::text WHERE id = v_movement_id;

  v_posted := public.inventory_finalize_posting_internal(v_movement_id, p_actor_user_id, NULL);

  SELECT array_agg(id ORDER BY line_number) INTO v_ml_ids
  FROM public.inventory_movement_lines WHERE movement_id = v_movement_id;

  FOR v_i IN 1..jsonb_array_length(v_meta)
  LOOP
    PERFORM public.inventory_stock_block_log_internal(
      (v_meta->(v_i - 1)->>'block_line_id')::uuid, v_event, (v_meta->(v_i - 1)->>'quantity')::numeric,
      NULL, v_movement_id, v_ml_ids[v_i], NULL,
      COALESCE(v_posted->>'document_number', '') || ': ' || v_reason, p_actor_user_id);
  END LOOP;

  FOREACH v_b IN ARRAY v_blocks LOOP
    PERFORM public.inventory_stock_block_refresh_status_internal(v_b);
  END LOOP;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id, 'document_number', v_posted->>'document_number',
    'movement_type_code', v_code, 'line_count', v_index);
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_issue_blocked_stock(uuid, uuid, uuid, text, jsonb, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_issue_blocked_stock(uuid, uuid, uuid, text, jsonb, text, text, uuid) TO authenticated;

-- 2. Inwentaryzacja: nadwyżka i niedobór do magazynu sesji ----------------------

CREATE OR REPLACE FUNCTION public.inventory_approve_count_session(p_count_session_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid)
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

  -- The magazyn the differences are booked to (chosen when approving).
  v_wh := NULLIF(v_session.scope ->> 'warehouse_id', '')::uuid;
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

  SELECT l.variance_quantity, b.available_quantity,
         b.reserved_quantity + b.allocated_quantity AS reserved, b.blocked,
         v.sku, w.code AS location_code
  INTO v_short
  FROM public.inventory_count_lines l
  JOIN public.inventory_balances b
    ON b.organization_id = v_session.organization_id AND b.branch_id = v_session.branch_id
   AND b.location_id = l.location_id AND b.variant_id = l.variant_id
   AND b.lot_id IS NULL AND b.serial_id IS NULL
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

  UPDATE public.inventory_count_sessions
  SET status = 'approved', approved_at = now(), approved_by = p_actor_user_id
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'count_session_id', v_session.id,
    'count_number', v_session.count_number,
    'status', 'approved',
    'increase_lines', jsonb_array_length(v_increase_lines),
    'decrease_lines', jsonb_array_length(v_decrease_lines)
  );
END;
$function$;

-- 3. Koniec wyjątku dla 122 / 551 / 402 -----------------------------------------
-- Jak w 20261229090000, bez wyłączenia tych typów z kontroli „bez magazynu”.

CREATE OR REPLACE FUNCTION public.inventory_warehouse_stock_apply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_line record;
  v_header record;
  v_original_type text;
  v_wh uuid;
  v_source text := 'line';
  v_delta numeric;
  v_after numeric;
  v_dest_side boolean;
  v_relocation boolean;
  v_on_hand numeric;
  v_booked numeric;
BEGIN
  IF NEW.movement_line_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT ml.id, ml.movement_id, ml.line_number, ml.warehouse_id, ml.destination_warehouse_id,
         ml.source_location_id, ml.destination_location_id
  INTO v_line
  FROM public.inventory_movement_lines ml WHERE ml.id = NEW.movement_line_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT h.movement_type_code, h.reference_type, h.reference_id, h.original_movement_id
  INTO v_header
  FROM public.inventory_movement_headers h WHERE h.id = v_line.movement_id;

  IF v_header.movement_type_code = '900' AND v_header.original_movement_id IS NOT NULL THEN
    SELECT o.movement_type_code INTO v_original_type
    FROM public.inventory_movement_headers o WHERE o.id = v_header.original_movement_id;
  END IF;

  -- Moving a part between shelves of one magazyn: what the magazyn holds
  -- does not change, so it is never refused.
  v_relocation := v_line.destination_warehouse_id IS NULL
    AND (v_header.movement_type_code = '801'
         OR (v_header.movement_type_code = '900' AND v_original_type = '801'));

  -- Which side of the line this ledger entry is: the target magazyn of an
  -- MM applies to its destination side. By location when the shelf changes,
  -- by direction when only the magazyn does (inverted for a storno).
  IF v_line.destination_warehouse_id IS NOT NULL THEN
    IF v_line.source_location_id IS DISTINCT FROM v_line.destination_location_id THEN
      v_dest_side := NEW.location_id = v_line.destination_location_id;
    ELSE
      v_dest_side := (NEW.direction = 'increase') <> (v_header.movement_type_code = '900');
    END IF;
  ELSE
    v_dest_side := false;
  END IF;
  v_wh := CASE WHEN v_dest_side THEN v_line.destination_warehouse_id ELSE v_line.warehouse_id END;

  IF v_wh IS NULL THEN
    IF v_header.movement_type_code = '261' AND v_header.reference_type = 'repair_order' THEN
      SELECT rl.warehouse_id INTO v_wh
      FROM public.inventory_reservation_lines rl
      JOIN public.repair_order_lines rol ON rol.id = rl.repair_order_line_id
      WHERE rol.repair_order_id::text = v_header.reference_id
        AND rl.variant_id = NEW.variant_id
        AND rl.warehouse_id IS NOT NULL
      ORDER BY (rl.location_id = NEW.location_id) DESC, rl.created_at DESC
      LIMIT 1;
      v_source := 'reservation';
    ELSIF v_header.movement_type_code = '900' AND v_header.original_movement_id IS NOT NULL THEN
      SELECT wl.warehouse_id INTO v_wh
      FROM public.inventory_movement_lines ol
      JOIN public.inventory_warehouse_ledger wl ON wl.movement_line_id = ol.id
      JOIN public.inventory_stock_ledger_entries se ON se.id = wl.stock_ledger_entry_id
      WHERE ol.movement_id = v_header.original_movement_id
        AND ol.line_number = v_line.line_number
      ORDER BY (se.location_id = NEW.location_id) DESC, wl.created_at
      LIMIT 1;
      v_source := 'original';
    ELSIF v_header.movement_type_code = '102'
          AND v_header.reference_type = 'movement_correction' THEN
      -- A KPZ drafted before this migration: the magazyn of the corrected PZ.
      SELECT o.warehouse_id INTO v_wh
      FROM public.inventory_movement_headers o
      WHERE o.id::text = v_header.reference_id;
      v_source := 'original';
    END IF;
  END IF;

  IF v_wh IS NULL THEN
    -- 2. Without a magazyn, in a branch with magazyny: only the stock that is
    --    not booked to any magazyn may go. Balances are already updated here.
    IF NEW.direction = 'decrease' AND NOT v_relocation
       AND EXISTS (
         SELECT 1 FROM public.unit_warehouses w
         WHERE w.organization_id = NEW.organization_id AND w.branch_id = NEW.branch_id
           AND w.deleted_at IS NULL
       ) THEN
      SELECT COALESCE(SUM(b.on_hand_quantity), 0) INTO v_on_hand
      FROM public.inventory_balances b
      WHERE b.organization_id = NEW.organization_id AND b.branch_id = NEW.branch_id
        AND b.variant_id = NEW.variant_id;
      SELECT COALESCE(SUM(s.quantity), 0) INTO v_booked
      FROM public.inventory_warehouse_stock s
      WHERE s.organization_id = NEW.organization_id AND s.branch_id = NEW.branch_id
        AND s.variant_id = NEW.variant_id;
      IF v_on_hand - v_booked < 0 THEN
        RAISE EXCEPTION 'Stock without magazyn holds only % of this part: issue it from its magazyn',
          GREATEST(v_on_hand - v_booked + NEW.quantity, 0)
          USING ERRCODE = '22023';
      END IF;
    END IF;
    RETURN NULL;
  END IF;

  v_delta := CASE NEW.direction WHEN 'increase' THEN NEW.quantity ELSE -NEW.quantity END;

  INSERT INTO public.inventory_warehouse_stock AS s
    (organization_id, branch_id, warehouse_id, variant_id, quantity)
  VALUES (NEW.organization_id, NEW.branch_id, v_wh, NEW.variant_id, v_delta)
  ON CONFLICT (warehouse_id, variant_id)
  DO UPDATE SET quantity = s.quantity + EXCLUDED.quantity, updated_at = now()
  RETURNING s.quantity INTO v_after;

  -- 1. Nothing leaves a magazyn that it does not hold.
  IF v_delta < 0 AND v_after < 0 AND NOT v_relocation THEN
    RAISE EXCEPTION 'The magazyn holds only % of this part', GREATEST(v_after - v_delta, 0)
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.inventory_warehouse_ledger (
    organization_id, branch_id, warehouse_id, variant_id, movement_id, movement_line_id,
    stock_ledger_entry_id, movement_type_code, document_number, quantity_delta,
    quantity_after, warehouse_source
  ) VALUES (
    NEW.organization_id, NEW.branch_id, v_wh, NEW.variant_id, v_line.movement_id, v_line.id,
    NEW.id, NEW.movement_type_code, NEW.document_number, v_delta, v_after, v_source
  );
  RETURN NULL;
END;
$$;
