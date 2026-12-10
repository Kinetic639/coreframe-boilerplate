-- =============================================================================
-- Planning: notes pinned on the Start screen.
--
-- A note is a rich-text document (Tiptap JSON, tables included) that lives in
-- one branch. Who sees it is its scope:
--   * private  its author only
--   * branch   everyone with planning.notes.read in that branch; the author
--              decides whether the branch may also edit it (branch_can_edit)
--   * people   its author and the people added to it, each with read or edit
--              rights (planning_note_shares)
--
-- Two kinds of pins:
--   * pinned_for_audience: the note shows on the Start screen of everyone who
--     can see it. Pinning and unpinning someone else's note takes
--     planning.notes.publish in the note's branch; at most 6 per branch.
--   * a personal pin (planning_note_user_state.pinned): anyone pins any note
--     they can see on their own Start.
--
-- "Ważne" (is_important) puts an audience pin on top of the Start screen and
-- takes planning.notes.important. Its author decides whether recipients may
-- hide it (important_dismissible); show_until ends it.
--
-- card_wide makes the note's Start card two columns wide (tables). Each person
-- arranges their own Start: planning_note_user_state.pin_order orders every
-- note on it, pinned for the audience or personally (NULL = not arranged).
--
-- A recipient never deletes someone else's note: they hide it on their own
-- Start (hidden_version). A hidden note comes back when its content changes.
--
-- Saving checks the version the editor started from: the app updates
-- "WHERE id = … AND version = …" and treats 0 rows as a conflict. Every change
-- of title or content bumps version and keeps the old text in
-- planning_note_revisions.
--
-- Permissions (new; the org owner gets them through planning.*):
--   planning.notes.read, planning.notes.create   roles that read boards
--   planning.notes.publish, planning.notes.important
--                                                roles that manage planning
--   planning.notes.manage                        archive any shared note
-- =============================================================================

INSERT INTO public.permissions (slug, name, category, action)
VALUES
  ('planning.notes.read', 'Planning Notes Read', 'planning', 'notes.read'),
  ('planning.notes.create', 'Planning Notes Create', 'planning', 'notes.create'),
  ('planning.notes.publish', 'Planning Notes Pin For Branch', 'planning', 'notes.publish'),
  ('planning.notes.important', 'Planning Notes Mark Important', 'planning', 'notes.important'),
  ('planning.notes.manage', 'Planning Notes Manage', 'planning', 'notes.manage')
ON CONFLICT (slug) DO NOTHING;

