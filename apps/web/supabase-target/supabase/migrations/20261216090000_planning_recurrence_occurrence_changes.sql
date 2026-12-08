-- Planning calendar, stage 3: changing one occurrence of a repeating task.
--
-- A repeating task is one row with a rule (planning_tasks.recurrence); the
-- calendar draws its later occurrences, and the next copy is made when the
-- current one is completed (_planning_task_recurrence). This adds:
--
-- 1. recurrence.skip: days the series leaves out (an occurrence moved or
--    changed on its own). Checked by _planning_recurrence_is_valid and skipped
--    by the completion trigger; days that are past get dropped from the copy.
-- 2. planning_reschedule_occurrence(task, occurrence day, new day, scope):
--    'this'      - a separate task for that occurrence on the new day; the
--                  series skips the day.
--    'following' - the series ends the day before; a new series starts on the
--                  new day with the same rule.
--    Runs as the caller (RLS decides), so only someone who may change the
--    task can do it.

create or replace function public._planning_recurrence_is_valid(p_rule jsonb)
returns boolean
language plpgsql
immutable
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_day jsonb;
begin
  if p_rule is null then
    return true;
  end if;
  if jsonb_typeof(p_rule) <> 'object'
     or coalesce(p_rule ->> 'freq', '') not in ('daily', 'weekly', 'monthly', 'yearly') then
    return false;
  end if;
  if p_rule ? 'interval' and not (
    jsonb_typeof(p_rule -> 'interval') = 'number'
    and (p_rule ->> 'interval') ~ '^\d+$'
    and (p_rule ->> 'interval')::int between 1 and 365
  ) then
    return false;
  end if;
  if p_rule ? 'weekdays' then
    if jsonb_typeof(p_rule -> 'weekdays') <> 'array' then
      return false;
    end if;
    for v_day in select * from jsonb_array_elements(p_rule -> 'weekdays') loop
      if jsonb_typeof(v_day) <> 'number' or (v_day #>> '{}') !~ '^[1-7]$' then
        return false;
      end if;
    end loop;
  end if;
  if p_rule ? 'monthday' and not (
    jsonb_typeof(p_rule -> 'monthday') = 'number'
    and (p_rule ->> 'monthday') ~ '^\d+$'
    and (p_rule ->> 'monthday')::int between 1 and 31
  ) then
    return false;
  end if;
  if p_rule ? 'until' and not (
    jsonb_typeof(p_rule -> 'until') = 'string' and (p_rule ->> 'until') ~ '^\d{4}-\d{2}-\d{2}$'
  ) then
    return false;
  end if;
  if p_rule ? 'skip' then
    if jsonb_typeof(p_rule -> 'skip') <> 'array' or jsonb_array_length(p_rule -> 'skip') > 100 then
      return false;
    end if;
    for v_day in select * from jsonb_array_elements(p_rule -> 'skip') loop
      if jsonb_typeof(v_day) <> 'string' or (v_day #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
        return false;
      end if;
    end loop;
  end if;
  return true;
end;
$function$;

-- The rule without skipped days that are on or before a day (they are past).
create or replace function public._planning_recurrence_prune_skip(p_rule jsonb, p_after date)
returns jsonb
language sql
immutable
set search_path to 'public', 'pg_temp'
as $function$
  select case
    when p_rule is null or not (p_rule ? 'skip') then p_rule
    else (
      select case
        when count(*) = 0 then p_rule - 'skip'
        else jsonb_set(p_rule, '{skip}', jsonb_agg(d order by d))
      end
      from jsonb_array_elements_text(p_rule -> 'skip') d
      where d::date > p_after
    )
  end;
$function$;

-- The next occurrence after a day that the series does not skip.
create or replace function public._planning_next_kept_occurrence(p_rule jsonb, p_from date)
returns date
language plpgsql
immutable
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_next  date := public._planning_next_occurrence(p_rule, p_from);
  v_guard int := 0;
begin
  while v_next is not null
    and coalesce(p_rule -> 'skip', '[]'::jsonb) ? v_next::text
    and v_guard < 2000 loop
    v_next := public._planning_next_occurrence(p_rule, v_next);
    v_guard := v_guard + 1;
  end loop;
  return v_next;
end;
$function$;

-- Completion trigger: as before, but skipped days are passed over and the
-- copy keeps only skipped days still ahead of it.
create or replace function public._planning_task_recurrence()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_uid     uuid := coalesce(auth.uid(), new.updated_by, new.created_by);
  v_anchor  date;
  v_next    date;
  v_today   date := (now() at time zone coalesce(new.calendar_timezone, 'UTC'))::date;
  v_shift   int;
  v_until   date := (new.recurrence ->> 'until')::date;
  v_column  uuid;
  v_new     uuid;
  v_guard   int := 0;
begin
  if new.recurrence is null or new.status <> 'completed'
     or old.status is not distinct from 'completed'
     or new.deleted_at is not null or new.is_template then
    return new;
  end if;

  v_anchor := coalesce(old.due_date, old.due_at::date, old.calendar_start_date, v_today);
  v_next := public._planning_next_kept_occurrence(new.recurrence, v_anchor);
  -- A late completion does not make an overdue copy.
  while v_next is not null and v_next <= v_today and v_guard < 2000 loop
    v_next := public._planning_next_kept_occurrence(new.recurrence, v_next);
    v_guard := v_guard + 1;
  end loop;
  if v_next is null or (v_until is not null and v_next > v_until) then
    -- The series is over.
    new.recurrence := null;
    return new;
  end if;
  v_shift := v_next - v_anchor;

  begin
    if old.column_id is not null and not old.is_inbox then
      select c.id into v_column from public.planning_kanban_columns c
      where c.id = old.column_id and c.deleted_at is null and c.archived_at is null
        and coalesce(c.status_category, 'open') not in ('completed', 'cancelled');
      if v_column is null then
        select c.id into v_column from public.planning_kanban_columns c
        where c.board_id = old.board_id and c.deleted_at is null and c.archived_at is null
          and coalesce(c.status_category, 'open') not in ('completed', 'cancelled')
        order by c.position, c.created_at
        limit 1;
      end if;
    end if;

    if v_column is not null then
      v_new := public.planning_copy_task(
        new.id, v_column, null, null,
        array['description','labels','checklists','assignee','dates','cover','priority','fields'],
        false
      );
    else
      insert into public.planning_tasks (
        organization_id, branch_id, is_inbox, title, description_plain, description_rich,
        status, priority, assigned_to, due_at, due_has_time, calendar_all_day,
        calendar_start_date, calendar_end_date, calendar_start_at, calendar_end_at,
        calendar_timezone, label, label_color, created_by, updated_by
      ) values (
        old.organization_id, old.branch_id, old.is_inbox and old.board_id is null, old.title,
        old.description_plain, old.description_rich, 'open', old.priority, old.assigned_to,
        old.due_at, old.due_has_time, old.calendar_all_day, old.calendar_start_date,
        old.calendar_end_date, old.calendar_start_at, old.calendar_end_at, old.calendar_timezone,
        old.label, old.label_color, v_uid, v_uid
      )
      returning id into v_new;
    end if;

    update public.planning_tasks t set
      due_at = case
        when old.due_at is null then (v_next::timestamp + interval '12 hours') at time zone 'UTC'
        else old.due_at + make_interval(days => v_shift)
      end,
      due_has_time = case when old.due_at is null then false else old.due_has_time end,
      due_date = case when old.due_date is null and old.due_at is null then v_next
                      else coalesce(old.due_date, old.due_at::date) + v_shift end,
      calendar_start_date = old.calendar_start_date + v_shift,
      calendar_end_date = old.calendar_end_date + v_shift,
      calendar_start_at = old.calendar_start_at + make_interval(days => v_shift),
      calendar_end_at = old.calendar_end_at + make_interval(days => v_shift),
      calendar_all_day = old.calendar_all_day,
      calendar_timezone = old.calendar_timezone,
      parent_task_id = old.parent_task_id,
      recurrence = public._planning_recurrence_prune_skip(new.recurrence, v_next)
    where t.id = v_new;

    begin
      insert into public.planning_task_activity (organization_id, task_id, actor_id, activity_type, metadata)
      values (
        old.organization_id, v_new, v_uid, 'recurred_from',
        jsonb_strip_nulls(jsonb_build_object('from_task', old.task_number, 'board_id', old.board_id))
      );
    exception when insufficient_privilege then
      null;
    end;

    new.recurrence := null;
  exception when insufficient_privilege then
    -- No copy: the task is still completed and keeps its rule.
    null;
  end;

  return new;
end;
$function$;

create or replace function public.planning_reschedule_occurrence(
  p_task_id uuid,
  p_occurrence date,
  p_new_day date,
  p_scope text
)
returns uuid
language plpgsql
security invoker
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_task   public.planning_tasks%rowtype;
  v_uid    uuid := auth.uid();
  v_anchor date;
  v_day    date;
  v_guard  int := 0;
  v_shift  int;
  v_new    uuid;
  v_rule   jsonb;
  v_skip   jsonb;
begin
  if p_scope not in ('this', 'following') then
    raise exception 'Unknown scope %', p_scope using errcode = '22023';
  end if;

  select * into v_task from public.planning_tasks
  where id = p_task_id and deleted_at is null
  for update;
  if not found or v_task.recurrence is null then
    raise exception 'Not a repeating task' using errcode = 'P0002';
  end if;

  v_anchor := coalesce(
    v_task.due_date,
    v_task.calendar_start_date,
    (v_task.calendar_start_at at time zone coalesce(v_task.calendar_timezone, 'UTC'))::date
  );
  if v_anchor is null then
    raise exception 'The task has no day' using errcode = '22023';
  end if;

  -- The day must be one of the series' later occurrences.
  v_day := v_anchor;
  loop
    v_day := public._planning_next_kept_occurrence(v_task.recurrence, v_day);
    v_guard := v_guard + 1;
    exit when v_day is null or v_day >= p_occurrence or v_guard > 5000;
  end loop;
  if v_day is distinct from p_occurrence
     or ((v_task.recurrence ->> 'until') is not null
         and p_occurrence > (v_task.recurrence ->> 'until')::date) then
    raise exception 'Not an occurrence of this task' using errcode = '22023';
  end if;

  v_shift := p_new_day - v_anchor;
  v_rule := case when p_scope = 'following'
    then public._planning_recurrence_prune_skip(v_task.recurrence - 'until', p_new_day)
         || case when v_task.recurrence ? 'until'
              then jsonb_build_object('until', v_task.recurrence ->> 'until') else '{}'::jsonb end
    else null end;

  if v_task.column_id is not null and not v_task.is_inbox then
    v_new := public.planning_copy_task(
      v_task.id, v_task.column_id, null, null,
      array['description','labels','checklists','assignee','dates','cover','priority','fields'],
      false
    );
  else
    insert into public.planning_tasks (
      organization_id, branch_id, is_inbox, title, description_plain, description_rich,
      status, priority, assigned_to, due_at, due_has_time, calendar_all_day,
      calendar_start_date, calendar_end_date, calendar_start_at, calendar_end_at,
      calendar_timezone, label, label_color, created_by, updated_by
    ) values (
      v_task.organization_id, v_task.branch_id, v_task.is_inbox and v_task.board_id is null,
      v_task.title, v_task.description_plain, v_task.description_rich, 'open', v_task.priority,
      v_task.assigned_to, v_task.due_at, v_task.due_has_time, v_task.calendar_all_day,
      v_task.calendar_start_date, v_task.calendar_end_date, v_task.calendar_start_at,
      v_task.calendar_end_at, v_task.calendar_timezone, v_task.label, v_task.label_color,
      coalesce(v_uid, v_task.updated_by), coalesce(v_uid, v_task.updated_by)
    )
    returning id into v_new;
  end if;

  update public.planning_tasks t set
    due_at = case
      when v_task.due_at is null then null
      else v_task.due_at + make_interval(days => v_shift)
    end,
    due_has_time = v_task.due_has_time,
    due_date = case when v_task.due_date is null then null else v_task.due_date + v_shift end,
    calendar_start_date = v_task.calendar_start_date + v_shift,
    calendar_end_date = v_task.calendar_end_date + v_shift,
    calendar_start_at = v_task.calendar_start_at + make_interval(days => v_shift),
    calendar_end_at = v_task.calendar_end_at + make_interval(days => v_shift),
    calendar_all_day = v_task.calendar_all_day,
    calendar_timezone = v_task.calendar_timezone,
    parent_task_id = v_task.parent_task_id,
    recurrence = v_rule
  where t.id = v_new;

  if p_scope = 'this' then
    v_skip := coalesce(v_task.recurrence -> 'skip', '[]'::jsonb);
    if not v_skip ? p_occurrence::text then
      v_skip := v_skip || to_jsonb(p_occurrence::text);
    end if;
    update public.planning_tasks
    set recurrence = jsonb_set(v_task.recurrence, '{skip}', v_skip),
        updated_by = coalesce(v_uid, updated_by)
    where id = v_task.id;
  else
    update public.planning_tasks
    set recurrence = public._planning_recurrence_prune_skip(v_task.recurrence, v_anchor - 1)
                     || jsonb_build_object('until', (p_occurrence - 1)::text),
        updated_by = coalesce(v_uid, updated_by)
    where id = v_task.id;
  end if;

  begin
    insert into public.planning_task_activity (organization_id, task_id, actor_id, activity_type, metadata)
    values (
      v_task.organization_id, v_new, v_uid, 'recurred_from',
      jsonb_strip_nulls(jsonb_build_object('from_task', v_task.task_number, 'board_id', v_task.board_id))
    );
  exception when insufficient_privilege then
    null;
  end;

  return v_new;
end;
$function$;

revoke all on function public.planning_reschedule_occurrence(uuid, date, date, text) from public, anon;
grant execute on function public.planning_reschedule_occurrence(uuid, date, date, text) to authenticated;
