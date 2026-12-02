-- =============================================================================
-- Products: the list's extra data and the whole card in one query each, and
-- read rules checked once per query.
--
-- 1. inventory_products_enrich(org, product_ids, branch)
--    After the page of products, the list read 10 more PostgREST requests in
--    three waves (variants, units, images, tags; stock, reorder points, option
--    links, custom field values; option names and values). The function
--    returns those rows as one JSON document, in the shapes the app already
--    maps.
--
-- 2. inventory_product_card(org, product, branch)
--    The product card (full page, list panel, edit form) read about 16
--    requests in four waves: the product, the enrich rows above, images, unit
--    conversions, other codes, group and its parent. One call now.
--
--    Both are SECURITY INVOKER: every table is read under the caller's RLS,
--    exactly as the separate requests were. The app falls back to the separate
--    requests while the functions are missing.
--
-- 3. Set-based read rules (same approach as 20261211090000_warehouse_locations_view).
--    The read policies called has_permission / has_branch_permission for every
--    row; those are SECURITY DEFINER functions Postgres cannot inline, so each
--    row paid for a lookup in user_effective_permissions. Each rule now becomes
--    a set computed once per query (`x = ANY (ARRAY(SELECT f()))` runs as an
--    InitPlan) and compared per row:
--      has_permission(org, p)            -> org = ANY (planning_my_permission_org_ids(p))
--      has_branch_permission(org, br, p) -> org = ANY (planning_my_permission_org_ids(p))
--                                           OR org:branch = ANY (planning_my_permission_branch_keys(p))
--    Who sees what does not change. Only USING (which rows are visible) is
--    rewritten; WITH CHECK (what may be written) keeps its rule, except that
--    auth.uid() in three insert rules is read once per statement.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. List rows in one call
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_products_enrich(
  p_org_id uuid,
  p_product_ids uuid[],
  p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH v AS (
    SELECT id, product_id, sku, name, status, is_default, barcode, purchase_price,
           sales_price, price_currency, default_supplier_id
    FROM public.inventory_variants
    WHERE organization_id = p_org_id
      AND product_id = ANY (p_product_ids)
      AND deleted_at IS NULL
  ),
  links AS (
    SELECT l.variant_id, l.option_group_id, l.option_value_id
    FROM public.inventory_variant_option_values l
    WHERE l.organization_id = p_org_id
      AND l.variant_id IN (SELECT id FROM v)
  )
  SELECT jsonb_build_object(
    'variants', COALESCE((
      SELECT jsonb_agg(to_jsonb(v) ORDER BY v.is_default DESC, v.sku) FROM v
    ), '[]'::jsonb),
    'units', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', u.id, 'code', u.code, 'name', u.name))
      FROM public.inventory_units u
      WHERE u.organization_id = p_org_id
        AND u.id IN (
          SELECT p.base_unit_id FROM public.inventory_products p
          WHERE p.organization_id = p_org_id AND p.id = ANY (p_product_ids)
        )
    ), '[]'::jsonb),
    'images', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'product_id', i.product_id, 'variant_id', i.variant_id, 'public_url', i.public_url,
        'storage_path', i.storage_path, 'is_primary', i.is_primary, 'sort_order', i.sort_order
      ) ORDER BY i.is_primary DESC, i.sort_order ASC)
      FROM public.inventory_item_images i
      WHERE i.organization_id = p_org_id
        AND i.product_id = ANY (p_product_ids)
        AND i.deleted_at IS NULL
    ), '[]'::jsonb),
    'tags', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'product_id', pt.product_id,
        'inventory_tags', CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object('name', t.name) END
      ))
      FROM public.inventory_product_tags pt
      LEFT JOIN public.inventory_tags t ON t.id = pt.tag_id
      WHERE pt.organization_id = p_org_id
        AND pt.product_id = ANY (p_product_ids)
    ), '[]'::jsonb),
    'balances', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'variant_id', b.variant_id, 'on_hand_quantity', b.on_hand_quantity,
        'available_quantity', b.available_quantity, 'reserved_quantity', b.reserved_quantity,
        'allocated_quantity', b.allocated_quantity, 'blocked', b.blocked
      ))
      FROM public.inventory_balances b
      WHERE b.organization_id = p_org_id
        AND b.variant_id IN (SELECT id FROM v)
        AND (p_branch_id IS NULL OR b.branch_id = p_branch_id)
    ), '[]'::jsonb),
    'reorder', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('variant_id', r.variant_id, 'reorder_point', r.reorder_point))
      FROM public.inventory_reorder_rules r
      WHERE r.organization_id = p_org_id
        AND r.variant_id IN (SELECT id FROM v)
        AND r.is_active
        AND r.deleted_at IS NULL
    ), '[]'::jsonb),
    'option_links', COALESCE((SELECT jsonb_agg(to_jsonb(links)) FROM links), '[]'::jsonb),
    'custom_values', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'product_id', c.product_id, 'variant_id', c.variant_id, 'field_id', c.field_id,
        'value_text', c.value_text, 'value_number', c.value_number, 'value_date', c.value_date,
        'value_boolean', c.value_boolean, 'value_json', c.value_json
      ))
      FROM public.inventory_custom_field_values c
      WHERE c.organization_id = p_org_id
        AND (c.product_id = ANY (p_product_ids) OR c.variant_id IN (SELECT id FROM v))
    ), '[]'::jsonb),
    'option_groups', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'display_order', g.display_order))
      FROM public.inventory_option_groups g
      WHERE g.organization_id = p_org_id
        AND g.id IN (SELECT option_group_id FROM links)
    ), '[]'::jsonb),
    'option_values', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', ov.id, 'value', ov.value, 'display_order', ov.display_order))
      FROM public.inventory_option_values ov
      WHERE ov.organization_id = p_org_id
        AND ov.id IN (SELECT option_value_id FROM links)
    ), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.inventory_products_enrich(uuid, uuid[], uuid) IS
  'Products list: variants, units, images, tags, stock, reorder points, options and custom field values of the given products in one JSON document. SECURITY INVOKER: read under the caller''s RLS.';

