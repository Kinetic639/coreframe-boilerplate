export {
  BOARD_LIMITS,
  boardKey,
  generateBoard,
  parseBoardSpec,
  type Board,
  type BoardCell,
  type BoardGeometry,
  type BoardSpec,
} from "./topology";
export {
  EMPTY,
  MAX_WAVES,
  NEUTRAL,
  canPlace,
  createInitialState,
  legalCells,
  orbsBySeat,
  outcome,
  playMove,
  resign,
  type ChainReactionEvent,
  type ChainReactionMove,
  type ChainReactionState,
  type SeatStatus,
} from "./rules";
export {
  CATALOG_MAX_PLAYERS,
  CATALOG_MIN_PLAYERS,
  GAME_LENGTHS,
  MOVES_PER_CAPACITY,
  catalogBoards,
  catalogGeometries,
  expectedMovesPerPlayer,
  pickBoard,
  type GameLength,
} from "./catalog";
export { parseEvents, replayFrames, type ReplayFlight, type ReplayFrame } from "./replay";
export { chainReaction, CLOCK_SECONDS, type ChainReactionConfig } from "./definition";
export { greedyBot, heuristicBot, randomBot, scorePosition, type ChainReactionBot } from "./bots";
export { simulate, type SimulationOptions, type SimulationReport } from "./simulate";
export {
  CELL_POINTS,
  CLEAR_BONUS,
  DAILY_BOARDS,
  DAILY_MOVES,
  PLAYER as DAILY_PLAYER,
  RIVAL as DAILY_RIVAL,
  SPARE_MOVE_POINTS,
  canPlayDaily,
  dailyPuzzle,
  dailyScore,
  isDailyDay,
  playDailyMove,
  replayDaily,
  startDaily,
  type DailyMoveResult,
  type DailyPuzzle,
  type DailyScore,
  type DailyState,
} from "./daily";
