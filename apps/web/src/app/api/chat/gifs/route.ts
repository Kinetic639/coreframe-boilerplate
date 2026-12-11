import { createClient } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

/**
 * KLIPY key for the chat GIF picker: GET → { key }.
 *
 * KLIPY requires its API calls and media loads to come straight from the
 * user's browser, not through our servers, proxies or caches
 * (docs.klipy.com/integration-requirements). So this route does not search:
 * it only gives the key (KLIPY_API_KEY, the same variable as before) to a
 * signed-in user, and the picker calls api.klipy.com itself. The key is
 * therefore visible in the browser of signed-in users, as KLIPY's client-side
 * model expects; it is still kept out of the public JS bundle.
 * 503 "not_configured" while no key is set: the picker says so.
 */
function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  const key = process.env.KLIPY_API_KEY?.trim();
  if (!key) return json({ error: "not_configured" }, 503);

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return json({ error: "unauthorized" }, 401);

  return json({ key });
}
