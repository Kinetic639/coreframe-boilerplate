-- =============================================================================
-- Hidden games: the lobby is a room that outlives its games.
--
-- 1. When a game ends, its players return to the room: a new lobby is opened
--    at once with the same host, settings and chat, and the players who were
--    seated in it already joined (no new challenges). The host starts the
--    next game; whoever does not want to play leaves the lobby. Players put
--    out by a forfeit (left the organization, walkover) do not come back.
-- 2. Any player in the room can ask for a rematch (game_request_rematch): the
--    host gets a popup, the lobby shows who asked. Once a minute per player.
-- 3. A host who abandoned the room (the app saw them gone) can be replaced by
--    a player in it (game_take_host).
-- =============================================================================

ALTER TABLE public.game_players ADD COLUMN IF NOT EXISTS rematch_requested_at timestamptz;

-- ---------------------------------------------------------------------------
-- 1. Back to the room after a game
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._game_reopen_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_players uuid[];
  v_host    uuid;
  v_room    public.games;
BEGIN
  -- Seated players, in seat order, without those put out by a forfeit
  SELECT coalesce(array_agg(p.user_id ORDER BY p.seat), '{}') INTO v_players
  FROM public.game_players p
  WHERE p.game_id = NEW.id AND p.seat IS NOT NULL AND p.forfeit_requested_at IS NULL
    AND public._game_user_allowed(p.user_id, NEW.organization_id);
  IF cardinality(v_players) = 0 THEN
    RETURN NULL;
  END IF;
  v_host := CASE WHEN NEW.created_by = ANY (v_players) THEN NEW.created_by ELSE v_players[1] END;

  INSERT INTO public.games (
    organization_id, conversation_id, game_key, engine_version, config,
    min_players, max_players, created_by, rematch_of, chat_conversation_id
  )
  VALUES (
    NEW.organization_id, NEW.conversation_id, NEW.game_key, NEW.engine_version, NEW.config,
    NEW.min_players, NEW.max_players, v_host, NEW.id, NEW.chat_conversation_id
  )
  RETURNING * INTO v_room;

  -- The chat moves with the room
  IF NEW.chat_conversation_id IS NOT NULL THEN
    UPDATE public.chat_conversations SET game_id = v_room.id WHERE id = NEW.chat_conversation_id;
    -- Members put out of the game leave the chat too
    UPDATE public.chat_members SET left_at = now()
    WHERE conversation_id = NEW.chat_conversation_id AND left_at IS NULL
      AND NOT (user_id = ANY (v_players));
  END IF;

  INSERT INTO public.game_players (game_id, user_id, organization_id, status, invited_by, joined_at)
  SELECT v_room.id, u, NEW.organization_id, 'joined', v_host, now()
  FROM unnest(v_players) u;

  -- Touch the row: the broadcast trigger reaches the players inserted above
  UPDATE public.games SET updated_at = now() WHERE id = v_room.id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_reopen_room ON public.games;
CREATE TRIGGER games_reopen_room
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'finished' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public._game_reopen_room();

-- ---------------------------------------------------------------------------
-- 2. Asking for a rematch
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_request_rematch(p_game_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
  v_me   public.game_players;
BEGIN
  SELECT * INTO v_me FROM public.game_players
  WHERE game_id = v_game.id AND user_id = auth.uid();
  IF v_me.status IS DISTINCT FROM 'joined' OR v_game.created_by = auth.uid() THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF v_me.rematch_requested_at > now() - interval '1 minute' THEN
    RAISE EXCEPTION 'too soon' USING ERRCODE = '54000';
  END IF;

  UPDATE public.game_players SET rematch_requested_at = now(), updated_at = now()
  WHERE game_id = v_game.id AND user_id = auth.uid();
  -- The lobby shows who asked
  UPDATE public.games SET updated_at = now() WHERE id = v_game.id;

  PERFORM realtime.send(
    jsonb_build_object('type', 'rematch', 'game_id', v_game.id, 'game_key', v_game.game_key,
                       'from_user_id', auth.uid()),
    'game', 'user:' || v_game.created_by::text || ':inbox', true);
END;
$$;

-- Requests are for the next start: a started game clears them
CREATE OR REPLACE FUNCTION public._game_clear_rematch_requests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  UPDATE public.game_players SET rematch_requested_at = NULL
  WHERE game_id = NEW.id AND rematch_requested_at IS NOT NULL;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_clear_rematch_requests ON public.games;
CREATE TRIGGER games_clear_rematch_requests
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'active' AND OLD.status = 'lobby')
  EXECUTE FUNCTION public._game_clear_rematch_requests();

-- ---------------------------------------------------------------------------
-- 3. Taking over an abandoned room
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_take_host(p_game_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
BEGIN
  IF v_game.created_by = auth.uid() OR NOT EXISTS (
    SELECT 1 FROM public.game_players p
    WHERE p.game_id = v_game.id AND p.user_id = auth.uid() AND p.status = 'joined'
  ) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  -- Nothing changed in the lobby for a minute (the app checks the host is gone)
  IF v_game.updated_at > now() - interval '1 minute' THEN
    RAISE EXCEPTION 'too soon' USING ERRCODE = '54000';
  END IF;

  UPDATE public.games SET created_by = auth.uid(), updated_at = now() WHERE id = v_game.id;
  UPDATE public.chat_members SET role = CASE WHEN user_id = auth.uid() THEN 'owner' ELSE 'member' END
  WHERE conversation_id = v_game.chat_conversation_id
    AND user_id IN (auth.uid(), v_game.created_by);
END;
$$;

-- Who is in the room right now: Realtime presence on "game:<id>"
DROP POLICY IF EXISTS "game channel: presence receive" ON realtime.messages;
CREATE POLICY "game channel: presence receive"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension = 'presence'
    AND public.can_use_game_topic((SELECT realtime.topic()), false)
  );

DROP POLICY IF EXISTS "game channel: presence send" ON realtime.messages;
CREATE POLICY "game channel: presence send"
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.messages.extension = 'presence'
    AND public.can_use_game_topic((SELECT realtime.topic()), true)
  );

-- ---------------------------------------------------------------------------
-- Players as the app reads them: who asked for a rematch
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._game_players_json(p_game_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'status', CASE WHEN p.status = 'invited' AND p.invite_expires_at <= now()
                   THEN 'expired' ELSE p.status END,
    'seat', p.seat, 'place', p.place,
    'invited_by', p.invited_by, 'forfeit_requested', p.forfeit_requested_at IS NOT NULL,
    'joined_at', p.joined_at,
    'invite_expires_at', CASE WHEN p.status = 'invited' THEN p.invite_expires_at END,
    'rematch_requested_at', p.rematch_requested_at
  ) ORDER BY p.seat NULLS LAST, p.created_at), '[]'::jsonb)
  FROM public.game_players p WHERE p.game_id = p_game_id;
$$;

REVOKE ALL ON FUNCTION public._game_reopen_room() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_clear_rematch_requests() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_players_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.game_request_rematch(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_take_host(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.game_request_rematch(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_take_host(uuid) TO authenticated;
