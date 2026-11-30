-- Locations: archiving can no longer lose stock or break receiving, and a
-- location code is unique in its branch.
--
-- 1. soft_delete_warehouse_location refuses to archive a location that
--    - still holds or reserves stock,
--    - still holds an active container,
--    - is the branch's receiving location (receipts and putaway need it),
--    - still has active child locations (they were silently moved to the root before).
--    It revokes the location's QR assignments, so a printed label never points
--    at an archived location, and the code can be assigned again.
--    Each refusal raises a stable code the app maps to a message.
-- 2. A location code is unique in its branch, ignoring case. Movement imports
--    (svwms matcher) resolve a location by its code, so two equal codes under
--    different parents made a line ambiguous. No branch has such a pair today.
--
-- Same signature and SECURITY INVOKER as before: RLS still applies.

CREATE OR REPLACE FUNCTION public.soft_delete_warehouse_location(p_org_id uuid, p_location_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_location public.warehouse_locations%ROWTYPE;
  v_group_ids uuid[];
BEGIN
  SELECT * INTO v_location
    FROM public.warehouse_locations
   WHERE id = p_location_id
     AND organization_id = p_org_id
     AND deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOCATION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_location.purpose = 'receiving' THEN
    RAISE EXCEPTION 'LOCATION_IS_RECEIVING' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_balances
     WHERE organization_id = p_org_id
       AND location_id = p_location_id
       AND (on_hand_quantity <> 0 OR reserved_quantity <> 0 OR allocated_quantity <> 0)
  ) THEN
    RAISE EXCEPTION 'LOCATION_HAS_STOCK' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_containers
     WHERE organization_id = p_org_id
       AND current_location_id = p_location_id
       AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'LOCATION_HAS_CONTAINERS' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.warehouse_locations
     WHERE organization_id = p_org_id
       AND parent_id = p_location_id
       AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'LOCATION_HAS_CHILDREN' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[])
    INTO v_group_ids
    FROM public.warehouse_location_groups
   WHERE parent_location_id = p_location_id
     AND organization_id    = p_org_id
     AND deleted_at         IS NULL;

  IF COALESCE(array_length(v_group_ids, 1), 0) > 0 THEN
    UPDATE public.warehouse_locations
       SET group_id            = NULL,
           inherit_group_color = false,
           updated_at          = now()
     WHERE organization_id = p_org_id
       AND deleted_at      IS NULL
       AND group_id        = ANY(v_group_ids);

    UPDATE public.warehouse_location_groups
       SET deleted_at = now()
     WHERE organization_id = p_org_id
       AND deleted_at      IS NULL
       AND id              = ANY(v_group_ids);
  END IF;

  UPDATE public.qr_assignments
     SET revoked_at        = now(),
         revoked_by        = auth.uid(),
         revocation_reason = 'location_archived'
   WHERE organization_id = p_org_id
     AND target_type     = 'warehouse.location'
     AND target_id       = p_location_id
     AND revoked_at      IS NULL;

  UPDATE public.warehouse_locations
     SET deleted_at = now()
   WHERE id              = p_location_id
     AND organization_id = p_org_id
     AND deleted_at      IS NULL;
END;
$function$;

CREATE UNIQUE INDEX IF NOT EXISTS wl_code_unique_in_branch_idx
  ON public.warehouse_locations (organization_id, branch_id, upper(code))
  WHERE code IS NOT NULL AND deleted_at IS NULL;
