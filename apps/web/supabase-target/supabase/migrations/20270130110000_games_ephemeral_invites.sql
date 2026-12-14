-- =============================================================================
-- Hidden games: invitation cards leave the conversation when the game ends.
--
-- A game's card ("X zaprasza do gry Chain Reaction") lives only while its
-- lobby or game is open. When the game finishes or is cancelled the card
-- message is deleted outright (no "message removed" placeholder), and a new
-- invitation in a conversation removes the cards of older games there (they
-- stay reachable from the games window). The conversation's last message and
-- time fall back to the newest remaining message, so the list shows no trace.
-- Members get "message_removed" on their inbox channel to drop it from the
-- open thread.
--
-- Also removes the cards of games that already ended.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._game_remove_card(p_message_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_conversation uuid;
  v_last record;
  v_payload jsonb;
  r record;
BEGIN
  IF p_message_id IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM public.chat_messages
  WHERE id = p_message_id AND kind = 'card'
  RETURNING conversation_id INTO v_conversation;
  IF v_conversation IS NULL THEN
    RETURN;
  END IF;

  -- The list's last message and activity time fall back to what remains
  SELECT m.id, m.created_at INTO v_last
  FROM public.chat_messages m
  WHERE m.conversation_id = v_conversation
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;

  UPDATE public.chat_conversations c
  SET last_message_id = v_last.id,
      last_message_at = coalesce(v_last.created_at, c.created_at)
  WHERE c.id = v_conversation;

  v_payload := jsonb_build_object(
    'type', 'message_removed',
    'conversation_id', v_conversation,
    'message_id', p_message_id
  );
  FOR r IN
    SELECT user_id FROM public.chat_members
    WHERE conversation_id = v_conversation AND left_at IS NULL
  LOOP
    PERFORM realtime.send(v_payload, 'chat', 'user:' || r.user_id::text || ':inbox', true);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._game_remove_card(uuid) FROM PUBLIC, anon, authenticated;

-- A game that ends takes its card with it
CREATE OR REPLACE FUNCTION public._game_card_on_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public._game_remove_card(NEW.invite_message_id);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._game_card_on_end() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS games_card_on_end ON public.games;
CREATE TRIGGER games_card_on_end
  AFTER UPDATE OF status ON public.games
  FOR EACH ROW
  WHEN (NEW.status IN ('finished', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status
        AND NEW.invite_message_id IS NOT NULL)
  EXECUTE FUNCTION public._game_card_on_end();

-- A new invitation replaces the cards of older games in the same conversation
CREATE OR REPLACE FUNCTION public._game_card_replace_older()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT g.invite_message_id
    FROM public.games g
    WHERE g.conversation_id = NEW.conversation_id
      AND g.id <> NEW.id
      AND g.invite_message_id IS NOT NULL
  LOOP
    PERFORM public._game_remove_card(r.invite_message_id);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._game_card_replace_older() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS games_card_replace_older ON public.games;
CREATE TRIGGER games_card_replace_older
  AFTER UPDATE OF invite_message_id ON public.games
  FOR EACH ROW
  WHEN (NEW.invite_message_id IS NOT NULL AND OLD.invite_message_id IS DISTINCT FROM NEW.invite_message_id
        AND NEW.conversation_id IS NOT NULL)
  EXECUTE FUNCTION public._game_card_replace_older();

-- Cards of games that already ended
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT invite_message_id FROM public.games
    WHERE status IN ('finished', 'cancelled') AND invite_message_id IS NOT NULL
  LOOP
    PERFORM public._game_remove_card(r.invite_message_id);
  END LOOP;
END;
$$;