-- Everyone who reads boards reads and writes notes. Roles with planning.*
-- already match the new slugs; a separate row would give the compiler the
-- same slug twice.
INSERT INTO public.role_permissions (role_id, permission_id, allowed)
SELECT DISTINCT rp.role_id, np.id, true
FROM public.role_permissions rp
JOIN public.permissions p ON p.id = rp.permission_id
JOIN public.roles r ON r.id = rp.role_id AND r.deleted_at IS NULL
CROSS JOIN (
  SELECT id FROM public.permissions
  WHERE slug IN ('planning.notes.read', 'planning.notes.create')
) np
WHERE rp.deleted_at IS NULL
  AND rp.allowed
  AND p.slug = 'planning.boards.read'
  AND NOT EXISTS (
    SELECT 1
    FROM public.role_permissions w
    JOIN public.permissions wp ON wp.id = w.permission_id
    WHERE w.role_id = rp.role_id
      AND w.deleted_at IS NULL
      AND wp.slug = 'planning.*'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Managers (roles that manage planning settings) pin for the branch and mark
-- notes as important. Anyone else gets it in the role settings.
INSERT INTO public.role_permissions (role_id, permission_id, allowed)
SELECT DISTINCT rp.role_id, np.id, true
FROM public.role_permissions rp
JOIN public.permissions p ON p.id = rp.permission_id
JOIN public.roles r ON r.id = rp.role_id AND r.deleted_at IS NULL
CROSS JOIN (
  SELECT id FROM public.permissions
  WHERE slug IN ('planning.notes.publish', 'planning.notes.important')
) np
WHERE rp.deleted_at IS NULL
  AND rp.allowed
  AND p.slug = 'planning.settings.manage'
  AND NOT EXISTS (
    SELECT 1
    FROM public.role_permissions w
    JOIN public.permissions wp ON wp.id = w.permission_id
    WHERE w.role_id = rp.role_id
      AND w.deleted_at IS NULL
      AND wp.slug = 'planning.*'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- New slugs in the catalog: holders of planning.* need a recompile to get
-- them (inserts into permissions fire no compile trigger).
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

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.planning_notes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id             uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  title                 text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  content               jsonb NOT NULL DEFAULT '{"type":"doc","content":[]}'::jsonb
                        CHECK (jsonb_typeof(content) = 'object' AND pg_column_size(content) <= 400000),
  content_text          text NOT NULL DEFAULT ''
                        CHECK (char_length(content_text) <= 100000),
  scope                 text NOT NULL DEFAULT 'private'
                        CHECK (scope IN ('private', 'branch', 'people')),
  branch_can_edit       boolean NOT NULL DEFAULT false,
  pinned_for_audience   boolean NOT NULL DEFAULT false,
  pinned_by             uuid REFERENCES public.users(id) ON DELETE SET NULL,
  pinned_at             timestamptz,
  is_important          boolean NOT NULL DEFAULT false,
  important_dismissible boolean NOT NULL DEFAULT true,
  show_until            timestamptz,
  card_wide             boolean NOT NULL DEFAULT false,
  version               integer NOT NULL DEFAULT 1,
  created_by            uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  content_updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  CONSTRAINT planning_notes_private_unpinned_check
    CHECK (scope <> 'private' OR (NOT pinned_for_audience AND NOT branch_can_edit)),
  CONSTRAINT planning_notes_important_pinned_check
    CHECK (NOT is_important OR pinned_for_audience)
);

CREATE INDEX IF NOT EXISTS planning_notes_branch_idx
  ON public.planning_notes (organization_id, branch_id, updated_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS planning_notes_author_idx
  ON public.planning_notes (created_by, updated_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS planning_notes_pinned_idx
  ON public.planning_notes (organization_id, branch_id)
  WHERE deleted_at IS NULL AND pinned_for_audience;

CREATE TABLE IF NOT EXISTS public.planning_note_shares (
  note_id         uuid NOT NULL REFERENCES public.planning_notes(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  can_edit        boolean NOT NULL DEFAULT false,
  added_by        uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, user_id)
);

CREATE INDEX IF NOT EXISTS planning_note_shares_user_idx
  ON public.planning_note_shares (organization_id, user_id);

-- The reader's own state: a personal pin, its order, and hiding a note from
-- their Start (hidden_version = the version they hid).
CREATE TABLE IF NOT EXISTS public.planning_note_user_state (
  note_id        uuid NOT NULL REFERENCES public.planning_notes(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  pinned         boolean NOT NULL DEFAULT false,
  pin_order      integer,
  hidden_version integer,
  hidden_at      timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, user_id)
);

CREATE INDEX IF NOT EXISTS planning_note_user_state_user_idx
  ON public.planning_note_user_state (user_id) WHERE pinned;

CREATE TABLE IF NOT EXISTS public.planning_note_revisions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id         uuid NOT NULL REFERENCES public.planning_notes(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  version         integer NOT NULL,
  title           text NOT NULL,
  content         jsonb NOT NULL,
  edited_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  edited_at       timestamptz NOT NULL,
  UNIQUE (note_id, version)
);

-- ---------------------------------------------------------------------------
-- 2. The current user's access to a note
-- ---------------------------------------------------------------------------

-- 'owner' | 'editor' | 'viewer', or NULL when the user cannot see the note.
-- Ignores deleted_at (callers check it where it matters).
CREATE OR REPLACE FUNCTION public.planning_note_access(p_note_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_note  RECORD;
  v_share boolean;
BEGIN
  IF v_uid IS NULL OR p_note_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT n.organization_id, n.branch_id, n.created_by, n.scope, n.branch_can_edit
    INTO v_note
  FROM public.planning_notes n
  WHERE n.id = p_note_id;

  IF NOT FOUND OR NOT public.is_org_member(v_note.organization_id) THEN
    RETURN NULL;
  END IF;

  IF v_note.created_by = v_uid THEN
    RETURN 'owner';
  END IF;

  IF v_note.scope = 'private' THEN
    RETURN NULL;
  END IF;

  SELECT s.can_edit INTO v_share
  FROM public.planning_note_shares s
  WHERE s.note_id = p_note_id AND s.user_id = v_uid;

  IF FOUND THEN
    RETURN CASE WHEN v_share THEN 'editor' ELSE 'viewer' END;
  END IF;

  IF v_note.scope = 'branch' THEN
    IF public.has_branch_permission(v_note.organization_id, v_note.branch_id, 'planning.notes.manage') THEN
      RETURN 'editor';
    END IF;
    IF public.has_branch_permission(v_note.organization_id, v_note.branch_id, 'planning.notes.read') THEN
      RETURN CASE WHEN v_note.branch_can_edit THEN 'editor' ELSE 'viewer' END;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.planning_note_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_note_access(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Guards
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.planning_notes_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_owner   boolean;
  v_pinned  integer;
BEGIN
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.content_updated_at := now();
    NEW.updated_by := coalesce(v_uid, NEW.created_by);
    IF NEW.pinned_for_audience THEN
      NEW.pinned_by := coalesce(v_uid, NEW.created_by);
      NEW.pinned_at := now();
    ELSE
      NEW.pinned_by := NULL;
      NEW.pinned_at := NULL;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = NEW.branch_id AND b.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'Branch belongs to another organization' USING ERRCODE = '23514';
    END IF;
  ELSE
    NEW.id := OLD.id;
    NEW.organization_id := OLD.organization_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
    NEW.version := OLD.version;
    NEW.content_updated_at := OLD.content_updated_at;
    NEW.pinned_by := OLD.pinned_by;
    NEW.pinned_at := OLD.pinned_at;
    NEW.updated_by := coalesce(v_uid, OLD.updated_by);
  END IF;

  -- Service-role and maintenance writes have no user.
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_owner := (TG_OP = 'INSERT') OR OLD.created_by = v_uid;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW.scope IS DISTINCT FROM OLD.scope
        OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
        OR NEW.branch_can_edit IS DISTINCT FROM OLD.branch_can_edit)
      AND NOT v_owner THEN
      RAISE EXCEPTION 'Only the author changes who sees the note' USING ERRCODE = '42501';
    END IF;

    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
      AND NOT v_owner
      AND NOT public.has_branch_permission(OLD.organization_id, OLD.branch_id, 'planning.notes.manage') THEN
      RAISE EXCEPTION 'Only the author archives the note' USING ERRCODE = '42501';
    END IF;

    IF NEW.title IS DISTINCT FROM OLD.title OR NEW.content IS DISTINCT FROM OLD.content THEN
      NEW.version := OLD.version + 1;
      NEW.content_updated_at := now();
    END IF;
  END IF;

  -- Pinning for the audience. Pinning takes planning.notes.publish; the
  -- author may always take their own pin off.
  IF TG_OP = 'INSERT' AND NEW.pinned_for_audience
     OR TG_OP = 'UPDATE' AND NEW.pinned_for_audience IS DISTINCT FROM OLD.pinned_for_audience THEN
    IF NEW.pinned_for_audience OR NOT v_owner THEN
      IF NOT public.has_branch_permission(NEW.organization_id, NEW.branch_id, 'planning.notes.publish') THEN
        RAISE EXCEPTION 'Pinning for others takes planning.notes.publish' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF NEW.pinned_for_audience THEN
      NEW.pinned_by := v_uid;
      NEW.pinned_at := now();
      SELECT count(*) INTO v_pinned
      FROM public.planning_notes n
      WHERE n.organization_id = NEW.organization_id
        AND n.branch_id = NEW.branch_id
        AND n.pinned_for_audience
        AND n.deleted_at IS NULL
        AND n.id <> NEW.id;
      IF v_pinned >= 6 THEN
        RAISE EXCEPTION 'At most 6 notes are pinned for a branch' USING ERRCODE = 'P0001',
          HINT = 'pin_limit';
      END IF;
    ELSE
      NEW.pinned_by := NULL;
      NEW.pinned_at := NULL;
      NEW.is_important := false;
    END IF;
  END IF;

  -- Moving a pinned note to another branch counts against that branch too.
  IF TG_OP = 'UPDATE' AND NEW.pinned_for_audience AND OLD.pinned_for_audience
     AND NEW.branch_id IS DISTINCT FROM OLD.branch_id
     AND NOT public.has_branch_permission(NEW.organization_id, NEW.branch_id, 'planning.notes.publish') THEN
    RAISE EXCEPTION 'Pinning for others takes planning.notes.publish' USING ERRCODE = '42501';
  END IF;

  -- "Ważne": its flags take planning.notes.important; the author may turn
  -- it off on their own note.
  IF TG_OP = 'INSERT' AND NEW.is_important
     OR TG_OP = 'UPDATE' AND (
       NEW.is_important IS DISTINCT FROM OLD.is_important
       OR (NEW.is_important AND (
         NEW.important_dismissible IS DISTINCT FROM OLD.important_dismissible
         OR NEW.show_until IS DISTINCT FROM OLD.show_until))) THEN
    IF NEW.is_important OR NOT v_owner THEN
      IF NOT public.has_branch_permission(NEW.organization_id, NEW.branch_id, 'planning.notes.important') THEN
        RAISE EXCEPTION 'Marking a note as important takes planning.notes.important' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS planning_notes_guard ON public.planning_notes;
CREATE TRIGGER planning_notes_guard
  BEFORE INSERT OR UPDATE ON public.planning_notes
  FOR EACH ROW EXECUTE FUNCTION public.planning_notes_guard();

-- Keep the text that a change replaced.
CREATE OR REPLACE FUNCTION public.planning_notes_keep_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.version <> OLD.version THEN
    INSERT INTO public.planning_note_revisions
      (note_id, organization_id, version, title, content, edited_by, edited_at)
    VALUES
      (OLD.id, OLD.organization_id, OLD.version, OLD.title, OLD.content,
       OLD.updated_by, OLD.content_updated_at)
    ON CONFLICT (note_id, version) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS planning_notes_keep_revision ON public.planning_notes;
CREATE TRIGGER planning_notes_keep_revision
  AFTER UPDATE OF title, content ON public.planning_notes
  FOR EACH ROW EXECUTE FUNCTION public.planning_notes_keep_revision();

-- A share goes to an active member of the note's organization, never to the
-- author, and only on a note shared with people.
CREATE OR REPLACE FUNCTION public.planning_note_shares_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_note RECORD;
BEGIN
  SELECT n.organization_id, n.created_by INTO v_note
  FROM public.planning_notes n
  WHERE n.id = NEW.note_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Note not found' USING ERRCODE = '23503';
  END IF;
  IF NEW.organization_id <> v_note.organization_id THEN
    RAISE EXCEPTION 'Note belongs to another organization' USING ERRCODE = '23514';
  END IF;
  IF NEW.user_id = v_note.created_by THEN
    RAISE EXCEPTION 'The author is not shared their own note' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = v_note.organization_id
      AND m.user_id = NEW.user_id
      AND m.status = 'active'
      AND m.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'User is not an active member of this organization' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.added_by := OLD.added_by;
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.added_by := coalesce(auth.uid(), NEW.added_by);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS planning_note_shares_check ON public.planning_note_shares;
CREATE TRIGGER planning_note_shares_check
  BEFORE INSERT OR UPDATE ON public.planning_note_shares
  FOR EACH ROW EXECUTE FUNCTION public.planning_note_shares_check();

-- Hiding: an important note its author made undismissable stays on Start.
CREATE OR REPLACE FUNCTION public.planning_note_user_state_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_note RECORD;
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.note_id := OLD.note_id;
    NEW.user_id := OLD.user_id;
  END IF;

  IF NEW.hidden_version IS NULL THEN
    NEW.hidden_at := NULL;
    RETURN NEW;
  END IF;

  SELECT n.version, n.is_important, n.important_dismissible, n.created_by
    INTO v_note
  FROM public.planning_notes n
  WHERE n.id = NEW.note_id;

  IF v_note.is_important AND NOT v_note.important_dismissible
     AND v_note.created_by <> NEW.user_id
     AND (TG_OP = 'INSERT' OR OLD.hidden_version IS DISTINCT FROM NEW.hidden_version) THEN
    RAISE EXCEPTION 'This note cannot be hidden' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' OR OLD.hidden_version IS DISTINCT FROM NEW.hidden_version THEN
    NEW.hidden_version := v_note.version;
    NEW.hidden_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS planning_note_user_state_guard ON public.planning_note_user_state;
CREATE TRIGGER planning_note_user_state_guard
  BEFORE INSERT OR UPDATE ON public.planning_note_user_state
  FOR EACH ROW EXECUTE FUNCTION public.planning_note_user_state_guard();

-- ---------------------------------------------------------------------------
-- 4. Policies
-- ---------------------------------------------------------------------------

ALTER TABLE public.planning_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_note_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_note_user_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_note_revisions ENABLE ROW LEVEL SECURITY;

-- No deleted_at here: Postgres checks an updated row against the SELECT
-- policies too, so archiving would be refused. Services filter deleted_at.
DROP POLICY IF EXISTS planning_notes_select ON public.planning_notes;
CREATE POLICY planning_notes_select ON public.planning_notes
  FOR SELECT TO authenticated
  USING (public.planning_note_access(id) IS NOT NULL);

DROP POLICY IF EXISTS planning_notes_insert ON public.planning_notes;
CREATE POLICY planning_notes_insert ON public.planning_notes
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.is_org_member(organization_id)
    AND public.has_branch_permission(organization_id, branch_id, 'planning.notes.create')
  );

-- A publisher may unpin any note of their branch they can see, so the
-- update policy lets them in even as a viewer; the guard keeps them to the
-- pin (scope and archive checks above, content checked here).
DROP POLICY IF EXISTS planning_notes_update ON public.planning_notes;
CREATE POLICY planning_notes_update ON public.planning_notes
  FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.planning_note_access(id) IN ('owner', 'editor')
      OR (
        public.planning_note_access(id) = 'viewer'
        AND public.has_branch_permission(organization_id, branch_id, 'planning.notes.publish')
      )
    )
  )
  WITH CHECK (public.planning_note_access(id) IS NOT NULL);

CREATE OR REPLACE FUNCTION public.planning_notes_viewer_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allowed text[] := ARRAY['pinned_for_audience', 'pinned_by', 'pinned_at', 'is_important',
                            'important_dismissible', 'show_until', 'updated_at', 'updated_by'];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.planning_note_access(OLD.id) IN ('owner', 'editor') THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - v_allowed) IS DISTINCT FROM (to_jsonb(OLD) - v_allowed) THEN
    RAISE EXCEPTION 'Only people who edit the note change its content' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS planning_notes_viewer_guard ON public.planning_notes;
