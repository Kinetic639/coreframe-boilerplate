-- =============================================================================
-- Hidden games: challenges instead of invitation cards, and a live game channel.
--
-- 1. No more cards in the chat. "/gra" sends a challenge: the invited people
--    see it in that conversation's window for two minutes (the app reads it
--    from game_list, nothing is written to the conversation). Accepting
--    seats them, declining removes it for them and the host sees "odrzucił",
--    and an unanswered challenge lapses after two minutes ("nie odpowiedział").
--    A lapsed invitation counts as expired everywhere at once, with no job:
--    reads and game_join compare invite_expires_at with now().
-- 2. Existing game cards are deleted from conversations (the list falls back
--    to the previous message, open threads drop them live).
-- 3. A private Realtime channel "game:<id>": players send their move to the
--    others the moment they play, and the lobby's short-lived chat runs on it
--    (Broadcast only, nothing is stored). Visible games may listen, players
--    may send.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Challenges
-- ---------------------------------------------------------------------------
ALTER TABLE public.game_players ADD COLUMN IF NOT EXISTS invite_expires_at timestamptz;

-- How long a challenge waits for an answer
CREATE OR REPLACE FUNCTION public._game_challenge_ttl()
RETURNS interval
LANGUAGE sql
IMMUTABLE
AS $$ SELECT interval '2 minutes' $$;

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
  v_uid      uuid := public._game_require_user(p_org);
  v_game     public.games;
  v_invitees uuid[] := coalesce(p_invitees, '{}');
  v_ids      uuid[];
BEGIN
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_game FROM public.games WHERE created_by = v_uid AND client_id = p_client_id;
    IF FOUND THEN
      RETURN v_game;
    END IF;
  END IF;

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
  -- Open lobbies per person
  IF (SELECT count(*) FROM public.games
      WHERE created_by = v_uid AND organization_id = p_org AND status = 'lobby') >= 10 THEN
    RAISE EXCEPTION 'too many open games' USING ERRCODE = '54000';
  END IF;

  -- A challenge from a conversation with nobody picked goes to everyone in it
  IF p_conversation_id IS NOT NULL AND cardinality(v_invitees) = 0 THEN
    SELECT coalesce(array_agg(m.user_id), '{}') INTO v_invitees
    FROM public.chat_members m
    WHERE m.conversation_id = p_conversation_id AND m.left_at IS NULL AND m.user_id <> v_uid;
  END IF;

  INSERT INTO public.games (
    organization_id, conversation_id, game_key, engine_version, config,
    min_players, max_players, created_by, client_id, rematch_of
  )
  VALUES (
    p_org, p_conversation_id, p_game_key, p_engine_version, coalesce(p_config, '{}'::jsonb),
    p_min_players, p_max_players, v_uid, p_client_id, p_rematch_of
  )
  RETURNING * INTO v_game;

  v_ids := public._game_check_invitees(v_game, v_invitees);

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

CREATE OR REPLACE FUNCTION public.game_invite(p_game_id uuid, p_user_ids uuid[])
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
  v_ids  uuid[];
BEGIN
  IF v_game.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  v_ids := public._game_check_invitees(v_game, p_user_ids);

  -- A new challenge for those who declined, left or let the last one lapse
  INSERT INTO public.game_players (game_id, user_id, organization_id, status, invited_by, invite_expires_at)
  SELECT v_game.id, u, v_game.organization_id, 'invited', auth.uid(), now() + public._game_challenge_ttl()
  FROM unnest(v_ids) u
  ON CONFLICT (game_id, user_id) DO UPDATE
    SET status = 'invited', invited_by = EXCLUDED.invited_by,
        invite_expires_at = EXCLUDED.invite_expires_at, updated_at = now()
    WHERE public.game_players.status IN ('declined', 'left', 'expired')
       OR (public.game_players.status = 'invited' AND public.game_players.invite_expires_at <= now());

  IF (SELECT count(*) FROM public.game_players
      WHERE game_id = v_game.id AND status IN ('invited', 'joined')) > v_game.max_players + 8 THEN
    RAISE EXCEPTION 'too many invitations' USING ERRCODE = '54000';
  END IF;

  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- Only invited players whose challenge has not lapsed take a seat
