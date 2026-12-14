-- =============================================================================
-- Inwentaryzacja: zdjęcie i id produktu w pozycjach liczenia (2026-12-14)
--
-- inventory_count_lines_json zwraca dodatkowo 'productId' i 'imageUrl'
-- (główne zdjęcie wariantu, a gdy go brak, produktu), żeby ekran liczenia
-- pokazywał zdjęcie i link „Edytuj towar” bez dodatkowych zapytań.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.inventory_count_lines_json(
  p_count_session_id uuid,
  p_line_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    jsonb_agg(
      to_jsonb(l) || jsonb_build_object(
        'productId', v.product_id,
        'imageUrl', img.public_url,
        'sku', coalesce(v.sku, '—'),
        'productName', coalesce(p.name, v.name, '—'),
        'unitCode', coalesce(u.code, ''),
        'locationCode', coalesce(w.code, w.name, '—'),
        'locationName', coalesce(w.name, '—'),
        'movedAfterCount', coalesce(l.counted_at IS NOT NULL AND b.last_movement_at > l.counted_at, false)
      )
      ORDER BY l.sequence_no NULLS LAST, l.id
    ),
    '[]'::jsonb
  )
  FROM public.inventory_count_lines l
  LEFT JOIN public.inventory_variants v
    ON v.id = l.variant_id AND v.organization_id = l.organization_id
  LEFT JOIN public.inventory_products p
    ON p.id = v.product_id AND p.organization_id = l.organization_id
  LEFT JOIN public.inventory_units u
    ON u.id = l.unit_id
  LEFT JOIN LATERAL (
    -- The variant's own main photo, else the product's.
    SELECT i.public_url
    FROM public.inventory_item_images i
    WHERE i.organization_id = l.organization_id
      AND i.product_id = v.product_id
      AND i.deleted_at IS NULL
      AND (i.variant_id = l.variant_id OR i.variant_id IS NULL)
    ORDER BY (i.variant_id IS NULL), i.is_primary DESC, i.sort_order, i.created_at
    LIMIT 1
  ) img ON true
  LEFT JOIN public.warehouse_locations w
    ON w.id = l.location_id AND w.organization_id = l.organization_id
  LEFT JOIN public.inventory_balances b
    ON b.organization_id = l.organization_id AND b.branch_id = l.branch_id
   AND b.location_id = l.location_id AND b.variant_id = l.variant_id
   AND b.lot_id IS NOT DISTINCT FROM l.lot_id AND b.serial_id IS NOT DISTINCT FROM l.serial_id
  WHERE l.count_session_id = p_count_session_id
    AND (p_line_ids IS NULL OR l.id = ANY (p_line_ids));
$function$;

REVOKE ALL ON FUNCTION public.inventory_count_lines_json(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_count_lines_json(uuid, uuid[]) TO authenticated, service_role;
