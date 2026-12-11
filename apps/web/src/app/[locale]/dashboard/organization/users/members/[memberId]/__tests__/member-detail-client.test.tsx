import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ─── Mocks ───────────────────────────────────────────────────────────────────

vi.mock("next-intl", () => {
  const t = Object.assign(
    (key: string, values?: Record<string, unknown>) =>
      values && "name" in values
        ? `${key}:${String(values.name)}`
        : values && "place" in values
          ? `${key}:${String(values.place)}`
          : key,
    {
      has: () => false,
    }
  );
  return { useTranslations: () => t, useLocale: () => "en" };
});

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={String(href)} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/hooks/v2/use-permissions", () => ({ usePermissions: vi.fn() }));

vi.mock("@/app/actions/organization/roles", () => ({
  listRolesAction: vi.fn(),
  assignRoleToUserAction: vi.fn(),
  removeRoleFromUserAction: vi.fn(),
  getMemberAccessAction: vi.fn(),
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
}));

vi.mock("@/app/actions/organization/access", () => ({
  listGrantableRolesAction: vi.fn(),
  getSeatStatusAction: vi.fn(),
  getMemberEffectiveAccessAction: vi.fn(),
  changeMemberOrgRoleAction: vi.fn(),
  transferOwnershipAction: vi.fn(),
}));

vi.mock("@/app/actions/organization/branches", () => ({
  listBranchesAction: vi.fn(),
  createBranchAction: vi.fn(),
  updateBranchAction: vi.fn(),
  deleteBranchAction: vi.fn(),
}));

vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ─── Imports after mocks ──────────────────────────────────────────────────────

import { MemberDetailClient } from "../_components/member-detail-client";
import { usePermissions } from "@/hooks/v2/use-permissions";
import { removeRoleFromUserAction, getMemberAccessAction } from "@/app/actions/organization/roles";
import { getMemberEffectiveAccessAction } from "@/app/actions/organization/access";
import { permissionsForAccess } from "@repo/domain/access-levels";
import type {
  OrgBranch,
  OrgMember,
  OrgMemberAccess,
  OrgRole,
} from "@/server/services/organization.service";

function wrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

function setupPermissions(canManage = true, canRead = true) {
  vi.mocked(usePermissions).mockReturnValue({
    can: (perm: string) => (perm === "members.manage" ? canManage : canRead),
  } as unknown as ReturnType<typeof usePermissions>);
}

const member: OrgMember = {
  id: "m-1",
  user_id: "u-1",
  organization_id: "org-1",
  status: "active",
  joined_at: "2024-01-01T00:00:00Z",
  created_at: "2024-01-01T00:00:00Z",
  updated_at: null,
  user_email: "alice@example.com",
  user_first_name: "Alice",
  user_last_name: "Smith",
  user_avatar_url: null,
  roles: [],
};

const employee: OrgRole = {
  id: "r-emp",
  organization_id: "org-1",
  name: "Pracownik",
  description: "Daily work",
  is_basic: false,
  scope_type: "both",
  deleted_at: null,
  permission_slugs: [],
  access: { warehouse: "work", crm: "view" },
  extra_permissions: [],
  template_key: "employee",
  holder_count: 1,
};

const worker: OrgRole = {
  ...employee,
  id: "r-wh",
  name: "Magazynier",
  access: { warehouse: "work" },
  template_key: "warehouse_worker",
};

const branch: OrgBranch = {
  id: "b-1",
  organization_id: "org-1",
  branch_number: 2,
  name: "Gdańsk",
  slug: "gdansk",
  created_at: null,
  deleted_at: null,
};

const access: OrgMemberAccess = {
  user_id: "u-1",
  assignments: [
    {
      id: "a-1",
      role_id: "r-emp",
      role_name: "Pracownik",
      role_is_basic: false,
      role_scope_type: "both",
      scope: "org",
      scope_id: "org-1",
      branch_name: null,
    },
    {
      id: "a-2",
      role_id: "r-wh",
      role_name: "Magazynier",
      role_is_basic: false,
      role_scope_type: "both",
      scope: "branch",
      scope_id: "b-1",
      branch_name: "Gdańsk",
    },
  ],
};

