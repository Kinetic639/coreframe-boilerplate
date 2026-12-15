-- =============================================================================
-- Hidden games: the lobby is a room with its own chat.
--
-- 1. "/gra" opens an empty lobby. The host picks the game and its settings
--    (game_set_config) and challenges people; nobody is invited by default.
--    Anyone in the organization with games can be challenged; the
--    conversation "/gra" was typed in only orders the suggestions.
-- 2. Every lobby has a chat: an ordinary group conversation, so the app's
--    whole message box works (emoji, GIFs, files, reactions, replies). It is
--    tied to the game (chat_conversations.game_id) and stays out of the
--    conversation list, unread counts, push, e-mail and bell notifications.
--    Players are its members while they are in the lobby or the game.
--    It is deleted when the host closes the lobby, and an hour after the game
--    ends (a rematch keeps it).
-- 3. Lobbies are visible to their players only.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.chat_conversations
  ADD COLUMN IF NOT EXISTS game_id uuid REFERENCES public.games(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS chat_conversations_game_idx
  ON public.chat_conversations (game_id) WHERE game_id IS NOT NULL;

ALTER TABLE public.games
  ADD COLUMN IF NOT EXISTS chat_conversation_id uuid
    REFERENCES public.chat_conversations(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.chat_is_game_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_conversations c
                 WHERE c.id = p_conversation_id AND c.game_id IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.chat_is_game_conversation(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. A lobby's chat leaves no trace elsewhere
-- ---------------------------------------------------------------------------

-- Bell notifications (mentions, replies) and push: not for lobby chats
DROP TRIGGER IF EXISTS chat_messages_notify_mentions ON public.chat_messages;
CREATE TRIGGER chat_messages_notify_mentions
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NOT public.chat_is_game_conversation(NEW.conversation_id))
  EXECUTE FUNCTION public._notify_chat_mentions();

DROP TRIGGER IF EXISTS chat_messages_notify_reply ON public.chat_messages;
CREATE TRIGGER chat_messages_notify_reply
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NOT public.chat_is_game_conversation(NEW.conversation_id))
  EXECUTE FUNCTION public._notify_chat_reply();

DROP TRIGGER IF EXISTS chat_messages_push_enqueue ON public.chat_messages;
CREATE TRIGGER chat_messages_push_enqueue
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NOT public.chat_is_game_conversation(NEW.conversation_id))
  EXECUTE FUNCTION public._push_enqueue_chat_message();

-- Conversation list, the app badge and the e-mail digest skip lobby chats.
-- The live definitions are patched (first match only), so later changes to
-- these functions are kept; a definition that no longer matches stops the
-- migration instead of being skipped.
CREATE OR REPLACE FUNCTION pg_temp.games_patch_once(p_fn text, p_find text, p_replace text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_def text := pg_get_functiondef(to_regprocedure(p_fn));
BEGIN
  IF v_def IS NULL OR v_def !~ p_find THEN
    RAISE EXCEPTION 'games: % no longer matches %', p_fn, p_find;
  END IF;
  IF v_def ~ 'game_id IS NULL' THEN
    RETURN; -- already patched
  END IF;
  EXECUTE regexp_replace(v_def, p_find, p_replace);
END;
$$;

SELECT pg_temp.games_patch_once('public.chat_list_conversations(uuid,integer,timestamptz)',
  'AND c\.deleted_at IS NULL', 'AND c.deleted_at IS NULL AND c.game_id IS NULL');

SELECT pg_temp.games_patch_once('public._push_badge_count(uuid,uuid)',
  'c\.deleted_at IS NULL', 'c.deleted_at IS NULL AND c.game_id IS NULL');

SELECT pg_temp.games_patch_once('public.chat_email_claim(integer)',
  'c\.deleted_at IS NULL', 'c.deleted_at IS NULL AND c.game_id IS NULL');

-- ---------------------------------------------------------------------------
-- 3. Visibility and invitations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_game_visible(p_game_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.games g
    JOIN public.game_players p ON p.game_id = g.id AND p.user_id = auth.uid()
    WHERE g.id = p_game_id
      AND public.is_org_member(g.organization_id)
      AND public.has_permission(g.organization_id, 'games.play')
      AND public.games_enabled(g.organization_id)
  );
$$;

-- Anyone in the organization who may play; at most the free seats' worth
CREATE OR REPLACE FUNCTION public._game_check_invitees(p_game public.games, p_user_ids uuid[])
RETURNS uuid[]
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT u), '{}') INTO v_ids
  FROM unnest(coalesce(p_user_ids, '{}')) u
  WHERE u IS NOT NULL AND u <> p_game.created_by;

  IF cardinality(v_ids) > p_game.max_players - 1 OR EXISTS (
    SELECT 1 FROM unnest(v_ids) u
    WHERE NOT public._game_user_allowed(u, p_game.organization_id)
  ) THEN
    RAISE EXCEPTION 'invalid invitees' USING ERRCODE = '22023';
  END IF;
  RETURN v_ids;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The lobby chat follows the players
