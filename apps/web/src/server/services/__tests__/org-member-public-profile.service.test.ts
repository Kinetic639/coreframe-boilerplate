/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrgMemberPublicProfileService } from "../org-member-public-profile.service";

const { mockCreateServiceClient, mockStorageFrom, mockCreateSignedUrl } = vi.hoisted(() => ({
  mockCreateServiceClient: vi.fn(),
  mockStorageFrom: vi.fn(),
  mockCreateSignedUrl: vi.fn(),
}));

vi.mock("@/utils/supabase/service", () => ({
  createServiceClient: mockCreateServiceClient,
}));

const { mockGetAuthUser } = vi.hoisted(() => ({ mockGetAuthUser: vi.fn() }));
vi.mock("@/server/auth/get-auth-user", () => ({ getAuthUser: mockGetAuthUser }));

const ORG_ID = "org-1";
const VIEWER_ID = "viewer-1";
const USER_ID = "user-1";

function makeQuery(result: { data: unknown; error: unknown; count?: number | null }) {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "in", "order", "range"]) {
    query[method] = vi.fn().mockReturnValue(query);
  }
  query["maybeSingle"] = vi.fn().mockResolvedValue(result);
  query["then"] = (onFulfilled: (value: unknown) => unknown) =>
    Promise.resolve(result).then(onFulfilled);
  return query;
}

let profileDetailsResult: { data: unknown; error: unknown } = { data: [], error: null };

function makeSupabase(...results: Array<{ data: unknown; error: unknown; count?: number | null }>) {
  const queries = results.map(makeQuery);
  mockGetAuthUser.mockResolvedValue({ data: { user: { id: VIEWER_ID } }, error: null });
  // The viewer's own membership is read as the viewer; the member list and names
  // through the service client. Both draw from the same ordered queue.
  const from = vi.fn().mockImplementation(() => {
    const query = queries.shift();
    if (!query) throw new Error("Unexpected query");
    return query;
  });
  mockCreateServiceClient.mockReturnValue({ storage: { from: mockStorageFrom }, from });
  return {
    rpc: vi.fn().mockImplementation(() => Promise.resolve(profileDetailsResult)),
    from,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  profileDetailsResult = { data: [], error: null };
  mockCreateSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://signed.example.com/avatar.png" },
    error: null,
  });
  mockStorageFrom.mockReturnValue({ createSignedUrl: mockCreateSignedUrl });
  mockCreateServiceClient.mockReturnValue({
    storage: { from: mockStorageFrom },
  });
});

