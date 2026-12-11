-- ============================================================================
-- Remove only the Help Desk tickets of one organization
-- ============================================================================
-- admin_reset_demo_org_data(p_org) wipes almost everything of a demo
-- organization (messages, tickets, repair orders, stock, products ...).
-- admin_purge_helpdesk_tickets removes the tickets and only what belongs to
-- them; tasks, notes, chats, CRM, the warehouse and the Help Desk settings
-- (ticket types, statuses, default responders) are left as they are.
--
-- What goes, for every ticket of the organization (also soft-deleted ones):
--   helpdesk_tickets and, by ON DELETE CASCADE, helpdesk_ticket_comments,
--     helpdesk_ticket_activity, helpdesk_ticket_assignees,
--     helpdesk_ticket_acceptors, helpdesk_ticket_references (only the link
--     rows; the linked tasks, orders etc. stay);
--   app_comments + app_comment_events with target_type 'helpdesk.ticket';
--   app_attachments with target_type 'helpdesk.ticket' (rows only, see below);
--   notifications with target_type 'helpdesk.ticket';
--   qr_assignments with target_type 'helpdesk.ticket' (the QR stickers
--     themselves stay and become free again);
--   platform_events with entity_type 'helpdesk_ticket';
--   optionally the ticket number counter (organization_counters
--     'helpdesk.ticket') goes back to 1.
--
-- Files: Supabase refuses DELETE on storage.objects from SQL (and such a
-- delete would leave the file in the bucket anyway). The function returns the
-- removed attachments' bucket and path under "storage_files"; remove them
-- through the Storage API or the dashboard.
--
-- Safety:
--   * p_confirm_org_name must equal the organization's name exactly;
--   * p_dry_run defaults to true: it only counts, nothing is deleted;
--   * an attachment that a task uses as its cover is never removed;
--   * callable from the SQL editor only (no anon / authenticated / service_role).
--
-- Usage (SQL editor):
--   SELECT public.admin_purge_helpdesk_tickets('<org uuid>', '<org name>');          -- preview
--   SELECT public.admin_purge_helpdesk_tickets('<org uuid>', '<org name>', false);   -- delete
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_purge_helpdesk_tickets(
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
  v_ids uuid[];
  c jsonb;
  n integer;
  v_files jsonb;
BEGIN
  SELECT o.name INTO v_name FROM public.organizations o WHERE o.id = p_org;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Organization % does not exist', p_org USING ERRCODE = 'P0002';
  END IF;
  IF p_confirm_org_name IS DISTINCT FROM v_name THEN
    RAISE EXCEPTION 'Confirmation name does not match the organization name (%)', v_name
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(t.id), '{}') INTO v_ids
    FROM public.helpdesk_tickets t WHERE t.org_id = p_org;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('bucket', a.bucket_id, 'path', a.storage_path)
                            ORDER BY a.created_at), '[]'::jsonb)
    INTO v_files
    FROM public.app_attachments a
   WHERE a.org_id = p_org AND a.target_type = 'helpdesk.ticket'
     AND NOT EXISTS (SELECT 1 FROM public.planning_tasks pt WHERE pt.cover_attachment_id = a.id);

  c := jsonb_build_object(
    'organization', v_name,
    'dry_run', p_dry_run,
    'helpdesk_tickets', cardinality(v_ids),
    'helpdesk_ticket_comments',
      (SELECT count(*) FROM public.helpdesk_ticket_comments x WHERE x.ticket_id = ANY (v_ids)),
    'helpdesk_ticket_activity',
      (SELECT count(*) FROM public.helpdesk_ticket_activity x WHERE x.ticket_id = ANY (v_ids)),
    'helpdesk_ticket_assignees',
      (SELECT count(*) FROM public.helpdesk_ticket_assignees x WHERE x.ticket_id = ANY (v_ids)),
    'helpdesk_ticket_acceptors',
      (SELECT count(*) FROM public.helpdesk_ticket_acceptors x WHERE x.ticket_id = ANY (v_ids)),
    'helpdesk_ticket_references',
      (SELECT count(*) FROM public.helpdesk_ticket_references x WHERE x.ticket_id = ANY (v_ids)),
    'app_comments',
      (SELECT count(*) FROM public.app_comments x
        WHERE x.org_id = p_org AND x.target_type = 'helpdesk.ticket'),
    'app_comment_events',
      (SELECT count(*) FROM public.app_comment_events x
        WHERE x.org_id = p_org AND x.target_type = 'helpdesk.ticket'),
    'app_attachments', jsonb_array_length(v_files),
    'notifications',
      (SELECT count(*) FROM public.notifications x
        WHERE x.organization_id = p_org AND x.target_type = 'helpdesk.ticket'),
    'qr_assignments',
      (SELECT count(*) FROM public.qr_assignments x
        WHERE x.organization_id = p_org AND x.target_type = 'helpdesk.ticket'),
    'platform_events',
      (SELECT count(*) FROM public.platform_events x
        WHERE x.organization_id = p_org AND x.entity_type = 'helpdesk_ticket'),
    'reset_numbering', p_reset_numbering,
    'storage_files', v_files
  );

  IF p_dry_run THEN
    RETURN c;
  END IF;

  -- Notifications about tickets
  DELETE FROM public.notifications
   WHERE organization_id = p_org AND target_type = 'helpdesk.ticket';

  -- Shared comments of tickets: their events first (FK without cascade), then
  -- the parent links (self FK without cascade), then the comments
  DELETE FROM public.app_comment_events
   WHERE org_id = p_org AND target_type = 'helpdesk.ticket';
  DELETE FROM public.app_comment_events e
   USING public.app_comments ac
   WHERE e.comment_id = ac.id AND ac.org_id = p_org AND ac.target_type = 'helpdesk.ticket';
  UPDATE public.app_comments SET parent_comment_id = NULL
   WHERE org_id = p_org AND target_type = 'helpdesk.ticket' AND parent_comment_id IS NOT NULL;
  DELETE FROM public.app_comments
   WHERE org_id = p_org AND target_type = 'helpdesk.ticket';

  -- Attachment rows (files: see storage_files in the result)
  DELETE FROM public.app_attachments a
   WHERE a.org_id = p_org AND a.target_type = 'helpdesk.ticket'
     AND NOT EXISTS (SELECT 1 FROM public.planning_tasks pt WHERE pt.cover_attachment_id = a.id);

  -- QR stickers stuck on tickets become free (codes are kept)
  DELETE FROM public.qr_assignments
   WHERE organization_id = p_org AND target_type = 'helpdesk.ticket';

  -- Activity log entries about tickets (append-only for everyone but the owner)
  DELETE FROM public.platform_events
   WHERE organization_id = p_org AND entity_type = 'helpdesk_ticket';

  -- Tickets; ON DELETE CASCADE removes their comments, activity, assignees,
  -- acceptors and reference links
  DELETE FROM public.helpdesk_tickets WHERE id = ANY (v_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  c := c || jsonb_build_object('helpdesk_tickets', n);

  IF p_reset_numbering THEN
    UPDATE public.organization_counters SET next_value = 1, updated_at = now()
     WHERE organization_id = p_org AND counter_key = 'helpdesk.ticket'
       AND NOT EXISTS (SELECT 1 FROM public.helpdesk_tickets t WHERE t.org_id = p_org);
  END IF;

  RETURN c;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_purge_helpdesk_tickets(uuid, text, boolean, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.admin_purge_helpdesk_tickets(uuid, text, boolean, boolean) IS
  'Removes the Help Desk tickets of one organization with their comments, attachments rows, '
  'notifications, QR assignments and activity events. Nothing else. Dry run by default; '
  'returns the attachment files to remove from Storage.';