CREATE TRIGGER planning_notes_viewer_guard
  BEFORE UPDATE ON public.planning_notes
  FOR EACH ROW EXECUTE FUNCTION public.planning_notes_viewer_guard();

DROP POLICY IF EXISTS planning_note_shares_select ON public.planning_note_shares;
CREATE POLICY planning_note_shares_select ON public.planning_note_shares
  FOR SELECT TO authenticated
  USING (public.planning_note_access(note_id) IS NOT NULL);

DROP POLICY IF EXISTS planning_note_shares_insert ON public.planning_note_shares;
CREATE POLICY planning_note_shares_insert ON public.planning_note_shares
  FOR INSERT TO authenticated
  WITH CHECK (public.planning_note_access(note_id) = 'owner');

DROP POLICY IF EXISTS planning_note_shares_update ON public.planning_note_shares;
CREATE POLICY planning_note_shares_update ON public.planning_note_shares
  FOR UPDATE TO authenticated
  USING (public.planning_note_access(note_id) = 'owner')
  WITH CHECK (public.planning_note_access(note_id) = 'owner');

DROP POLICY IF EXISTS planning_note_shares_delete ON public.planning_note_shares;
CREATE POLICY planning_note_shares_delete ON public.planning_note_shares
  FOR DELETE TO authenticated
  USING (public.planning_note_access(note_id) = 'owner');