describe("OrgMemberPublicProfileService", () => {
  it("returns public org member profiles with signed uploaded avatars", async () => {
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: [{ user_id: USER_ID }], error: null },
      {
        data: [
          {
            id: USER_ID,
            email: "alice@example.com",
            first_name: "Alice",
            last_name: "Smith",
            avatar_url: "https://provider.example.com/avatar.png",
            avatar_path: `${USER_ID}/avatar.png`,
          },
        ],
        error: null,
      }
    );

    const result = await OrgMemberPublicProfileService.listProfiles(supabase as never, ORG_ID, [
      USER_ID,
    ]);

    expect(result.success).toBe(true);
    expect(result).toMatchObject({
      success: true,
      data: [
        {
          user_id: USER_ID,
          display_name: "Alice Smith",
          email: "alice@example.com",
          avatar_url: "https://signed.example.com/avatar.png",
          profile_href: `/dashboard/organization/public-profile/members/${USER_ID}`,
        },
      ],
    });
    expect(mockStorageFrom).toHaveBeenCalledWith("user-avatars");
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(`${USER_ID}/avatar.png`, 7200);
  });

  it("uses the member's own display name and public details", async () => {
    profileDetailsResult = {
      data: [
        {
          user_id: USER_ID,
          display_name: "Ala",
          phone: "+48 600 100 200",
          job_title: "Magazynier",
          branch_name: "Poznań",
          joined_at: "2026-01-02T00:00:00Z",
          profile_slug: "alice-smith",
        },
      ],
      error: null,
    };
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: [{ user_id: USER_ID }], error: null },
      {
        data: [
          {
            id: USER_ID,
            email: "alice@example.com",
            first_name: "Alice",
            last_name: "Smith",
            avatar_url: null,
            avatar_path: null,
          },
        ],
        error: null,
      }
    );

    const result = await OrgMemberPublicProfileService.getProfile(
      supabase as never,
      ORG_ID,
      USER_ID
    );

    expect(supabase.rpc).toHaveBeenCalledWith("org_member_profile_details", {
      p_org: ORG_ID,
      p_user_ids: [USER_ID],
    });
    expect(result).toMatchObject({
      success: true,
      data: {
        display_name: "Ala",
        full_name: "Alice Smith",
        phone: "+48 600 100 200",
        job_title: "Magazynier",
        branch_name: "Poznań",
        joined_at: "2026-01-02T00:00:00Z",
        profile_slug: "alice-smith",
        profile_href: "/dashboard/organization/public-profile/members/alice-smith",
      },
    });
  });

  describe("resolveMemberUserId", () => {
    const UUID = "bb263937-97fe-432e-b5b9-2c2bb4b1ddf6";

    it("passes a user id through without a lookup", async () => {
      const supabase = makeSupabase();
      const result = await OrgMemberPublicProfileService.resolveMemberUserId(
        supabase as never,
        ORG_ID,
        UUID.toUpperCase()
      );
      expect(result).toEqual({ success: true, data: UUID });
      expect(supabase.from).not.toHaveBeenCalled();
    });

    it("finds the member by slug in the viewer's organization", async () => {
      const slugQuery = { data: { user_id: USER_ID }, error: null };
      const supabase = makeSupabase({ data: { user_id: VIEWER_ID }, error: null }, slugQuery);
      const result = await OrgMemberPublicProfileService.resolveMemberUserId(
        supabase as never,
        ORG_ID,
        "jan-kowalski-2"
      );
      expect(result).toEqual({ success: true, data: USER_ID });
      const lookup = supabase.from.mock.results[1]?.value as { eq: ReturnType<typeof vi.fn> };
      expect(lookup.eq).toHaveBeenCalledWith("organization_id", ORG_ID);
      expect(lookup.eq).toHaveBeenCalledWith("profile_slug", "jan-kowalski-2");
    });

    it("returns null for an unknown or malformed slug", async () => {
      const supabase = makeSupabase(
        { data: { user_id: VIEWER_ID }, error: null },
        {
          data: null,
          error: null,
        }
      );
      expect(
        await OrgMemberPublicProfileService.resolveMemberUserId(supabase as never, ORG_ID, "nobody")
      ).toEqual({ success: true, data: null });
      expect(
        await OrgMemberPublicProfileService.resolveMemberUserId(supabase as never, ORG_ID, "a/../b")
      ).toEqual({ success: true, data: null });
    });

    it("refuses a viewer outside the organization", async () => {
      const supabase = makeSupabase({ data: null, error: null });
      const result = await OrgMemberPublicProfileService.resolveMemberUserId(
        supabase as never,
        ORG_ID,
        "jan-kowalski"
      );
      expect(result).toEqual({ success: false, error: "Unauthorized" });
    });
  });

  it("falls back to first and last name when the details lookup fails", async () => {
    profileDetailsResult = { data: null, error: { message: "boom" } };
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: [{ user_id: USER_ID }], error: null },
      {
        data: [
          {
            id: USER_ID,
            email: "alice@example.com",
            first_name: "Alice",
            last_name: "Smith",
            avatar_url: null,
            avatar_path: null,
          },
        ],
        error: null,
      }
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await OrgMemberPublicProfileService.getProfile(
      supabase as never,
      ORG_ID,
      USER_ID
    );

    expect(result).toMatchObject({
      success: true,
      data: { display_name: "Alice Smith", phone: null, job_title: null },
    });
  });

  it("does not sign an avatar path outside the member's own folder", async () => {
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: [{ user_id: USER_ID }], error: null },
      {
        data: [
          {
            id: USER_ID,
            email: "alice@example.com",
            first_name: "Alice",
            last_name: "Smith",
            avatar_url: "https://provider.example.com/avatar.png",
            avatar_path: "other-user/avatar.png",
          },
        ],
        error: null,
      }
    );

    const result = await OrgMemberPublicProfileService.listProfiles(supabase as never, ORG_ID, [
      USER_ID,
    ]);

    expect(result.success).toBe(true);
    expect(
      (result as { success: true; data: Array<{ avatar_url: string | null }> }).data[0].avatar_url
    ).toBe("https://provider.example.com/avatar.png");
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it("fails closed when the viewer is not an active member of the org", async () => {
    const supabase = makeSupabase({ data: null, error: null });

    const result = await OrgMemberPublicProfileService.listProfiles(supabase as never, ORG_ID, [
      USER_ID,
    ]);

    expect(result.success).toBe(false);
    expect((result as { success: false; error: string }).error).toBe("Unauthorized");
  });

  it("returns paginated public org member profiles and total counts", async () => {
    const secondUserId = "user-2";
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: [{ user_id: secondUserId }], error: null, count: 25 },
      {
        data: [
          {
            id: secondUserId,
            email: "bob@example.com",
            first_name: "Bob",
            last_name: "Jones",
            avatar_url: null,
            avatar_path: `${secondUserId}/avatar.png`,
          },
        ],
        error: null,
      }
    );

    const result = await OrgMemberPublicProfileService.listProfilesForOrgPage(
      supabase as never,
      ORG_ID,
      2,
      24
    );

    expect(result.success).toBe(true);
    expect(result).toMatchObject({
      success: true,
      data: {
        totalCount: 25,
        page: 2,
        pageSize: 24,
        totalPages: 2,
        rows: [
          {
            user_id: secondUserId,
            display_name: "Bob Jones",
            avatar_url: "https://signed.example.com/avatar.png",
          },
        ],
      },
    });
  });

  it("counts active public profiles after authorizing the viewer", async () => {
    const supabase = makeSupabase(
      { data: { user_id: VIEWER_ID }, error: null },
      { data: null, error: null, count: 42 }
    );

    const result = await OrgMemberPublicProfileService.countProfilesForOrg(
      supabase as never,
      ORG_ID
    );

    expect(result).toEqual({ success: true, data: 42 });
  });
});
