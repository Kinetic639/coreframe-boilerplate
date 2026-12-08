-- =============================================================================
-- Planning calendar: organization working hours and event attendees.
--
--   * planning_settings.working_hours – working days and hours of the
--     organization. The calendar shades the time outside them and the team view
--     takes a day's capacity from them. Default: Monday–Friday, 8:00–16:00.
--   * app_calendar_event_attendees – people taking part in a calendar event.
--     An attendee sees the event even on someone else's private calendar, it
--     counts in their workload in the team view, and it is in their ICS link.
--     Only who may edit the event (its author or the calendar's owner) changes
--     the list, through planning_set_event_attendees().
-- =============================================================================

ALTER TABLE public.planning_settings
  ADD COLUMN IF NOT EXISTS working_hours jsonb NOT NULL
    DEFAULT '{"days": [1, 2, 3, 4, 5], "start": "08:00", "end": "16:00"}'::jsonb;

ALTER TABLE public.planning_settings
  DROP CONSTRAINT IF EXISTS planning_settings_working_hours_check;
ALTER TABLE public.planning_settings
  ADD CONSTRAINT planning_settings_working_hours_check CHECK (
    jsonb_typeof(working_hours) = 'object'
    AND jsonb_typeof(working_hours -> 'days') = 'array'
    AND (working_hours ->> 'start') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND (working_hours ->> 'end') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'
    AND (working_hours ->> 'start') < (working_hours ->> 'end')
  );

-- ---------------------------------------------------------------------------
-- Attendees
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.app_calendar_event_attendees (
  event_id        uuid NOT NULL REFERENCES public.app_calendar_events(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  added_by        uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS app_calendar_event_attendees_user_idx
  ON public.app_calendar_event_attendees (organization_id, user_id);

-- Whether the caller takes part in an event. SECURITY DEFINER so the events
-- policy can ask without going through the attendees policy (no recursion).
CREATE OR REPLACE FUNCTION public.planning_is_event_attendee(p_event_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_calendar_event_attendees a
    WHERE a.event_id = p_event_id AND a.user_id = auth.uid()
  );
$function$;

REVOKE ALL ON FUNCTION public.planning_is_event_attendee(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_is_event_attendee(uuid) TO authenticated;

ALTER TABLE public.app_calendar_event_attendees ENABLE ROW LEVEL SECURITY;

-- Seen by the attendee and by whoever sees the event.
DROP POLICY IF EXISTS app_calendar_event_attendees_select ON public.app_calendar_event_attendees;
CREATE POLICY app_calendar_event_attendees_select ON public.app_calendar_event_attendees
  FOR SELECT TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND (
      user_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.app_calendar_events e WHERE e.id = event_id)
    )
  );

-- Changed only through planning_set_event_attendees().
GRANT SELECT ON public.app_calendar_event_attendees TO authenticated;
REVOKE ALL ON public.app_calendar_event_attendees FROM anon;

-- An attendee also sees the event when it is on someone else's private calendar.
DROP POLICY IF EXISTS app_calendar_events_select ON public.app_calendar_events;
CREATE POLICY app_calendar_events_select ON public.app_calendar_events
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.read')
    AND (
      EXISTS (
        SELECT 1
        FROM public.app_calendars c
        WHERE c.id = app_calendar_events.calendar_id
          AND c.organization_id = app_calendar_events.organization_id
          AND c.deleted_at IS NULL
          AND (c.visibility = 'organization' OR c.created_by = auth.uid())
      )
      OR public.planning_is_event_attendee(id)
    )
  );

-- Sets an event's attendees to exactly the given people (members of the
-- event's organization). Only the event's author or the calendar's owner may.
CREATE OR REPLACE FUNCTION public.planning_set_event_attendees(
  p_event_id uuid,
  p_user_ids uuid[]
)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_event public.app_calendar_events%ROWTYPE;
  v_owner uuid;
  v_ids   uuid[] := COALESCE(p_user_ids, ARRAY[]::uuid[]);
BEGIN
  SELECT e.* INTO v_event
  FROM public.app_calendar_events e
  WHERE e.id = p_event_id AND e.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.created_by INTO v_owner
  FROM public.app_calendars c
  WHERE c.id = v_event.calendar_id AND c.deleted_at IS NULL;

  IF NOT (public.is_org_member(v_event.organization_id)
          AND public.has_permission(v_event.organization_id, 'planning.read')
          AND (v_event.created_by = auth.uid() OR v_owner = auth.uid())) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  IF cardinality(v_ids) > 100 THEN
    RAISE EXCEPTION 'Too many attendees' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_ids) AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = v_event.organization_id
        AND om.user_id = u.id
        AND om.status = 'active'
        AND om.deleted_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'Attendee is not a member' USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.app_calendar_event_attendees a
  WHERE a.event_id = p_event_id AND NOT (a.user_id = ANY (v_ids));

  INSERT INTO public.app_calendar_event_attendees (event_id, user_id, organization_id, added_by)
  SELECT p_event_id, u.id, v_event.organization_id, auth.uid()
  FROM (SELECT DISTINCT id FROM unnest(v_ids) AS x(id)) u
  ON CONFLICT (event_id, user_id) DO NOTHING;

  RETURN QUERY
  SELECT a.user_id FROM public.app_calendar_event_attendees a WHERE a.event_id = p_event_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_set_event_attendees(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_set_event_attendees(uuid, uuid[]) TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'app_calendar_event_attendees'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.app_calendar_event_attendees;
  END IF;
END
$$;

-- Who was invited to what is worth keeping (the row has no id of its own:
-- the trail files it under its event).
DO $$
BEGIN
  PERFORM audit.enable_tracking(
    'public.app_calendar_event_attendees'::regclass,
    ARRAY['parent=event_id:app_calendar_events']
  );
END
$$;

-- ---------------------------------------------------------------------------
-- The personal ICS link also lists the events the person takes part in.
-- (Same as in 20261218090000, with one more branch.)
-- ---------------------------------------------------------------------------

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

    UNION ALL

    -- Calendar events the person takes part in.
    SELECT
      'event',
      e.id,
      e.title,
      NULL::text,
      NULL::text,
      e.all_day,
      e.start_at,
      e.end_at,
      e.start_date,
      e.end_date,
      NULL::jsonb,
      e.updated_at,
      e.timezone
    FROM public.app_calendar_event_attendees att
    JOIN public.app_calendar_events e ON e.id = att.event_id AND e.deleted_at IS NULL
    JOIN public.app_calendars c ON c.id = e.calendar_id AND c.deleted_at IS NULL
    WHERE att.organization_id = v_feed.organization_id
      AND att.user_id = v_feed.user_id
      AND COALESCE(e.end_date, e.end_at::date) >= v_from
      AND COALESCE(e.start_date, e.start_at::date) <= v_to
  ) items
  LIMIT 2000;
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_calendar_feed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.planning_calendar_feed(text) TO anon, authenticated;
