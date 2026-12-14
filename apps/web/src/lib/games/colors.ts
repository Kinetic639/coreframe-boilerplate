/**
 * Seat colours of the games (seat 0 first). Chosen to differ in lightness as
 * well as hue, so neighbouring seats stay apart for colour-blind players.
 */
export const SEAT_COLORS = ["#e5484d", "#3b82f6", "#22a06b", "#f59e0b", "#8b5cf6", "#0e9aa7"];

/** Orbs left by a player who resigned */
export const NEUTRAL_COLOR = "#9aa1ab";

export function seatColor(seat: number | null | undefined): string {
  if (seat === null || seat === undefined || seat < 0) return NEUTRAL_COLOR;
  return SEAT_COLORS[seat % SEAT_COLORS.length] ?? NEUTRAL_COLOR;
}
