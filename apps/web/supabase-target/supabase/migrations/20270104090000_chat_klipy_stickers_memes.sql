-- =============================================================================
-- Chat: KLIPY stickers and memes besides GIFs
-- =============================================================================
-- 1. _chat_valid_media accepts media of kind 'sticker' and 'meme' (same shape
--    and the same KLIPY/legacy host check as a GIF). Copied from
--    20261120110000_chat_gif_url_check_fix.sql; only the kind list is new.
-- 2. push_claim also returns media_kind, so a push says "Naklejka" or "Mem"
--    instead of "GIF". Copied from 20270102090000_chat_reply_push_fix.sql;
--    only media_kind is new.
-- Additive (accepts more, rejects nothing that passed before); safe to run again.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._chat_valid_media(p_media jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_media IS NULL OR (
    jsonb_typeof(p_media) = 'object'
    AND pg_column_size(p_media) <= 4096
    AND coalesce(p_media ->> 'kind', '') IN ('gif', 'sticker', 'meme')
    AND coalesce(p_media ->> 'provider', '') IN ('klipy', 'giphy', 'tenor')
    AND char_length(coalesce(p_media ->> 'id', '')) BETWEEN 1 AND 200
    AND char_length(coalesce(p_media ->> 'url', '')) <= 1000
    AND coalesce(p_media ->> 'url', '') ~
      '^https://([a-z0-9-]+\.)*(klipy\.com|klipy\.co|giphy\.com|tenor\.com)/[^\s"<>]+$'
    AND (p_media ->> 'preview_url' IS NULL OR (
      char_length(p_media ->> 'preview_url') <= 1000
      AND p_media ->> 'preview_url' ~
        '^https://([a-z0-9-]+\.)*(klipy\.com|klipy\.co|giphy\.com|tenor\.com)/[^\s"<>]+$'))
    AND jsonb_typeof(p_media -> 'width') = 'number'
    AND jsonb_typeof(p_media -> 'height') = 'number'
    AND (p_media ->> 'width')::numeric BETWEEN 1 AND 4096
    AND (p_media ->> 'height')::numeric BETWEEN 1 AND 4096
    AND char_length(coalesce(p_media ->> 'title', '')) <= 200
  );
$$;

REVOKE ALL ON FUNCTION public._chat_valid_media(jsonb) FROM PUBLIC, anon, authenticated;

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
             'media_kind', x.media ->> 'kind',
             'created_at', x.created_at,
             -- An answer to the recipient's own message ("Odpowiedz")
             'reply_to_me', EXISTS (SELECT 1 FROM public.chat_messages r
                                    WHERE r.id = x.reply_to_id AND r.author_id = d.recipient_id),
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
