-- Locations: block inbound and/or outbound stock instead of deleting.
--
-- A location can be blocked for inbound stock (nothing is put in), for outbound
-- stock (nothing is taken out), or both, for example during a stocktake, a
-- damaged rack or a quality hold. The two flags already exist and are true on
-- every location today:
--   can_receive = false  -> inbound blocked
--   can_pick    = false  -> outbound blocked
-- New columns record why and who.
--
-- The block is enforced where stock really changes: the one engine function
-- that changes on_hand (inventory_finalize_posting_internal) stamps the
-- balance with last_movement_id, so a trigger on inventory_balances sees every
-- posting, whatever path created the document (PZ, matcher import, putaway,
-- MM, RW for repair orders, transfers between branches).
--
-- Always allowed on a blocked location:
--   401 / 402 count adjustments  (a stocktake must be able to fix the numbers)
--   900 system reversal          (undoing a wrong document must always work)
--
-- A refusal raises a sentence people can read (it reaches every posting screen
-- and the matcher import as is), with a stable code in DETAIL:
--   LOCATION_INBOUND_BLOCKED / LOCATION_OUTBOUND_BLOCKED

ALTER TABLE public.warehouse_locations
  ADD COLUMN IF NOT EXISTS block_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at   timestamptz,
  ADD COLUMN IF NOT EXISTS blocked_by   uuid REFERENCES auth.users (id) ON DELETE SET NULL;

ALTER TABLE public.warehouse_locations
  DROP CONSTRAINT IF EXISTS wl_block_reason_length;
ALTER TABLE public.warehouse_locations
  ADD CONSTRAINT wl_block_reason_length CHECK (block_reason IS NULL OR char_length(block_reason) <= 200);

-- Keep blocked_at / blocked_by / block_reason consistent with the flags.
CREATE OR REPLACE FUNCTION public.warehouse_location_block_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_was_blocked boolean;
  v_is_blocked  boolean;
BEGIN
  v_is_blocked := NOT COALESCE(NEW.can_receive, true) OR NOT COALESCE(NEW.can_pick, true);

  IF TG_OP = 'INSERT' THEN
    v_was_blocked := false;
  ELSE
    v_was_blocked := NOT COALESCE(OLD.can_receive, true) OR NOT COALESCE(OLD.can_pick, true);
  END IF;

  IF v_is_blocked AND NOT v_was_blocked THEN
    NEW.blocked_at := now();
    NEW.blocked_by := auth.uid();
  ELSIF NOT v_is_blocked THEN
    NEW.blocked_at   := NULL;
    NEW.blocked_by   := NULL;
    NEW.block_reason := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS warehouse_locations_block_stamp ON public.warehouse_locations;
CREATE TRIGGER warehouse_locations_block_stamp
  BEFORE INSERT OR UPDATE OF can_receive, can_pick, block_reason ON public.warehouse_locations
  FOR EACH ROW EXECUTE FUNCTION public.warehouse_location_block_stamp();

-- Enforce the block on every on_hand change.
CREATE OR REPLACE FUNCTION public.inventory_balance_location_block_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_location record;
  v_type_code text;
BEGIN
  IF NEW.on_hand_quantity IS NOT DISTINCT FROM OLD.on_hand_quantity THEN
    RETURN NEW;
  END IF;

  SELECT wl.name, wl.code, wl.can_receive, wl.can_pick, wl.block_reason
    INTO v_location
    FROM public.warehouse_locations wl
   WHERE wl.id = NEW.location_id;

  IF NOT FOUND
     OR (COALESCE(v_location.can_receive, true) AND COALESCE(v_location.can_pick, true)) THEN
    RETURN NEW;
  END IF;

  SELECT h.movement_type_code
    INTO v_type_code
    FROM public.inventory_movement_headers h
   WHERE h.id = NEW.last_movement_id;

  IF v_type_code IN ('401', '402', '900') THEN
    RETURN NEW;
  END IF;

  IF NEW.on_hand_quantity > OLD.on_hand_quantity AND NOT COALESCE(v_location.can_receive, true) THEN
    RAISE EXCEPTION 'Lokalizacja % ma zablokowane przyjęcia%',
      COALESCE(v_location.code, v_location.name),
      COALESCE(' (' || v_location.block_reason || ')', '')
      USING ERRCODE = 'P0001', DETAIL = 'LOCATION_INBOUND_BLOCKED';
  END IF;

  IF NEW.on_hand_quantity < OLD.on_hand_quantity AND NOT COALESCE(v_location.can_pick, true) THEN
    RAISE EXCEPTION 'Lokalizacja % ma zablokowane wydania%',
      COALESCE(v_location.code, v_location.name),
      COALESCE(' (' || v_location.block_reason || ')', '')
      USING ERRCODE = 'P0001', DETAIL = 'LOCATION_OUTBOUND_BLOCKED';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_balance_location_block_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS inventory_balances_location_block ON public.inventory_balances;
CREATE TRIGGER inventory_balances_location_block
  BEFORE UPDATE OF on_hand_quantity ON public.inventory_balances
  FOR EACH ROW EXECUTE FUNCTION public.inventory_balance_location_block_guard();
