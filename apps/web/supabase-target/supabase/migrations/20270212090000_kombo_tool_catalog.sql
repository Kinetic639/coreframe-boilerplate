-- Kombo in the Tools catalog (Narzędzia → Kombo). The UI is registered in
-- src/lib/tools/registry.tsx under the same slug. Access to the data is
-- governed by the kombo.* permissions (migration 20270211090000).
INSERT INTO public.tools_catalog (slug, name, description, category, icon_key, is_active, sort_order)
VALUES (
  'kombo',
  'Kombo',
  'Gdzie w oddziałach grupy zalegają części: wgrywanie stanu grupy, reguła odrzucenia AutoStacji (270 dni, 300 zł) i prośby o przesunięcie.',
  'data',
  'search',
  true,
  90
)
ON CONFLICT (slug) DO NOTHING;

-- Lots and value per warehouse in the current import (dictionary screen).
CREATE OR REPLACE FUNCTION public.group_stock_warehouse_totals(p_organization_id uuid)
RETURNS TABLE (warehouse_id uuid, lots bigint, value numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT public.has_permission_anywhere(p_organization_id, 'kombo.read') THEN
    RAISE EXCEPTION 'Missing kombo.read permission' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT l.warehouse_id, count(*), coalesce(sum(l.value), 0)
  FROM public.group_stock_lots l
  WHERE l.organization_id = p_organization_id
  GROUP BY l.warehouse_id;
END;
$$;

REVOKE ALL ON FUNCTION public.group_stock_warehouse_totals(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_stock_warehouse_totals(uuid) TO authenticated;