REVOKE ALL ON FUNCTION public.inventory_products_enrich(uuid, uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_products_enrich(uuid, uuid[], uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. The product card in one call
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.inventory_product_card(
  p_org_id uuid,
  p_product_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH p AS (
    SELECT id, name, description, product_type, status, base_unit_id, default_variant_id,
           returnable, brand_name, manufacturer_name, length_value, width_value, height_value,
           dimension_unit, weight_value, weight_unit, sales_description, purchase_description,
           preferred_supplier_id, sales_account_code, purchase_account_code, tax_code,
           tax_rate_percent, updated_at, group_id
    FROM public.inventory_products
    WHERE organization_id = p_org_id
      AND id = p_product_id
      AND deleted_at IS NULL
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM p) THEN jsonb_build_object('product', NULL)
  ELSE jsonb_build_object(
    'product', (SELECT to_jsonb(p) FROM p),
    'enrich', public.inventory_products_enrich(p_org_id, ARRAY[p_product_id], p_branch_id),
    'images', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'product_id', i.product_id, 'variant_id', i.variant_id,
        'public_url', i.public_url, 'storage_path', i.storage_path, 'file_name', i.file_name,
        'content_type', i.content_type, 'file_size', i.file_size, 'sort_order', i.sort_order,
        'is_primary', i.is_primary
      ) ORDER BY i.is_primary DESC, i.sort_order ASC)
      FROM public.inventory_item_images i
      WHERE i.organization_id = p_org_id
        AND i.product_id = p_product_id
        AND i.deleted_at IS NULL
    ), '[]'::jsonb),
    'conversions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'product_id', c.product_id, 'from_unit_id', c.from_unit_id,
        'to_unit_id', c.to_unit_id, 'factor', c.factor, 'rounding_mode', c.rounding_mode,
        'from_unit_code', COALESCE(fu.code, ''), 'to_unit_code', COALESCE(tu.code, '')
      ) ORDER BY c.created_at ASC)
      FROM public.inventory_product_unit_conversions c
      LEFT JOIN public.inventory_units fu ON fu.id = c.from_unit_id
      LEFT JOIN public.inventory_units tu ON tu.id = c.to_unit_id
      WHERE c.organization_id = p_org_id
        AND c.product_id = p_product_id
        AND c.deleted_at IS NULL
    ), '[]'::jsonb),
    'codes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', vc.id, 'variant_id', vc.variant_id, 'code', vc.code, 'note', vc.note,
        'created_at', vc.created_at
      ) ORDER BY vc.created_at ASC)
      FROM public.inventory_variant_codes vc
      JOIN public.inventory_variants va ON va.id = vc.variant_id
      WHERE vc.organization_id = p_org_id
        AND va.product_id = p_product_id
        AND vc.deleted_at IS NULL
    ), '[]'::jsonb),
    'group_path', (
      SELECT CASE WHEN parent.name IS NULL THEN g.name ELSE parent.name || ' / ' || g.name END
      FROM p
      JOIN public.inventory_product_groups g
        ON g.id = p.group_id AND g.organization_id = p_org_id
      LEFT JOIN public.inventory_product_groups parent
        ON parent.id = g.parent_id AND parent.organization_id = p_org_id
    )
  ) END;