const ownerAccess: OrgMemberAccess = {
  user_id: "u-1",
  assignments: [
    {
      id: "a-o",
      role_id: "r-owner",
      role_name: "org_owner",
      role_is_basic: true,
      role_scope_type: "org",
      scope: "org",
      scope_id: "org-1",
      branch_name: null,
    },
  ],
};

function renderDetail(props: Partial<React.ComponentProps<typeof MemberDetailClient>> = {}) {
  return render(
    <MemberDetailClient
      member={member}
      initialAccess={access}
      initialRoles={[employee, worker]}
      initialBranches={[branch]}
      {...props}
    />,
    { wrapper: wrapper() }
  );
}

describe("MemberDetailClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupPermissions();
    vi.mocked(getMemberAccessAction).mockResolvedValue({ success: true, data: access });
    vi.mocked(getMemberEffectiveAccessAction).mockResolvedValue({
      success: true,
      data: {
        org: permissionsForAccess({ warehouse: "work", crm: "view" }),
        branches: {},
      },
    });
  });

  it("links back to the members list", () => {
    renderDetail();
    expect(screen.getByText("member.back").closest("a")).toHaveAttribute(
      "href",
      "/dashboard/organization/users/members"
    );
  });

  it("shows roles as place: role rows", () => {
    renderDetail();
    expect(screen.getAllByText("member.wholeOrg").length).toBeGreaterThan(0);
    expect(screen.getByText("member.branch:Gdańsk")).toBeInTheDocument();
    expect(screen.getByText("Magazynier")).toBeInTheDocument();
    expect(screen.getByText("member.addBranch")).toBeInTheDocument();
  });

  it("removes access to a branch", async () => {
    vi.mocked(removeRoleFromUserAction).mockResolvedValue({ success: true, data: undefined });
    renderDetail();
    await userEvent.click(screen.getByRole("button", { name: "member.removeAccess:Gdańsk" }));
    await waitFor(() =>
      expect(removeRoleFromUserAction).toHaveBeenCalledWith({
        userId: "u-1",
        roleId: "r-wh",
        scope: "branch",
        scopeId: "b-1",
      })
    );
  });

  it("shows what the person can do per module, with the role that gave it", async () => {
    renderDetail();
    expect(await screen.findByText("member.canTitle")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Warehouse")).toBeInTheDocument());
    const row = screen.getByText("Warehouse").closest("tr")!;
    expect(row).toHaveTextContent("Employee");
    expect(row).toHaveTextContent("Pracownik");
  });

  it("hides role editing without members.manage", () => {
    setupPermissions(false, true);
    renderDetail();
    expect(screen.queryByText("member.addBranch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^member\.removeAccess/ })).not.toBeInTheDocument();
  });

  it("shows the owner note and the transfer button to the owner themself", () => {
    vi.mocked(getMemberAccessAction).mockResolvedValue({ success: true, data: ownerAccess });
    renderDetail({ initialAccess: ownerAccess, viewerIsOwner: true, viewerId: "u-1" });
    expect(screen.getByText("member.ownerNote")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "transfer.open" })).toBeInTheDocument();
  });

  it("does not offer the transfer to someone else looking at the owner", () => {
    vi.mocked(getMemberAccessAction).mockResolvedValue({ success: true, data: ownerAccess });
    renderDetail({ initialAccess: ownerAccess, viewerIsOwner: false, viewerId: "u-2" });
    expect(screen.queryByRole("button", { name: "transfer.open" })).not.toBeInTheDocument();
  });

  it("says so when the viewer may not read members", () => {
    setupPermissions(false, false);
    renderDetail();
    expect(screen.getByText("member.noRead")).toBeInTheDocument();
  });
});
