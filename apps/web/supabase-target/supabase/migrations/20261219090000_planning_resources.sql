-- =============================================================================
-- Planning: resources (ramps, forklifts, rooms, vehicles) booked by calendar
-- events, with conflict detection.
--
--   * planning.resources.manage – add, rename and retire resources (new; the
--     org owner gets it through planning.*). Everyone with planning.read sees
--     the active resources and can book them on an event.
--   * An event books at most one resource (app_calendar_events.resource_id).
--   * Double bookings are allowed only on purpose: the app checks
--     planning_resource_conflicts() before saving and asks first. The function
--     sees every booking of the resource, so a booking on someone's private
--     calendar still shows as busy, without its title.
-- =============================================================================

INSERT INTO public.permissions (slug, name, category, action)
VALUES ('planning.resources.manage', 'Planning Resources Manage', 'planning', 'resources.manage')
ON CONFLICT (slug) DO NOTHING;

-- New slug in the catalog: holders of planning.* need a recompile to get it.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id, organization_id
    FROM public.user_effective_permissions
    WHERE permission_slug = 'planning.*'
  LOOP
    PERFORM public.compile_user_permissions(r.user_id, r.organization_id);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.planning_resources (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind            text NOT NULL DEFAULT 'other'
                  CHECK (kind IN ('dock', 'equipment', 'room', 'vehicle', 'other')),
  color           text CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{6}$'),
  description     text CHECK (description IS NULL OR char_length(description) <= 500),
  is_active       boolean NOT NULL DEFAULT true,
  created_by      uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS planning_resources_org_name_key
  ON public.planning_resources (organization_id, lower(btrim(name)))
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.planning_resources_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.organization_id := OLD.organization_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS planning_resources_touch ON public.planning_resources;
CREATE TRIGGER planning_resources_touch
  BEFORE INSERT OR UPDATE ON public.planning_resources
  FOR EACH ROW EXECUTE FUNCTION public.planning_resources_touch();

ALTER TABLE public.planning_resources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS planning_resources_select ON public.planning_resources;
CREATE POLICY planning_resources_select ON public.planning_resources
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.read')
  );

DROP POLICY IF EXISTS planning_resources_insert ON public.planning_resources;
CREATE POLICY planning_resources_insert ON public.planning_resources
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.resources.manage')
  );

-- Removing a resource is a soft delete (deleted_at), so update covers it.
DROP POLICY IF EXISTS planning_resources_update ON public.planning_resources;
CREATE POLICY planning_resources_update ON public.planning_resources
  FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.resources.manage')
  )
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.resources.manage')
  );

GRANT SELECT, INSERT, UPDATE ON public.planning_resources TO authenticated;
REVOKE ALL ON public.planning_resources FROM anon;

-- ---------------------------------------------------------------------------
-- Bookings: an event books one resource.
-- ---------------------------------------------------------------------------

ALTER TABLE public.app_calendar_events
  ADD COLUMN IF NOT EXISTS resource_id uuid
    REFERENCES public.planning_resources(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS app_calendar_events_resource_idx
  ON public.app_calendar_events (resource_id)
  WHERE resource_id IS NOT NULL AND deleted_at IS NULL;

-- A booked resource must be an active one of the same organization. Checked
-- only when the booking changes, so retiring a resource keeps old bookings.
CREATE OR REPLACE FUNCTION public.app_calendar_events_resource_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.resource_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.resource_id IS NOT DISTINCT FROM OLD.resource_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.planning_resources r
    WHERE r.id = NEW.resource_id
      AND r.organization_id = NEW.organization_id
      AND r.deleted_at IS NULL
      AND r.is_active
  ) THEN
    RAISE EXCEPTION 'Resource is not available' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS app_calendar_events_resource_guard ON public.app_calendar_events;
CREATE TRIGGER app_calendar_events_resource_guard
  BEFORE INSERT OR UPDATE OF resource_id ON public.app_calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.app_calendar_events_resource_guard();

-- The bookings of a resource that overlap [p_start, p_end). An all-day event
-- takes its whole days in its own zone. The title is left out when the
-- booking is on a private calendar of someone else.
CREATE OR REPLACE FUNCTION public.planning_resource_conflicts(
  p_org_id uuid,
  p_resource_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_exclude_event_id uuid DEFAULT NULL
)
 RETURNS TABLE (
   event_id   uuid,
   title      text,
   starts_at  timestamptz,
   ends_at    timestamptz,
   all_day    boolean
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT (public.is_org_member(p_org_id) AND public.has_permission(p_org_id, 'planning.read')) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_end <= p_start THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH booked AS (
    SELECT
      e.id,
      e.title,
      e.all_day,
      c.visibility,
      c.created_by AS calendar_owner,
      CASE WHEN e.all_day
        THEN e.start_date::timestamp AT TIME ZONE e.timezone
        ELSE e.start_at END AS s,
      CASE WHEN e.all_day
        THEN (e.end_date + 1)::timestamp AT TIME ZONE e.timezone
        ELSE e.end_at END AS f
    FROM public.app_calendar_events e
    JOIN public.app_calendars c ON c.id = e.calendar_id AND c.deleted_at IS NULL
    WHERE e.organization_id = p_org_id
      AND e.resource_id = p_resource_id
      AND e.deleted_at IS NULL
      AND (p_exclude_event_id IS NULL OR e.id <> p_exclude_event_id)
  )
  SELECT
    b.id,
    CASE WHEN b.visibility = 'organization' OR b.calendar_owner = auth.uid()
      THEN b.title ELSE NULL END,
    b.s,
    b.f,
    b.all_day
  FROM booked b
  WHERE b.s < p_end AND b.f > p_start
  ORDER BY b.s
  LIMIT 20;
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_resource_conflicts(uuid, uuid, timestamptz, timestamptz, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_resource_conflicts(uuid, uuid, timestamptz, timestamptz, uuid)
  TO authenticated;

-- Who added, renamed or retired a resource is worth keeping.
DO $$
BEGIN
  PERFORM audit.enable_tracking('public.planning_resources'::regclass);
END
$$;
