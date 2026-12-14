# @repo/games: hidden games, rules only

Pure rules of the hidden multiplayer games (easter eggs in the chat). No UI, no database,
no I/O, no clock, no `Math.random`. Tier-1 leaf: depends on no other `@repo/*` package.
Plan: Claude Doc "Ukryte gry w AMBRA" (stages E0–E6).

## Layout

- `src/core/`: the contract every game implements (`GameDefinition`) and the seeded RNG.
- `src/<game>/`: one folder per game, e.g. `src/chain-reaction/`.
- `src/index.ts`: the registry `GAMES` keyed by the game key stored in the database.
- Tests in `src/__tests__/`; balance simulations in `src/**/*.sim.ts` (not part of `test`).

## Rules

- State is plain JSON: the app stores it as is and sends it to the browser.
- Functions never mutate their input; moves return a new state plus events for animation.
- Same state + same move = same result (the server replays and checks moves).
- Changing rules for running games: bump `engineVersion`; a game keeps the version it started with.
- Shared infrastructure (lobby, invitations, storage, turns, ratings) lives in `apps/web`
  and never knows a game's rules; it talks to games only through `GameDefinition`.

## Adding a game

1. New folder `src/<game>/` with a `definition.ts` implementing `GameDefinition`.
2. Register it in `GAMES` in `src/index.ts` and add an export in `package.json`.
3. Tests: rules by example, plus a `fast-check` property test over random games.
4. In `apps/web`: a board view component and an entry in the games window list. No new tables.

## Commands

```bash
pnpm --filter @repo/games test:run
pnpm --filter @repo/games check-types
pnpm --filter @repo/games lint
SIM="games=2000 bot=heuristic players=3" pnpm --filter @repo/games simulate
```