DROP POLICY IF EXISTS planning_note_user_state_select ON public.planning_note_user_state;
CREATE POLICY planning_note_user_state_select ON public.planning_note_user_state
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS planning_note_user_state_insert ON public.planning_note_user_state;
CREATE POLICY planning_note_user_state_insert ON public.planning_note_user_state
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.planning_note_access(note_id) IS NOT NULL);

DROP POLICY IF EXISTS planning_note_user_state_update ON public.planning_note_user_state;
CREATE POLICY planning_note_user_state_update ON public.planning_note_user_state
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.planning_note_access(note_id) IS NOT NULL);

DROP POLICY IF EXISTS planning_note_user_state_delete ON public.planning_note_user_state;
CREATE POLICY planning_note_user_state_delete ON public.planning_note_user_state
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS planning_note_revisions_select ON public.planning_note_revisions;
CREATE POLICY planning_note_revisions_select ON public.planning_note_revisions
  FOR SELECT TO authenticated
  USING (public.planning_note_access(note_id) IN ('owner', 'editor'));

GRANT SELECT, INSERT, UPDATE ON public.planning_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planning_note_shares TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planning_note_user_state TO authenticated;
GRANT SELECT ON public.planning_note_revisions TO authenticated;
REVOKE ALL ON public.planning_notes FROM anon;
REVOKE ALL ON public.planning_note_shares FROM anon;
REVOKE ALL ON public.planning_note_user_state FROM anon;
REVOKE ALL ON public.planning_note_revisions FROM anon;

