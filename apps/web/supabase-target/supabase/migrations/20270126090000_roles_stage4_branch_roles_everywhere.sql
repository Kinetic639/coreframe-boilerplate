-- =============================================================================
-- Roles stage 4: a role given in a branch works in every module
-- =============================================================================
-- Until now most module policies asked has_permission(org, slug), which only
-- counts grants for the whole organization (branch_id IS NULL). A person whose
-- role was given in one branch (e.g. "Magazynier" in Gdańsk) saw the module in
-- the app, but the database returned no products, parties, sessions or boards.
--
-- The rule from here on:
--   * a row that belongs to a branch needs the permission in the organization
--     or in that branch (has_branch_permission);
--   * a row shared by the whole organization (no branch: catalogs, parties,
--     org-wide tasks) needs the permission in the organization or in any of the
--     person's branches (has_permission_anywhere);
--   * a child row (a board's card, a session's line, a ticket's comment) follows
--     the branch of its parent;
--   * organization settings stay organization-only: *.settings.manage,
--     helpdesk.ticket-types.manage, planning.absences.manage,
--     planning.resources.manage, and writes to *_settings tables.
--
-- Policies are rewritten in place (ALTER POLICY), only in module tables and only
-- where a call has_permission(<own org column>, '<slug>') appears at the top
-- level of the policy. Calls inside sub-queries are left alone: those read other
-- tables that have their own policies.
-- =============================================================================

-- 1. Helpers ------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.has_permission_anywhere(p_org_id uuid, p_permission_slug text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_effective_permissions
    WHERE user_id               = auth.uid()
      AND organization_id       = p_org_id
      AND permission_slug_exact = p_permission_slug
  );
$$;

COMMENT ON FUNCTION public.has_permission_anywhere(uuid, text) IS
  'True when the caller holds the permission for the whole organization or in at least one branch. For data shared by the organization.';

CREATE OR REPLACE FUNCTION public.has_row_permission(p_org_id uuid, p_branch_id uuid, p_permission_slug text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE
    WHEN p_branch_id IS NULL THEN public.has_permission_anywhere(p_org_id, p_permission_slug)
    ELSE public.has_branch_permission(p_org_id, p_branch_id, p_permission_slug)
  END;
$$;

COMMENT ON FUNCTION public.has_row_permission(uuid, uuid, text) IS
  'Permission for one row: a branch row needs the permission in the organization or that branch; a row without a branch needs it anywhere in the organization.';

-- Branch of a parent row, for child tables without their own branch_id.
CREATE OR REPLACE FUNCTION public.planning_board_branch_id(p_board_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT branch_id FROM public.planning_kanban_boards WHERE id = p_board_id; $$;

CREATE OR REPLACE FUNCTION public.wdd_session_branch_id(p_session_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT branch_id FROM public.wdd_matcher_sessions WHERE id = p_session_id; $$;

CREATE OR REPLACE FUNCTION public.helpdesk_ticket_branch_id(p_ticket_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT branch_id FROM public.helpdesk_tickets WHERE id = p_ticket_id; $$;

REVOKE ALL ON FUNCTION public.has_permission_anywhere(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_row_permission(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.planning_board_branch_id(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.wdd_session_branch_id(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.helpdesk_ticket_branch_id(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission_anywhere(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_row_permission(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.planning_board_branch_id(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.wdd_session_branch_id(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.helpdesk_ticket_branch_id(uuid) TO authenticated, service_role;

-- 2. The rewrite of one policy expression -------------------------------------
-- p_scope: 'row' (the table has branch_id), 'anywhere' (shared data) or the
-- SQL that gives the parent's branch, e.g. 'wdd_session_branch_id(session_id)'.
-- Organization-only slugs never match the pattern, so they keep has_permission.

CREATE OR REPLACE FUNCTION public._stage4_rewrite_expr(p_expr text, p_scope text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_expr IS NULL THEN NULL
    ELSE regexp_replace(
      p_expr,
      '(^|[^._a-z])has_permission\((organization_id|org_id), (''(?![^'']*\.settings\.manage'')(?!helpdesk\.ticket-types\.manage'')(?!planning\.absences\.manage'')(?!planning\.resources\.manage'')[^'']+''::text)\)',
      CASE p_scope
        WHEN 'anywhere' THEN '\1has_permission_anywhere(\2, \3)'
        WHEN 'row'      THEN '\1has_row_permission(\2, branch_id, \3)'
        ELSE '\1has_row_permission(\2, ' || p_scope || ', \3)'
      END,
      'g'
    )
  END;
$$;

-- 3. Rewrite the module policies ---------------------------------------------

DO $$
DECLARE
  r          record;
  v_scope    text;
  v_using    text;
  v_check    text;
  v_sql      text;
  v_changed  integer := 0;
BEGIN
  FOR r IN
    SELECT p.tablename, p.policyname, p.cmd, p.qual, p.with_check,
           EXISTS (
             SELECT 1 FROM information_schema.columns c
             WHERE c.table_schema = 'public' AND c.table_name = p.tablename AND c.column_name = 'branch_id'
           ) AS has_branch
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename ~ '^(inventory|warehouse|crm|planning|helpdesk|qr|wdd_matcher|workshop|repair|internal_order)_'
      AND coalesce(p.qual, '') || coalesce(p.with_check, '') ~ 'has_permission\((organization_id|org_id), '
  LOOP
    -- Settings tables: anyone with the permission anywhere may read them,
    -- only the organization level may change them.
    IF r.tablename ~ '_settings$' AND r.cmd <> 'SELECT' THEN
      CONTINUE;
    END IF;

    v_scope := CASE
      -- CRM contacts carry their own visibility rules (organization / branch / private).
      WHEN r.tablename = 'crm_contacts' THEN 'anywhere'
      WHEN r.has_branch THEN 'row'
      WHEN r.tablename ~ '^planning_kanban_' THEN 'planning_board_branch_id(board_id)'
      WHEN r.tablename ~ '^wdd_matcher_'     THEN 'wdd_session_branch_id(session_id)'
      WHEN r.tablename = 'helpdesk_ticket_comments' THEN 'helpdesk_ticket_branch_id(ticket_id)'
      ELSE 'anywhere'
    END;

    v_using := public._stage4_rewrite_expr(r.qual, v_scope);
    v_check := public._stage4_rewrite_expr(r.with_check, v_scope);

    IF v_using IS NOT DISTINCT FROM r.qual AND v_check IS NOT DISTINCT FROM r.with_check THEN
      CONTINUE;
    END IF;

    v_sql := format('ALTER POLICY %I ON public.%I', r.policyname, r.tablename);
    IF v_using IS NOT NULL THEN
      v_sql := v_sql || ' USING (' || v_using || ')';
    END IF;
    IF v_check IS NOT NULL THEN
      v_sql := v_sql || ' WITH CHECK (' || v_check || ')';
    END IF;
    EXECUTE v_sql;
    v_changed := v_changed + 1;
  END LOOP;

  RAISE NOTICE 'stage 4: % module policies now honour branch roles', v_changed;
END;
$$;

DROP FUNCTION public._stage4_rewrite_expr(text, text);

-- 4. Functions used by module policies ----------------------------------------

-- Org-wide tasks: the permission anywhere in the organization is enough.
CREATE OR REPLACE FUNCTION public.can_edit_planning_task(p_task uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.planning_tasks t
    WHERE t.id = p_task
      AND t.deleted_at IS NULL
      AND public.has_row_permission(t.organization_id, t.branch_id, 'planning.tasks.update')
      AND (t.board_id IS NULL OR public.can_edit_planning_board(t.board_id))
  );
$$;

-- Reading the planner is allowed from a branch role; seeing other people's
-- absences stays with organization-level team access.
CREATE OR REPLACE FUNCTION public.planning_can_read_absences(p_org_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.is_org_member(p_org_id)
     AND public.has_permission_anywhere(p_org_id, 'planning.read')
     AND (p_user_id = auth.uid()
          OR public.has_permission(p_org_id, 'planning.team.read')
          OR public.has_permission(p_org_id, 'planning.absences.manage'));
$$;

CREATE OR REPLACE FUNCTION public.crm_can_quick_create_party(p_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.is_org_member(p_org)
    AND (
      public.has_permission_anywhere(p_org, 'crm.parties.create')
      OR public.has_permission_anywhere(p_org, 'crm.parties.quick_create')
    );
$$;

-- Comments: reading a comment follows the same rule as reading its target.
DO $$
DECLARE
  v_def text;
  v_new text;
  v_pair text[];
  v_pairs text[][] := ARRAY[
    ARRAY['public.has_permission(t.organization_id, ''planning.tasks.read'')',
          'public.has_row_permission(t.organization_id, t.branch_id, ''planning.tasks.read'')'],
    ARRAY['public.has_permission(c.organization_id, ''planning.boards.read'')',
          'public.has_row_permission(c.organization_id, public.planning_board_branch_id(c.board_id), ''planning.boards.read'')'],
    ARRAY['NOT public.has_permission(p_org_id, ''crm.parties.read'')',
          'NOT public.has_permission_anywhere(p_org_id, ''crm.parties.read'')'],
    ARRAY['public.has_permission(c.organization_id, ''crm.contacts.read'')',
          'public.has_permission_anywhere(c.organization_id, ''crm.contacts.read'')']
  ];
BEGIN
  IF to_regprocedure('public.can_access_comment_target(uuid,text,uuid,text,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef('public.can_access_comment_target(uuid,text,uuid,text,text)'::regprocedure);
  v_new := v_def;
  FOREACH v_pair SLICE 1 IN ARRAY v_pairs LOOP
    IF position(v_pair[1] IN v_new) = 0 THEN
      RAISE EXCEPTION 'stage 4: can_access_comment_target no longer contains %', v_pair[1];
    END IF;
    v_new := replace(v_new, v_pair[1], v_pair[2]);
  END LOOP;
  EXECUTE v_new;
END;
$$;
