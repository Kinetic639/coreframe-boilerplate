-- =============================================================================
-- Planning: personal calendar feed (ICS) for Google, Outlook and Apple.
--
--   * Off by default: planning.settings.manage turns it on for the organization
--     (planning_settings.calendar_feeds_enabled).
--   * Each person makes their own link. The link holds a random token; only its
--     SHA-256 is stored, so the link is shown once. A new link revokes the old.
--   * The feed is read-only and holds the person's own items: tasks and cards
--     assigned to them (with the same read permissions they have in Ambra) and
--     their absences. Turning feeds off, revoking, or leaving the organization
--     stops the link at once.
--   * The feed is read by calendar servers without a session, through
--     planning_calendar_feed(token), the only function open to anon.
-- =============================================================================

ALTER TABLE public.planning_settings
  ADD COLUMN IF NOT EXISTS calendar_feeds_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.planning_calendar_feeds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at    timestamptz,
  revoked_at      timestamptz
);

-- One live link per person and organization.
CREATE UNIQUE INDEX IF NOT EXISTS planning_calendar_feeds_one_live_idx
  ON public.planning_calendar_feeds (organization_id, user_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.planning_calendar_feeds ENABLE ROW LEVEL SECURITY;

-- People see their own links (when made, last read); writes go through the functions below.
DROP POLICY IF EXISTS planning_calendar_feeds_select ON public.planning_calendar_feeds;
CREATE POLICY planning_calendar_feeds_select ON public.planning_calendar_feeds
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_org_member(organization_id));

REVOKE ALL ON public.planning_calendar_feeds FROM anon, authenticated;
GRANT SELECT ON public.planning_calendar_feeds TO authenticated;

-- A permission of one person (not the signed-in one): used by the feed.
CREATE OR REPLACE FUNCTION public._planning_user_has_permission(
  p_org_id uuid,
  p_user_id uuid,
  p_permission text
)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_effective_permissions
    WHERE organization_id = p_org_id
      AND user_id = p_user_id
      AND permission_slug_exact = p_permission
      AND branch_id IS NULL
  );
$function$;

