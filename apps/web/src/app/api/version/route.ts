import { NextResponse } from "next/server";
import { BUILD_COMMIT, BUILD_VERSION } from "@/lib/app-version";
import { getCachedSiteSettings } from "@/server/services/site-settings.cached";

// Answers with the version of the deployment that serves the request: an open tab compares
// it with the version it was loaded with, and asks to reload when they differ. `notices`
// carries the Admin Panel switches, so turning a note off reaches tabs that are open.
export const dynamic = "force-dynamic";

export async function GET() {
  let notices: { updatePrompt: boolean; whatsNew: boolean } | null = null;
  try {
    const settings = await getCachedSiteSettings();
    notices = {
      updatePrompt: settings.versionUpdatePromptEnabled,
      whatsNew: settings.versionWhatsNewEnabled,
    };
  } catch {
    // Settings unavailable: the tab keeps the switches it was loaded with.
  }
  return NextResponse.json(
    { version: BUILD_VERSION, commit: BUILD_COMMIT, notices },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
