-- =============================================================================
-- Hidden games: Łańcuch dnia (the daily Chain Reaction puzzle, one player).
--
-- Every day has one board, the same for everyone, made from the date by the
-- engine (packages/games: chain-reaction/daily.ts). A player may try it as
-- often as they like; the best attempt of the day counts. The browser sends
-- only the moves: the server replays them with the engine, computes the score
-- and stores it through game_daily_submit (service_role only), so a score
-- cannot be made up.
--
-- Rankings per organization: a day (best scores), a week and all time (sums
-- of each person's best daily scores). Only the person sees their own moves,
-- so nobody can copy the day's best solution; the ranking shows scores only.
--
--  1. game_daily_scores: one row per organization, puzzle, day and person.
--  2. game_daily_submit (service_role): keeps the better score, counts tries.
--  3. game_daily_ranking (signed-in players): totals for a range of days.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Scores
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.game_daily_scores (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- The puzzle, e.g. 'chain-reaction'
  puzzle_key      text NOT NULL CHECK (puzzle_key ~ '^[a-z][a-z0-9-]{1,39}$'),
  day             date NOT NULL,
  user_id         uuid NOT NULL,
  -- Best attempt of the day
  score           integer NOT NULL CHECK (score >= 0),
  moves           jsonb NOT NULL,
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  best_at         timestamptz NOT NULL DEFAULT now(),
  -- Finished attempts sent that day
  attempts        integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, puzzle_key, day, user_id)
);

CREATE INDEX IF NOT EXISTS game_daily_scores_ranking_idx
  ON public.game_daily_scores (organization_id, puzzle_key, day, score DESC);

COMMENT ON TABLE public.game_daily_scores IS
  'Daily puzzle results (Łańcuch dnia): best score per person and day. Written only by the server after replaying the moves.';

ALTER TABLE public.game_daily_scores ENABLE ROW LEVEL SECURITY;

-- My own rows only: moves are a solution and stay private
DROP POLICY IF EXISTS game_daily_scores_select_own ON public.game_daily_scores;
CREATE POLICY game_daily_scores_select_own ON public.game_daily_scores
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_org_member(organization_id));

REVOKE INSERT, UPDATE, DELETE ON public.game_daily_scores FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Submit (the server, after replaying the moves)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_daily_submit(
  p_org uuid, p_user_id uuid, p_puzzle_key text, p_day date,
  p_score integer, p_moves jsonb, p_details jsonb
)
RETURNS public.game_daily_scores
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.game_daily_scores;
BEGIN
  IF NOT public._game_user_allowed(p_user_id, p_org) THEN
    RAISE EXCEPTION 'games not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_score IS NULL OR p_score < 0 OR p_day IS NULL OR jsonb_typeof(p_moves) <> 'array' THEN
    RAISE EXCEPTION 'invalid result' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.game_daily_scores AS s
    (organization_id, puzzle_key, day, user_id, score, moves, details)
  VALUES (p_org, p_puzzle_key, p_day, p_user_id, p_score, p_moves, coalesce(p_details, '{}'::jsonb))
  ON CONFLICT (organization_id, puzzle_key, day, user_id) DO UPDATE
    SET attempts   = s.attempts + 1,
        updated_at = now(),
        score      = CASE WHEN EXCLUDED.score > s.score THEN EXCLUDED.score ELSE s.score END,
        moves      = CASE WHEN EXCLUDED.score > s.score THEN EXCLUDED.moves ELSE s.moves END,
        details    = CASE WHEN EXCLUDED.score > s.score THEN EXCLUDED.details ELSE s.details END,
        best_at    = CASE WHEN EXCLUDED.score > s.score THEN now() ELSE s.best_at END
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Ranking: totals of each person's best daily scores in [p_from, p_to]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.game_daily_ranking(
  p_org uuid, p_puzzle_key text, p_from date, p_to date, p_limit integer DEFAULT 50
)
RETURNS TABLE (user_id uuid, score bigint, days integer, best integer, reached_at timestamptz)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public._game_require_user(p_org);
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT s.user_id,
           sum(s.score)::bigint,
           count(*)::integer,
           max(s.score),
           -- Ties: whoever got there first
           max(s.best_at)
    FROM public.game_daily_scores s
    JOIN public.organization_members om
      ON om.organization_id = s.organization_id AND om.user_id = s.user_id
     AND om.status = 'active' AND om.deleted_at IS NULL
    WHERE s.organization_id = p_org
      AND s.puzzle_key = p_puzzle_key
      AND s.day BETWEEN p_from AND p_to
    GROUP BY s.user_id
    ORDER BY 2 DESC, 5 ASC
    LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END;
$$;

REVOKE ALL ON FUNCTION public.game_daily_submit(uuid, uuid, text, date, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.game_daily_submit(uuid, uuid, text, date, integer, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.game_daily_ranking(uuid, text, date, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.game_daily_ranking(uuid, text, date, date, integer) TO authenticated;