REVOKE ALL ON FUNCTION public._planning_user_has_permission(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- Makes a new link for the signed-in person (revoking the old one) and returns
-- its token. The token is not stored and cannot be read again.
CREATE OR REPLACE FUNCTION public.planning_create_calendar_feed(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_token text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_org_member(p_org_id)
     OR NOT public.has_permission(p_org_id, 'planning.read') THEN
    RAISE EXCEPTION 'planning_feed_denied' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE((SELECT ps.calendar_feeds_enabled FROM public.planning_settings ps
                   WHERE ps.organization_id = p_org_id), false) THEN
    RAISE EXCEPTION 'planning_feed_disabled' USING ERRCODE = '42501';
  END IF;

  UPDATE public.planning_calendar_feeds
     SET revoked_at = now()
   WHERE organization_id = p_org_id AND user_id = v_uid AND revoked_at IS NULL;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.planning_calendar_feeds (organization_id, user_id, token_hash)
  VALUES (p_org_id, v_uid, encode(extensions.digest(v_token, 'sha256'), 'hex'));
  RETURN v_token;
END;
$function$;

CREATE OR REPLACE FUNCTION public.planning_revoke_calendar_feed(p_org_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  UPDATE public.planning_calendar_feeds
     SET revoked_at = now()
   WHERE organization_id = p_org_id AND user_id = auth.uid() AND revoked_at IS NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_create_calendar_feed(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.planning_revoke_calendar_feed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_create_calendar_feed(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.planning_revoke_calendar_feed(uuid) TO authenticated;

-- The feed's items for a token: nothing when the token is unknown or revoked,
-- feeds are off, or the person is no longer an active member.
-- Days: 90 back and 400 ahead; at most 2000 items.
CREATE OR REPLACE FUNCTION public.planning_calendar_feed(p_token text)
 RETURNS TABLE (
   kind        text,
   id          uuid,
   title       text,
   status      text,
   task_number text,
   all_day     boolean,
   start_at    timestamptz,
   end_at      timestamptz,
   start_date  date,
   end_date    date,
   recurrence  jsonb,
   updated_at  timestamptz,
   time_zone   text
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_feed      public.planning_calendar_feeds%ROWTYPE;
  v_tasks     boolean;
  v_boards    boolean;
  v_from      date := (now() - interval '90 days')::date;
  v_to        date := (now() + interval '400 days')::date;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  SELECT f.* INTO v_feed
  FROM public.planning_calendar_feeds f
  WHERE f.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    AND f.revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT COALESCE((SELECT ps.calendar_feeds_enabled FROM public.planning_settings ps
                   WHERE ps.organization_id = v_feed.organization_id), false)
     OR NOT EXISTS (
       SELECT 1 FROM public.organization_members om
       WHERE om.organization_id = v_feed.organization_id
         AND om.user_id = v_feed.user_id
         AND om.status = 'active'
         AND om.deleted_at IS NULL)
     OR NOT public._planning_user_has_permission(v_feed.organization_id, v_feed.user_id, 'planning.read')
  THEN
    RETURN;
  END IF;

  -- Calendar servers poll often: note the read at most once an hour.
  IF v_feed.last_used_at IS NULL OR v_feed.last_used_at < now() - interval '1 hour' THEN
    UPDATE public.planning_calendar_feeds SET last_used_at = now() WHERE planning_calendar_feeds.id = v_feed.id;
  END IF;

  v_tasks  := public._planning_user_has_permission(v_feed.organization_id, v_feed.user_id, 'planning.tasks.read');
  v_boards := public._planning_user_has_permission(v_feed.organization_id, v_feed.user_id, 'planning.boards.read');

  RETURN QUERY
  SELECT *
  FROM (
    SELECT
      CASE WHEN t.board_id IS NULL THEN 'task' ELSE 'card' END,
      t.id,
      t.title,
      t.status,
      t.task_number,
      CASE WHEN t.calendar_start_at IS NOT NULL THEN COALESCE(t.calendar_all_day, false)
           ELSE NOT COALESCE(t.due_has_time, false) END,
      COALESCE(t.calendar_start_at, CASE WHEN t.due_has_time THEN t.due_at END),
      COALESCE(t.calendar_end_at, CASE WHEN t.due_has_time THEN t.due_at + interval '30 minutes' END),
      COALESCE(t.calendar_start_date, t.due_date, t.due_at::date),
      COALESCE(t.calendar_end_date, t.calendar_start_date, t.due_date, t.due_at::date),
      t.recurrence,
      t.updated_at,
      t.calendar_timezone
    FROM public.planning_tasks t
    WHERE t.organization_id = v_feed.organization_id
      AND t.assigned_to = v_feed.user_id
      AND t.deleted_at IS NULL
      AND COALESCE(t.is_template, false) = false
      AND t.status <> 'cancelled'
      AND ((t.board_id IS NULL AND v_tasks) OR (t.board_id IS NOT NULL AND v_boards))
      AND (t.calendar_start_at IS NOT NULL OR t.calendar_start_date IS NOT NULL
           OR t.due_date IS NOT NULL OR t.due_at IS NOT NULL)
      -- In the window, or a series still running from before it.
      AND (COALESCE(t.calendar_end_date, t.calendar_start_date, t.due_date, t.due_at::date) >= v_from
           OR (t.recurrence IS NOT NULL AND t.status <> 'completed'))
      AND COALESCE(t.calendar_start_date, t.due_date, t.due_at::date) <= v_to

    UNION ALL

    SELECT
      'absence',
      a.id,
      a.kind,
      a.status,
      NULL::text,
      true,
      NULL::timestamptz,
      NULL::timestamptz,
      a.start_date,
      a.end_date,
      NULL::jsonb,
      a.updated_at,
      NULL::text
    FROM public.planning_absences a
    WHERE a.organization_id = v_feed.organization_id
      AND a.user_id = v_feed.user_id
      AND a.end_date >= v_from
      AND a.start_date <= v_to
  ) items
  LIMIT 2000;
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_calendar_feed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.planning_calendar_feed(text) TO anon, authenticated;

-- Absences (added in 20261217090000) join the change trail: who changed or
-- approved whose leave is worth keeping.
DO $$
BEGIN
  IF to_regclass('public.planning_absences') IS NOT NULL THEN
    PERFORM audit.enable_tracking('public.planning_absences'::regclass);
  END IF;
END
$$;
