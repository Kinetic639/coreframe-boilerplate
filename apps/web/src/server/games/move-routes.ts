import { playGameMoveAction, resignGameAction } from "@/app/actions/games";

/**
 * Game moves served over POST (/api/games/<name>) instead of Server Actions.
 *
 * Next.js runs Server Actions one at a time per page: a move waited behind any
 * other action still running (a save, a chat send), and the other players saw
 * it late. As a route it runs at once. Each entry is the existing action, so
 * sign-in, permission and input checks stay where they are.
 */
export const gameMoveRoutes = {
  move: playGameMoveAction,
  resign: resignGameAction,
} as const;

export type GameMoveRoutes = typeof gameMoveRoutes;
export type GameMoveRouteName = keyof GameMoveRoutes;
