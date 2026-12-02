-- =============================================================================
-- Locations: the whole page in one query, and read rules checked once per query.
--
-- 1. warehouse_locations_view(org, branch)
--    The locations page read its data in 7 PostgREST requests (locations,
--    stock lines, containers, putaway rules, QR codes, kinds, product groups).
--    The function returns all of it as one JSON document, in the shapes the
--    app already maps. SECURITY INVOKER: every table is read under the
--    caller's RLS, exactly as the separate requests were. The app falls back to
--    the separate requests while this function is missing.
--
-- 2. Set-based read rules (same approach as 20261119080000_planning_rls_set_based
--    and 20261119120000_helpdesk_rls_set_based). The read policies called
--    has_branch_permission / is_org_member for every row. Those are SECURITY
--    DEFINER functions, Postgres cannot inline them, so each row paid for a
--    lookup in user_effective_permissions. Each rule now becomes a set
--    computed once per query (`x = ANY (ARRAY(SELECT f()))` runs as an
--    InitPlan) and compared per row:
--      has_branch_permission(org, br, p)
--        -> org = ANY (planning_my_permission_org_ids(p))                (org-wide grant)
--           OR org:branch = ANY (planning_my_permission_branch_keys(p))  (branch grant)
--      is_org_member(org) -> org = ANY (planning_my_org_ids())
--    Who sees what does not change. Only USING (which rows are visible) is
--    rewritten; WITH CHECK (what may be written) is not touched.
--
-- 3. Two duplicate indexes are dropped (the advisor lists them; each has an
--    identical twin that stays).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 2. Read rules, once per query
-- ---------------------------------------------------------------------------

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.locations.read') AND deleted_at IS NULL
ALTER POLICY wl_select_locations_read ON public.warehouse_locations
  USING (
    deleted_at IS NULL
    AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.locations.read')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.locations.read')))
    )
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.locations.manage')
ALTER POLICY wl_select_manage_all ON public.warehouse_locations
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.locations.manage')))
    OR (organization_id::text || ':' || branch_id::text)
      = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.locations.manage')))
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.read')
ALTER POLICY inventory_balances_select ON public.inventory_balances
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.read')))
    OR (organization_id::text || ':' || branch_id::text)
      = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.read')))
  );

-- was: deleted_at IS NULL AND has_branch_permission(organization_id, branch_id, 'warehouse.inventory.read')
ALTER POLICY inventory_containers_select ON public.inventory_containers
  USING (
    deleted_at IS NULL
    AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.read')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.read')))
    )
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.operate')
-- (FOR ALL: also decides which rows a SELECT sees, so it is rewritten too)
ALTER POLICY inventory_containers_manage ON public.inventory_containers
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.operate')))
    OR (organization_id::text || ':' || branch_id::text)
      = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.operate')))
  );

-- was: deleted_at IS NULL AND has_branch_permission(organization_id, branch_id, 'warehouse.inventory.read')
ALTER POLICY inventory_container_lines_select ON public.inventory_container_lines
  USING (
    deleted_at IS NULL
    AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.read')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.read')))
    )
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.operate')
ALTER POLICY inventory_container_lines_manage ON public.inventory_container_lines
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.operate')))
    OR (organization_id::text || ':' || branch_id::text)
      = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.operate')))
  );

-- was: deleted_at IS NULL AND has_branch_permission(organization_id, branch_id, 'warehouse.inventory.read')
ALTER POLICY inventory_putaway_rules_select ON public.inventory_putaway_rules
  USING (
    deleted_at IS NULL
    AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.read')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.read')))
    )
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.operate')
ALTER POLICY inventory_putaway_rules_manage ON public.inventory_putaway_rules
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.operate')))
    OR (organization_id::text || ':' || branch_id::text)
      = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.operate')))
  );

-- was: is_org_member(organization_id)
ALTER POLICY wlk_select ON public.warehouse_location_kinds
  USING (organization_id = ANY (ARRAY(SELECT public.planning_my_org_ids())));

