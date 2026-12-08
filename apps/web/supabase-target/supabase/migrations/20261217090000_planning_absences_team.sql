-- =============================================================================
-- Planning: absences (urlop, L4, delegacja) and the team view.
--
--   * planning.team.read        – see other people's plan and absences (team view).
--   * planning.absences.manage  – add, change and approve anyone's absences.
--   Both are new; the org owner gets them through planning.*.
--
--   * Everyone in planning adds their own absence as a request; a manager's
--     own entries, and entries a manager adds for others, are approved at once.
--   * A request can be changed or withdrawn by its owner until it is approved.
--   * Approval is stamped by the database (who, when), never by the client.
-- =============================================================================

INSERT INTO public.permissions (slug, name, category, action)
VALUES
  ('planning.team.read', 'Planning Team Read', 'planning', 'team.read'),
  ('planning.absences.manage', 'Planning Absences Manage', 'planning', 'absences.manage')
ON CONFLICT (slug) DO NOTHING;

-- New slugs in the catalog: holders of planning.* need a recompile to get them
-- (inserts into permissions fire no compile trigger).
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

CREATE TABLE IF NOT EXISTS public.planning_absences (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind            text NOT NULL DEFAULT 'vacation'
                  CHECK (kind IN ('vacation', 'sick', 'business_trip', 'other')),
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  status          text NOT NULL DEFAULT 'requested'
                  CHECK (status IN ('requested', 'approved')),
  note            text CHECK (note IS NULL OR char_length(note) <= 500),
  approved_by     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at     timestamptz,
  created_by      uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT planning_absences_dates_check CHECK (end_date >= start_date),
  CONSTRAINT planning_absences_length_check CHECK (end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS planning_absences_org_range_idx
  ON public.planning_absences (organization_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS planning_absences_user_idx
  ON public.planning_absences (user_id, start_date);

-- Who may see one person's absences in an organization.
CREATE OR REPLACE FUNCTION public.planning_can_read_absences(p_org_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.is_org_member(p_org_id)
     AND public.has_permission(p_org_id, 'planning.read')
     AND (p_user_id = auth.uid()
          OR public.has_permission(p_org_id, 'planning.team.read')
          OR public.has_permission(p_org_id, 'planning.absences.manage'));
$function$;

REVOKE ALL ON FUNCTION public.planning_can_read_absences(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_can_read_absences(uuid, uuid) TO authenticated;

-- Stamps approval and keeps fields a client must not set.
CREATE OR REPLACE FUNCTION public.planning_absences_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_manager boolean := public.has_permission(NEW.organization_id, 'planning.absences.manage');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.organization_id := OLD.organization_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := now();

  -- The person must belong to the organization.
  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = NEW.organization_id
      AND om.user_id = NEW.user_id
      AND om.status = 'active'
      AND om.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'planning_absence_user_not_member' USING ERRCODE = '23514';
  END IF;

  -- A manager's entries are approved; nobody else can approve.
  IF v_manager AND (TG_OP = 'INSERT' OR NEW.status = 'approved') THEN
    NEW.status := 'approved';
  ELSIF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status <> 'approved') THEN
    RAISE EXCEPTION 'planning_absence_approve_denied' USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'approved' THEN
    IF TG_OP = 'INSERT' OR OLD.status <> 'approved' THEN
      NEW.approved_by := auth.uid();
      NEW.approved_at := now();
    ELSE
      NEW.approved_by := OLD.approved_by;
      NEW.approved_at := OLD.approved_at;
    END IF;
  ELSE
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS planning_absences_guard ON public.planning_absences;
CREATE TRIGGER planning_absences_guard
  BEFORE INSERT OR UPDATE ON public.planning_absences
  FOR EACH ROW EXECUTE FUNCTION public.planning_absences_guard();

ALTER TABLE public.planning_absences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS planning_absences_select ON public.planning_absences;
CREATE POLICY planning_absences_select ON public.planning_absences
  FOR SELECT TO authenticated
  USING (public.planning_can_read_absences(organization_id, user_id));

DROP POLICY IF EXISTS planning_absences_insert ON public.planning_absences;
CREATE POLICY planning_absences_insert ON public.planning_absences
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.read')
    AND (user_id = auth.uid()
         OR public.has_permission(organization_id, 'planning.absences.manage'))
  );

DROP POLICY IF EXISTS planning_absences_update ON public.planning_absences;
CREATE POLICY planning_absences_update ON public.planning_absences
  FOR UPDATE TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.read')
    AND ((user_id = auth.uid() AND status = 'requested')
         OR public.has_permission(organization_id, 'planning.absences.manage'))
  )
  WITH CHECK (
    public.is_org_member(organization_id)
    AND (user_id = auth.uid()
         OR public.has_permission(organization_id, 'planning.absences.manage'))
  );

DROP POLICY IF EXISTS planning_absences_delete ON public.planning_absences;
CREATE POLICY planning_absences_delete ON public.planning_absences
  FOR DELETE TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND public.has_permission(organization_id, 'planning.read')
    AND ((user_id = auth.uid() AND status = 'requested')
         OR public.has_permission(organization_id, 'planning.absences.manage'))
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.planning_absences TO authenticated;
REVOKE ALL ON public.planning_absences FROM anon;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'planning_absences'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.planning_absences;
  END IF;
END
$$;
