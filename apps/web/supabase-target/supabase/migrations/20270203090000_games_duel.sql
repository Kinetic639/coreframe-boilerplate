-- =============================================================================
-- Hidden games: duels ("/pojedynek" in a conversation of two).
--
-- A duel is a game with config.mode = 'duel': Chain Reaction on a 6 × 6
-- board, played inside the two people's own chat window, without a lobby. It
-- starts when the challenge is accepted (the app starts it as its host) and,
-- unlike a lobby game, does not reopen a room when it ends: a rematch is a new
-- challenge. An optional game clock (config.clockSeconds per player) is
-- enforced by the app on every read and move.
--
-- The conversation keeps compact lines about its duels (system messages
-- with action 'duel': no unread count, push or e-mail, and the conversation
-- does not move up the list): the challenge, a decline, a withdrawn or lapsed
-- challenge, and the winner. The board itself leaves no trace.
--
-- Needs 20270202090000_games_lobby_room.sql (the room trigger it narrows).
-- =============================================================================

DROP TRIGGER IF EXISTS games_reopen_room ON public.games;
CREATE TRIGGER games_reopen_room
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'finished' AND OLD.status IS DISTINCT FROM NEW.status
        AND coalesce(NEW.config ->> 'mode', '') <> 'duel')
  EXECUTE FUNCTION public._game_reopen_room();

-- One line in the duel's conversation
CREATE OR REPLACE FUNCTION public._game_duel_line(
  p_game public.games, p_stage text, p_author uuid, p_user_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_game.conversation_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.chat_messages (conversation_id, organization_id, author_id, kind, system_event)
  VALUES (
    p_game.conversation_id, p_game.organization_id, p_author, 'system',
    jsonb_build_object('action', 'duel', 'stage', p_stage, 'game_id', p_game.id,
                       'game_key', p_game.game_key,
                       'user_ids', to_jsonb(coalesce(p_user_ids, '{}'::uuid[])))
  );
END;
$$;

-- "Anna wyzywa Jana na pojedynek", "Jan odrzuca pojedynek"
CREATE OR REPLACE FUNCTION public._game_duel_player_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  SELECT * INTO v_game FROM public.games WHERE id = NEW.game_id;
  IF NOT FOUND OR coalesce(v_game.config ->> 'mode', '') <> 'duel' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status = 'invited' THEN
    PERFORM public._game_duel_line(v_game, 'challenged', NEW.invited_by, ARRAY[NEW.user_id]);
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'declined' AND OLD.status IS DISTINCT FROM 'declined' THEN
    PERFORM public._game_duel_line(v_game, 'declined', NEW.user_id, ARRAY[v_game.created_by]);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS game_players_duel_line ON public.game_players;
CREATE TRIGGER game_players_duel_line
  AFTER INSERT OR UPDATE OF status ON public.game_players
  FOR EACH ROW
  WHEN (NEW.status IN ('invited', 'declined'))
  EXECUTE FUNCTION public._game_duel_player_line();

-- A challenge closed unanswered: withdrawn by its host, or lapsed
CREATE OR REPLACE FUNCTION public._game_duel_cancel_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_open public.game_players;
BEGIN
  SELECT * INTO v_open FROM public.game_players
  WHERE game_id = NEW.id AND status = 'invited'
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL; -- declined already: that line is there
  END IF;
  PERFORM public._game_duel_line(
    NEW,
    CASE WHEN v_open.invite_expires_at <= now() THEN 'expired' ELSE 'withdrawn' END,
    NEW.created_by,
    ARRAY[v_open.user_id]
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_duel_cancel_line ON public.games;
CREATE TRIGGER games_duel_cancel_line
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM NEW.status
        AND NEW.config ->> 'mode' = 'duel')
  EXECUTE FUNCTION public._game_duel_cancel_line();

-- "Pojedynek Chain Reaction: wygrywa Anna"
CREATE OR REPLACE FUNCTION public._game_duel_result()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_winner uuid;
BEGIN
  SELECT user_id INTO v_winner FROM public.game_players WHERE game_id = NEW.id AND place = 1;
  PERFORM public._game_duel_line(NEW, 'won', v_winner, '{}');
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_duel_result ON public.games;
CREATE TRIGGER games_duel_result
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status = 'finished' AND OLD.status IS DISTINCT FROM NEW.status
        AND NEW.config ->> 'mode' = 'duel')
  EXECUTE FUNCTION public._game_duel_result();

REVOKE ALL ON FUNCTION public._game_duel_line(public.games, text, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_duel_player_line() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_duel_cancel_line() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_duel_result() FROM PUBLIC, anon, authenticated;
