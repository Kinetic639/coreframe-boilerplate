-- =============================================================================
-- Hidden games, stage E2: storage, lobby, moves and the chat invitation.
-- Plan: Claude Doc "Ukryte gry w AMBRA". Rules live in packages/games.
--
-- The database never knows a game's rules. Tables are generic (game_key);
-- the server computes every state with the TS engine and commits it through
-- service_role-only RPCs (game_start, game_commit_move), which lock the row,
-- check the version, the turn and the client id, and write state, history and
-- players in one transaction. Lobby RPCs (create, invite, join, decline,
-- leave, cancel) need no engine and are open to signed-in users.
--
--  1. Permission games.play, in the ERP bundle (every ERP user).
--  2. game_settings: per-organization switch (default on) and ranking switch.
--  3. games, game_players, game_moves, game_ratings.
--  4. chat_messages.kind 'card' with card_ref: the static invitation. It
--     counts as unread, in the push badge, unread e-mails and pushes.
--  5. Visibility (RLS) and the lobby RPCs.
--  6. Service RPCs: game_start, game_commit_move.
--  7. Realtime: event "game" on user:<id>:inbox for every player.
--  8. Leaving a conversation leaves its lobbies; leaving the organization
--     leaves lobbies and asks the server to resign the player's active games
--     (game_players.forfeit_requested_at; the engine applies the resignation).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Permission
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (slug, name, category, action)
VALUES ('games.play', 'Games Play', 'games', 'play')
ON CONFLICT (slug) DO NOTHING;

-- The ERP bundle; the trigger on module_access_levels reapplies every role.
INSERT INTO public.module_access_levels (module, level, rank, erp, permission_slug) VALUES
  ('_erp', 'on', 1, false, 'games.play')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Organization settings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.game_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT true,
  ranking_enabled boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid
);

COMMENT ON TABLE public.game_settings IS
  'Hidden games per organization. No row = games on, ranking off.';

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.games (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  conversation_id   uuid REFERENCES public.chat_conversations(id) ON DELETE SET NULL,
  game_key          text NOT NULL CHECK (game_key ~ '^[a-z][a-z0-9-]{1,39}$'),
  engine_version    integer NOT NULL CHECK (engine_version >= 1),
  status            text NOT NULL DEFAULT 'lobby'
                    CHECK (status IN ('lobby', 'active', 'finished', 'cancelled')),
  config            jsonb NOT NULL DEFAULT '{}'::jsonb
                    CHECK (jsonb_typeof(config) = 'object' AND pg_column_size(config) <= 4096),
  min_players       integer NOT NULL CHECK (min_players >= 1),
  max_players       integer NOT NULL CHECK (max_players >= min_players AND max_players <= 16),
  -- Engine state, plain JSON; NULL until the game starts
  state             jsonb CHECK (state IS NULL OR pg_column_size(state) <= 262144),
  -- Committed moves; every response and event carries it
  version           integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  -- Who may move now (one user for turn-based games, empty when not active)
  turn_user_ids     uuid[] NOT NULL DEFAULT '{}',
  seed              text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_by        uuid NOT NULL,
  client_id         uuid,
  rematch_of        uuid REFERENCES public.games(id) ON DELETE SET NULL,
  invite_message_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  started_at        timestamptz,
  finished_at       timestamptz
);

CREATE INDEX IF NOT EXISTS games_org_status_idx ON public.games (organization_id, status);
CREATE INDEX IF NOT EXISTS games_conversation_idx ON public.games (conversation_id)
  WHERE conversation_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS games_creator_client_unique
  ON public.games (created_by, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.game_players (
  game_id              uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL,
  organization_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- lobby: invited / joined / declined / left; at the start the unanswered
  -- become expired and the seated active; then eliminated / resigned
  status               text NOT NULL DEFAULT 'invited'
                       CHECK (status IN ('invited', 'joined', 'declined', 'left', 'expired',
                                         'active', 'eliminated', 'resigned')),
  seat                 integer CHECK (seat >= 0),
  -- Final place, 1 = winner; shared by players who went out together
  place                integer CHECK (place >= 1),
  invited_by           uuid,
  -- The player lost access (left the organization); the server resigns them
  forfeit_requested_at timestamptz,
  joined_at            timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id),
  UNIQUE (game_id, seat)
);

