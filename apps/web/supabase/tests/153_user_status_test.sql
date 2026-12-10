-- ============================================================================
-- TEST: Activity status (user_status, "Nie przeszkadzać")
-- ============================================================================
-- Users of "Diff Org name": A (e2e), B.
--   - the table is not readable directly; RPCs only
--   - A sets "Nie przeszkadzać" + own text; B sees it through user_statuses
--   - "Nie przeszkadzać" needs an end in the future; too long text is refused
--   - expired parts read as cleared ("auto", no text)
--   - _user_notifications_paused follows "Nie przeszkadzać"
--   - the chat e-mail waits while the reader is in "Nie przeszkadzać"
--   - every member may join the organization's presence channel
-- Everything rolls back.

BEGIN;

SELECT plan(8);

CREATE TEMP TABLE fx (org uuid, a uuid, b uuid);
GRANT SELECT ON fx TO authenticated;
INSERT INTO fx VALUES (
  '9f98fe91-63b8-4986-a2b3-65bdd47684c9',
  'c4a24371-42db-4bb8-ab5e-379ebbf7d9c4', '832858c3-0a9f-4f9f-a230-fc7e47855e78'
);

CREATE TEMP TABLE results (k text, v jsonb);
CREATE TEMP TABLE test_log (seq serial, line text);
GRANT INSERT, SELECT ON results TO authenticated;

