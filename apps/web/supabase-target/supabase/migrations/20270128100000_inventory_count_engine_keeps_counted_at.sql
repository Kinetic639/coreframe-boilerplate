-- Silnik inwentaryzacji (GUC ambra.inventory_count_engine = 'on') może ustawić
-- counted_at / counted_by na pozycji. Poza silnikiem nadal zostają stare wartości.
-- Poprawka do 20270128090000_inventory_count_integrity.sql.

CREATE OR REPLACE FUNCTION public.inventory_count_lines_book_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_engine boolean := public.inventory_count_engine_active();
  v_counted_changed boolean;
  v_book numeric;
  v_base_unit uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_engine THEN
      IF NEW.source IS DISTINCT FROM 'unexpected_found'
         OR NEW.counted_quantity IS NULL
         OR NEW.status IS DISTINCT FROM 'counted' THEN
        RAISE EXCEPTION 'Only items found outside the count list can be added to a count session directly'
          USING ERRCODE = '42501';
      END IF;

      SELECT p.base_unit_id INTO v_base_unit
      FROM public.inventory_variants v
      JOIN public.inventory_products p ON p.id = v.product_id
      WHERE v.id = NEW.variant_id AND v.organization_id = NEW.organization_id;
      IF v_base_unit IS NULL THEN
        RAISE EXCEPTION 'Variant not found in this organization' USING ERRCODE = '23514';
      END IF;
      NEW.unit_id := v_base_unit;
      NEW.snapshot_quantity := 0;
    ELSE
      NEW.snapshot_quantity := coalesce(NEW.snapshot_quantity, NEW.expected_quantity);
    END IF;
    v_counted_changed := NEW.counted_quantity IS NOT NULL;
  ELSE
    IF NOT v_engine AND (
         NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
      OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
      OR NEW.location_id IS DISTINCT FROM OLD.location_id
      OR NEW.lot_id IS DISTINCT FROM OLD.lot_id
      OR NEW.serial_id IS DISTINCT FROM OLD.serial_id
      OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
      OR NEW.source IS DISTINCT FROM OLD.source
      OR NEW.sequence_no IS DISTINCT FROM OLD.sequence_no
      OR NEW.snapshot_quantity IS DISTINCT FROM OLD.snapshot_quantity
      OR NEW.expected_quantity IS DISTINCT FROM OLD.expected_quantity
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
    ) THEN
      RAISE EXCEPTION 'Only the counted quantity, status, reason and note of a count line can be changed'
        USING ERRCODE = '42501';
    END IF;
    v_counted_changed := NEW.counted_quantity IS NOT NULL
      AND NEW.counted_quantity IS DISTINCT FROM OLD.counted_quantity;
    NEW.updated_at := now();
  END IF;

  IF NEW.counted_quantity IS NOT NULL AND NEW.counted_quantity < 0 THEN
    RAISE EXCEPTION 'Counted quantity cannot be negative' USING ERRCODE = '23514';
  END IF;

  IF v_counted_changed THEN
    -- Stan księgowy tego salda teraz, w chwili liczenia.
    SELECT b.on_hand_quantity INTO v_book
    FROM public.inventory_balances b
    WHERE b.organization_id = NEW.organization_id
      AND b.branch_id = NEW.branch_id
      AND b.location_id = NEW.location_id
      AND b.variant_id = NEW.variant_id
      AND b.lot_id IS NOT DISTINCT FROM NEW.lot_id
      AND b.serial_id IS NOT DISTINCT FROM NEW.serial_id;
    NEW.expected_quantity := coalesce(v_book, 0);
    NEW.counted_by := coalesce(auth.uid(), NEW.counted_by);
    NEW.counted_at := now();
  ELSIF TG_OP = 'UPDATE' AND NOT v_engine THEN
    NEW.counted_by := OLD.counted_by;
    NEW.counted_at := OLD.counted_at;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_count_lines_book_snapshot() FROM PUBLIC, anon, authenticated;