CREATE INDEX IF NOT EXISTS game_players_user_idx ON public.game_players (user_id, organization_id);

CREATE TABLE IF NOT EXISTS public.game_moves (
  game_id    uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  -- games.version after this move
  move_no    integer NOT NULL CHECK (move_no >= 1),
  kind       text NOT NULL CHECK (kind IN ('move', 'resign', 'forfeit')),
  seat       integer NOT NULL CHECK (seat >= 0),
  user_id    uuid,
  move       jsonb CHECK (move IS NULL OR pg_column_size(move) <= 4096),
  -- Engine events for animation, so clients never recompute a move
  events     jsonb NOT NULL DEFAULT '[]'::jsonb
             CHECK (jsonb_typeof(events) = 'array' AND pg_column_size(events) <= 262144),
  client_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, move_no),
  UNIQUE (game_id, client_id)
);

CREATE TABLE IF NOT EXISTS public.game_ratings (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  game_key        text NOT NULL,
  user_id         uuid NOT NULL,
  -- openskill (Plackett-Luce) rating, computed by the server
  mu              double precision NOT NULL,
  sigma           double precision NOT NULL CHECK (sigma > 0),
  games_played    integer NOT NULL DEFAULT 0 CHECK (games_played >= 0),
  wins            integer NOT NULL DEFAULT 0 CHECK (wins >= 0),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, game_key, user_id)
);

-- ---------------------------------------------------------------------------
-- 4. Chat invitation card
-- ---------------------------------------------------------------------------
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS card_ref jsonb;

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_kind_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_kind_check
  CHECK (kind IN ('text', 'system', 'card'));

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_card_ref_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_card_ref_check
  CHECK ((kind = 'card') = (card_ref IS NOT NULL)
         AND (card_ref IS NULL OR (jsonb_typeof(card_ref) = 'object'
                                   AND pg_column_size(card_ref) <= 1024)));

-- A card counts like a text message for unread counts, e-mails and pushes.
CREATE OR REPLACE FUNCTION pg_temp.games_patch(p_fn text, p_edits text[])
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_def text;
  v_new text;
  i     integer;
BEGIN
  v_def := pg_get_functiondef(to_regprocedure(p_fn));
  v_new := v_def;
  FOR i IN 1 .. array_length(p_edits, 1) / 2 LOOP
    IF v_new !~ p_edits[2 * i - 1] THEN
      RAISE EXCEPTION 'games: % no longer matches %', p_fn, p_edits[2 * i - 1];
    END IF;
    v_new := regexp_replace(v_new, p_edits[2 * i - 1], p_edits[2 * i], 'g');
  END LOOP;
  EXECUTE v_new;
END;
$$;

SELECT pg_temp.games_patch('public.chat_list_conversations(uuid,integer,timestamptz)', ARRAY[
  'm\.kind = ''text'' AND m\.author_id IS DISTINCT FROM auth\.uid\(\)',
  'm.kind IN (''text'', ''card'') AND m.author_id IS DISTINCT FROM auth.uid()']);

SELECT pg_temp.games_patch('public._push_badge_count(uuid,uuid)', ARRAY[
  'x\.kind = ''text''', 'x.kind IN (''text'', ''card'')']);

SELECT pg_temp.games_patch('public.chat_email_claim(integer)', ARRAY[
  'x\.kind = ''text''', 'x.kind IN (''text'', ''card'')']);

SELECT pg_temp.games_patch('public._push_enqueue_chat_message()', ARRAY[
  'NEW\.kind <> ''text''', 'NEW.kind NOT IN (''text'', ''card'')']);