CREATE OR REPLACE FUNCTION public.game_join(p_game_id uuid)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
  v_uid  uuid := auth.uid();
  v_me   public.game_players;
BEGIN
  SELECT * INTO v_me FROM public.game_players WHERE game_id = v_game.id AND user_id = v_uid;
  IF v_me.status = 'joined' THEN
    RETURN v_game;
  END IF;
  IF v_me.status IS DISTINCT FROM 'invited' THEN
    RAISE EXCEPTION 'not invited' USING ERRCODE = '42501';
  END IF;
  IF v_me.invite_expires_at IS NOT NULL AND v_me.invite_expires_at <= now() THEN
    RAISE EXCEPTION 'invite expired' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.game_players WHERE game_id = v_game.id AND status = 'joined')
     >= v_game.max_players THEN
    RAISE EXCEPTION 'game full' USING ERRCODE = '54000';
  END IF;

  UPDATE public.game_players
  SET status = 'joined', joined_at = now(), invite_expires_at = NULL, updated_at = now()
  WHERE game_id = v_game.id AND user_id = v_uid;

  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- A lapsed invitation reads as expired; the deadline goes to the app for the countdown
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
    'invite_expires_at', CASE WHEN p.status = 'invited' THEN p.invite_expires_at END
  ) ORDER BY p.seat NULLS LAST, p.created_at), '[]'::jsonb)
  FROM public.game_players p WHERE p.game_id = p_game_id;
$$;

-- My games: lobbies (not challenges I declined or let lapse) and active
-- games, and those finished in the last 7 days
CREATE OR REPLACE FUNCTION public.game_list(p_org uuid, p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := public._game_require_user(p_org);
BEGIN
  RETURN (
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.updated_at DESC), '[]'::jsonb)
    FROM (
      SELECT g.updated_at,
             (to_jsonb(g) - 'seed' - 'client_id' - 'state')
               || jsonb_build_object('players', public._game_players_json(g.id)) AS item
      FROM public.games g
      JOIN public.game_players me ON me.game_id = g.id AND me.user_id = v_uid
      WHERE g.organization_id = p_org
        AND me.status NOT IN ('declined', 'left', 'expired')
        AND NOT (me.status = 'invited' AND me.invite_expires_at <= now())
        AND (g.status IN ('lobby', 'active')
             OR (g.status = 'finished' AND g.finished_at > now() - interval '7 days'))
      ORDER BY g.updated_at DESC
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x
  );
END;
$$;

REVOKE ALL ON FUNCTION public._game_challenge_ttl() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_players_json(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Game cards leave the conversations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.games_remove_card(p_message_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_conversation uuid;
  v_last record;
  v_payload jsonb;
  r record;
BEGIN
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

  -- Open threads drop it at once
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

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT id FROM public.chat_messages
    WHERE kind = 'card' AND card_ref ->> 'type' = 'game'
  LOOP
    PERFORM pg_temp.games_remove_card(r.id);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. The game channel "game:<id>"
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_use_game_topic(p_topic text, p_send boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR p_topic IS NULL
     OR p_topic !~ '^game:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_game_id := split_part(p_topic, ':', 2)::uuid;
  IF NOT public.is_game_visible(v_game_id) THEN
    RETURN false;
  END IF;
  IF NOT p_send THEN
    RETURN true;
  END IF;
  -- Senders: whoever is in the lobby or the game
  RETURN EXISTS (
    SELECT 1 FROM public.game_players p
    WHERE p.game_id = v_game_id AND p.user_id = auth.uid()
      AND p.status IN ('joined', 'active', 'eliminated', 'resigned')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_use_game_topic(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_use_game_topic(text, boolean) TO authenticated;

DROP POLICY IF EXISTS "game channel: receive" ON realtime.messages;
CREATE POLICY "game channel: receive"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND public.can_use_game_topic((SELECT realtime.topic()), false)
  );

DROP POLICY IF EXISTS "game channel: send" ON realtime.messages;
CREATE POLICY "game channel: send"
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.messages.extension = 'broadcast'
    AND public.can_use_game_topic((SELECT realtime.topic()), true)
  );
