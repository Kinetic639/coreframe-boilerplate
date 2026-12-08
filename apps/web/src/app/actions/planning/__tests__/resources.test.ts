/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLANNING_READ, PLANNING_RESOURCES_MANAGE } from "@/lib/constants/permissions";

const { mockLoadContext, mockGetAuthUser, mockList, mockSave, mockSetActive, mockRemove } =
  vi.hoisted(() => ({
    mockLoadContext: vi.fn(),
    mockGetAuthUser: vi.fn(),
    mockList: vi.fn(),
    mockSave: vi.fn(),
    mockSetActive: vi.fn(),
    mockRemove: vi.fn(),
  }));

vi.mock("@/utils/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: mockLoadContext,
}));
vi.mock("@/server/auth/get-auth-user", () => ({ getAuthUser: mockGetAuthUser }));
vi.mock("@/server/services/planning-resources.service", () => ({
  PlanningResourcesService: {
    list: mockList,
    save: mockSave,
    setActive: mockSetActive,
    remove: mockRemove,
  },
}));

import {
  deleteResourceAction,
  listResourcesAction,
  saveResourceAction,
  setResourceActiveAction,
} from "../resources";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const RESOURCE_ID = "44444444-4444-4444-8444-444444444444";

function allow(permissions: string[]) {
  mockLoadContext.mockResolvedValue({
    app: { activeOrgId: ORG_ID },
    user: { user: { id: USER_ID }, permissionSnapshot: { allow: permissions, deny: [] } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  allow([PLANNING_READ]);
  mockGetAuthUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
  mockList.mockResolvedValue({ success: true, data: [] });
  mockSave.mockResolvedValue({ success: true, data: { id: RESOURCE_ID } });
  mockSetActive.mockResolvedValue({ success: true, data: { id: RESOURCE_ID } });
  mockRemove.mockResolvedValue({ success: true, data: undefined });
});

describe("listResourcesAction", () => {
  it("lists active resources for anyone in planning", async () => {
    const result = await listResourcesAction();
    expect(result.success).toBe(true);
    expect(mockList).toHaveBeenCalledWith({}, ORG_ID, false);
  });

  it("lists retired resources only for managers", async () => {
    await listResourcesAction({ includeInactive: true });
    expect(mockList).toHaveBeenLastCalledWith({}, ORG_ID, false);

    allow([PLANNING_READ, PLANNING_RESOURCES_MANAGE]);
    await listResourcesAction({ includeInactive: true });
    expect(mockList).toHaveBeenLastCalledWith({}, ORG_ID, true);
  });

  it("refuses people outside planning", async () => {
    allow([]);
    const result = await listResourcesAction();
    expect(result.success).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });
});

describe("managing resources", () => {
  it("needs planning.resources.manage", async () => {
    expect(await saveResourceAction({ name: "Rampa 1", kind: "dock" })).toEqual({
      success: false,
      error: "Insufficient permissions",
    });
    expect(await setResourceActiveAction({ id: RESOURCE_ID, isActive: false })).toMatchObject({
      success: false,
    });
    expect(await deleteResourceAction({ id: RESOURCE_ID })).toMatchObject({ success: false });
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockSetActive).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("adds, retires and removes resources for a manager", async () => {
    allow([PLANNING_READ, PLANNING_RESOURCES_MANAGE]);

    await saveResourceAction({ name: "  Rampa 1 ", kind: "dock" });
    expect(mockSave).toHaveBeenCalledWith({}, ORG_ID, { name: "Rampa 1", kind: "dock" });

    await setResourceActiveAction({ id: RESOURCE_ID, isActive: false });
    expect(mockSetActive).toHaveBeenCalledWith({}, ORG_ID, RESOURCE_ID, false);

    await deleteResourceAction({ id: RESOURCE_ID });
    expect(mockRemove).toHaveBeenCalledWith({}, ORG_ID, RESOURCE_ID);
  });

  it("rejects an unknown kind", async () => {
    allow([PLANNING_READ, PLANNING_RESOURCES_MANAGE]);
    const result = await saveResourceAction({ name: "X", kind: "spaceship" as never });
    expect(result.success).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });
});
