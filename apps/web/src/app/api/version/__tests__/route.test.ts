import { afterEach, describe, expect, it, vi } from "vitest";

const getCachedSiteSettings = vi.fn();
vi.mock("@/server/services/site-settings.cached", () => ({
  getCachedSiteSettings: () => getCachedSiteSettings(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  getCachedSiteSettings.mockReset();
});

describe("GET /api/version", () => {
  it("answers with the build version, commit and notice switches, never cached", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "1.4.0");
    vi.stubEnv("NEXT_PUBLIC_COMMIT_SHA", "a1b2c3d4e5f6");
    getCachedSiteSettings.mockResolvedValue({
      versionUpdatePromptEnabled: false,
      versionWhatsNewEnabled: true,
    });
    const { GET } = await import("../route");
    const res = await GET();

    expect(await res.json()).toEqual({
      version: "1.4.0",
      commit: "a1b2c3d4e5f6",
      notices: { updatePrompt: false, whatsNew: true },
    });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("still answers when the settings cannot be read", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "1.4.0");
    vi.stubEnv("NEXT_PUBLIC_COMMIT_SHA", "a1b2c3d4e5f6");
    getCachedSiteSettings.mockRejectedValue(new Error("db down"));
    const { GET } = await import("../route");
    const res = await GET();

    expect(await res.json()).toMatchObject({ version: "1.4.0", notices: null });
  });
});
