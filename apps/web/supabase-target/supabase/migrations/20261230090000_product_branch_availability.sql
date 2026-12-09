-- Dostępność towaru na wszystkich oddziałach organizacji (karta towaru, zakładka Dostępność).
--
-- Like AutoStacja's "dostępność" tab: anyone who may read stock in at least one branch
-- of the organization sees, for one product, how much every branch holds, has free and
-- has reserved, per magazyn. Only numbers: no reservations, documents or locations of
-- the other branches. Branch-scoped RLS on inventory_balances would hide them, so this
-- is SECURITY DEFINER with its own permission check.
--
-- One row per (branch, variant, magazyn). warehouse_id NULL is the branch total for the
-- variant (from inventory_balances); the rest are the magazyn rows (from
-- inventory_warehouse_stock and open reservation lines booked to that magazyn).

CREATE OR REPLACE FUNCTION public.inventory_product_branch_availability(
  p_org_id uuid,
  p_product_id uuid
)
RETURNS TABLE (
  branch_id uuid,
  branch_name text,
  variant_id uuid,
  warehouse_id uuid,
  warehouse_code text,
  warehouse_name text,
  unit_code text,
  on_hand numeric,
  reserved numeric,
  blocked numeric,
  available numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    p_org_id IN (SELECT public.planning_my_permission_org_ids('warehouse.inventory.read'))
    OR EXISTS (
      SELECT 1
      FROM public.planning_my_permission_branch_keys('warehouse.inventory.read') k
      WHERE k LIKE p_org_id::text || ':%'
    )
  ) THEN
    RAISE EXCEPTION 'No access to stock of this organization' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH variants AS (
    SELECT v.id
    FROM public.inventory_variants v
    WHERE v.organization_id = p_org_id
      AND v.product_id = p_product_id
      AND v.deleted_at IS NULL
  ),
  branch_rows AS (
    SELECT bal.branch_id, bal.variant_id,
      SUM(bal.on_hand_quantity) AS on_hand,
      SUM(bal.reserved_quantity + bal.allocated_quantity) AS reserved,
      SUM(COALESCE(bal.blocked, 0)) AS blocked,
      SUM(bal.available_quantity) AS available
    FROM public.inventory_balances bal
    WHERE bal.organization_id = p_org_id
      AND bal.variant_id IN (SELECT id FROM variants)
    GROUP BY bal.branch_id, bal.variant_id
  ),
  wh_stock AS (
    SELECT s.branch_id, s.variant_id, s.warehouse_id, SUM(s.quantity) AS on_hand
    FROM public.inventory_warehouse_stock s
    WHERE s.organization_id = p_org_id
      AND s.variant_id IN (SELECT id FROM variants)
    GROUP BY s.branch_id, s.variant_id, s.warehouse_id
  ),
  wh_reserved AS (
    SELECT rl.branch_id, rl.variant_id, rl.warehouse_id,
      SUM(rl.reserved_quantity - rl.released_quantity - rl.fulfilled_quantity) AS reserved
    FROM public.inventory_reservation_lines rl
    JOIN public.inventory_reservations r ON r.id = rl.reservation_id
    WHERE rl.organization_id = p_org_id
      AND rl.variant_id IN (SELECT id FROM variants)
      AND rl.warehouse_id IS NOT NULL
      AND r.status <> 'cancelled'
      AND r.deleted_at IS NULL
      AND rl.reserved_quantity - rl.released_quantity - rl.fulfilled_quantity > 0
    GROUP BY rl.branch_id, rl.variant_id, rl.warehouse_id
  ),
  wh_rows AS (
    SELECT COALESCE(s.branch_id, r.branch_id) AS branch_id,
      COALESCE(s.variant_id, r.variant_id) AS variant_id,
      COALESCE(s.warehouse_id, r.warehouse_id) AS warehouse_id,
      COALESCE(s.on_hand, 0) AS on_hand,
      COALESCE(r.reserved, 0) AS reserved
    FROM wh_stock s
    FULL JOIN wh_reserved r
      ON r.branch_id = s.branch_id
     AND r.variant_id = s.variant_id
     AND r.warehouse_id = s.warehouse_id
  )
  SELECT br.id, br.name, b.variant_id, NULL::uuid, NULL::text, NULL::text, NULL::text,
    b.on_hand, b.reserved, b.blocked, b.available
  FROM branch_rows b
  JOIN public.branches br ON br.id = b.branch_id AND br.deleted_at IS NULL
  WHERE b.on_hand <> 0 OR b.reserved <> 0 OR b.blocked <> 0
  UNION ALL
  SELECT br.id, br.name, w.variant_id, uw.id, uw.code, uw.name, bw.code,
    w.on_hand, w.reserved, 0::numeric, w.on_hand - w.reserved
  FROM wh_rows w
  JOIN public.branches br ON br.id = w.branch_id AND br.deleted_at IS NULL
  JOIN public.unit_warehouses uw ON uw.id = w.warehouse_id
  LEFT JOIN public.branch_warehouses bw ON bw.id = uw.unit_id
  WHERE w.on_hand <> 0 OR w.reserved <> 0;
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_product_branch_availability(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_product_branch_availability(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.inventory_product_branch_availability(uuid, uuid) IS
  'Stock, reserved and free quantity of one product on every branch of the organization, per magazyn. For anyone who may read stock in any branch of it.';
