/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLANNING_TASKS_ASSIGN, PLANNING_TASKS_CREATE } from "@/lib/constants/permissions";

const { mockLoadContext, mockGetAuthUser, mockListMembers, mockGetSettings } = vi.hoisted(() => ({
  mockLoadContext: vi.fn(),
  mockGetAuthUser: vi.fn(),
  mockListMembers: vi.fn(),
  mockGetSettings: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: mockLoadContext,
}));
vi.mock("@/server/auth/get-auth-user", () => ({ getAuthUser: mockGetAuthUser }));
vi.mock("@/server/services/organization.service", () => ({
  OrgMembersService: { listMembers: mockListMembers },
}));
vi.mock("@/server/services/planning-settings.service", () => ({
  PlanningSettingsService: { getSettings: mockGetSettings },
}));

import { getTaskCreateContextAction } from "../task-create-context";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

function allow(permissions: string[]) {
  mockLoadContext.mockResolvedValue({
    app: { activeOrgId: ORG_ID },
    user: { user: { id: USER_ID }, permissionSnapshot: { allow: permissions, deny: [] } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  allow([PLANNING_TASKS_CREATE]);
  mockGetAuthUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
  mockListMembers.mockResolvedValue({
    success: true,
    data: [
      { user_id: USER_ID, user_first_name: "Anna", user_last_name: "Nowak", user_email: "a@x.pl" },
      { user_id: "u2", user_first_name: null, user_last_name: null, user_email: "b@x.pl" },
    ],
  });
  mockGetSettings.mockResolvedValue({
    success: true,
    data: { priority_configs: { high: { label: "Pilne" } } },
  });
});

describe("getTaskCreateContextAction", () => {
  it("returns the people, priority labels and whether tasks can be assigned", async () => {
    const result = await getTaskCreateContextAction();
    expect(result).toEqual({
      success: true,
      data: {
        members: [
          { user_id: USER_ID, name: "Anna Nowak", email: "a@x.pl" },
          { user_id: "u2", name: null, email: "b@x.pl" },
        ],
        priorityConfigs: { high: { label: "Pilne" } },
        canAssign: false,
      },
    });
  });

  it("reports assigning when the person may assign tasks", async () => {
    allow([PLANNING_TASKS_CREATE, PLANNING_TASKS_ASSIGN]);
    const result = await getTaskCreateContextAction();
    expect(result.success === true && result.data.canAssign).toBe(true);
  });

  it("refuses someone who cannot create tasks", async () => {
    allow([]);
    const result = await getTaskCreateContextAction();
    expect(result.success).toBe(false);
    expect(mockListMembers).not.toHaveBeenCalled();
  });
});
