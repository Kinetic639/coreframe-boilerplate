import type { GameNudgeEvent } from "./types";

type Listener = (event: GameNudgeEvent) => void;

/**
 * Nudges arrive on the inbox channel (ChatProvider) and are shown by the
 * challenge popup, which knows people's names: a tiny hand-off between them.
 */
const listeners = new Set<Listener>();

export function onGameNudge(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitGameNudge(event: GameNudgeEvent): void {
  for (const listener of listeners) listener(event);
}

export function isGameNudge(payload: unknown): payload is GameNudgeEvent {
  if (typeof payload !== "object" || payload === null) return false;
  const p = payload as Record<string, unknown>;
  return (
    (p.type === "nudge" || p.type === "rematch") &&
    typeof p.game_id === "string" &&
    typeof p.from_user_id === "string"
  );
}