-- ---------------------------------------------------------------------------
-- 5. Access helpers, RLS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.games_enabled(p_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce((SELECT s.enabled FROM public.game_settings s WHERE s.organization_id = p_org), true);
$$;

-- For the server (service_role), which names the user
CREATE OR REPLACE FUNCTION public._game_user_allowed(p_user_id uuid, p_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_user_id IS NOT NULL
     AND public.games_enabled(p_org)
     AND EXISTS (
       SELECT 1 FROM public.organization_members om
       WHERE om.organization_id = p_org AND om.user_id = p_user_id
         AND om.status = 'active' AND om.deleted_at IS NULL
     )
     AND public.user_has_effective_permission(p_user_id, p_org, 'games.play');
$$;

CREATE OR REPLACE FUNCTION public._game_require_user(p_org uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_org IS NULL OR NOT public.is_org_member(p_org)
     OR NOT public.has_permission(p_org, 'games.play')
     OR NOT public.games_enabled(p_org) THEN
    RAISE EXCEPTION 'games not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END;
$$;

-- A player, or an active member of the conversation holding the invitation
CREATE OR REPLACE FUNCTION public.is_game_visible(p_game_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.games g
    WHERE g.id = p_game_id
      AND public.is_org_member(g.organization_id)
      AND public.has_permission(g.organization_id, 'games.play')
      AND public.games_enabled(g.organization_id)
      AND (
        EXISTS (SELECT 1 FROM public.game_players p WHERE p.game_id = g.id AND p.user_id = auth.uid())
        OR (g.conversation_id IS NOT NULL AND public.is_chat_member(g.conversation_id))
      )
  );
$$;

ALTER TABLE public.game_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_players  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_moves    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_ratings  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS game_settings_select_member ON public.game_settings;
CREATE POLICY game_settings_select_member ON public.game_settings
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS games_select_visible ON public.games;
CREATE POLICY games_select_visible ON public.games
  FOR SELECT TO authenticated USING (public.is_game_visible(id));

DROP POLICY IF EXISTS game_players_select_visible ON public.game_players;
CREATE POLICY game_players_select_visible ON public.game_players
  FOR SELECT TO authenticated USING (public.is_game_visible(game_id));

DROP POLICY IF EXISTS game_moves_select_visible ON public.game_moves;
CREATE POLICY game_moves_select_visible ON public.game_moves
  FOR SELECT TO authenticated USING (public.is_game_visible(game_id));

DROP POLICY IF EXISTS game_ratings_select_member ON public.game_ratings;
CREATE POLICY game_ratings_select_member ON public.game_ratings
  FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id) AND public.has_permission(organization_id, 'games.play'));

-- Writes only through the functions below
REVOKE INSERT, UPDATE, DELETE ON public.game_settings, public.games, public.game_players,
  public.game_moves, public.game_ratings FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5b. Settings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_settings_set(p_org uuid, p_enabled boolean, p_ranking_enabled boolean)
RETURNS public.game_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.game_settings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org) OR NOT public.has_permission(p_org, 'org.update') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.game_settings (organization_id, enabled, ranking_enabled, updated_at, updated_by)
  VALUES (p_org, coalesce(p_enabled, true), coalesce(p_ranking_enabled, false), now(), auth.uid())
  ON CONFLICT (organization_id) DO UPDATE
    SET enabled = EXCLUDED.enabled, ranking_enabled = EXCLUDED.ranking_enabled,
        updated_at = now(), updated_by = auth.uid()
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5c. Lobby
-- ---------------------------------------------------------------------------

-- Checks people to invite: distinct, not the inviter, allowed to play and, for
-- a game in a conversation, active members of it.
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
       OR (p_game.conversation_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM public.chat_members m
             WHERE m.conversation_id = p_game.conversation_id AND m.user_id = u AND m.left_at IS NULL))
  ) THEN
    RAISE EXCEPTION 'invalid invitees' USING ERRCODE = '22023';
  END IF;
  RETURN v_ids;