-- ---------------------------------------------------------------------------

-- Joins (or rejoins) a player to the lobby chat
CREATE OR REPLACE FUNCTION public._game_chat_add(p_game public.games, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_game.chat_conversation_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.chat_members (conversation_id, user_id, organization_id, role)
  VALUES (p_game.chat_conversation_id, p_user_id, p_game.organization_id,
          CASE WHEN p_user_id = p_game.created_by THEN 'owner' ELSE 'member' END)
  ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET left_at = NULL, last_read_at = greatest(public.chat_members.last_read_at, now() - interval '1 day')
    WHERE public.chat_members.left_at IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._game_chat_remove(p_game public.games, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  UPDATE public.chat_members SET left_at = now()
  WHERE conversation_id = p_game.chat_conversation_id AND user_id = p_user_id AND left_at IS NULL;
END;
$$;

-- Deletes lobby chats: of this game now, or of games that ended over an hour ago
CREATE OR REPLACE FUNCTION public._game_chat_cleanup(p_game_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  DELETE FROM public.chat_conversations c
  USING public.games g
  WHERE c.game_id = g.id
    AND (
      (p_game_id IS NOT NULL AND g.id = p_game_id)
      OR (p_game_id IS NULL AND g.status IN ('finished', 'cancelled')
          AND g.finished_at < now() - interval '1 hour')
    );
END;
$$;

-- A lobby closed by its host takes its chat with it
CREATE OR REPLACE FUNCTION public._game_chat_on_cancel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public._game_chat_cleanup(NEW.id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_chat_on_cancel ON public.games;
CREATE TRIGGER games_chat_on_cancel
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public._game_chat_on_cancel();

-- Seated players follow the lobby: in the chat while joined, out when they leave
CREATE OR REPLACE FUNCTION public._game_chat_on_player()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  SELECT * INTO v_game FROM public.games WHERE id = NEW.game_id;
  IF NOT FOUND OR v_game.chat_conversation_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.status = 'joined' THEN
    PERFORM public._game_chat_add(v_game, NEW.user_id);
  ELSIF NEW.status = 'left' THEN
    PERFORM public._game_chat_remove(v_game, NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS game_players_chat ON public.game_players;
CREATE TRIGGER game_players_chat
  AFTER INSERT OR UPDATE OF status ON public.game_players
  FOR EACH ROW
  WHEN (NEW.status IN ('joined', 'left'))
  EXECUTE FUNCTION public._game_chat_on_player();

-- The conversation "/gra" was typed in no longer binds the lobby
DROP TRIGGER IF EXISTS chat_members_game_left ON public.chat_members;

-- ---------------------------------------------------------------------------
-- 5. Creating a lobby and its settings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_create(
  p_org             uuid,
  p_game_key        text,
  p_engine_version  integer,
  p_config          jsonb,
  p_min_players     integer,
  p_max_players     integer,
  p_conversation_id uuid DEFAULT NULL,
  p_invitees        uuid[] DEFAULT '{}',
  p_invite_text     text DEFAULT NULL,
  p_client_id       uuid DEFAULT NULL,
  p_rematch_of      uuid DEFAULT NULL
)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid  uuid := public._game_require_user(p_org);
  v_game public.games;
  v_ids  uuid[];
  v_chat uuid;
BEGIN
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_game FROM public.games WHERE created_by = v_uid AND client_id = p_client_id;
    IF FOUND THEN
      RETURN v_game;
    END IF;
  END IF;

  -- Only orders the suggestions; it must be one of mine
  IF p_conversation_id IS NOT NULL AND (
    NOT public.is_chat_member(p_conversation_id)
    OR NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                   WHERE c.id = p_conversation_id AND c.organization_id = p_org)
  ) THEN
    RAISE EXCEPTION 'conversation not found' USING ERRCODE = '42501';
  END IF;
  IF p_rematch_of IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.games g JOIN public.game_players p ON p.game_id = g.id
    WHERE g.id = p_rematch_of AND g.organization_id = p_org AND p.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'game not found' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.games
      WHERE created_by = v_uid AND organization_id = p_org AND status = 'lobby') >= 10 THEN
    RAISE EXCEPTION 'too many open games' USING ERRCODE = '54000';
  END IF;

  -- Housekeeping: chats of games that ended over an hour ago
  PERFORM public._game_chat_cleanup(NULL);

  INSERT INTO public.games (
    organization_id, conversation_id, game_key, engine_version, config,
    min_players, max_players, created_by, client_id, rematch_of
  )
  VALUES (
    p_org, p_conversation_id, p_game_key, p_engine_version, coalesce(p_config, '{}'::jsonb),
    p_min_players, p_max_players, v_uid, p_client_id, p_rematch_of
  )
  RETURNING * INTO v_game;

  -- A rematch keeps the chat of the game before it
  IF p_rematch_of IS NOT NULL THEN
    UPDATE public.chat_conversations c SET game_id = v_game.id
    FROM public.games g
    WHERE g.id = p_rematch_of AND c.id = g.chat_conversation_id
    RETURNING c.id INTO v_chat;
  END IF;
  IF v_chat IS NULL THEN
    INSERT INTO public.chat_conversations (organization_id, kind, name, created_by, game_id)
    VALUES (p_org, 'group', 'Lobby', v_uid, v_game.id)
    RETURNING id INTO v_chat;
  END IF;
  UPDATE public.games SET chat_conversation_id = v_chat WHERE id = v_game.id
  RETURNING * INTO v_game;

  v_ids := public._game_check_invitees(v_game, p_invitees);

  -- The host's seat puts them in the chat (trigger)
  INSERT INTO public.game_players (game_id, user_id, organization_id, status, joined_at)
  VALUES (v_game.id, v_uid, p_org, 'joined', now());
  INSERT INTO public.game_players (game_id, user_id, organization_id, status, invited_by, invite_expires_at)
  SELECT v_game.id, u, p_org, 'invited', v_uid, now() + public._game_challenge_ttl()
  FROM unnest(v_ids) u;

  -- Touch the row: the broadcast trigger reaches the players inserted above
  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- The host changes the game's settings while the lobby is open (the server
-- checked them against the game's rules)
CREATE OR REPLACE FUNCTION public.game_set_config(p_game_id uuid, p_config jsonb)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
BEGIN
  IF v_game.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' OR pg_column_size(p_config) > 4096 THEN
    RAISE EXCEPTION 'invalid config' USING ERRCODE = '22023';
  END IF;
  UPDATE public.games SET config = p_config, updated_at = now()
  WHERE id = v_game.id
  RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

REVOKE ALL ON FUNCTION public._game_chat_add(public.games, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_remove(public.games, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_cleanup(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_on_cancel() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_on_player() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_check_invitees(public.games, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.game_set_config(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.game_set_config(uuid, jsonb) TO authenticated;

-- Hourly cleanup where pg_cron is available (game_create also cleans up)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('games-lobby-chat-cleanup', '7 * * * *',
                          'select public._game_chat_cleanup(null)');
  END IF;
END;
$$;
