-- ============================================================================
-- Etap 2 analizy ruchów magazynowych, reszta dokumentów:
--   1. BO: bilans otwarcia (movement 561)
--   2. ZWD / LIK także z wolnego stanu (122 / 551 w edytorze ruchów)
--   3. ZWU: zwrot niezużytych części ze zlecenia na magazyn (movement 262)
-- ============================================================================
-- 1. BO. A stock that existed before Ambra (start of an organization, an
--    import of stock levels) enters by an explicit document, not a bare
--    balance row: document type BO (category receipt), movement 561, one
--    effect: destination on_hand increases. Entered in the editor (also by
--    import), numbered BO(magazyn)/nr/rr/jednostka. Note optional.
-- 2. ZWD / LIK z wolnego stanu. Until now a return to the supplier (122)
--    and scrapping (551) were posted only from blocked stock
--    (inventory_issue_blocked_stock). They become manual types too: in the
--    editor they take free stock (D >= 0 as every issue), the reason in the
--    note is required (for LIK the document with its reason is the
--    protocol), a ZWD names the supplier (CRM in the app). The blocked
--    stock path is unchanged.
-- 3. ZWU. A part issued to a repair order (RW 261 / WU) and not used comes
--    back: a ZWU document linked to the WU, line by line, never more than
--    the WU line issued minus earlier returns. The WU stays untouched (as
--    KWZ for a WZ):
--    * document type ZWU, movement 262, effect: destination on_hand up;
--      the parts come back to the shelf and magazyn the WU took them from,
--      as free stock (the order no longer needs them);
--    * inventory_post_repair_order_return(actor, org, branch, wu, lines,
--      reason) posts it, records inventory_movement_correction_lines and a
--      'return' link per repair order line, so the order's issued quantity
--      drops by what came back;
--    * a WU with posted returns is not reversed (the trigger from
--      20270207090000 already refuses it).
-- Additive except the two documented changes: 122 / 551 become manual,
-- and the repair order link table accepts relation 'return'.
-- ============================================================================

