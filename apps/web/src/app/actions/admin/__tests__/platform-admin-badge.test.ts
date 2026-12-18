/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const getUser = vi.fn();
const revalidatePath = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));

import { setAdminBadgeVisibleAction } from "../platform-admin-badge";

describe("setAdminBadgeVisibleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: "u1" } } });
    rpc.mockResolvedValue({ error: null });
  });

  it("saves the setting through the database function and reloads layouts", async () => {
    await expect(setAdminBadgeVisibleAction(false)).resolves.toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith("set_platform_admin_badge_visible", { p_visible: false });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("refuses a user the database refuses (not an admin)", async () => {
    rpc.mockResolvedValue({ error: { message: "not allowed" } });
    await expect(setAdminBadgeVisibleAction(true)).resolves.toEqual({
      success: false,
      error: "Not authorized",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses without a session or with a value that is not a boolean", async () => {
    await expect(setAdminBadgeVisibleAction("yes" as unknown as boolean)).resolves.toMatchObject({
      success: false,
    });
    getUser.mockResolvedValue({ data: { user: null } });
    await expect(setAdminBadgeVisibleAction(true)).resolves.toMatchObject({ success: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});
