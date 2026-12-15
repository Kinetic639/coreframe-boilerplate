import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { RICH_TEXT_MEDIA_BUCKET } from "@/lib/rich-text/media";

// A stable address for a file put into rich text (an image in a note, a PDF in
// a comment): /api/rich-text-media/<organization id>/<month>/<file>. The signed
// link is made as the signed-in user, so the bucket's rule (members of the
// organization) decides who sees the file. The redirect is cached privately
// for a little less than the link lives.

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_SECONDS = 3600;
const BROWSER_CACHE_SECONDS = 3000;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

function notFound() {
  return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (!path?.length || path.length > 4 || !path.every((segment) => SAFE_SEGMENT.test(segment))) {
    return notFound();
  }

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(RICH_TEXT_MEDIA_BUCKET)
    .createSignedUrl(path.join("/"), SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return notFound();

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: { "Cache-Control": `private, max-age=${BROWSER_CACHE_SECONDS}` },
  });
}