END;
$$;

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
  v_msg  public.chat_messages;
  v_text text := left(btrim(coalesce(p_invite_text, '')), 200);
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

  INSERT INTO public.games (
    organization_id, conversation_id, game_key, engine_version, config,
    min_players, max_players, created_by, client_id, rematch_of
  )
  VALUES (
    p_org, p_conversation_id, p_game_key, p_engine_version, coalesce(p_config, '{}'::jsonb),
    p_min_players, p_max_players, v_uid, p_client_id, p_rematch_of
  )
  RETURNING * INTO v_game;

  v_ids := public._game_check_invitees(v_game, p_invitees);

  INSERT INTO public.game_players (game_id, user_id, organization_id, status, joined_at)
  VALUES (v_game.id, v_uid, p_org, 'joined', now());
  INSERT INTO public.game_players (game_id, user_id, organization_id, status, invited_by)
  SELECT v_game.id, u, p_org, 'invited', v_uid FROM unnest(v_ids) u;

  IF p_conversation_id IS NOT NULL THEN
    INSERT INTO public.chat_messages (conversation_id, organization_id, author_id, kind, body_plain, card_ref)
    VALUES (
      p_conversation_id, p_org, v_uid, 'card',
      CASE WHEN v_text = '' THEN 'Zaproszenie do gry' ELSE v_text END,
      jsonb_build_object('type', 'game', 'id', v_game.id, 'game_key', p_game_key)
    )
    RETURNING * INTO v_msg;

    UPDATE public.chat_conversations
    SET last_message_at = v_msg.created_at, last_message_id = v_msg.id, updated_at = now()
    WHERE id = p_conversation_id;

    UPDATE public.chat_members
    SET last_read_at = greatest(last_read_at, v_msg.created_at), last_read_message_id = v_msg.id
    WHERE conversation_id = p_conversation_id AND user_id = v_uid;
  END IF;

  -- Touch the row: the broadcast trigger reaches the players inserted above
  UPDATE public.games SET invite_message_id = v_msg.id, updated_at = now()
  WHERE id = v_game.id
  RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- Lobby helper: locks a lobby game the caller may act on
CREATE OR REPLACE FUNCTION public._game_lock_lobby(p_game_id uuid)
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
    RAISE EXCEPTION 'game not found' USING ERRCODE = '42501';
  END IF;
  PERFORM public._game_require_user(v_game.organization_id);
  IF v_game.status <> 'lobby' THEN
    RAISE EXCEPTION 'game not in lobby' USING ERRCODE = '55000';
  END IF;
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

  INSERT INTO public.game_players (game_id, user_id, organization_id, status, invited_by)
  SELECT v_game.id, u, v_game.organization_id, 'invited', auth.uid() FROM unnest(v_ids) u
  ON CONFLICT (game_id, user_id) DO UPDATE
    SET status = 'invited', invited_by = EXCLUDED.invited_by, updated_at = now()
    WHERE public.game_players.status IN ('declined', 'left');

  IF (SELECT count(*) FROM public.game_players
      WHERE game_id = v_game.id AND status IN ('invited', 'joined')) > v_game.max_players + 8 THEN
    RAISE EXCEPTION 'too many invitations' USING ERRCODE = '54000';
  END IF;

  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- Invited players and members of the game's conversation may take a seat
CREATE OR REPLACE FUNCTION public.game_join(p_game_id uuid)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game   public.games := public._game_lock_lobby(p_game_id);
  v_uid    uuid := auth.uid();
  v_status text;
