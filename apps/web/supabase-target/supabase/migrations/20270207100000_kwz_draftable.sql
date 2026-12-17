-- ============================================================================
-- KWZ (202) can be drafted by inventory_post_issue_correction
-- ============================================================================
-- inventory_create_draft refuses a movement type with allows_manual_entry =
-- false (only 900, the storno, is meant to be like that). 20270207090000
-- created 202 with false, so every KWZ was refused. 202 is drafted only by
-- inventory_post_issue_correction, as 102 (KPZ) by its RPC; the movement
-- editor hides both (FLOW_ONLY_MOVEMENT_TYPES in the app).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inventory_ensure_issue_correction_type_internal(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc_id uuid;
  v_type_id uuid;
BEGIN
  INSERT INTO public.inventory_document_types (
    organization_id, code, name, name_pl, name_en, category, numbering_template, is_system
  ) VALUES (
    p_organization_id, 'KWZ', 'External Issue Correction', 'Korekta wydania zewnętrznego',
    'External Issue Correction', 'adjustment', 'KWZ/{year}/{seq:6}', true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_doc_id FROM public.inventory_document_types
  WHERE organization_id = p_organization_id AND code = 'KWZ' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_types (
    organization_id, code, document_type_id, name, name_pl, name_en, category,
    requires_source_location, requires_destination_location, cost_impact, is_system,
    allows_manual_entry
  ) VALUES (
    p_organization_id, '202', v_doc_id, 'External Issue Correction / Customer Return (KWZ)',
    'Korekta WZ / zwrot od klienta (KWZ)', 'External Issue Correction / Customer Return (KWZ)',
    'adjustment', false, true, 'increase', true, true
  )
  ON CONFLICT (organization_id, code) WHERE deleted_at IS NULL DO NOTHING;

  SELECT id INTO v_type_id FROM public.inventory_movement_types
  WHERE organization_id = p_organization_id AND code = '202' AND deleted_at IS NULL;

  INSERT INTO public.inventory_movement_type_effects (
    movement_type_id, effect_order, target, balance_field, direction, is_required, description
  ) VALUES (
    v_type_id, 1, 'destination', 'on_hand', 'increase', true,
    'KWZ: parts issued on a WZ come back to the shelf they left'
  )
  ON CONFLICT (movement_type_id, effect_order) DO NOTHING;

  RETURN v_type_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_ensure_issue_correction_type_internal(uuid) FROM PUBLIC, anon, authenticated;

UPDATE public.inventory_movement_types
SET allows_manual_entry = true
WHERE code = '202' AND deleted_at IS NULL AND NOT allows_manual_entry;
