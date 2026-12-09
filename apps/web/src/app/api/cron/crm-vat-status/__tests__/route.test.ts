/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/utils/supabase/service", () => ({ createServiceClient: vi.fn(() => ({})) }));
vi.mock("@/server/crm/vat-status-check", () => ({
  runVatStatusCheck: vi.fn().mockResolvedValue({ checked: 2, changed: 1, failed: 0 }),
}));

import { POST } from "../route";
import { runVatStatusCheck } from "@/server/crm/vat-status-check";

const SECRET = "s".repeat(32);

function request(authorization?: string) {
  return new Request("https://ambra.test/api/cron/crm-vat-status", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

describe("POST /api/cron/crm-vat-status", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(runVatStatusCheck).mockClear();
  });

  it("stays closed without a configured secret or with a wrong one", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(request(`Bearer ${SECRET}`))).status).toBe(401);

    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await POST(request("Bearer wrong"))).status).toBe(401);
    expect(runVatStatusCheck).not.toHaveBeenCalled();
  });

  it("runs the check with the right secret", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);

    const response = await POST(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 2, changed: 1, failed: 0 });
  });
});
