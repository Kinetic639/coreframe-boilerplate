-- =============================================================================
-- Hidden games: housekeeping of lobbies and their chats.
--
-- 1. A declined challenge takes its player out of the lobby chat too (a
--    rematch reuses the previous game's chat, whose members were all players).
-- 2. A rematch starts its chat with the host only: the others come back when
--    they accept, so nobody who declined or let it lapse keeps receiving it.
-- 3. A lobby nobody touched for 12 hours (no change to the lobby and no
--    message in its chat) is closed, like the host closing it: its chat goes
--    and the players' windows return to the list. Runs with the hourly
--    cleanup (pg_cron) and whenever someone opens a lobby.
-- 4. A game nobody moves in: the others can nudge the player whose turn it
--    is (a popup for them, at most every 5 minutes), and after 24 hours
--    without a move ask for a walkover. That only requests the forfeit
--    (forfeit_requested_at); the app's engine applies it, like a resignation.
-- =============================================================================

-- 1. Out of the chat when leaving or declining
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
  ELSIF NEW.status IN ('left', 'declined') THEN
    PERFORM public._game_chat_remove(v_game, NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS game_players_chat ON public.game_players;
CREATE TRIGGER game_players_chat
  AFTER INSERT OR UPDATE OF status ON public.game_players
  FOR EACH ROW
  WHEN (NEW.status IN ('joined', 'left', 'declined'))
  EXECUTE FUNCTION public._game_chat_on_player();

-- 2. A rematch's chat: the host only, until the others accept
CREATE OR REPLACE FUNCTION public._game_chat_on_rematch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  UPDATE public.chat_members SET left_at = now()
  WHERE conversation_id = NEW.chat_conversation_id
    AND user_id <> NEW.created_by
    AND left_at IS NULL;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_chat_on_rematch ON public.games;
CREATE TRIGGER games_chat_on_rematch
  AFTER UPDATE OF chat_conversation_id ON public.games
  FOR EACH ROW
  WHEN (NEW.rematch_of IS NOT NULL
        AND NEW.chat_conversation_id IS NOT NULL
        AND OLD.chat_conversation_id IS DISTINCT FROM NEW.chat_conversation_id)
  EXECUTE FUNCTION public._game_chat_on_rematch();

-- 3. Idle lobbies close; chats of games that ended over an hour ago go
CREATE OR REPLACE FUNCTION public._game_chat_cleanup(p_game_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_game_id IS NULL THEN
    -- Closing fires games_chat_on_cancel, which deletes the lobby's chat
    UPDATE public.games g
    SET status = 'cancelled', finished_at = now(), updated_at = now()
    WHERE g.status = 'lobby'
      AND g.updated_at < now() - interval '12 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.chat_conversations c
        WHERE c.id = g.chat_conversation_id
          AND c.last_message_at > now() - interval '12 hours'
      );
  END IF;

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

-- 4. Nudges and walkovers
ALTER TABLE public.game_players ADD COLUMN IF NOT EXISTS nudged_at timestamptz;

CREATE OR REPLACE FUNCTION public._game_lock_waiting(p_game_id uuid)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  SELECT * INTO v_game FROM public.games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_game_visible(p_game_id) THEN
    RAISE EXCEPTION 'game not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_game.status <> 'active' THEN
    RAISE EXCEPTION 'game not active' USING ERRCODE = '55000';
  END IF;
  -- Only a player still in the game, waiting for someone else
  IF NOT EXISTS (SELECT 1 FROM public.game_players p
                 WHERE p.game_id = p_game_id AND p.user_id = auth.uid() AND p.status = 'active')
     OR auth.uid() = ANY (v_game.turn_user_ids) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN v_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.game_nudge(p_game_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_waiting(p_game_id);
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.game_players p
             WHERE p.game_id = v_game.id AND p.user_id = ANY (v_game.turn_user_ids)
               AND p.nudged_at > now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'too soon' USING ERRCODE = '54000';
  END IF;
  FOR r IN
    UPDATE public.game_players SET nudged_at = now()
    WHERE game_id = v_game.id AND user_id = ANY (v_game.turn_user_ids) AND status = 'active'
    RETURNING user_id
  LOOP
    PERFORM realtime.send(
      jsonb_build_object('type', 'nudge', 'game_id', v_game.id, 'game_key', v_game.game_key,
                         'from_user_id', auth.uid()),
      'game', 'user:' || r.user_id::text || ':inbox', true);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.game_claim_walkover(p_game_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_waiting(p_game_id);
BEGIN
  IF v_game.updated_at > now() - interval '24 hours' THEN
    RAISE EXCEPTION 'too soon' USING ERRCODE = '54000';
  END IF;
  UPDATE public.game_players SET forfeit_requested_at = now(), updated_at = now()
  WHERE game_id = v_game.id AND user_id = ANY (v_game.turn_user_ids)
    AND status = 'active' AND forfeit_requested_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._game_lock_waiting(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.game_nudge(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_claim_walkover(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.game_nudge(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_claim_walkover(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public._game_chat_on_player() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_on_rematch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_chat_cleanup(uuid) FROM PUBLIC, anon, authenticated;
