-- ============================================================================
-- Remove only the stock and stock movements of one organization
-- ============================================================================
-- admin_purge_inventory_stock clears what the warehouse holds and how it got
-- there, so the organization can start counting stock from zero. The product
-- catalogue, warehouses and locations stay, and nothing outside the warehouse
-- is touched.
--
-- What goes (organization p_org only):
--   stock:      inventory_balances, inventory_warehouse_stock,
--               inventory_stock_ledger_entries, inventory_warehouse_ledger;
--   movements:  inventory_movement_headers and lines (with the audit log and
--               correction lines); by ON DELETE CASCADE also the
--               repair_order_line_movement_links and the reservation / block
--               history rows that point at a movement;
--   transfers:  inventory_branch_transfers (MM between branches; they hold a
--               RESTRICT link to their movements) with lines and discrepancies;
--   commitments on stock: inventory_reservations, inventory_allocations,
--               inventory_stock_blocks (with lines and history) and
--               inventory_containers (with lines; their QR assignments are
--               removed, the QR codes stay and become free);
--   internal_order_line_movement_links (which movement fulfilled a ZW line);
--   optionally the movement / reservation / allocation numbering goes back to 1.
--
-- What stays: tasks (also archived), notes, chats, Matcher sessions and
-- source documents, repair orders and their lines, internal orders (ZW) and
-- their lines, products, variants, warehouses, locations, stock counts,
-- Help Desk, CRM, the activity log.
--
-- Safety:
--   * p_confirm_org_name must equal the organization's name exactly;
--   * p_dry_run defaults to true: it only counts, nothing is deleted;
--   * before deleting it counts every row of the protected tables (in all
--     organizations) and checks the same counts at the end; if any differs,
--     the function raises and the whole run is rolled back;
--   * callable from the SQL editor only (no anon / authenticated / service_role).
--
-- Usage (SQL editor):
--   SELECT public.admin_purge_inventory_stock('<org uuid>', '<org name>');          -- preview
--   SELECT public.admin_purge_inventory_stock('<org uuid>', '<org name>', false);   -- delete
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_purge_inventory_stock_protected_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'planning_tasks',            (SELECT count(*) FROM public.planning_tasks),
    'planning_notes',            (SELECT count(*) FROM public.planning_notes),
    'planning_note_revisions',   (SELECT count(*) FROM public.planning_note_revisions),
    'chat_conversations',        (SELECT count(*) FROM public.chat_conversations),
    'chat_messages',             (SELECT count(*) FROM public.chat_messages),
    'wdd_matcher_sessions',      (SELECT count(*) FROM public.wdd_matcher_sessions),
    'wdd_matcher_lines',         (SELECT count(*) FROM public.wdd_matcher_lines),
    'workshop_source_documents', (SELECT count(*) FROM public.workshop_source_documents),
    'repair_orders',             (SELECT count(*) FROM public.repair_orders),
    'repair_order_lines',        (SELECT count(*) FROM public.repair_order_lines),
    'internal_orders',           (SELECT count(*) FROM public.internal_orders),
    'internal_order_lines',      (SELECT count(*) FROM public.internal_order_lines),
    'inventory_products',        (SELECT count(*) FROM public.inventory_products),
    'inventory_variants',        (SELECT count(*) FROM public.inventory_variants),
    'warehouse_locations',       (SELECT count(*) FROM public.warehouse_locations),
    'inventory_count_sessions',  (SELECT count(*) FROM public.inventory_count_sessions),
    'helpdesk_tickets',          (SELECT count(*) FROM public.helpdesk_tickets)
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_purge_inventory_stock_protected_counts()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_purge_inventory_stock(
  p_org uuid,
  p_confirm_org_name text,
  p_dry_run boolean DEFAULT true,
  p_reset_numbering boolean DEFAULT true
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_name text;
  c jsonb;
  v_before jsonb;
  v_after jsonb;
BEGIN
  SELECT o.name INTO v_name FROM public.organizations o WHERE o.id = p_org;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Organization % does not exist', p_org USING ERRCODE = 'P0002';
  END IF;
  IF p_confirm_org_name IS DISTINCT FROM v_name THEN
    RAISE EXCEPTION 'Confirmation name does not match the organization name (%)', v_name
      USING ERRCODE = '42501';
  END IF;

  c := jsonb_build_object(
    'organization', v_name,
    'dry_run', p_dry_run,
    'reset_numbering', p_reset_numbering,
    'inventory_balances',
      (SELECT count(*) FROM public.inventory_balances WHERE organization_id = p_org),
    'inventory_warehouse_stock',
      (SELECT count(*) FROM public.inventory_warehouse_stock WHERE organization_id = p_org),
    'inventory_stock_ledger_entries',
      (SELECT count(*) FROM public.inventory_stock_ledger_entries WHERE organization_id = p_org),
    'inventory_warehouse_ledger',
      (SELECT count(*) FROM public.inventory_warehouse_ledger WHERE organization_id = p_org),
    'inventory_movement_headers',
      (SELECT count(*) FROM public.inventory_movement_headers WHERE organization_id = p_org),
    'inventory_movement_lines',
      (SELECT count(*) FROM public.inventory_movement_lines WHERE organization_id = p_org),
    'inventory_branch_transfers',
      (SELECT count(*) FROM public.inventory_branch_transfers WHERE organization_id = p_org),
    'inventory_reservations',
      (SELECT count(*) FROM public.inventory_reservations WHERE organization_id = p_org),
    'inventory_allocations',
      (SELECT count(*) FROM public.inventory_allocations WHERE organization_id = p_org),
    'inventory_stock_blocks',
      (SELECT count(*) FROM public.inventory_stock_blocks WHERE organization_id = p_org),
    'inventory_containers',
      (SELECT count(*) FROM public.inventory_containers WHERE organization_id = p_org),
    'internal_order_line_movement_links',
      (SELECT count(*) FROM public.internal_order_line_movement_links k
         JOIN public.internal_order_lines iol ON iol.id = k.internal_order_line_id
        WHERE iol.organization_id = p_org),
    'container_qr_assignments',
      (SELECT count(*) FROM public.qr_assignments
        WHERE organization_id = p_org AND target_type = 'inventory.container')
  );

  IF p_dry_run THEN
    RETURN c;
  END IF;

  v_before := public.admin_purge_inventory_stock_protected_counts();

  ALTER TABLE public.inventory_balances DISABLE TRIGGER inventory_balances_engine_only;
  ALTER TABLE public.inventory_movement_audit_log DISABLE TRIGGER inventory_audit_log_no_modify;
  ALTER TABLE public.inventory_movement_headers DISABLE TRIGGER inventory_movement_headers_immutable_v2;
  ALTER TABLE public.inventory_movement_lines DISABLE TRIGGER inventory_movement_lines_immutable_v2;
  ALTER TABLE public.inventory_stock_ledger_entries DISABLE TRIGGER inventory_stock_ledger_no_modify;
  ALTER TABLE public.inventory_warehouse_ledger DISABLE TRIGGER inventory_warehouse_ledger_no_modify;

  -- Branch transfers point at movements and reservations with RESTRICT
  DELETE FROM public.inventory_branch_transfers WHERE organization_id = p_org;  -- lines, discrepancies

  -- Which movement fulfilled which ZW line; the ZW documents stay
  DELETE FROM public.internal_order_line_movement_links k
   USING public.internal_order_lines iol
   WHERE iol.id = k.internal_order_line_id AND iol.organization_id = p_org;

  -- Commitments on stock and containers (QR codes stay, assignments go)
  DELETE FROM public.qr_assignments
   WHERE organization_id = p_org AND target_type = 'inventory.container';
  DELETE FROM public.inventory_allocation_container_links WHERE organization_id = p_org;
  DELETE FROM public.inventory_container_lines WHERE organization_id = p_org;
  DELETE FROM public.inventory_allocations WHERE organization_id = p_org;   -- lines
  DELETE FROM public.inventory_reservations WHERE organization_id = p_org;  -- lines, history
  DELETE FROM public.inventory_stock_blocks WHERE organization_id = p_org;  -- lines, history

  -- Stock per warehouse and per location
  DELETE FROM public.inventory_warehouse_ledger WHERE organization_id = p_org;
  DELETE FROM public.inventory_warehouse_stock WHERE organization_id = p_org;
  DELETE FROM public.inventory_balances WHERE organization_id = p_org;
  DELETE FROM public.inventory_stock_ledger_entries WHERE organization_id = p_org;

  -- Movements (lines cascade to repair_order_line_movement_links)
  DELETE FROM public.inventory_movement_correction_lines WHERE organization_id = p_org;
  DELETE FROM public.inventory_movement_audit_log WHERE organization_id = p_org;
  DELETE FROM public.inventory_movement_lines WHERE organization_id = p_org;
  UPDATE public.inventory_movement_headers
     SET original_movement_id = NULL, reversal_movement_id = NULL
   WHERE organization_id = p_org
     AND (original_movement_id IS NOT NULL OR reversal_movement_id IS NOT NULL);
  DELETE FROM public.inventory_movement_headers WHERE organization_id = p_org;
  DELETE FROM public.inventory_containers WHERE organization_id = p_org;

  IF p_reset_numbering THEN
    UPDATE public.inventory_document_sequences SET next_number = 1 WHERE organization_id = p_org;
    -- REZ/ and KON/ numbers live in inventory_settings; its guard lets only the engine write them
    PERFORM set_config('ambra.inventory_movement_engine', 'on', true);
    UPDATE public.inventory_settings SET reservation_number_next = 1, allocation_number_next = 1
     WHERE organization_id = p_org;
    PERFORM set_config('ambra.inventory_movement_engine', 'off', true);
  END IF;

  ALTER TABLE public.inventory_balances ENABLE TRIGGER inventory_balances_engine_only;
  ALTER TABLE public.inventory_movement_audit_log ENABLE TRIGGER inventory_audit_log_no_modify;
  ALTER TABLE public.inventory_movement_headers ENABLE TRIGGER inventory_movement_headers_immutable_v2;
  ALTER TABLE public.inventory_movement_lines ENABLE TRIGGER inventory_movement_lines_immutable_v2;
  ALTER TABLE public.inventory_stock_ledger_entries ENABLE TRIGGER inventory_stock_ledger_no_modify;
  ALTER TABLE public.inventory_warehouse_ledger ENABLE TRIGGER inventory_warehouse_ledger_no_modify;

  v_after := public.admin_purge_inventory_stock_protected_counts();
  IF v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'Protected data changed, nothing was deleted. Before: %, after: %', v_before, v_after
      USING ERRCODE = 'P0001';
  END IF;

  RETURN c || jsonb_build_object('protected_rows_unchanged', v_after);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_purge_inventory_stock(uuid, text, boolean, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.admin_purge_inventory_stock(uuid, text, boolean, boolean) IS
  'Removes the stock, stock movements, transfers and stock commitments of one organization. '
  'Tasks, notes, chats, Matcher, repair orders, internal orders and the catalogue stay; '
  'the run is rolled back if any of them changes. Dry run by default.';