-- ---------------------------------------------------------------------------
-- 5. The Start screen: notes pinned for me in the active branch
-- ---------------------------------------------------------------------------

-- Runs as the caller, so RLS decides what is visible. Order: important first,
-- then the caller's own arrangement (pin_order), then the newest pin.
CREATE OR REPLACE FUNCTION public.planning_start_notes(p_org_id uuid, p_branch_id uuid)
RETURNS TABLE (
  id                    uuid,
  branch_id             uuid,
  title                 text,
  content               jsonb,
  scope                 text,
  branch_can_edit       boolean,
  pinned_for_audience   boolean,
  is_important          boolean,
  important_dismissible boolean,
  show_until            timestamptz,
  card_wide             boolean,
  version               integer,
  created_by            uuid,
  updated_by            uuid,
  content_updated_at    timestamptz,
  pinned_by_me          boolean,
  pin_order             integer,
  hidden_version        integer,
  access                text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    n.id, n.branch_id, n.title, n.content, n.scope, n.branch_can_edit,
    n.pinned_for_audience, n.is_important, n.important_dismissible, n.show_until,
    n.card_wide, n.version, n.created_by, n.updated_by, n.content_updated_at,
    coalesce(s.pinned, false), s.pin_order, s.hidden_version,
    public.planning_note_access(n.id)
  FROM public.planning_notes n
  LEFT JOIN public.planning_note_user_state s
    ON s.note_id = n.id AND s.user_id = auth.uid()
  WHERE n.organization_id = p_org_id
    AND n.deleted_at IS NULL
    AND (
      coalesce(s.pinned, false)
      OR (
        n.pinned_for_audience
        AND (n.show_until IS NULL OR n.show_until > now())
        AND (n.scope = 'people' OR n.branch_id = p_branch_id)
      )
    )
  ORDER BY
    (n.is_important AND n.pinned_for_audience AND (n.show_until IS NULL OR n.show_until > now())) DESC,
    s.pin_order ASC NULLS LAST,
    CASE WHEN n.pinned_for_audience THEN n.pinned_at END DESC NULLS LAST,
    n.content_updated_at DESC
  LIMIT 30;
$$;

REVOKE ALL ON FUNCTION public.planning_start_notes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_start_notes(uuid, uuid) TO authenticated, service_role;

-- Who pinned, unpinned, shared or archived a note is worth keeping; the text
-- itself is in planning_note_revisions.
DO $$
BEGIN
  PERFORM audit.enable_tracking('public.planning_notes'::regclass,
    ARRAY['content', 'content_text', 'version', 'updated_at', 'content_updated_at']);
  PERFORM audit.enable_tracking('public.planning_note_shares'::regclass);
END
$$;
