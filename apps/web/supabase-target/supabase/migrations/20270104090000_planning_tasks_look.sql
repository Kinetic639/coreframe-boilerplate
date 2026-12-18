-- Zadania: wygląd zadania (ikona i kolor), jak w notatkach.
--
-- * planning_tasks.icon / color: ikona (nazwa ikony z zestawu aplikacji) i kolor
--   (#RRGGBB). Puste = zadanie wygląda jak dotąd. Zmienia je ten, kto może
--   edytować zadanie (dotychczasowe polityki planning_tasks).
-- * Presety użytkownika są wspólne z notatkami (planning_note_look_presets).

ALTER TABLE public.planning_tasks
  ADD COLUMN IF NOT EXISTS icon text,
  ADD COLUMN IF NOT EXISTS color text;

ALTER TABLE public.planning_tasks
  DROP CONSTRAINT IF EXISTS planning_tasks_icon_check,
  ADD CONSTRAINT planning_tasks_icon_check CHECK (icon IS NULL OR icon ~ '^[A-Za-z0-9]{1,48}$'),
  DROP CONSTRAINT IF EXISTS planning_tasks_color_check,
  ADD CONSTRAINT planning_tasks_color_check CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$');

-- Kopia zadania (także następne wystąpienie zadania cyklicznego) zachowuje jego wygląd
-- razem z okładką ('cover'). Reszta funkcji bez zmian względem 20261116200000.
CREATE OR REPLACE FUNCTION public.planning_copy_task(
  p_task_id     uuid,
  p_column_id   uuid,
  p_position    integer DEFAULT NULL,
  p_title       text    DEFAULT NULL,
  p_keep        text[]  DEFAULT ARRAY['description','labels','checklists','assignee','dates','cover','priority','fields'],
  p_as_template boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_src    public.planning_tasks%ROWTYPE;
  v_board  uuid;
  v_new    uuid;
  v_pos    integer;
  v_label  record;
  v_target uuid;
  v_list   record;
  v_list_new uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_src FROM public.planning_tasks
  WHERE id = p_task_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.board_id INTO v_board
  FROM public.planning_kanban_columns c
  WHERE c.id = p_column_id AND c.deleted_at IS NULL AND c.archived_at IS NULL
    AND c.organization_id = v_src.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Board column not found' USING ERRCODE = '23503';
  END IF;

  SELECT coalesce(max(t.board_position), -1) + 1 INTO v_pos
  FROM public.planning_tasks t
  WHERE t.column_id = p_column_id AND t.deleted_at IS NULL;

  INSERT INTO public.planning_tasks (
    organization_id, branch_id, board_id, column_id, board_position, is_inbox,
    title, description_plain, description_rich, status, priority, assigned_to,
    due_at, due_has_time, calendar_all_day, calendar_start_date, calendar_end_date,
    calendar_start_at, calendar_end_at, calendar_timezone,
    label, label_color, cover_color, icon, color, is_template, created_by, updated_by
  ) VALUES (
    v_src.organization_id, v_src.branch_id, v_board, p_column_id, v_pos, false,
    left(coalesce(nullif(btrim(p_title), ''), v_src.title), 300),
    CASE WHEN 'description' = ANY (p_keep) THEN v_src.description_plain END,
    CASE WHEN 'description' = ANY (p_keep) THEN v_src.description_rich END,
    'open',
    CASE WHEN 'priority' = ANY (p_keep) THEN v_src.priority ELSE 'normal' END,
    CASE WHEN 'assignee' = ANY (p_keep) THEN v_src.assigned_to END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.due_at END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.due_has_time ELSE false END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_all_day END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_start_date END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_end_date END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_start_at END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_end_at END,
    CASE WHEN 'dates' = ANY (p_keep) THEN v_src.calendar_timezone END,
    CASE WHEN 'labels' = ANY (p_keep) AND v_src.board_id = v_board THEN v_src.label END,
    CASE WHEN 'labels' = ANY (p_keep) AND v_src.board_id = v_board THEN v_src.label_color END,
    CASE WHEN 'cover' = ANY (p_keep) THEN v_src.cover_color END,
    CASE WHEN 'cover' = ANY (p_keep) THEN v_src.icon END,
    CASE WHEN 'cover' = ANY (p_keep) THEN v_src.color END,
    coalesce(p_as_template, false),
    v_uid, v_uid
  )
  RETURNING id INTO v_new;

  IF 'labels' = ANY (p_keep) THEN
    FOR v_label IN
      SELECT l.id, l.board_id, l.name, l.color, l.position
      FROM public.planning_task_labels tl
      JOIN public.planning_kanban_board_labels l ON l.id = tl.label_id
      WHERE tl.task_id = p_task_id
      ORDER BY l.position
    LOOP
      IF v_label.board_id = v_board THEN
        v_target := v_label.id;
      ELSE
        SELECT l.id INTO v_target
        FROM public.planning_kanban_board_labels l
        WHERE l.board_id = v_board AND lower(btrim(l.name)) = lower(btrim(v_label.name))
        ORDER BY l.position
        LIMIT 1;
        IF v_target IS NULL THEN
          BEGIN
            INSERT INTO public.planning_kanban_board_labels (organization_id, board_id, name, color, position, created_by)
            SELECT v_src.organization_id, v_board, v_label.name, v_label.color,
                   coalesce(max(l.position), -1) + 1, v_uid
            FROM public.planning_kanban_board_labels l WHERE l.board_id = v_board
            RETURNING id INTO v_target;
          EXCEPTION WHEN insufficient_privilege THEN
            -- May not add labels to that board: the copy goes without this one.
            v_target := NULL;
          END;
        END IF;
      END IF;
      IF v_target IS NOT NULL THEN
        INSERT INTO public.planning_task_labels (task_id, label_id, organization_id)
        VALUES (v_new, v_target, v_src.organization_id)
        ON CONFLICT DO NOTHING;
      END IF;
      v_target := NULL;
    END LOOP;
  END IF;

  IF 'checklists' = ANY (p_keep) THEN
    FOR v_list IN
      SELECT * FROM public.planning_task_checklists
      WHERE task_id = p_task_id ORDER BY position, created_at
    LOOP
      INSERT INTO public.planning_task_checklists (organization_id, task_id, title, position, created_by)
      VALUES (v_src.organization_id, v_new, v_list.title, v_list.position, v_uid)
      RETURNING id INTO v_list_new;

      INSERT INTO public.planning_task_checklist_items (
        organization_id, checklist_id, task_id, title, is_done, assigned_to, due_at, position, created_by
      )
      SELECT v_src.organization_id, v_list_new, v_new, i.title, false,
             CASE WHEN 'assignee' = ANY (p_keep) THEN i.assigned_to END,
             CASE WHEN 'dates' = ANY (p_keep) THEN i.due_at END,
             i.position, v_uid
      FROM public.planning_task_checklist_items i
      WHERE i.checklist_id = v_list.id
      ORDER BY i.position, i.created_at;
    END LOOP;
  END IF;

  IF 'fields' = ANY (p_keep) THEN
    PERFORM public._planning_copy_field_values(p_task_id, v_new, v_board);
  END IF;

  IF p_position IS NOT NULL AND p_position < v_pos THEN
    PERFORM public.planning_move_task(v_new, v_board, p_column_id, p_position);
  END IF;

  RETURN v_new;
END;
$$;

REVOKE ALL ON FUNCTION public.planning_copy_task(uuid, uuid, integer, text, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_copy_task(uuid, uuid, integer, text, text[], boolean) TO authenticated;
