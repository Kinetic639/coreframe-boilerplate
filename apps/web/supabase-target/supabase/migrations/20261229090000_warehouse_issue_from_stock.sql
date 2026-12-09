-- ============================================================================
-- Issue only what the magazyn holds (docs/WAREHOUSE_UNITS_PLAN.md, "Wydanie z
-- jednego magazynu", 2026-12-09)
-- ============================================================================
-- Until now the stock of a magazyn (inventory_warehouse_stock) was guarded
-- only for an MM to another magazyn and for MMJ-. A WU, a KPZ, a storno or a
-- count shortage could take a magazyn below zero, because the branch as a
-- whole still had the part. Decision of the product owner: one issue comes
-- from one magazyn; a part that is not in that magazyn is first moved there
-- (MM within the jednostka, MMJ from another one).
--
-- 1. inventory_warehouse_stock_apply: every entry that takes stock out of a
--    magazyn is refused when the magazyn would go below zero. Only moving a
--    part between shelves of the same magazyn (MM 801 without a target
--    magazyn, its storno, putaway) is not checked: it does not change what
--    the magazyn holds.
-- 2. In a branch with magazyny, an issue that names no magazyn may take only
--    the stock that is not booked to any magazyn ("Bez magazynu"). Returns to
--    the supplier and scrapping from blocked stock (122, 551) and count
--    shortages (402) are not checked yet: they have no magazyn to choose.
-- 3. A KPZ (102) books back from the magazyn of the PZ it corrects (the line
--    carries it, so the KPZ is numbered KPZ(magazyn)/nr/rr/jednostka).
-- 4. inventory_product_page_by_stock_v3: the products list sums the stock of
--    the chosen magazyny (filter "Jednostka" / "Magazyn") instead of the branch.
--
-- Apply by hand in the SQL editor (the MCP is not used for migrations here).
-- Test: supabase/tests/151_warehouse_issue_from_stock_test.sql
-- ============================================================================

-- 1 + 2. Stock per magazyn: never below zero ----------------------------------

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
       AND v_header.movement_type_code NOT IN ('122', '551', '402')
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

-- 3. A KPZ carries the magazyn of the PZ it corrects ------------------------------

-- Matched with regular expressions on any whitespace, so the patch applies the
-- same whether this file is pasted with LF or CRLF line endings (SQL editor).
DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef(
    'public.inventory_post_receipt_correction(uuid,uuid,uuid,uuid,jsonb,text)'::regprocedure);
  IF position($q$'warehouse_id', v_ml.warehouse_id$q$ IN v_def) = 0 THEN
    v_new := regexp_replace(v_def,
      $r$(destination_location_id)(\s+INTO\s+v_ml\M)$r$,
      $r$\1, warehouse_id\2$r$);
    v_new := regexp_replace(v_new,
      $r$('source_location_id',\s*v_ml\.destination_location_id,)(\s+)('note',\s*NULL\)\);)$r$,
      $r$\1\2'warehouse_id', v_ml.warehouse_id,\2\3$r$);
    IF position($q$destination_location_id, warehouse_id$q$ IN v_new) = 0
       OR position($q$'warehouse_id', v_ml.warehouse_id$q$ IN v_new) = 0 THEN
      RAISE EXCEPTION 'inventory_post_receipt_correction patch did not apply cleanly';
    END IF;
    EXECUTE v_new;
  END IF;
END
$do$;

-- 4. Products list: quantities of the chosen magazyny ------------------------------
-- As v2 (20261112120000), with p_warehouse_ids: when given, a product's
-- on hand is what those magazyny hold, reserved is what is reserved there
-- (open reservation lines of those magazyny), available is the difference
-- and blocked is not known per magazyn (0). Products with nothing in those
-- magazyny are left out. SECURITY INVOKER: read under the caller's RLS.

