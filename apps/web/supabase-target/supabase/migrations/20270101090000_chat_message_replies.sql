-- =============================================================================
-- Chat: reply to a specific message ("Odpowiedz")
-- =============================================================================
-- chat_messages.reply_to_id  the message this one answers (same conversation).
--                            The quote shown above the reply is read live from
--                            that message, so an edit or a delete of the
--                            original shows in every quote. ON DELETE SET NULL
--                            only matters for hard deletes (the app soft-deletes).
-- chat_send                  takes an optional p_reply_to_id: a text message of
--                            the same conversation that is not deleted.
-- Notification "reply"       the author of the original is told in the bell
--                            (and by push) — also in a muted conversation, the
--                            reply is addressed to them, like a mention. Not
--                            when they answer themselves, left the conversation,
--                            or are @mentioned in the same reply (one
--                            notification is enough).
-- Push                       the plain "new chat message" push is skipped for
--                            the person who gets the "reply" push for the same
--                            message, so their phone shows one notification.
-- Bell "Wzmianki" tab        shows replies too (things addressed to me).
-- Additive: old clients keep working (the new parameter has a default).
-- =============================================================================

ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS reply_to_id uuid
    REFERENCES public.chat_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS chat_messages_reply_to_idx
  ON public.chat_messages (reply_to_id)
  WHERE reply_to_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 1. chat_send with an optional reply (replaces the seven-argument version)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.chat_send(uuid, text, jsonb, uuid, uuid[], jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.chat_send(
  p_conversation_id uuid,
  p_body_plain      text,
  p_body_rich       jsonb DEFAULT NULL,
  p_client_id       uuid DEFAULT NULL,
  p_attachment_ids  uuid[] DEFAULT '{}',
  p_mentions        jsonb DEFAULT '[]'::jsonb,
  p_media           jsonb DEFAULT NULL,
  p_reply_to_id     uuid DEFAULT NULL
)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_org  uuid;
  v_body text := btrim(coalesce(p_body_plain, ''));
  v_att  uuid[] := coalesce(p_attachment_ids, '{}');
  v_msg  public.chat_messages;
BEGIN
  SELECT c.organization_id INTO v_org
  FROM public.chat_conversations c
  WHERE c.id = p_conversation_id AND c.deleted_at IS NULL;

  IF v_uid IS NULL OR v_org IS NULL OR NOT public.is_chat_member(p_conversation_id) THEN
    RAISE EXCEPTION 'conversation not found' USING ERRCODE = '42501';
  END IF;

  -- Retried send (same client id): return the message already stored
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_msg FROM public.chat_messages
    WHERE author_id = v_uid AND client_id = p_client_id;
    IF FOUND THEN
      RETURN v_msg;
    END IF;
  END IF;

  IF char_length(v_body) > 8000 OR pg_column_size(p_body_rich) > 65536 THEN
    RAISE EXCEPTION 'message too long' USING ERRCODE = '22001';
  END IF;
  IF v_body = '' AND cardinality(v_att) = 0 AND p_media IS NULL THEN
    RAISE EXCEPTION 'empty message' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_att) > 10
     OR jsonb_typeof(coalesce(p_mentions, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_mentions, '[]'::jsonb)) > 50
     OR NOT public._chat_valid_media(p_media) THEN
    RAISE EXCEPTION 'invalid message' USING ERRCODE = '22023';
  END IF;
  -- The answered message: a text message of this conversation, not deleted
  IF p_reply_to_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.chat_messages r
    WHERE r.id = p_reply_to_id
      AND r.conversation_id = p_conversation_id
      AND r.kind = 'text'
      AND r.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'invalid reply' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_att) AS a(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.app_attachments t
      WHERE t.id = a.id
        AND t.org_id = v_org
        AND t.target_type = 'chat.conversation'
        AND t.target_id = p_conversation_id
        AND t.created_by = v_uid
        AND t.deleted_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'invalid attachment' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, organization_id, author_id, kind,
    body_plain, body_rich, mentions, attachment_ids, client_id, media, reply_to_id
  )
  VALUES (
    p_conversation_id, v_org, v_uid, 'text',
    v_body, p_body_rich, coalesce(p_mentions, '[]'::jsonb), v_att, p_client_id, p_media,
    p_reply_to_id
  )
  RETURNING * INTO v_msg;

  UPDATE public.chat_conversations
  SET last_message_at = v_msg.created_at, last_message_id = v_msg.id, updated_at = now()
  WHERE id = p_conversation_id;

  UPDATE public.chat_members
  SET last_read_at = greatest(last_read_at, v_msg.created_at), last_read_message_id = v_msg.id
  WHERE conversation_id = p_conversation_id AND user_id = v_uid;

  RETURN v_msg;
END;
$$;