-- ---------------------------------------------------------------------------
-- 1. The page in one query
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.warehouse_locations_view(p_org_id uuid, p_branch_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    -- The tree: same columns and order as WarehouseLocationsService.listByBranch.
    'locations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', l.id, 'organization_id', l.organization_id, 'branch_id', l.branch_id,
          'name', l.name, 'code', l.code, 'description', l.description,
          'icon_name', l.icon_name, 'color', l.color, 'parent_id', l.parent_id,
          'group_id', l.group_id, 'inherit_group_color', l.inherit_group_color,
          'inherit_parent_color', l.inherit_parent_color,
          'physical_width_m', l.physical_width_m, 'physical_depth_m', l.physical_depth_m,
          'physical_height_m', l.physical_height_m,
          'physical_elevation_start_m', l.physical_elevation_start_m,
          'weight_capacity_kg', l.weight_capacity_kg, 'can_receive', l.can_receive,
          'can_pick', l.can_pick, 'block_reason', l.block_reason, 'blocked_at', l.blocked_at,
          'kind_id', l.kind_id, 'only_assigned_items', l.only_assigned_items,
          'elevation_level', l.elevation_level, 'map_role', l.map_role,
          'storage_mode', l.storage_mode, 'allow_top_storage', l.allow_top_storage,
          'can_store_inventory', l.can_store_inventory, 'purpose', l.purpose,
          'level', l.level, 'sort_order', l.sort_order, 'qr_code', l.qr_code,
          'created_by', l.created_by, 'updated_by', l.updated_by,
          'created_at', l.created_at, 'updated_at', l.updated_at, 'deleted_at', l.deleted_at
        ) ORDER BY l.level, l.sort_order, l.name)
      FROM public.warehouse_locations l
      WHERE l.organization_id = p_org_id AND l.branch_id = p_branch_id AND l.deleted_at IS NULL
    ), '[]'::jsonb),

    -- Stock lines with their names (the shape of the PostgREST embed).
    'balances', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', b.id, 'location_id', b.location_id, 'variant_id', b.variant_id,
          'on_hand_quantity', b.on_hand_quantity, 'available_quantity', b.available_quantity,
          'reserved_quantity', b.reserved_quantity, 'allocated_quantity', b.allocated_quantity,
          'blocked', b.blocked,
          'inventory_variants', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object(
            'sku', v.sku, 'product_id', v.product_id,
            'inventory_products', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object(
              'name', p.name,
              'inventory_units', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('code', u.code) END
            ) END
          ) END,
          'inventory_movement_headers', CASE WHEN h.id IS NULL THEN NULL ELSE jsonb_build_object(
            'document_number', h.document_number, 'draft_number', h.draft_number
          ) END
        ) ORDER BY b.id)
      FROM public.inventory_balances b
      LEFT JOIN public.inventory_variants v
        ON v.id = b.variant_id AND v.organization_id = b.organization_id
      LEFT JOIN public.inventory_products p
        ON p.id = v.product_id AND p.organization_id = v.organization_id
      LEFT JOIN public.inventory_units u
        ON u.id = p.base_unit_id AND u.organization_id = p.organization_id
      LEFT JOIN public.inventory_movement_headers h ON h.id = b.last_movement_id
      WHERE b.organization_id = p_org_id AND b.branch_id = p_branch_id AND b.on_hand_quantity > 0
    ), '[]'::jsonb),

    -- Containers with their lines, newest first, at most 500.
    'containers', COALESCE((
      SELECT jsonb_agg(c.doc ORDER BY c.updated_at DESC)
      FROM (
        SELECT ct.updated_at, jsonb_build_object(
            'id', ct.id, 'code', ct.code, 'type', ct.type, 'status', ct.status,
            'current_location_id', ct.current_location_id,
            'reference_type', ct.reference_type, 'reference_id', ct.reference_id,
            'created_at', ct.created_at, 'updated_at', ct.updated_at,
            'lines', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                  'id', cl.id, 'container_id', cl.container_id, 'variant_id', cl.variant_id,
                  'unit_id', cl.unit_id, 'quantity', cl.quantity, 'deleted_at', cl.deleted_at,
                  'variant', CASE WHEN cv.id IS NULL THEN NULL ELSE jsonb_build_object(
                    'sku', cv.sku,
                    'product', CASE WHEN cp.id IS NULL THEN NULL ELSE jsonb_build_object('name', cp.name) END
                  ) END,
                  'unit', CASE WHEN cu.id IS NULL THEN NULL ELSE jsonb_build_object('code', cu.code) END
                ))
              FROM public.inventory_container_lines cl
              LEFT JOIN public.inventory_variants cv
                ON cv.id = cl.variant_id AND cv.organization_id = cl.organization_id
              LEFT JOIN public.inventory_products cp
                ON cp.id = cv.product_id AND cp.organization_id = cv.organization_id
              LEFT JOIN public.inventory_units cu
                ON cu.id = cl.unit_id AND cu.organization_id = cl.organization_id
              WHERE cl.container_id = ct.id
                AND cl.organization_id = ct.organization_id
                AND cl.branch_id = ct.branch_id
            ), '[]'::jsonb)
          ) AS doc
        FROM public.inventory_containers ct
        WHERE ct.organization_id = p_org_id AND ct.branch_id = p_branch_id AND ct.deleted_at IS NULL
        ORDER BY ct.updated_at DESC
        LIMIT 500
      ) c
    ), '[]'::jsonb),

    -- Fixed places: active product and group rules of the branch, with names.
    'fixed', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'destination_location_id', r.destination_location_id,
          'product_id', r.product_id, 'group_id', r.group_id, 'priority', r.priority,
          'inventory_products', CASE WHEN rp.id IS NULL THEN NULL ELSE jsonb_build_object('name', rp.name) END,
          'inventory_product_groups', CASE WHEN rg.id IS NULL THEN NULL ELSE jsonb_build_object('name', rg.name) END
        ) ORDER BY r.priority)
      FROM public.inventory_putaway_rules r
      LEFT JOIN public.inventory_products rp
        ON rp.id = r.product_id AND rp.organization_id = r.organization_id
      LEFT JOIN public.inventory_product_groups rg ON rg.id = r.group_id
      WHERE r.organization_id = p_org_id AND r.branch_id = p_branch_id
        AND r.is_active AND r.deleted_at IS NULL
        AND (r.product_id IS NOT NULL OR r.group_id IS NOT NULL)
    ), '[]'::jsonb),

    -- The active QR code of each location (needs qr.read, else empty).
    'qr', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', a.id, 'qr_code_id', a.qr_code_id, 'target_id', a.target_id,
          'qr_codes', CASE WHEN q.id IS NULL THEN NULL ELSE jsonb_build_object(
            'token', q.token, 'label', q.label, 'status', q.status
          ) END
        ))
      FROM public.qr_assignments a
      LEFT JOIN public.qr_codes q ON q.id = a.qr_code_id
      WHERE a.organization_id = p_org_id
        AND (a.branch_id = p_branch_id OR a.branch_id IS NULL)
        AND a.target_type = 'warehouse.location'
        AND a.revoked_at IS NULL
    ), '[]'::jsonb),

    -- Location kinds (their look).
    'kinds', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', k.id, 'organization_id', k.organization_id, 'name', k.name,
          'icon_name', k.icon_name, 'color', k.color, 'code_prefix', k.code_prefix,
          'sort_order', k.sort_order, 'is_hidden', k.is_hidden, 'seed_key', k.seed_key
        ) ORDER BY k.sort_order, k.name)
      FROM public.warehouse_location_kinds k
      WHERE k.organization_id = p_org_id
    ), '[]'::jsonb),

    -- Product groups to assign to fixed locations.
    'groups', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'parent_id', g.parent_id)
        ORDER BY g.sort_order, g.name)
      FROM public.inventory_product_groups g
      WHERE g.organization_id = p_org_id AND g.deleted_at IS NULL
    ), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.warehouse_locations_view(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.warehouse_locations_view(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.warehouse_locations_view(uuid, uuid) IS
  'Locations page in one query: locations, stock lines, containers, fixed places, QR codes, kinds and product groups of a branch. SECURITY INVOKER: every part is read under the caller''s RLS.';

-- ---------------------------------------------------------------------------
-- 3. Duplicate indexes (an identical index stays for each)
-- ---------------------------------------------------------------------------

-- = warehouse_locations_stockable_idx (organization_id, branch_id, can_store_inventory) WHERE deleted_at IS NULL
DROP INDEX IF EXISTS public.wl_can_store_inventory_active_idx;
-- = inventory_balances_last_movement_id_idx (last_movement_id)
DROP INDEX IF EXISTS public.inventory_balances_last_movement_idx;