BEGIN
  SELECT status INTO v_status FROM public.game_players WHERE game_id = v_game.id AND user_id = v_uid;
  IF v_status = 'joined' THEN
    RETURN v_game;
  END IF;
  IF v_status IS NULL AND NOT (v_game.conversation_id IS NOT NULL AND public.is_chat_member(v_game.conversation_id)) THEN
    RAISE EXCEPTION 'not invited' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.game_players WHERE game_id = v_game.id AND status = 'joined')
     >= v_game.max_players THEN
    RAISE EXCEPTION 'game full' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.game_players (game_id, user_id, organization_id, status, joined_at)
  VALUES (v_game.id, v_uid, v_game.organization_id, 'joined', now())
  ON CONFLICT (game_id, user_id) DO UPDATE SET status = 'joined', joined_at = now(), updated_at = now();

  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.game_decline(p_game_id uuid)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
BEGIN
  UPDATE public.game_players SET status = 'declined', updated_at = now()
  WHERE game_id = v_game.id AND user_id = auth.uid() AND status = 'invited';
  UPDATE public.games SET updated_at = now() WHERE id = v_game.id RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- Leaves a lobby; the creator leaving cancels it. Leaving a started game is a
-- resignation, which goes through the server.
CREATE OR REPLACE FUNCTION public._game_leave_lobby(p_game public.games, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_game.created_by = p_user_id THEN
    UPDATE public.games SET status = 'cancelled', finished_at = now(), updated_at = now()
    WHERE id = p_game.id;
  ELSE
    UPDATE public.game_players SET status = 'left', updated_at = now()
    WHERE game_id = p_game.id AND user_id = p_user_id AND status IN ('invited', 'joined');
    UPDATE public.games SET updated_at = now() WHERE id = p_game.id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.game_leave(p_game_id uuid)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games := public._game_lock_lobby(p_game_id);
BEGIN
  PERFORM public._game_leave_lobby(v_game, auth.uid());
  SELECT * INTO v_game FROM public.games WHERE id = p_game_id;
  RETURN v_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.game_cancel(p_game_id uuid)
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
  UPDATE public.games SET status = 'cancelled', finished_at = now(), updated_at = now()
  WHERE id = v_game.id
  RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5d. Reads
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._game_players_json(p_game_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id, 'status', p.status, 'seat', p.seat, 'place', p.place,
    'invited_by', p.invited_by, 'forfeit_requested', p.forfeit_requested_at IS NOT NULL,
    'joined_at', p.joined_at
  ) ORDER BY p.seat NULLS LAST, p.created_at), '[]'::jsonb)
  FROM public.game_players p WHERE p.game_id = p_game_id;
$$;