CREATE OR REPLACE FUNCTION public.inventory_product_page_by_stock_v3(
  p_org_id uuid,
  p_branch_id uuid,
  p_sort_field text,
  p_ascending boolean,
  p_search text,
  p_name text,
  p_statuses text[],
  p_types text[],
  p_only_ids uuid[],
  p_stock text,
  p_ranges jsonb,
  p_updated_from timestamptz,
  p_updated_to timestamptz,
  p_limit integer,
  p_offset integer,
  p_warehouse_ids uuid[]
)
RETURNS TABLE (product_id uuid, total_count bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH base AS (
    SELECT p.id, p.updated_at,
      CASE p_sort_field
        WHEN 'name' THEN p.name
        WHEN 'status' THEN p.status::text
        WHEN 'product_type' THEN p.product_type::text
        ELSE NULL
      END AS sort_text
    FROM inventory_products p
    WHERE p.organization_id = p_org_id
      AND p.deleted_at IS NULL
      AND (p_statuses IS NULL OR p.status::text = ANY (p_statuses))
      AND (p_types IS NULL OR p.product_type::text = ANY (p_types))
      AND (p_only_ids IS NULL OR p.id = ANY (p_only_ids))
      AND (p_name IS NULL OR p.name ILIKE p_name)
      AND (p_updated_from IS NULL OR p.updated_at >= p_updated_from)
      AND (p_updated_to IS NULL OR p.updated_at < p_updated_to)
      AND (
        p_search IS NULL
        OR p.name ILIKE p_search
        OR EXISTS (
          SELECT 1 FROM inventory_variants v
          WHERE v.product_id = p.id
            AND v.organization_id = p_org_id
            AND v.deleted_at IS NULL
            AND (v.sku ILIKE p_search OR v.barcode ILIKE p_search)
        )
      )
  ),
  branch_totals AS (
    SELECT
      b.id,
      COALESCE(SUM(bal.on_hand_quantity), 0) AS on_hand,
      COALESCE(SUM(bal.available_quantity), 0) AS available,
      COALESCE(SUM(bal.reserved_quantity + bal.allocated_quantity), 0) AS reserved,
      COALESCE(SUM(bal.blocked), 0) AS blocked
    FROM base b
    LEFT JOIN inventory_variants v
      ON v.product_id = b.id AND v.organization_id = p_org_id AND v.deleted_at IS NULL
    LEFT JOIN inventory_balances bal
      ON bal.variant_id = v.id
     AND bal.organization_id = p_org_id
     AND (p_branch_id IS NULL OR bal.branch_id = p_branch_id)
    WHERE p_warehouse_ids IS NULL
    GROUP BY b.id
  ),
  wh_stock AS (
    SELECT v.product_id AS id, SUM(s.quantity) AS on_hand
    FROM inventory_warehouse_stock s
    JOIN inventory_variants v ON v.id = s.variant_id AND v.organization_id = p_org_id
    WHERE p_warehouse_ids IS NOT NULL
      AND s.organization_id = p_org_id
      AND s.warehouse_id = ANY (p_warehouse_ids)
      AND v.product_id IN (SELECT id FROM base)
    GROUP BY v.product_id
  ),
  wh_reserved AS (
    SELECT v.product_id AS id,
      SUM(rl.reserved_quantity - rl.released_quantity - rl.fulfilled_quantity) AS reserved
    FROM inventory_reservation_lines rl
    JOIN inventory_reservations r ON r.id = rl.reservation_id
    JOIN inventory_variants v ON v.id = rl.variant_id AND v.organization_id = p_org_id
    WHERE p_warehouse_ids IS NOT NULL
      AND rl.organization_id = p_org_id
      AND rl.warehouse_id = ANY (p_warehouse_ids)
      AND r.status <> 'cancelled' AND r.deleted_at IS NULL
      AND rl.reserved_quantity - rl.released_quantity - rl.fulfilled_quantity > 0
      AND v.product_id IN (SELECT id FROM base)
    GROUP BY v.product_id
  ),
  wh_totals AS (
    SELECT
      b.id,
      COALESCE(s.on_hand, 0) AS on_hand,
      COALESCE(s.on_hand, 0) - COALESCE(r.reserved, 0) AS available,
      COALESCE(r.reserved, 0) AS reserved,
      0::numeric AS blocked
    FROM base b
    LEFT JOIN wh_stock s ON s.id = b.id
    LEFT JOIN wh_reserved r ON r.id = b.id
    WHERE p_warehouse_ids IS NOT NULL
      AND (COALESCE(s.on_hand, 0) <> 0 OR COALESCE(r.reserved, 0) <> 0)
  ),
  totals AS (
    SELECT b.id, b.updated_at, b.sort_text, t.on_hand, t.available, t.reserved, t.blocked
    FROM base b
    JOIN (SELECT * FROM branch_totals UNION ALL SELECT * FROM wh_totals) t ON t.id = b.id
  ),
  filtered AS (
    SELECT t.*,
      CASE p_sort_field
        WHEN 'on_hand_quantity' THEN t.on_hand
        WHEN 'available_quantity' THEN t.available
        WHEN 'reserved_total_quantity' THEN t.reserved
        WHEN 'blocked_quantity' THEN t.blocked
        ELSE NULL
      END AS sort_value
    FROM totals t
    WHERE (
        p_stock IS NULL
        OR ('available' = ANY (string_to_array(p_stock, ',')) AND t.available > 0)
        OR ('unavailable' = ANY (string_to_array(p_stock, ',')) AND t.available <= 0)
        OR ('reserved' = ANY (string_to_array(p_stock, ',')) AND t.reserved > 0)
        OR ('blocked' = ANY (string_to_array(p_stock, ',')) AND t.blocked > 0)
      )
      AND (p_ranges #>> '{on_hand,min}' IS NULL OR t.on_hand >= (p_ranges #>> '{on_hand,min}')::numeric)
      AND (p_ranges #>> '{on_hand,max}' IS NULL OR t.on_hand <= (p_ranges #>> '{on_hand,max}')::numeric)
      AND (p_ranges #>> '{available,min}' IS NULL OR t.available >= (p_ranges #>> '{available,min}')::numeric)
      AND (p_ranges #>> '{available,max}' IS NULL OR t.available <= (p_ranges #>> '{available,max}')::numeric)
      AND (p_ranges #>> '{reserved,min}' IS NULL OR t.reserved >= (p_ranges #>> '{reserved,min}')::numeric)
      AND (p_ranges #>> '{reserved,max}' IS NULL OR t.reserved <= (p_ranges #>> '{reserved,max}')::numeric)
      AND (p_ranges #>> '{blocked,min}' IS NULL OR t.blocked >= (p_ranges #>> '{blocked,min}')::numeric)
      AND (p_ranges #>> '{blocked,max}' IS NULL OR t.blocked <= (p_ranges #>> '{blocked,max}')::numeric)
  )
  SELECT f.id, count(*) OVER ()
  FROM filtered f
  ORDER BY
    CASE WHEN p_ascending THEN f.sort_value END ASC NULLS LAST,
    CASE WHEN NOT p_ascending THEN f.sort_value END DESC NULLS LAST,
    CASE WHEN p_ascending THEN f.sort_text END ASC,
    CASE WHEN NOT p_ascending THEN f.sort_text END DESC,
    CASE WHEN p_ascending THEN f.updated_at END ASC,
    CASE WHEN NOT p_ascending THEN f.updated_at END DESC,
    f.id
  LIMIT GREATEST(1, LEAST(p_limit, 500))
  OFFSET GREATEST(0, p_offset);
$$;

REVOKE ALL ON FUNCTION public.inventory_product_page_by_stock_v3(
  uuid, uuid, text, boolean, text, text, text[], text[], uuid[], text, jsonb, timestamptz,
  timestamptz, integer, integer, uuid[]
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_product_page_by_stock_v3(
  uuid, uuid, text, boolean, text, text, text[], text[], uuid[], text, jsonb, timestamptz,
  timestamptz, integer, integer, uuid[]
) TO authenticated;