CREATE FUNCTION pg_temp.act_as(p_user uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.status_of(p_list jsonb, p_user uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT item FROM jsonb_array_elements(p_list) item WHERE item ->> 'user_id' = p_user::text;
$$;
CREATE FUNCTION pg_temp.conv() RETURNS uuid LANGUAGE sql AS $$
  SELECT (v #>> '{}')::uuid FROM results WHERE k = 'conv';
$$;

INSERT INTO test_log (line) SELECT ok(
  NOT has_table_privilege('authenticated', 'public.user_status', 'SELECT')
    AND NOT has_function_privilege('authenticated', 'public._user_notifications_paused(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.user_status_set(text,timestamptz,text,text,timestamptz)', 'EXECUTE'),
  'user_status is read and written through RPCs only'
);

-- A: "Nie przeszkadzać" for 2 hours + "Na spotkaniu"
SELECT pg_temp.act_as(a) FROM fx;
SET LOCAL ROLE authenticated;
INSERT INTO results SELECT 'set', public.user_status_set('dnd', now() + interval '2 hours', '📅', '  Na   spotkaniu ', now() + interval '1 hour');
INSERT INTO results SELECT 'presence_a', to_jsonb(public.can_use_chat_topic('org:' || org::text || ':presence', true)) FROM fx;
RESET ROLE;

-- B reads the organization
SELECT pg_temp.act_as(b) FROM fx;
SET LOCAL ROLE authenticated;
INSERT INTO results SELECT 'seen_by_b', public.user_statuses(org) FROM fx;
RESET ROLE;

INSERT INTO test_log (line) SELECT is(
  (SELECT (s ->> 'availability') || '|' || (s ->> 'emoji') || '|' || (s ->> 'text')
   FROM results, fx, LATERAL pg_temp.status_of(v, fx.a) s WHERE k = 'seen_by_b'),
  'dnd|📅|Na spotkaniu',
  'another member sees "Nie przeszkadzać" and the own status (text tidied)'
);

INSERT INTO test_log (line) SELECT ok(
  (SELECT public._user_notifications_paused(a) FROM fx)
    AND NOT (SELECT public._user_notifications_paused(b) FROM fx),
  'notifications are paused only for the person in "Nie przeszkadzać"'
);

-- Validation
SELECT pg_temp.act_as(a) FROM fx;
SET LOCAL ROLE authenticated;
INSERT INTO test_log (line) SELECT throws_ok(
  $$ SELECT public.user_status_set('dnd', NULL, NULL, NULL, NULL) $$,
  '22023', NULL, '"Nie przeszkadzać" needs an end'
);
INSERT INTO test_log (line) SELECT throws_ok(
  $$ SELECT public.user_status_set('auto', NULL, NULL, repeat('x', 81), NULL) $$,
  '22001', NULL, 'status text over 80 characters is refused'
);
RESET ROLE;

-- Expired parts read as cleared
UPDATE user_status SET availability_until = now() - interval '1 minute', text_until = now() - interval '1 minute'
WHERE user_id = (SELECT a FROM fx);
SELECT pg_temp.act_as(b) FROM fx;
SET LOCAL ROLE authenticated;
INSERT INTO results SELECT 'expired', public.user_statuses(org) FROM fx;
RESET ROLE;
INSERT INTO test_log (line) SELECT is(
  (SELECT (s ->> 'availability') || '|' || coalesce(s ->> 'text', '-')
   FROM results, fx, LATERAL pg_temp.status_of(v, fx.a) s WHERE k = 'expired'),
  'auto|-',
  'an expired state and text read as cleared'
);

-- The chat e-mail waits while B is in "Nie przeszkadzać"
UPDATE user_preferences SET notification_settings = '{}'::jsonb WHERE user_id IN (SELECT a FROM fx UNION SELECT b FROM fx);
SELECT pg_temp.act_as(a) FROM fx;
SET LOCAL ROLE authenticated;
INSERT INTO results SELECT 'conv', to_jsonb(public.chat_open_direct(org, b)) FROM fx;
INSERT INTO results SELECT 'msg', to_jsonb((public.chat_send(pg_temp.conv(), '153 wiadomość')).id);
RESET ROLE;
UPDATE chat_messages SET created_at = clock_timestamp() - interval '20 minutes'
WHERE id = (SELECT (v #>> '{}')::uuid FROM results WHERE k = 'msg');
UPDATE chat_members SET last_read_at = now() - interval '2 hours', last_emailed_at = NULL
WHERE conversation_id = pg_temp.conv();
INSERT INTO user_status (user_id, availability, availability_until)
SELECT b, 'dnd', now() + interval '1 hour' FROM fx
ON CONFLICT (user_id) DO UPDATE SET availability = 'dnd', availability_until = EXCLUDED.availability_until;

INSERT INTO results SELECT 'claim_dnd', coalesce(jsonb_agg(item), '[]'::jsonb)
FROM jsonb_array_elements(public.chat_email_claim(500)) item
WHERE item ->> 'conversation_id' = pg_temp.conv()::text;
UPDATE user_status SET availability = 'auto', availability_until = NULL WHERE user_id = (SELECT b FROM fx);
INSERT INTO results SELECT 'claim_after', coalesce(jsonb_agg(item), '[]'::jsonb)
FROM jsonb_array_elements(public.chat_email_claim(500)) item
WHERE item ->> 'conversation_id' = pg_temp.conv()::text;

INSERT INTO test_log (line) SELECT is(
  (SELECT (SELECT jsonb_array_length(v) FROM results WHERE k = 'claim_dnd')::text || ','
       || (SELECT jsonb_array_length(v) FROM results WHERE k = 'claim_after')::text),
  '0,1', 'the chat e-mail waits during "Nie przeszkadzać" and goes after it'
);

INSERT INTO test_log (line) SELECT is(
  (SELECT v FROM results WHERE k = 'presence_a'), 'true'::jsonb,
  'a member may use the organization presence channel'
);

DO $$
BEGIN
  RAISE EXCEPTION 'PGTAP 153 (rolled back): not ok = %, total = %. Failing: %',
    (SELECT count(*) FILTER (WHERE line NOT LIKE 'ok %') FROM test_log),
    (SELECT count(*) FROM test_log),
    COALESCE((SELECT string_agg(split_part(line, E'\n', 1), ' | ' ORDER BY seq)
              FROM test_log WHERE line NOT LIKE 'ok %'), 'none');
END $$;

ROLLBACK;
