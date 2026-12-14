-- Hidden games: the "game" broadcast fires on every update of a game.
-- The first version fired only when updated_at changed, but now() is fixed
-- for a transaction, so game_create (insert, then touch) sent nothing.
DROP TRIGGER IF EXISTS games_broadcast ON public.games;
CREATE TRIGGER games_broadcast
  AFTER UPDATE ON public.games
  FOR EACH ROW
  EXECUTE FUNCTION public._game_broadcast();
