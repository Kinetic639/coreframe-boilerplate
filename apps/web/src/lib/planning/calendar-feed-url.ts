/** Where a personal calendar feed is served (the token is the whole secret). */
export const CALENDAR_FEED_BASE_PATH = "/api/planning/calendar-feed";

export function calendarFeedPath(token: string): string {
  return `${CALENDAR_FEED_BASE_PATH}/${token}.ics`;
}

/** The token from the last path segment ("<64 hex>.ics"), or null. */
export function parseCalendarFeedToken(segment: string): string | null {
  const token = segment.replace(/\.ics$/i, "");
  return /^[0-9a-f]{64}$/.test(token) ? token : null;
}

/** https://… for copying; webcal://… opens the subscribe dialog of Apple and Outlook. */
export function calendarFeedUrls(origin: string, path: string) {
  const https = new URL(path, origin).toString();
  return { https, webcal: https.replace(/^https?:/, "webcal:") };
}
