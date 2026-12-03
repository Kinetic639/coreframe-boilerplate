import { cache } from "react";

/**
 * One id per server request (page render or server action), shared by every
 * Supabase call and every emitted event in that request. Sent as `X-Request-Id`
 * so the database change trail (audit.record_changes.request_id) and
 * platform_events.request_id can be joined: a write with no event in the same
 * request shows up in the event coverage report.
 *
 * Outside a request (scripts, tests) each call returns a new id.
 */
export const getRequestId = cache((): string => crypto.randomUUID());