REVOKE ALL ON FUNCTION public.chat_send(uuid, text, jsonb, uuid, uuid[], jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_send(uuid, text, jsonb, uuid, uuid[], jsonb, jsonb, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Notification "reply" for the author of the answered message
-- ---------------------------------------------------------------------------
-- Runs after chat_messages_notify_mentions (triggers fire in name order), so a
-- person @mentioned in the reply already has their "mention" and is skipped.
CREATE OR REPLACE FUNCTION public._notify_chat_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_org       uuid;
  v_kind      text;
  v_name      text;
  v_recipient uuid;
  v_snippet   text;
BEGIN
  IF NEW.reply_to_id IS NULL OR NEW.kind <> 'text' OR NEW.author_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT r.author_id INTO v_recipient
  FROM public.chat_messages r
  WHERE r.id = NEW.reply_to_id AND r.kind = 'text';
  IF v_recipient IS NULL OR v_recipient = NEW.author_id THEN
    RETURN NULL;
  END IF;

  -- Still in the conversation (so they can read the reply)
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_members m
    WHERE m.conversation_id = NEW.conversation_id
      AND m.user_id = v_recipient
      AND m.left_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  -- Already told by the mention in this same message
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.recipient_id = v_recipient
      AND n.dedupe_key = 'chat-mention:' || NEW.id::text
  ) THEN
    RETURN NULL;
  END IF;

  SELECT c.organization_id, c.kind, c.name INTO v_org, v_kind, v_name
  FROM public.chat_conversations c WHERE c.id = NEW.conversation_id;
  IF v_org IS NULL THEN
    RETURN NULL;
  END IF;

  v_snippet := nullif(left(btrim(coalesce(NEW.body_plain, '')), 200), '');

  PERFORM public._notify(
    v_org, NULL, v_recipient, NEW.author_id, 'reply',
    'chat.conversation', NEW.conversation_id, NULL,
    -- Group name; empty for a 1:1 (the app shows the author instead)
    CASE WHEN v_kind = 'group' THEN coalesce(v_name, '') ELSE '' END,
    v_snippet,
    jsonb_build_object(
      'message_id', NEW.id,
      'reply_to_id', NEW.reply_to_id,
      'conversation_kind', v_kind,
      'gif', NEW.media IS NOT NULL,
      'attachment_count', cardinality(NEW.attachment_ids)
    ),
    'chat-reply:' || NEW.id::text
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._notify_chat_reply() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_notify_reply ON public.chat_messages;
CREATE TRIGGER chat_messages_notify_reply
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public._notify_chat_reply();

-- ---------------------------------------------------------------------------
-- 3. Push: "reply" is on by default; one push per message per person
-- ---------------------------------------------------------------------------
-- Keep in sync with DEFAULT_PUSH_TYPES in apps/web/src/lib/notifications/settings.ts
CREATE OR REPLACE FUNCTION public._push_default_types()
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT '["ticket.new", "ticket.assigned", "task.assigned", "task.due", "comment", "mention", "reply", "chat.new"]'::jsonb;
$$;

-- Runs after chat_messages_notify_reply (name order): the person who got the
-- "reply" notification and wants it pushed gets that push instead of this one.
CREATE OR REPLACE FUNCTION public._push_enqueue_chat_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.kind <> 'text' OR NEW.deleted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.push_queue (recipient_id, organization_id, kind, ref_id)
  SELECT m.user_id, NEW.organization_id, 'chat', NEW.id
  FROM public.chat_members m
  LEFT JOIN public.user_preferences p ON p.user_id = m.user_id AND p.deleted_at IS NULL
  WHERE m.conversation_id = NEW.conversation_id
    AND m.left_at IS NULL
    AND m.user_id IS DISTINCT FROM NEW.author_id
    AND (m.muted_until IS NULL OR m.muted_until < now())
    AND EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.user_id = m.user_id)
    AND NOT (
      NEW.reply_to_id IS NOT NULL
      AND public._push_wanted(p.notification_settings, 'reply')
      AND EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = m.user_id
          AND n.dedupe_key = 'chat-reply:' || NEW.id::text
      )
    );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._push_enqueue_chat_message() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Bell: the "Wzmianki" tab also lists replies to my messages
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notifications_list(
  p_org       uuid,
  p_filter    text DEFAULT 'all',          -- 'all' | 'unread' | 'mentions' | 'assigned'
  p_limit     integer DEFAULT 30,
  p_before    timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce(jsonb_agg(page.item), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', n.id, 'organization_id', n.organization_id, 'type', n.type,
      'target_type', n.target_type, 'target_id', n.target_id, 'target_code', n.target_code,
      'title', n.title, 'snippet', n.snippet, 'data', n.data,
      'created_at', n.created_at, 'read_at', n.read_at,
      'actor', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object(
        'user_id', u.id, 'first_name', u.first_name, 'last_name', u.last_name, 'email', u.email) END
    ) AS item
    FROM public.notifications n
    LEFT JOIN public.users u ON u.id = n.actor_id
    WHERE n.recipient_id = auth.uid()
      AND n.organization_id = p_org
      AND (
        coalesce(p_filter, 'all') = 'all'
        OR (p_filter = 'unread' AND n.read_at IS NULL)
        OR (p_filter = 'mentions' AND n.type IN ('mention', 'reply'))
        OR (p_filter = 'assigned' AND n.type IN ('ticket.new', 'ticket.assigned', 'task.assigned'))
      )
      AND (p_before IS NULL OR (n.created_at, n.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
  ) page;
$$;
