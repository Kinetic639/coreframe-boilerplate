-- ============================================================================
-- Clear the warehouse, workshop and Help Desk data of one organization
-- ============================================================================
-- admin_purge_org_business_data empties an organization's operational data so
-- it can start again, while people, permissions, QR codes and planning stay.
--
-- What goes (organization p_org only):
--   Help Desk:  every ticket with what belongs to it (admin_purge_helpdesk_tickets);
--   workshop:   repair orders with lines, their movement / source / document
--               links, comments and attachment rows;
--   ZW:         internal orders with lines, movement links and numbering;
--   transfers:  inventory_branch_transfers (MM) with lines and discrepancies;
--   stock:      inventory_balances, inventory_warehouse_stock and both ledgers;
--   movements:  every inventory movement with lines, audit log and corrections;
--   commitments: reservations, allocations, stock blocks, containers;
--   purchase orders, stock counts (inventaryzacje), valuation snapshots,
--               reorder rules and suggestions, putaway rules;
--   products:   inventory_products with variants, codes, identifiers, images
--               (rows), lots, serials, costs, branch settings, supplier links,
--               custom field values, tags, collection entries;
--   notifications about workshop / warehouse objects;
--   QR assignments of repair orders, containers, products (the QR codes stay
--               and become free; location and task assignments stay);
--   activity log (platform_events) entries about the objects above;
--   optionally the numbering of tickets, documents, REZ/, KON/ and ZW.
--
-- What stays: users, organization members, roles, permissions, invitations,
-- branches, warehouses, locations, QR codes and their location / task
-- assignments, tasks (also archived), notes, chats, Matcher sessions with
-- their files, lines and matches, the workshop source documents made from
-- Matcher, CRM (customers and suppliers), product dictionaries (units, tags,
-- brands, groups, tax rates), settings.
--
-- Files: Supabase refuses DELETE on storage.objects from SQL. The result
-- lists the removed attachments and product images under "storage_files";
-- remove them through the Storage API or the dashboard.
--
-- Safety:
--   * p_confirm_org_name must equal the organization's name exactly;
--   * p_dry_run defaults to true: it only counts, nothing is deleted;
--   * before deleting it counts the rows of the protected tables (in all
--     organizations) and checks them again at the end; if any count differs,
--     it raises and the whole run is rolled back;
--   * callable from the SQL editor only (no anon / authenticated / service_role).
--
-- Usage (SQL editor):
--   SELECT public.admin_purge_org_business_data('<org uuid>', '<org name>');          -- preview
--   SELECT public.admin_purge_org_business_data('<org uuid>', '<org name>', false);   -- delete
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_purge_protected_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'users',                          (SELECT count(*) FROM public.users),
    'organization_members',           (SELECT count(*) FROM public.organization_members),
    'roles',                          (SELECT count(*) FROM public.roles),
    'role_permissions',               (SELECT count(*) FROM public.role_permissions),
    'user_role_assignments',          (SELECT count(*) FROM public.user_role_assignments),
    'user_permission_overrides',      (SELECT count(*) FROM public.user_permission_overrides),
    'invitations',                    (SELECT count(*) FROM public.invitations),
    'branches',                       (SELECT count(*) FROM public.branches),
    'warehouse_locations',            (SELECT count(*) FROM public.warehouse_locations),
    'qr_codes',                       (SELECT count(*) FROM public.qr_codes),
    'qr_assignments_kept',            (SELECT count(*) FROM public.qr_assignments
                                        WHERE target_type IN ('warehouse.location', 'planning.task')),
    'planning_tasks',                 (SELECT count(*) FROM public.planning_tasks),
    'task_comments',                  (SELECT count(*) FROM public.app_comments
                                        WHERE target_type = 'planning.task'),
    'task_attachments',               (SELECT count(*) FROM public.app_attachments
                                        WHERE target_type = 'planning.task'),
    'planning_notes',                 (SELECT count(*) FROM public.planning_notes),
    'planning_note_revisions',        (SELECT count(*) FROM public.planning_note_revisions),
    'planning_note_shares',           (SELECT count(*) FROM public.planning_note_shares),
    'chat_conversations',             (SELECT count(*) FROM public.chat_conversations),
    'chat_members',                   (SELECT count(*) FROM public.chat_members),
    'chat_messages',                  (SELECT count(*) FROM public.chat_messages),
    'wdd_matcher_sessions',           (SELECT count(*) FROM public.wdd_matcher_sessions),
    'wdd_matcher_session_files',      (SELECT count(*) FROM public.wdd_matcher_session_files),
    'wdd_matcher_blocks',             (SELECT count(*) FROM public.wdd_matcher_blocks),
    'wdd_matcher_lines',              (SELECT count(*) FROM public.wdd_matcher_lines),
    'wdd_matcher_block_matches',      (SELECT count(*) FROM public.wdd_matcher_block_matches),
    'wdd_matcher_line_matches',       (SELECT count(*) FROM public.wdd_matcher_line_matches),
    'workshop_source_documents',      (SELECT count(*) FROM public.workshop_source_documents),
    'workshop_source_document_lines', (SELECT count(*) FROM public.workshop_source_document_lines),
    'crm_parties',                    (SELECT count(*) FROM public.crm_parties),
    'crm_contacts',                   (SELECT count(*) FROM public.crm_contacts)
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_purge_protected_counts()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_purge_org_business_data(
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
  v_helpdesk jsonb;
  v_files jsonb;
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

  -- Files of workshop attachments and product images (removed from Storage by hand)
  SELECT COALESCE(jsonb_agg(f), '[]'::jsonb) INTO v_files FROM (
    SELECT jsonb_build_object('bucket', a.bucket_id, 'path', a.storage_path) AS f
      FROM public.app_attachments a
     WHERE a.org_id = p_org AND a.target_type = 'workshop.repair_order'
       AND NOT EXISTS (SELECT 1 FROM public.planning_tasks pt WHERE pt.cover_attachment_id = a.id)
    UNION ALL
    SELECT jsonb_build_object('bucket', i.storage_bucket, 'path', i.storage_path)
      FROM public.inventory_item_images i
     WHERE i.organization_id = p_org AND i.storage_path IS NOT NULL
  ) x;

  c := jsonb_build_object(
    'organization', v_name,
    'dry_run', p_dry_run,
    'reset_numbering', p_reset_numbering,
    'helpdesk_tickets',
      (SELECT count(*) FROM public.helpdesk_tickets WHERE org_id = p_org),
    'repair_orders',
      (SELECT count(*) FROM public.repair_orders WHERE organization_id = p_org),
    'internal_orders',
      (SELECT count(*) FROM public.internal_orders WHERE organization_id = p_org),
    'inventory_branch_transfers',
      (SELECT count(*) FROM public.inventory_branch_transfers WHERE organization_id = p_org),
    'inventory_movement_headers',
      (SELECT count(*) FROM public.inventory_movement_headers WHERE organization_id = p_org),
    'inventory_movement_lines',
      (SELECT count(*) FROM public.inventory_movement_lines WHERE organization_id = p_org),
    'inventory_balances',
      (SELECT count(*) FROM public.inventory_balances WHERE organization_id = p_org),
    'inventory_warehouse_stock',
      (SELECT count(*) FROM public.inventory_warehouse_stock WHERE organization_id = p_org),
    'inventory_reservations',
      (SELECT count(*) FROM public.inventory_reservations WHERE organization_id = p_org),
    'inventory_allocations',
      (SELECT count(*) FROM public.inventory_allocations WHERE organization_id = p_org),
    'inventory_stock_blocks',
      (SELECT count(*) FROM public.inventory_stock_blocks WHERE organization_id = p_org),
    'inventory_containers',
      (SELECT count(*) FROM public.inventory_containers WHERE organization_id = p_org),
    'inventory_purchase_orders',
      (SELECT count(*) FROM public.inventory_purchase_orders WHERE organization_id = p_org),
    'inventory_count_sessions',
      (SELECT count(*) FROM public.inventory_count_sessions WHERE organization_id = p_org),
    'inventory_products',
      (SELECT count(*) FROM public.inventory_products WHERE organization_id = p_org),
    'inventory_variants',
      (SELECT count(*) FROM public.inventory_variants WHERE organization_id = p_org),
    'storage_files_count', jsonb_array_length(v_files)
  );

  IF p_dry_run THEN
    RETURN c || jsonb_build_object(
      'helpdesk', public.admin_purge_helpdesk_tickets(p_org, v_name, true, p_reset_numbering),
      'storage_files', v_files);
  END IF;

  v_before := public.admin_purge_protected_counts();

  ALTER TABLE public.inventory_balances DISABLE TRIGGER inventory_balances_engine_only;
  ALTER TABLE public.inventory_movement_audit_log DISABLE TRIGGER inventory_audit_log_no_modify;
  ALTER TABLE public.inventory_movement_headers DISABLE TRIGGER inventory_movement_headers_immutable_v2;
  ALTER TABLE public.inventory_movement_lines DISABLE TRIGGER inventory_movement_lines_immutable_v2;
  ALTER TABLE public.inventory_stock_ledger_entries DISABLE TRIGGER inventory_stock_ledger_no_modify;
  ALTER TABLE public.inventory_warehouse_ledger DISABLE TRIGGER inventory_warehouse_ledger_no_modify;

  -- Help Desk tickets with their comments, attachment rows, notifications, QR, events
  v_helpdesk := public.admin_purge_helpdesk_tickets(p_org, v_name, false, p_reset_numbering);

  -- Notifications and QR assignments of the objects that go (QR codes stay)
  DELETE FROM public.notifications
   WHERE organization_id = p_org
     AND (target_type LIKE 'workshop.%' OR target_type LIKE 'inventory.%'
          OR (target_type LIKE 'warehouse.%' AND target_type <> 'warehouse.location'));
  DELETE FROM public.qr_assignments
   WHERE organization_id = p_org
     AND target_type IN ('workshop.repair_order', 'inventory.container',
                         'inventory.product', 'inventory.variant');

  -- Comments and attachment rows of repair orders
  DELETE FROM public.app_comment_events
   WHERE org_id = p_org AND target_type = 'workshop.repair_order';
  DELETE FROM public.app_comment_events e
   USING public.app_comments ac
   WHERE e.comment_id = ac.id AND ac.org_id = p_org AND ac.target_type = 'workshop.repair_order';
  UPDATE public.app_comments SET parent_comment_id = NULL
   WHERE org_id = p_org AND target_type = 'workshop.repair_order' AND parent_comment_id IS NOT NULL;
  DELETE FROM public.app_comments
   WHERE org_id = p_org AND target_type = 'workshop.repair_order';
  DELETE FROM public.app_attachments a
   WHERE a.org_id = p_org AND a.target_type = 'workshop.repair_order'
     AND NOT EXISTS (SELECT 1 FROM public.planning_tasks pt WHERE pt.cover_attachment_id = a.id);

  -- Branch transfers (RESTRICT to movements and reservations)
  DELETE FROM public.inventory_branch_transfers WHERE organization_id = p_org;

  -- Commitments on stock and containers
  DELETE FROM public.inventory_allocation_container_links WHERE organization_id = p_org;
  DELETE FROM public.inventory_container_lines WHERE organization_id = p_org;
  DELETE FROM public.inventory_allocations WHERE organization_id = p_org;
  DELETE FROM public.inventory_reservations WHERE organization_id = p_org;
  DELETE FROM public.inventory_stock_blocks WHERE organization_id = p_org;

  -- Internal orders (ZW)
  DELETE FROM public.internal_order_line_movement_links k
   USING public.internal_order_lines iol
   WHERE iol.id = k.internal_order_line_id AND iol.organization_id = p_org;
  DELETE FROM public.internal_order_lines WHERE organization_id = p_org;
  DELETE FROM public.internal_orders WHERE organization_id = p_org;

  -- Repair orders: lines and every link row cascade; Matcher source documents stay
  DELETE FROM public.repair_orders WHERE organization_id = p_org;

  -- Stock and movements
  DELETE FROM public.inventory_warehouse_ledger WHERE organization_id = p_org;
  DELETE FROM public.inventory_warehouse_stock WHERE organization_id = p_org;
  DELETE FROM public.inventory_balances WHERE organization_id = p_org;
  DELETE FROM public.inventory_stock_ledger_entries WHERE organization_id = p_org;
  DELETE FROM public.inventory_movement_correction_lines WHERE organization_id = p_org;
  DELETE FROM public.inventory_movement_audit_log WHERE organization_id = p_org;
  DELETE FROM public.inventory_movement_lines WHERE organization_id = p_org;
  UPDATE public.inventory_movement_headers
     SET original_movement_id = NULL, reversal_movement_id = NULL
   WHERE organization_id = p_org
     AND (original_movement_id IS NOT NULL OR reversal_movement_id IS NOT NULL);
  DELETE FROM public.inventory_movement_headers WHERE organization_id = p_org;
  DELETE FROM public.inventory_containers WHERE organization_id = p_org;

  -- Purchase orders, stock counts, reports built on products
  DELETE FROM public.inventory_purchase_orders WHERE organization_id = p_org;  -- lines
  DELETE FROM public.inventory_reorder_suggestion_actions WHERE organization_id = p_org;
  DELETE FROM public.inventory_count_sessions WHERE organization_id = p_org;   -- lines
  DELETE FROM public.inventory_valuation_snapshots WHERE organization_id = p_org;
  DELETE FROM public.inventory_reorder_rules WHERE organization_id = p_org;
  DELETE FROM public.inventory_putaway_rules WHERE organization_id = p_org;

  -- Product catalogue (dictionaries such as units, tags, brands stay)
  DELETE FROM public.inventory_serials WHERE organization_id = p_org;
  DELETE FROM public.inventory_lots WHERE organization_id = p_org;
  DELETE FROM public.inventory_variant_costs WHERE organization_id = p_org;
  DELETE FROM public.inventory_product_branch_settings WHERE organization_id = p_org;
  DELETE FROM public.warehouse_item_suppliers WHERE organization_id = p_org;
  DELETE FROM public.inventory_products WHERE organization_id = p_org;  -- variants and the rest

  IF p_reset_numbering THEN
    UPDATE public.inventory_document_sequences SET next_number = 1 WHERE organization_id = p_org;
    DELETE FROM public.internal_order_counters WHERE organization_id = p_org;
    -- REZ/ and KON/ numbers live in inventory_settings; its guard lets only the engine write them
    PERFORM set_config('ambra.inventory_movement_engine', 'on', true);
    UPDATE public.inventory_settings SET reservation_number_next = 1, allocation_number_next = 1
     WHERE organization_id = p_org;
    PERFORM set_config('ambra.inventory_movement_engine', 'off', true);
  END IF;

  -- Activity log entries about the removed objects (locations, Matcher, tax rates stay)
  DELETE FROM public.platform_events
   WHERE organization_id = p_org
     AND entity_type IN ('internal_order', 'inventory_branch_transfer', 'inventory_count_line',
                         'inventory_count_session', 'inventory_movement', 'inventory_product',
                         'inventory_product_image', 'inventory_reservation', 'inventory_stock_block',
                         'repair_order', 'repair_order_line');

  ALTER TABLE public.inventory_balances ENABLE TRIGGER inventory_balances_engine_only;
  ALTER TABLE public.inventory_movement_audit_log ENABLE TRIGGER inventory_audit_log_no_modify;
  ALTER TABLE public.inventory_movement_headers ENABLE TRIGGER inventory_movement_headers_immutable_v2;
  ALTER TABLE public.inventory_movement_lines ENABLE TRIGGER inventory_movement_lines_immutable_v2;
  ALTER TABLE public.inventory_stock_ledger_entries ENABLE TRIGGER inventory_stock_ledger_no_modify;
  ALTER TABLE public.inventory_warehouse_ledger ENABLE TRIGGER inventory_warehouse_ledger_no_modify;

  v_after := public.admin_purge_protected_counts();
  IF v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'Protected data changed, nothing was deleted. Before: %, after: %', v_before, v_after
      USING ERRCODE = 'P0001';
  END IF;

  RETURN c || jsonb_build_object(
    'helpdesk', v_helpdesk,
    'storage_files', v_files || COALESCE(v_helpdesk -> 'storage_files', '[]'::jsonb),
    'protected_rows_unchanged', v_after);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_purge_org_business_data(uuid, text, boolean, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.admin_purge_org_business_data(uuid, text, boolean, boolean) IS
  'Clears the warehouse (stock, movements, products), workshop repair orders, ZW and Help Desk '
  'tickets of one organization. Users, permissions, QR codes, tasks, notes, chats and Matcher '
  'stay; the run is rolled back if any of them changes. Dry run by default.';
