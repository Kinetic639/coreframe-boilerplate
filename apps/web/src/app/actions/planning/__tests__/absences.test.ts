/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLANNING_ABSENCES_MANAGE, PLANNING_READ } from "@/lib/constants/permissions";

const { mockLoadContext, mockGetAuthUser, mockList, mockSave, mockApprove, mockRemove } =
  vi.hoisted(() => ({
    mockLoadContext: vi.fn(),
    mockGetAuthUser: vi.fn(),
    mockList: vi.fn(),
    mockSave: vi.fn(),
    mockApprove: vi.fn(),
    mockRemove: vi.fn(),
  }));

vi.mock("@/utils/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: mockLoadContext,
}));
vi.mock("@/server/auth/get-auth-user", () => ({ getAuthUser: mockGetAuthUser }));
vi.mock("@/server/services/planning-absences.service", () => ({
  PlanningAbsencesService: {
    list: mockList,
    save: mockSave,
    approve: mockApprove,
    remove: mockRemove,
  },
}));

import {
  approveAbsenceAction,
  deleteAbsenceAction,
  listAbsencesAction,
  saveAbsenceAction,
} from "../absences";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const ABSENCE_ID = "44444444-4444-4444-8444-444444444444";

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
  mockSave.mockResolvedValue({ success: true, data: { id: ABSENCE_ID } });
  mockApprove.mockResolvedValue({ success: true, data: { id: ABSENCE_ID } });
  mockRemove.mockResolvedValue({ success: true, data: undefined });
});

describe("listAbsencesAction", () => {
  it("reads the days for a planning user", async () => {
    const result = await listAbsencesAction({ rangeStart: "2026-12-07", rangeEnd: "2026-12-13" });
    expect(result.success).toBe(true);
    expect(mockList).toHaveBeenCalledWith({}, ORG_ID, {
      rangeStart: "2026-12-07",
      rangeEnd: "2026-12-13",
    });
  });

  it("refuses without planning.read and on a reversed range", async () => {
    allow([]);
    expect(
      (await listAbsencesAction({ rangeStart: "2026-12-07", rangeEnd: "2026-12-13" })).success
    ).toBe(false);
    allow([PLANNING_READ]);
    expect(
      (await listAbsencesAction({ rangeStart: "2026-12-13", rangeEnd: "2026-12-07" })).success
    ).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });
});

describe("saveAbsenceAction", () => {
  const input = {
    userId: USER_ID,
    kind: "vacation" as const,
    startDate: "2026-12-21",
    endDate: "2026-12-23",
  };

  it("lets anyone in planning add their own absence", async () => {
    expect((await saveAbsenceAction(input)).success).toBe(true);
    expect(mockSave).toHaveBeenCalledWith({}, ORG_ID, expect.objectContaining(input));
  });

  it("keeps other people's absences to managers", async () => {
    const forOther = { ...input, userId: OTHER_ID };
    expect(await saveAbsenceAction(forOther)).toEqual({
      success: false,
      error: "Insufficient permissions",
    });
    allow([PLANNING_READ, PLANNING_ABSENCES_MANAGE]);
    expect((await saveAbsenceAction(forOther)).success).toBe(true);
  });

  it("rejects an end before the start", async () => {
    const result = await saveAbsenceAction({ ...input, endDate: "2026-12-20" });
    expect(result.success).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });
});

describe("approve and delete", () => {
  it("approves only with absences.manage", async () => {
    expect((await approveAbsenceAction({ id: ABSENCE_ID })).success).toBe(false);
    allow([PLANNING_READ, PLANNING_ABSENCES_MANAGE]);
    expect((await approveAbsenceAction({ id: ABSENCE_ID })).success).toBe(true);
    expect(mockApprove).toHaveBeenCalledWith({}, ORG_ID, ABSENCE_ID);
  });

  it("leaves who may delete to the database rules", async () => {
    expect((await deleteAbsenceAction({ id: ABSENCE_ID })).success).toBe(true);
    expect((await deleteAbsenceAction({ id: "nope" })).success).toBe(false);
  });
});
