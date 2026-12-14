/**
 * The contract every game implements. The shared game infrastructure (lobby,
 * invitations, saving, turn checks, results) talks to a game only through
 * this, so it never knows any game's rules.
 *
 * Everything here is pure: no I/O, no clock, no randomness. A game state is
 * plain JSON, so it can be stored as is and sent to the browser.
 */

/** A player's place in the turn order, 0-based. Seats are given at the start. */
export type Seat = number;

/** Why a move or a resignation was refused */
export type GameErrorCode =
  /** The game has ended */
  | "finished"
  /** It is not this seat's turn */
  | "not_your_turn"
  /** This seat has left the game (eliminated or resigned) */
  | "out"
  /** The move breaks the rules */
  | "illegal";

export type GameResult<State, Event> =
  | { ok: true; state: State; events: Event[] }
  | { ok: false; error: GameErrorCode };

/** Where a seat stands; the shared infrastructure stores it per player */
export type SeatState = "playing" | "eliminated" | "resigned";

export interface GameOutcome {
  finished: boolean;
  /**
   * Seats by final place, best first; seats that went out together share a
   * place. Empty until the game ends.
   */
  placements: Seat[][];
}

export interface GameDefinition<Config, State, Move, Event> {
  /** Stable key stored with every game, e.g. "chain-reaction" */
  readonly key: string;
  /** Bumped when the rules change; a game keeps the version it started with */
  readonly engineVersion: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  /** Validates settings coming from a client; null when they are not valid */
  parseConfig(input: unknown): Config | null;
  /** Validates a move coming from a client; null when its shape is wrong */
  parseMove(input: unknown): Move | null;

  /** The state at the start, for this many players (seats 0..playerCount-1) */
  init(config: Config, playerCount: number): State;
  /** Seats that may move now (one for turn-based games, empty when finished) */
  currentSeats(state: State): Seat[];
  /** Per seat: still playing, eliminated or resigned */
  seatStates(state: State): SeatState[];
  play(state: State, seat: Seat, move: Move): GameResult<State, Event>;
  /** A seat gives up; allowed at any time, also outside its turn */
  resign(state: State, seat: Seat): GameResult<State, Event>;
  outcome(state: State): GameOutcome;
}