$$;

COMMENT ON FUNCTION public.inventory_product_card(uuid, uuid, uuid) IS
  'Product card: the product, its list rows, images, unit conversions, other codes and group path in one JSON document. SECURITY INVOKER: read under the caller''s RLS.';

REVOKE ALL ON FUNCTION public.inventory_product_card(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_product_card(uuid, uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Read rules, once per query
-- ---------------------------------------------------------------------------

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_products_select ON public.inventory_products
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_variants_select ON public.inventory_variants
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_item_images_select ON public.inventory_item_images
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_item_images_manage ON public.inventory_item_images
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_product_tags_select ON public.inventory_product_tags
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_product_tags_manage ON public.inventory_product_tags
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_tags_select ON public.inventory_tags
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_tags_manage ON public.inventory_tags
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_units_select ON public.inventory_units
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')
ALTER POLICY inventory_units_select_manage_all ON public.inventory_units
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: has_permission(.., products.read) OR has_permission(.., products.manage)
ALTER POLICY inventory_custom_field_values_select ON public.inventory_custom_field_values
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
    OR organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_custom_field_values_manage ON public.inventory_custom_field_values
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND (has_permission(.., products.read) OR has_permission(.., products.manage))
ALTER POLICY inventory_custom_fields_select ON public.inventory_custom_fields
  USING (
    deleted_at IS NULL AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
      OR organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
    )
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_custom_fields_manage ON public.inventory_custom_fields
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_option_groups_select ON public.inventory_option_groups
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_option_groups_manage ON public.inventory_option_groups
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_option_values_select ON public.inventory_option_values
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_option_values_manage ON public.inventory_option_values
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_variant_option_values_select ON public.inventory_variant_option_values
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_variant_option_values_manage ON public.inventory_variant_option_values
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND (has_permission(.., products.read) OR has_permission(.., products.manage))
ALTER POLICY inventory_product_unit_conversions_select ON public.inventory_product_unit_conversions
  USING (
    deleted_at IS NULL AND (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
      OR organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
    )
  );

-- was: has_permission(organization_id, 'warehouse.products.manage')  (FOR ALL)
ALTER POLICY inventory_product_unit_conversions_manage ON public.inventory_product_unit_conversions
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.manage')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_variant_codes_select ON public.inventory_variant_codes
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: deleted_at IS NULL AND has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_product_groups_select ON public.inventory_product_groups
  USING (
    deleted_at IS NULL AND organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_permission(organization_id, 'warehouse.products.read')
ALTER POLICY inventory_product_group_fields_select ON public.inventory_product_group_fields
  USING (
    organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.products.read')))
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.read')
ALTER POLICY inventory_reorder_rules_select ON public.inventory_reorder_rules
  USING (
    (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.read')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.read')))
    )
  );

-- was: has_branch_permission(organization_id, branch_id, 'warehouse.inventory.operate')  (FOR ALL)
ALTER POLICY inventory_reorder_rules_manage ON public.inventory_reorder_rules
  USING (
    (
      organization_id = ANY (ARRAY(SELECT public.planning_my_permission_org_ids('warehouse.inventory.operate')))
      OR (organization_id::text || ':' || branch_id::text)
        = ANY (ARRAY(SELECT public.planning_my_permission_branch_keys('warehouse.inventory.operate')))
    )
  );

-- auth.uid() once per statement instead of once per row (advisor: auth_rls_initplan).
ALTER POLICY inventory_variant_codes_insert ON public.inventory_variant_codes
  WITH CHECK (
    has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = (SELECT auth.uid())
  );

ALTER POLICY inventory_product_groups_insert ON public.inventory_product_groups
  WITH CHECK (
    has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = (SELECT auth.uid())
    AND deleted_at IS NULL
  );

ALTER POLICY inventory_product_group_fields_insert ON public.inventory_product_group_fields
  WITH CHECK (
    has_permission(organization_id, 'warehouse.products.manage')
    AND created_by = (SELECT auth.uid())
  );

NOTIFY pgrst, 'reload schema';