-- One game with its players; with p_since_version also the moves after it
-- (for animation), at most 200.
CREATE OR REPLACE FUNCTION public.game_get(p_game_id uuid, p_since_version integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  IF NOT public.is_game_visible(p_game_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_game FROM public.games WHERE id = p_game_id;
  RETURN jsonb_build_object(
    'game', to_jsonb(v_game) - 'seed' - 'client_id',
    'players', public._game_players_json(p_game_id),
    'moves', CASE WHEN p_since_version IS NULL THEN NULL ELSE (
      SELECT coalesce(jsonb_agg(to_jsonb(m) - 'client_id' ORDER BY m.move_no), '[]'::jsonb)
      FROM (
        SELECT * FROM public.game_moves
        WHERE game_id = p_game_id AND move_no > p_since_version
        ORDER BY move_no LIMIT 200
      ) m
    ) END
  );
END;
$$;

-- My games: lobbies and active games, and those finished in the last 7 days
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
        AND (g.status IN ('lobby', 'active')
             OR (g.status = 'finished' AND g.finished_at > now() - interval '7 days'))
      ORDER BY g.updated_at DESC
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Server commits (service_role only; the TS engine computed the state)
-- ---------------------------------------------------------------------------

-- Starts a lobby: p_seats = the joined players in seat order (the server
-- shuffled them with the game's seed), p_state = the engine's initial state.
CREATE OR REPLACE FUNCTION public.game_start(
  p_user_id       uuid,
  p_game_id       uuid,
  p_seats         uuid[],
  p_state         jsonb,
  p_turn_user_ids uuid[]
)
RETURNS public.games
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  SELECT * INTO v_game FROM public.games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'game not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_game.status <> 'lobby' THEN
    RAISE EXCEPTION 'game not in lobby' USING ERRCODE = '55000';
  END IF;
  IF v_game.created_by <> p_user_id OR NOT public._game_user_allowed(p_user_id, v_game.organization_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_seats IS NULL
     OR cardinality(p_seats) < greatest(v_game.min_players, 2)
     OR cardinality(p_seats) > v_game.max_players
     OR (SELECT count(DISTINCT s) FROM unnest(p_seats) s) <> cardinality(p_seats)
     OR (SELECT array_agg(user_id ORDER BY user_id) FROM public.game_players
         WHERE game_id = p_game_id AND status = 'joined')
        IS DISTINCT FROM (SELECT array_agg(s ORDER BY s) FROM unnest(p_seats) s)
     OR p_state IS NULL OR jsonb_typeof(p_state) <> 'object'
     OR NOT (coalesce(p_turn_user_ids, '{}') <@ p_seats) THEN
    RAISE EXCEPTION 'invalid start' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_seats) s WHERE NOT public._game_user_allowed(s, v_game.organization_id)) THEN
    RAISE EXCEPTION 'player not allowed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.game_players p
  SET status = 'active', seat = s.ord - 1, updated_at = now()
  FROM unnest(p_seats) WITH ORDINALITY AS s(user_id, ord)
  WHERE p.game_id = p_game_id AND p.user_id = s.user_id;

  UPDATE public.game_players SET status = 'expired', updated_at = now()
  WHERE game_id = p_game_id AND status = 'invited';

  UPDATE public.games
  SET status = 'active', state = p_state, version = 0,
      turn_user_ids = coalesce(p_turn_user_ids, '{}'),
      started_at = now(), updated_at = now()
  WHERE id = p_game_id
  RETURNING * INTO v_game;
  RETURN v_game;
END;
$$;

-- Commits one move, resignation or forfeit computed by the engine.
--   p_kind 'move': p_user_id must hold the turn; 'resign': any time;
--   'forfeit': the player lost access (forfeit_requested_at is set).
--   p_players: [{user_id, status (active|eliminated|resigned), place}] changes.
--   p_ratings: [{user_id, mu, sigma, won}] when the game finishes.
-- Returns {game, duplicate}: a retried request (same client id) gets the game
-- as it is, without a second move.
CREATE OR REPLACE FUNCTION public.game_commit_move(
  p_user_id          uuid,
  p_game_id          uuid,
  p_expected_version integer,
  p_kind             text,
  p_seat             integer,
  p_move             jsonb,
  p_events           jsonb,
  p_client_id        uuid,
  p_state            jsonb,
  p_turn_user_ids    uuid[],
  p_finished         boolean,
  p_players          jsonb DEFAULT '[]'::jsonb,
  p_ratings          jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game   public.games;
  v_player public.game_players;
  v_p      jsonb;
  v_r      jsonb;
BEGIN
  SELECT * INTO v_game FROM public.games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'game not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_client_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.game_moves WHERE game_id = p_game_id AND client_id = p_client_id
  ) THEN
    RETURN jsonb_build_object('game', to_jsonb(v_game) - 'seed' - 'client_id', 'duplicate', true);
  END IF;

  IF v_game.status <> 'active' THEN
    RAISE EXCEPTION 'game not active' USING ERRCODE = '55000';
  END IF;
  IF v_game.version <> p_expected_version THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = '40001';
  END IF;

  SELECT * INTO v_player FROM public.game_players
  WHERE game_id = p_game_id AND user_id = p_user_id AND seat = p_seat AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not a player' USING ERRCODE = '42501';
  END IF;

  IF p_kind = 'move' THEN
    IF NOT (p_user_id = ANY (v_game.turn_user_ids)) THEN
      RAISE EXCEPTION 'not your turn' USING ERRCODE = '42501';
    END IF;
    IF NOT public._game_user_allowed(p_user_id, v_game.organization_id) THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF p_kind = 'resign' THEN
    IF NOT public._game_user_allowed(p_user_id, v_game.organization_id) THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF p_kind = 'forfeit' THEN
    IF v_player.forfeit_requested_at IS NULL THEN
      RAISE EXCEPTION 'no forfeit requested' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid kind' USING ERRCODE = '22023';
  END IF;

  IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object'
     OR jsonb_typeof(coalesce(p_players, '[]'::jsonb)) <> 'array'
     OR (p_finished AND cardinality(coalesce(p_turn_user_ids, '{}')) > 0)
     OR EXISTS (
       SELECT 1 FROM unnest(coalesce(p_turn_user_ids, '{}')) t
       WHERE NOT EXISTS (SELECT 1 FROM public.game_players p
                         WHERE p.game_id = p_game_id AND p.user_id = t AND p.seat IS NOT NULL)
     ) THEN
    RAISE EXCEPTION 'invalid move' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.game_moves (game_id, move_no, kind, seat, user_id, move, events, client_id)
  VALUES (p_game_id, v_game.version + 1, p_kind, p_seat, p_user_id, p_move,
          coalesce(p_events, '[]'::jsonb), p_client_id);

  FOR v_p IN SELECT * FROM jsonb_array_elements(coalesce(p_players, '[]'::jsonb)) LOOP
    IF v_p->>'status' NOT IN ('active', 'eliminated', 'resigned') THEN
      RAISE EXCEPTION 'invalid player status' USING ERRCODE = '22023';
    END IF;
    UPDATE public.game_players
    SET status = v_p->>'status', place = (v_p->>'place')::integer, updated_at = now()
    WHERE game_id = p_game_id AND user_id = (v_p->>'user_id')::uuid AND seat IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid player' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF p_finished AND p_ratings IS NOT NULL THEN
    FOR v_r IN SELECT * FROM jsonb_array_elements(p_ratings) LOOP
      INSERT INTO public.game_ratings (organization_id, game_key, user_id, mu, sigma, games_played, wins)
      VALUES (v_game.organization_id, v_game.game_key, (v_r->>'user_id')::uuid,
              (v_r->>'mu')::double precision, (v_r->>'sigma')::double precision, 1,
              CASE WHEN (v_r->>'won')::boolean THEN 1 ELSE 0 END)
      ON CONFLICT (organization_id, game_key, user_id) DO UPDATE
        SET mu = EXCLUDED.mu, sigma = EXCLUDED.sigma,
            games_played = public.game_ratings.games_played + 1,
            wins = public.game_ratings.wins + EXCLUDED.wins,
            updated_at = now();
    END LOOP;
  END IF;

  UPDATE public.games
  SET state = p_state, version = version + 1,
      turn_user_ids = coalesce(p_turn_user_ids, '{}'),
      status = CASE WHEN p_finished THEN 'finished' ELSE 'active' END,
      finished_at = CASE WHEN p_finished THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_game_id
  RETURNING * INTO v_game;

  RETURN jsonb_build_object('game', to_jsonb(v_game) - 'seed' - 'client_id', 'duplicate', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Realtime: "game" on every player's inbox (no state, clients refetch)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._game_broadcast()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  r record;
  v_payload jsonb;
BEGIN
  v_payload := jsonb_build_object(
    'type', 'game',
    'game_id', NEW.id,
    'conversation_id', NEW.conversation_id,
    'game_key', NEW.game_key,
    'status', NEW.status,
    'version', NEW.version,
    'turn_user_ids', to_jsonb(NEW.turn_user_ids),
    'updated_at', NEW.updated_at
  );
  FOR r IN SELECT user_id FROM public.game_players WHERE game_id = NEW.id LOOP
    PERFORM realtime.send(v_payload, 'game', 'user:' || r.user_id::text || ':inbox', true);
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS games_broadcast ON public.games;
CREATE TRIGGER games_broadcast
  AFTER UPDATE ON public.games
  FOR EACH ROW
  WHEN (OLD.updated_at IS DISTINCT FROM NEW.updated_at)
  EXECUTE FUNCTION public._game_broadcast();

-- ---------------------------------------------------------------------------
-- 8. Losing access
-- ---------------------------------------------------------------------------

-- Leaving a conversation leaves the lobbies started in it (the creator's lobby
-- is cancelled); started games go on.
CREATE OR REPLACE FUNCTION public._game_on_chat_member_left()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  FOR v_game IN
    SELECT g.* FROM public.games g
    JOIN public.game_players p ON p.game_id = g.id
    WHERE g.conversation_id = NEW.conversation_id AND g.status = 'lobby'
      AND p.user_id = NEW.user_id AND p.status IN ('invited', 'joined')
    FOR UPDATE OF g
  LOOP
    PERFORM public._game_leave_lobby(v_game, NEW.user_id);
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS chat_members_game_left ON public.chat_members;
CREATE TRIGGER chat_members_game_left
  AFTER UPDATE OF left_at ON public.chat_members
  FOR EACH ROW
  WHEN (OLD.left_at IS NULL AND NEW.left_at IS NOT NULL)
  EXECUTE FUNCTION public._game_on_chat_member_left();

-- Leaving the organization: lobbies as above; active games get a forfeit
-- request that the server turns into the engine's resignation.
CREATE OR REPLACE FUNCTION public._game_on_org_member_gone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_game public.games;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (
    OLD.status = 'active' AND OLD.deleted_at IS NULL
    AND (NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL)
  ) THEN
    RETURN NULL;
  END IF;

  FOR v_game IN
    SELECT g.* FROM public.games g
    JOIN public.game_players p ON p.game_id = g.id
    WHERE g.organization_id = OLD.organization_id AND p.user_id = OLD.user_id
      AND ((g.status = 'lobby' AND p.status IN ('invited', 'joined'))
           OR (g.status = 'active' AND p.status = 'active' AND p.forfeit_requested_at IS NULL))
    FOR UPDATE OF g
  LOOP
    IF v_game.status = 'lobby' THEN
      PERFORM public._game_leave_lobby(v_game, OLD.user_id);
    ELSE
      UPDATE public.game_players SET forfeit_requested_at = now(), updated_at = now()
      WHERE game_id = v_game.id AND user_id = OLD.user_id;
      UPDATE public.games SET updated_at = now() WHERE id = v_game.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS organization_members_game_gone ON public.organization_members;
CREATE TRIGGER organization_members_game_gone
  AFTER UPDATE OF status, deleted_at OR DELETE ON public.organization_members
  FOR EACH ROW
  EXECUTE FUNCTION public._game_on_org_member_gone();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.games_enabled(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._game_user_allowed(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_require_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_check_invitees(public.games, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_lock_lobby(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_leave_lobby(public.games, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_players_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_broadcast() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_on_chat_member_left() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._game_on_org_member_gone() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_game_visible(uuid) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.game_settings_set(uuid, boolean, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_create(uuid, text, integer, jsonb, integer, integer, uuid, uuid[], text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_invite(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_join(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_decline(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_leave(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_cancel(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_get(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.game_list(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.games_enabled(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_game_visible(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_settings_set(uuid, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_create(uuid, text, integer, jsonb, integer, integer, uuid, uuid[], text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_invite(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_join(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_decline(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_leave(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_cancel(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_get(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.game_list(uuid, integer) TO authenticated;

-- The server only: it passes the user explicitly
REVOKE ALL ON FUNCTION public.game_start(uuid, uuid, uuid[], jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.game_commit_move(uuid, uuid, integer, text, integer, jsonb, jsonb, uuid, jsonb, uuid[], boolean, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.game_start(uuid, uuid, uuid[], jsonb, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.game_commit_move(uuid, uuid, integer, text, integer, jsonb, jsonb, uuid, jsonb, uuid[], boolean, jsonb, jsonb) TO service_role;