-- 1. BO -------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_ensure_opening_balance_type_internal(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc uuid;
  v_type uuid;
BEGIN
  INSERT INTO public.inventory_document_types (
    organization_id, code, name, name_pl, name_en, category, numbering_template, is_system
  ) VALUES (
    p_organization_id, 'BO', 'Opening Balance', 'Bilans Otwarcia', 'Opening Balance',
    'receipt', 'BO/{year}/{seq:6}', true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_doc FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'BO' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES (
    p_organization_id, '561', v_doc, 'Opening Balance (BO)', 'Bilans otwarcia (BO)',
    'Opening Balance (BO)', 'receipt', false, true, 'increase', true, true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_type FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '561' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES (
    v_type, 1, 'destination', 'on_hand', 'increase', true, 'BO: stock that existed before Ambra'
  )
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  PERFORM public.inventory_seed_movement_field_policies(p_organization_id);

  INSERT INTO public.inventory_movement_type_field_policies (
    organization_id, movement_type_id, movement_type_code, field_definition_id,
    field_key, policy, default_strategy, validation, display_order
  )
  SELECT p_organization_id, v_type, '561', fd.id, seed.field_key,
         seed.policy, seed.default_strategy, seed.validation, seed.display_order
  FROM (
    VALUES
      ('header.document_date', 'optional', 'none', '{}'::jsonb, 1),
      ('header.external_reference', 'optional', 'none', '{"maxLength": 200}'::jsonb, 2),
      ('header.note', 'optional', 'none', '{"maxLength": 2000}'::jsonb, 3),
      ('header.operation_date', 'optional', 'current_date', '{}'::jsonb, 4),
      ('header.reason_id', 'optional', 'none', '{}'::jsonb, 5),
      ('header.recipient_details', 'required', 'none', '{}'::jsonb, 6),
      ('header.recipient_name', 'required', 'none', '{}'::jsonb, 7),
      ('header.reference_id', 'system', 'none', '{}'::jsonb, 8),
      ('header.reference_type', 'system', 'none', '{}'::jsonb, 9),
      ('header.sender_details', 'optional', 'none', '{}'::jsonb, 10),
      ('header.sender_name', 'optional', 'none', '{}'::jsonb, 11),
      ('line.currency', 'optional', 'none', '{}'::jsonb, 12),
      ('line.destination_location_id', 'required', 'none', '{}'::jsonb, 13),
      ('line.lot_id', 'optional', 'none', '{}'::jsonb, 14),
      ('line.note', 'optional', 'none', '{"maxLength": 500}'::jsonb, 15),
      ('line.quantity', 'required', 'none', '{"positive": true}'::jsonb, 16),
      ('line.serial_id', 'optional', 'none', '{}'::jsonb, 17),
      ('line.source_location_id', 'forbidden', 'none', '{}'::jsonb, 18),
      ('line.total_cost', 'optional', 'none', '{}'::jsonb, 19),
      ('line.unit_cost', 'optional', 'none', '{}'::jsonb, 20),
      ('line.unit_id', 'required', 'none', '{}'::jsonb, 21),
      ('line.variant_id', 'required', 'none', '{}'::jsonb, 22)
  ) AS seed(field_key, policy, default_strategy, validation, display_order)
  JOIN public.inventory_movement_field_definitions fd
    ON fd.organization_id = p_organization_id
   AND fd.field_key = seed.field_key
   AND fd.deleted_at IS NULL
  ON CONFLICT (organization_id, movement_type_id, field_key) WHERE deleted_at IS NULL DO NOTHING;

  RETURN v_type;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_opening_balance_type_internal(uuid) FROM PUBLIC, anon, authenticated;

-- 2. ZWD / LIK z wolnego stanu ----------------------------------------------------

-- New organizations: the blocked stock types are created manual.
DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.inventory_ensure_blocked_stock_types_internal(uuid)'::regprocedure);
  IF position($q$true, false, 'decrease', true, true$q$ IN v_def) = 0 THEN
    v_new := replace(v_def, $a$true, false, 'decrease', true, false$a$, $b$true, false, 'decrease', true, true$b$);
    IF v_new = v_def THEN
      RAISE EXCEPTION 'inventory_ensure_blocked_stock_types_internal patch did not apply';
    END IF;
    EXECUTE v_new;
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.inventory_ensure_free_stock_issue_policies_internal(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.inventory_ensure_blocked_stock_types_internal(p_organization_id);

  UPDATE public.inventory_movement_types
  SET allows_manual_entry = true
  WHERE organization_id = p_organization_id AND code IN ('122', '551')
    AND deleted_at IS NULL AND NOT allows_manual_entry;

  PERFORM public.inventory_seed_movement_field_policies(p_organization_id);

  INSERT INTO public.inventory_movement_type_field_policies (
    organization_id, movement_type_id, movement_type_code, field_definition_id,
    field_key, policy, default_strategy, validation, display_order
  )
  SELECT p_organization_id, t.id, t.code, fd.id, seed.field_key,
         CASE
           WHEN t.code = '122' AND seed.field_key IN ('header.recipient_name', 'header.recipient_details') THEN 'required'
           ELSE seed.policy
         END,
         seed.default_strategy, seed.validation, seed.display_order
  FROM public.inventory_movement_types t
  CROSS JOIN (
    VALUES
      ('header.document_date', 'optional', 'none', '{}'::jsonb, 1),
      ('header.external_reference', 'optional', 'none', '{"maxLength": 200}'::jsonb, 2),
      ('header.note', 'required', 'none', '{"maxLength": 2000}'::jsonb, 3),
      ('header.operation_date', 'optional', 'current_date', '{}'::jsonb, 4),
      ('header.reason_id', 'optional', 'none', '{}'::jsonb, 5),
      ('header.recipient_details', 'optional', 'none', '{}'::jsonb, 6),
      ('header.recipient_name', 'optional', 'none', '{}'::jsonb, 7),
      ('header.reference_id', 'system', 'none', '{}'::jsonb, 8),
      ('header.reference_type', 'system', 'none', '{}'::jsonb, 9),
      ('header.sender_details', 'required', 'none', '{}'::jsonb, 10),
      ('header.sender_name', 'required', 'none', '{}'::jsonb, 11),
      ('line.currency', 'optional', 'none', '{}'::jsonb, 12),
      ('line.destination_location_id', 'forbidden', 'none', '{}'::jsonb, 13),
      ('line.lot_id', 'optional', 'none', '{}'::jsonb, 14),
      ('line.note', 'optional', 'none', '{"maxLength": 500}'::jsonb, 15),
      ('line.quantity', 'required', 'none', '{"positive": true}'::jsonb, 16),
      ('line.serial_id', 'optional', 'none', '{}'::jsonb, 17),
      ('line.source_location_id', 'required', 'none', '{}'::jsonb, 18),
      ('line.total_cost', 'optional', 'none', '{}'::jsonb, 19),
      ('line.unit_cost', 'optional', 'none', '{}'::jsonb, 20),
      ('line.unit_id', 'required', 'none', '{}'::jsonb, 21),
      ('line.variant_id', 'required', 'none', '{}'::jsonb, 22)
  ) AS seed(field_key, policy, default_strategy, validation, display_order)
  JOIN public.inventory_movement_field_definitions fd
    ON fd.organization_id = p_organization_id
   AND fd.field_key = seed.field_key
   AND fd.deleted_at IS NULL
  WHERE t.organization_id = p_organization_id AND t.code IN ('122', '551') AND t.deleted_at IS NULL
  ON CONFLICT (organization_id, movement_type_id, field_key) WHERE deleted_at IS NULL DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_free_stock_issue_policies_internal(uuid) FROM PUBLIC, anon, authenticated;

-- 3. ZWU ------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_ensure_repair_order_return_type_internal(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc uuid;
  v_type uuid;
BEGIN
  INSERT INTO public.inventory_document_types (
    organization_id, code, name, name_pl, name_en, category, numbering_template, is_system
  ) VALUES (
    p_organization_id, 'ZWU', 'Return from Repair Order', 'Zwrot ze zlecenia',
    'Return from Repair Order', 'adjustment', 'ZWU/{year}/{seq:6}', true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_doc FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'ZWU' AND deleted_at IS NULL;

  -- allows_manual_entry: the engine drafts only manual types; the editor
  -- hides 262 (it is posted from the WU, like KWZ from the WZ).
  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES (
    p_organization_id, '262', v_doc, 'Return from Repair Order (ZWU)',
    'Zwrot ze zlecenia (ZWU)', 'Return from Repair Order (ZWU)', 'adjustment',
    false, true, 'increase', true, true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_type FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '262' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES (
    v_type, 1, 'destination', 'on_hand', 'increase', true, 'ZWU: unused parts come back from the repair order'
  )
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  -- Policies like 202 (KWZ): the generic engine validates nothing from them,
  -- they keep the catalog complete for the editor's policy bundle.
  PERFORM public.inventory_seed_movement_field_policies(p_organization_id);

  INSERT INTO public.inventory_movement_type_field_policies (
    organization_id, movement_type_id, movement_type_code, field_definition_id,
    field_key, policy, default_strategy, validation, display_order
  )
  SELECT p_organization_id, v_type, '262', fd.id, seed.field_key,
         seed.policy, seed.default_strategy, seed.validation, seed.display_order
  FROM (
    VALUES
      ('header.note', 'required', 'none', '{"maxLength": 2000}'::jsonb, 1),
      ('line.destination_location_id', 'required', 'none', '{}'::jsonb, 2),
      ('line.source_location_id', 'forbidden', 'none', '{}'::jsonb, 3),
      ('line.quantity', 'required', 'none', '{"positive": true}'::jsonb, 4),
      ('line.unit_id', 'required', 'none', '{}'::jsonb, 5),
      ('line.variant_id', 'required', 'none', '{}'::jsonb, 6)
  ) AS seed(field_key, policy, default_strategy, validation, display_order)
  JOIN public.inventory_movement_field_definitions fd
    ON fd.organization_id = p_organization_id
   AND fd.field_key = seed.field_key
   AND fd.deleted_at IS NULL
  ON CONFLICT (organization_id, movement_type_id, field_key) WHERE deleted_at IS NULL DO NOTHING;

  RETURN v_type;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_repair_order_return_type_internal(uuid) FROM PUBLIC, anon, authenticated;

-- Repair order lines: a 'return' link takes back part of an 'issue'.
ALTER TABLE public.repair_order_line_movement_links
  DROP CONSTRAINT repair_order_line_movement_links_relation_type_check;
ALTER TABLE public.repair_order_line_movement_links
  ADD CONSTRAINT repair_order_line_movement_links_relation_type_check
  CHECK (relation_type = ANY (ARRAY['receipt'::text, 'issue'::text, 'reversal'::text, 'relocation'::text, 'return'::text]));

DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.write_repair_order_line_movement_link_internal(uuid,uuid,numeric,text,boolean)'::regprocedure);
  IF position($q$'reversal', 'return')$q$ IN v_def) = 0 THEN
    v_new := replace(v_def,
      $a$p_relation_type NOT IN ('receipt', 'issue', 'relocation', 'reversal')$a$,
      $b$p_relation_type NOT IN ('receipt', 'issue', 'relocation', 'reversal', 'return')$b$);
    IF v_new = v_def THEN
      RAISE EXCEPTION 'write_repair_order_line_movement_link_internal patch did not apply';
    END IF;
    EXECUTE v_new;
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.inventory_post_repair_order_return(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_branch_id uuid,
  p_movement_id uuid,
  p_lines jsonb,
  p_reason text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_wu record;
  v_line jsonb;
  v_ml record;
  v_qty numeric;
  v_done numeric;
  v_remaining numeric;
  v_engine_lines jsonb := '[]'::jsonb;
  v_meta jsonb := '[]'::jsonb;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_draft jsonb;
  v_movement_id uuid;
  v_posted jsonb;
  v_ml_ids uuid[];
  v_i integer;
  v_left numeric;
  v_take numeric;
  v_link record;
BEGIN
  IF p_actor_user_id IS NULL OR p_actor_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'p_actor_user_id must match the authenticated caller' USING ERRCODE = '28000';
  END IF;

  IF NOT public.has_branch_permission(p_organization_id, p_branch_id, 'warehouse.inventory.operate') THEN
    RAISE EXCEPTION 'Missing warehouse.inventory.operate permission' USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'A correction reason is required' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one line is required' USING ERRCODE = '22023';
  END IF;

  SELECT id, document_number, status, movement_type_code, recipient_name INTO v_wu
  FROM public.inventory_movement_headers
  WHERE id = p_movement_id AND organization_id = p_organization_id AND branch_id = p_branch_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_wu.movement_type_code <> '261' OR v_wu.status <> 'posted' THEN
    RAISE EXCEPTION 'Only a posted issue to a repair order can take a return' USING ERRCODE = '55000';
  END IF;

  PERFORM public.inventory_ensure_repair_order_return_type_internal(p_organization_id);
  PERFORM set_config('ambra.inventory_movement_engine', 'on', true);

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_qty := NULLIF(v_line->>'quantity', '')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT id, variant_id, unit_id, quantity, source_location_id, warehouse_id INTO v_ml
    FROM public.inventory_movement_lines
    WHERE id = NULLIF(v_line->>'original_line_id', '')::uuid
      AND movement_id = p_movement_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Line does not belong to this issue' USING ERRCODE = '22023';
    END IF;

    IF v_ml.id = ANY (v_seen) THEN
      RAISE EXCEPTION 'An issue line may appear only once per return' USING ERRCODE = '22023';
    END IF;
    v_seen := array_append(v_seen, v_ml.id);

    SELECT COALESCE(SUM(c.quantity), 0) INTO v_done
    FROM public.inventory_movement_correction_lines c
    JOIN public.inventory_movement_headers h ON h.id = c.correction_movement_id
    WHERE c.original_line_id = v_ml.id AND h.status = 'posted';

    v_remaining := v_ml.quantity - v_done;
    IF v_qty > v_remaining THEN
      RAISE EXCEPTION 'Only % left to correct on this line', v_remaining USING ERRCODE = '22023';
    END IF;

    v_engine_lines := v_engine_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'variant_id', v_ml.variant_id,
      'unit_id', v_ml.unit_id,
      'quantity', v_qty,
      'destination_location_id', v_ml.source_location_id,
      'warehouse_id', v_ml.warehouse_id)));
    v_meta := v_meta || jsonb_build_array(jsonb_build_object(
      'original_line_id', v_ml.id, 'quantity', v_qty));
  END LOOP;

  IF jsonb_array_length(v_meta) = 0 THEN
    RAISE EXCEPTION 'At least one line with a positive quantity is required' USING ERRCODE = '22023';
  END IF;

  v_draft := public.inventory_create_draft(
    p_organization_id, p_branch_id, '262', v_engine_lines,
    NULL, NULL, v_wu.recipient_name, v_wu.document_number, trim(p_reason), NULL, p_actor_user_id);
  v_movement_id := (v_draft->>'movement_id')::uuid;

  UPDATE public.inventory_movement_headers
  SET reference_type = 'movement_correction', reference_id = v_wu.id::text
  WHERE id = v_movement_id;

  SELECT array_agg(id ORDER BY line_number) INTO v_ml_ids
  FROM public.inventory_movement_lines WHERE movement_id = v_movement_id;

  v_posted := public.inventory_finalize_posting(v_movement_id, p_actor_user_id);

  FOR v_i IN 1..jsonb_array_length(v_meta)
  LOOP
    INSERT INTO public.inventory_movement_correction_lines (
      organization_id, branch_id, correction_movement_id, correction_line_id,
      original_movement_id, original_line_id, quantity
    ) VALUES (
      p_organization_id, p_branch_id, v_movement_id, v_ml_ids[v_i],
      v_wu.id, (v_meta->(v_i - 1)->>'original_line_id')::uuid, (v_meta->(v_i - 1)->>'quantity')::numeric
    );

    -- The repair order lines the WU line was issued to get the parts back,
    -- up to what each of them still holds from that line.
    v_left := (v_meta->(v_i - 1)->>'quantity')::numeric;
    FOR v_link IN
      SELECT l.repair_order_line_id,
             SUM(l.applied_quantity) FILTER (WHERE l.relation_type = 'issue') AS issued
      FROM public.repair_order_line_movement_links l
      WHERE l.inventory_movement_line_id = (v_meta->(v_i - 1)->>'original_line_id')::uuid
        AND l.relation_type = 'issue'
      GROUP BY l.repair_order_line_id
      ORDER BY l.repair_order_line_id
    LOOP
      EXIT WHEN v_left <= 0;
      SELECT v_link.issued - COALESCE(SUM(r.applied_quantity), 0) INTO v_take
      FROM public.repair_order_line_movement_links r
      JOIN public.inventory_movement_correction_lines c ON c.correction_line_id = r.inventory_movement_line_id
      WHERE r.repair_order_line_id = v_link.repair_order_line_id AND r.relation_type = 'return'
        AND c.original_line_id = (v_meta->(v_i - 1)->>'original_line_id')::uuid
        AND c.correction_movement_id <> v_movement_id;
      v_take := LEAST(v_left, GREATEST(0, v_take));
      IF v_take > 0 THEN
        PERFORM public.write_repair_order_line_movement_link_internal(
          v_link.repair_order_line_id, v_ml_ids[v_i], v_take, 'return');
        v_left := v_left - v_take;
      END IF;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id,
    'document_number', v_posted->>'document_number',
    'line_count', jsonb_array_length(v_meta),
    'original_movement_id', v_wu.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_post_repair_order_return(uuid, uuid, uuid, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_post_repair_order_return(uuid, uuid, uuid, uuid, jsonb, text) TO authenticated;

-- 4. Every organization now, every new organization with its PZ type -----------------

DO $do$
DECLARE
  v_org uuid;
BEGIN
  FOR v_org IN SELECT id FROM public.organizations LOOP
    PERFORM public.inventory_ensure_opening_balance_type_internal(v_org);
    PERFORM public.inventory_ensure_free_stock_issue_policies_internal(v_org);
    PERFORM public.inventory_ensure_repair_order_return_type_internal(v_org);
  END LOOP;
END
$do$;

CREATE OR REPLACE FUNCTION public.inventory_movement_types_seed_field_policies()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.organization_id IS NOT NULL AND NEW.code IN ('101', '311', '801') THEN
    PERFORM public.inventory_seed_movement_field_policies(NEW.organization_id);
  END IF;
  IF NEW.organization_id IS NOT NULL AND NEW.code = '101' THEN
    PERFORM public.inventory_ensure_external_issue_type_internal(NEW.organization_id);
    PERFORM public.inventory_ensure_internal_receipt_issue_types_internal(NEW.organization_id);
    PERFORM public.inventory_ensure_opening_balance_type_internal(NEW.organization_id);
    PERFORM public.inventory_ensure_free_stock_issue_policies_internal(NEW.organization_id);
    PERFORM public.inventory_ensure_repair_order_return_type_internal(NEW.organization_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM anon;
REVOKE ALL ON FUNCTION public.inventory_movement_types_seed_field_policies() FROM authenticated;
