-- =============================================================================
-- Activity status: "Dostępny / Zaraz wracam / Nie przeszkadzać / Niedostępny"
-- and a status of one's own (emoji + text, cleared at a set time).
--
-- user_status  one row per user, shared by all of their organizations:
--   availability        auto (from activity), away (set by hand) or dnd
--   availability_until  when a hand-set state ends (dnd always has one)
--   emoji, text         own status ("📅 Na spotkaniu"), text_until clears it
-- Expired values count as cleared when read; nothing has to clean them up.
--
-- Online / idle is not stored: it comes from Realtime Presence on
-- "org:<org>:presence", which every member may now join (before: only with
-- messages.use).
--
-- "Nie przeszkadzać" stops push (dropped, the bell keeps the notification) and
-- holds the e-mails (notifications, unread chats) until it ends.
-- =============================================================================

CREATE TABLE public.user_status (
  user_id             uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  availability        text NOT NULL DEFAULT 'auto' CHECK (availability IN ('auto', 'away', 'dnd')),
  availability_until  timestamptz,
  emoji               text CHECK (emoji IS NULL OR char_length(emoji) BETWEEN 1 AND 16),
  text                text CHECK (text IS NULL OR char_length(text) BETWEEN 1 AND 80),
  text_until          timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (availability <> 'dnd' OR availability_until IS NOT NULL),
  CHECK (availability <> 'auto' OR availability_until IS NULL)
);

COMMENT ON TABLE public.user_status IS
  'Hand-set availability (away / dnd until) and own status text of a user; read and written through RPCs.';

ALTER TABLE public.user_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_status FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_status FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Is "Nie przeszkadzać" on for the user right now?
CREATE OR REPLACE FUNCTION public._user_notifications_paused(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_status s
    WHERE s.user_id = p_user
      AND s.availability = 'dnd'
      AND s.availability_until > now()
  );
$$;

REVOKE ALL ON FUNCTION public._user_notifications_paused(uuid) FROM PUBLIC, anon, authenticated;

-- The status as others see it: expired parts cleared
CREATE OR REPLACE FUNCTION public._user_status_json(s public.user_status)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT jsonb_build_object(
    'user_id', s.user_id,
    'availability', CASE WHEN s.availability <> 'auto'
                          AND (s.availability_until IS NULL OR s.availability_until > now())
                         THEN s.availability ELSE 'auto' END,
    'availability_until', CASE WHEN s.availability <> 'auto' AND s.availability_until > now()
                               THEN s.availability_until END,
    'emoji', CASE WHEN s.text_until IS NULL OR s.text_until > now() THEN s.emoji END,
    'text', CASE WHEN s.text_until IS NULL OR s.text_until > now() THEN s.text END,
    'text_until', CASE WHEN s.text_until > now() THEN s.text_until END,
    'updated_at', s.updated_at);
$$;

REVOKE ALL ON FUNCTION public._user_status_json(public.user_status) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
-- Statuses of the active members of an organization the caller belongs to
-- (only people who set something; everyone else is "auto" with no text)
CREATE OR REPLACE FUNCTION public.user_statuses(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_org IS NULL OR NOT public.is_org_member(p_org) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(public._user_status_json(s))
    FROM public.user_status s
    WHERE s.user_id = auth.uid()
       OR EXISTS (SELECT 1 FROM public.organization_members om
                  WHERE om.organization_id = p_org AND om.user_id = s.user_id
                    AND om.status = 'active' AND om.deleted_at IS NULL)
  ), '[]'::jsonb);
END;
$$;

-- Sets the caller's whole status (the app always sends every field)
CREATE OR REPLACE FUNCTION public.user_status_set(
  p_availability       text,
  p_availability_until timestamptz,
  p_emoji              text,
  p_text               text,
  p_text_until         timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_availability text := coalesce(nullif(btrim(p_availability), ''), 'auto');
  v_until        timestamptz := p_availability_until;
  v_text         text := nullif(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), '');
  v_emoji        text := nullif(btrim(coalesce(p_emoji, '')), '');
  v_text_until   timestamptz := p_text_until;
  v_row          public.user_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_availability NOT IN ('auto', 'away', 'dnd') THEN
    RAISE EXCEPTION 'invalid availability' USING ERRCODE = '22023';
  END IF;
  IF v_availability = 'auto' THEN
    v_until := NULL;
  ELSIF v_until IS NOT NULL AND (v_until <= now() OR v_until > now() + interval '31 days') THEN
    RAISE EXCEPTION 'invalid availability_until' USING ERRCODE = '22023';
  END IF;
  IF v_availability = 'dnd' AND v_until IS NULL THEN
    RAISE EXCEPTION 'dnd needs an end' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_text) > 80 OR char_length(v_emoji) > 16 THEN
    RAISE EXCEPTION 'status text too long' USING ERRCODE = '22001';
  END IF;
  IF v_text IS NULL AND v_emoji IS NULL THEN
    v_text_until := NULL;
  ELSIF v_text_until IS NOT NULL AND v_text_until <= now() THEN
    RAISE EXCEPTION 'invalid text_until' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.user_status AS s
    (user_id, availability, availability_until, emoji, text, text_until, updated_at)
  VALUES (auth.uid(), v_availability, v_until, v_emoji, v_text, v_text_until, now())
  ON CONFLICT (user_id) DO UPDATE SET
    availability = EXCLUDED.availability,
    availability_until = EXCLUDED.availability_until,
    emoji = EXCLUDED.emoji,
    text = EXCLUDED.text,
    text_until = EXCLUDED.text_until,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN public._user_status_json(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.user_statuses(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_status_set(text, timestamptz, text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_statuses(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_status_set(text, timestamptz, text, text, timestamptz) TO authenticated;

-- ---------------------------------------------------------------------------
-- Presence for every member of the organization
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_use_chat_topic(p_topic text, p_send boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uuid text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_org  uuid;
BEGIN
  IF auth.uid() IS NULL OR p_topic IS NULL THEN
    RETURN false;
  END IF;

  IF p_topic = 'user:' || auth.uid()::text || ':inbox' THEN
    RETURN NOT p_send;
  END IF;

  IF p_topic ~ ('^chat:' || v_uuid || ':typing$') THEN
    RETURN public.is_chat_member(split_part(p_topic, ':', 2)::uuid);
  END IF;

  IF p_topic ~ ('^org:' || v_uuid || ':presence$') THEN
    v_org := split_part(p_topic, ':', 2)::uuid;
    -- Every member: activity status is shown outside chat too (contacts, people)
    RETURN public.is_org_member(v_org);
  END IF;

  RETURN false;
END;
$$;

-- ---------------------------------------------------------------------------
-- Notifications: the three queues skip people in "Nie przeszkadzać"
-- (unchanged otherwise; copied from their last definitions)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_claim(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  WITH taken AS (
    DELETE FROM public.push_queue q
    WHERE q.id IN (
      SELECT id FROM public.push_queue
      ORDER BY id
      LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)
      FOR UPDATE SKIP LOCKED)
    RETURNING q.*
  ), due AS (
    SELECT t.*, p.notification_settings AS settings
    FROM taken t
    LEFT JOIN public.user_preferences p ON p.user_id = t.recipient_id AND p.deleted_at IS NULL
    WHERE t.created_at > now() - interval '1 hour'
      -- Ambra open and visible: the app tells the user itself
      AND NOT EXISTS (SELECT 1 FROM public.push_activity a
                      WHERE a.user_id = t.recipient_id AND a.active_until > now())
      AND NOT public._notification_in_quiet_hours(p.notification_settings)
      -- "Nie przeszkadzać": nothing is pushed (the bell keeps it)
      AND NOT public._user_notifications_paused(t.recipient_id)
  ), items AS (
    -- Bell notifications, still unread, of a type the user wants pushed
    SELECT d.id, d.recipient_id, d.organization_id, d.kind,
           jsonb_build_object(
             'id', n.id, 'type', n.type, 'target_type', n.target_type, 'target_id', n.target_id,
             'target_code', n.target_code, 'title', n.title, 'snippet', n.snippet,
             'data', n.data, 'created_at', n.created_at, 'read_at', n.read_at,
             'organization_id', n.organization_id,
             'actor', (SELECT jsonb_build_object('user_id', a.id, 'first_name', a.first_name,
                                                 'last_name', a.last_name, 'email', a.email)
                       FROM public.users a WHERE a.id = n.actor_id)) AS item
    FROM due d
    JOIN public.notifications n ON n.id = d.ref_id AND n.read_at IS NULL
    WHERE d.kind = 'notification' AND public._push_wanted(d.settings, n.type)
    UNION ALL
    -- Chat messages, still unread and not deleted
    SELECT d.id, d.recipient_id, d.organization_id, d.kind,
           jsonb_build_object(
             'id', x.id, 'conversation_id', c.id, 'conversation_kind', c.kind,
             'conversation_name', c.name, 'body_plain', left(x.body_plain, 300),
             'attachment_count', cardinality(x.attachment_ids),
             'gif', x.media IS NOT NULL,
             'created_at', x.created_at,
             'author', (SELECT jsonb_build_object('user_id', a.id, 'first_name', a.first_name,
                                                  'last_name', a.last_name, 'email', a.email)
                        FROM public.users a WHERE a.id = x.author_id)) AS item
    FROM due d
    JOIN public.chat_messages x ON x.id = d.ref_id AND x.deleted_at IS NULL
    JOIN public.chat_conversations c ON c.id = x.conversation_id AND c.deleted_at IS NULL
    JOIN public.chat_members m ON m.conversation_id = c.id AND m.user_id = d.recipient_id
                               AND m.left_at IS NULL AND m.last_read_at < x.created_at
                               AND (m.muted_until IS NULL OR m.muted_until < now())
    WHERE d.kind = 'chat' AND public._push_wanted(d.settings, 'chat.new')
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'queue_id', i.id, 'kind', i.kind, 'item', i.item,
    'organization_id', i.organization_id,
    'organization_name', (SELECT o.name FROM public.organizations o WHERE o.id = i.organization_id),
    'recipient', jsonb_build_object(
      'user_id', i.recipient_id,
      'locale', (SELECT p.locale FROM public.user_preferences p
                 WHERE p.user_id = i.recipient_id AND p.deleted_at IS NULL LIMIT 1)),
    'badge', public._push_badge_count(i.recipient_id, i.organization_id),
    'subscriptions', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
                      FROM public.push_subscriptions s WHERE s.user_id = i.recipient_id)
  ) ORDER BY i.id), '[]'::jsonb)
  INTO v_result
  FROM items i;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.notifications_email_claim(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  WITH due AS (
    SELECT n.id
    FROM public.notifications n
    JOIN public.users u ON u.id = n.recipient_id AND u.deleted_at IS NULL
    LEFT JOIN public.user_preferences p ON p.user_id = n.recipient_id AND p.deleted_at IS NULL
    WHERE n.read_at IS NULL
      AND n.emailed_at IS NULL
      AND (n.email_claimed_at IS NULL OR n.email_claimed_at < now() - interval '30 minutes')
      AND n.created_at <= now() - interval '10 minutes'
      AND n.created_at > now() - interval '36 hours'
      AND nullif(btrim(u.email), '') IS NOT NULL
      AND coalesce(p.notification_settings -> 'email' ->> 'enabled', 'true') <> 'false'
      AND (CASE WHEN jsonb_typeof(p.notification_settings -> 'email' -> 'types') = 'array'
                THEN p.notification_settings -> 'email' -> 'types'
                ELSE public._notification_email_default_types() END) ? n.type
      AND NOT public._notification_in_quiet_hours(p.notification_settings)
      -- "Nie przeszkadzać": the e-mail waits until it ends
      AND NOT public._user_notifications_paused(n.recipient_id)
    ORDER BY n.created_at
    LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)
    FOR UPDATE OF n SKIP LOCKED
  ), claimed AS (
    UPDATE public.notifications n
    SET email_claimed_at = now()
    FROM due WHERE n.id = due.id
    RETURNING n.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'organization_id', c.organization_id,
    'organization_name', (SELECT o.name FROM public.organizations o WHERE o.id = c.organization_id),
    'type', c.type, 'target_type', c.target_type, 'target_id', c.target_id,
    'target_code', c.target_code, 'title', c.title, 'snippet', c.snippet,
    'data', c.data, 'created_at', c.created_at, 'read_at', c.read_at,
    'actor', (SELECT jsonb_build_object('user_id', a.id, 'first_name', a.first_name,
                                        'last_name', a.last_name, 'email', a.email)
              FROM public.users a WHERE a.id = c.actor_id),
    'recipient', (SELECT jsonb_build_object(
                    'user_id', u.id, 'email', u.email, 'first_name', u.first_name,
                    'locale', (SELECT p.locale FROM public.user_preferences p
                               WHERE p.user_id = u.id AND p.deleted_at IS NULL LIMIT 1))
                  FROM public.users u WHERE u.id = c.recipient_id)
  ) ORDER BY c.created_at), '[]'::jsonb)
  INTO v_result
  FROM claimed c;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.chat_email_claim(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  WITH due AS (
    SELECT m.conversation_id, m.user_id, m.last_read_at
    FROM public.chat_members m
    JOIN public.chat_conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
    JOIN public.users u ON u.id = m.user_id AND u.deleted_at IS NULL
    LEFT JOIN public.user_preferences p ON p.user_id = m.user_id AND p.deleted_at IS NULL
    WHERE m.left_at IS NULL
      AND (m.muted_until IS NULL OR m.muted_until < now())
      -- One e-mail per unread streak: nothing more until the person reads
      AND (m.last_emailed_at IS NULL OR m.last_emailed_at < m.last_read_at)
      AND c.last_message_at > m.last_read_at
      AND c.last_message_at > now() - interval '36 hours'
      AND nullif(btrim(u.email), '') IS NOT NULL
      AND coalesce(p.notification_settings -> 'email' ->> 'enabled', 'true') <> 'false'
      AND (CASE WHEN jsonb_typeof(p.notification_settings -> 'email' -> 'types') = 'array'
                THEN p.notification_settings -> 'email' -> 'types'
                ELSE public._notification_email_default_types() END) ? 'chat.message'
      AND NOT public._notification_in_quiet_hours(p.notification_settings)
      -- "Nie przeszkadzać": the e-mail waits until it ends
      AND NOT public._user_notifications_paused(m.user_id)
      AND EXISTS (
        SELECT 1 FROM public.chat_messages x
        WHERE x.conversation_id = m.conversation_id
          AND x.kind = 'text' AND x.deleted_at IS NULL
          AND x.author_id IS DISTINCT FROM m.user_id
          AND x.created_at > m.last_read_at
          AND x.created_at <= now() - interval '15 minutes'
      )
    ORDER BY c.last_message_at
    LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)
    FOR UPDATE OF m SKIP LOCKED
  ), claimed AS (
    UPDATE public.chat_members m
    SET last_emailed_at = now()
    FROM due
    WHERE m.conversation_id = due.conversation_id AND m.user_id = due.user_id
    RETURNING m.conversation_id, m.user_id, due.last_read_at
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'conversation_id', c.id, 'organization_id', c.organization_id,
    'organization_name', (SELECT o.name FROM public.organizations o WHERE o.id = c.organization_id),
    'kind', c.kind, 'name', c.name,
    'unread_count', (SELECT count(*) FROM public.chat_messages x
                     WHERE x.conversation_id = c.id AND x.kind = 'text' AND x.deleted_at IS NULL
                       AND x.author_id IS DISTINCT FROM cl.user_id AND x.created_at > cl.last_read_at),
    'last_message', (SELECT jsonb_build_object(
                       'body_plain', left(x.body_plain, 200),
                       'attachment_count', cardinality(x.attachment_ids),
                       'created_at', x.created_at,
                       'author', (SELECT jsonb_build_object('user_id', a.id, 'first_name', a.first_name,
                                                            'last_name', a.last_name, 'email', a.email)
                                  FROM public.users a WHERE a.id = x.author_id))
                     FROM public.chat_messages x
                     WHERE x.conversation_id = c.id AND x.kind = 'text' AND x.deleted_at IS NULL
                       AND x.author_id IS DISTINCT FROM cl.user_id AND x.created_at > cl.last_read_at
                     ORDER BY x.created_at DESC LIMIT 1),
    'recipient', (SELECT jsonb_build_object(
                    'user_id', u.id, 'email', u.email, 'first_name', u.first_name,
                    'locale', (SELECT p.locale FROM public.user_preferences p
                               WHERE p.user_id = u.id AND p.deleted_at IS NULL LIMIT 1))
                  FROM public.users u WHERE u.id = cl.user_id)
  )), '[]'::jsonb)
  INTO v_result
  FROM claimed cl
  JOIN public.chat_conversations c ON c.id = cl.conversation_id;
  RETURN v_result;
END;
$$;

