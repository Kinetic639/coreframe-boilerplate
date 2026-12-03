/**
 * @vitest-environment jsdom
 *
 * LocationsWorkspace — a QR code or link to a location in another branch.
 * The QR resolver leaves `crossBranch` and `selected` in the address; the
 * workspace asks first and switches the branch only after a yes, through the
 * authoritative changeBranch action. The resolver's side is covered in
 * src/server/qr/__tests__/public-token-resolver.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";

const h = vi.hoisted(() => ({
  changeBranch: vi.fn(),
  setActiveBranch: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
  panel: vi.fn(),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "pl",
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace, refresh: h.refresh, push: vi.fn() }),
  getPathname: () => "/x",
  usePathname: () => "/dashboard/warehouse/locations",
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

vi.mock("nuqs", () => ({
  parseAsArrayOf: () => ({ withDefault: () => ({}) }),
  parseAsString: { withDefault: () => ({}) },
  parseAsStringLiteral: () => ({ withDefault: () => ({}) }),
  parseAsArrayOf: () => ({ withDefault: () => ({}) }),
  useQueryStates: () => {
    const params = new URL(window.location.href).searchParams;
    return [
      {
        selected: params.get("selected"),
        view: "tree",
        q: "",
        w: null,
        kind: [],
        behaviour: [],
        status: [],
      },
      vi.fn(),
    ];
  },
}));

vi.mock("react-toastify", () => ({ toast: { error: h.toastError, success: vi.fn() } }));
vi.mock("@/app/actions/shared/changeBranch", () => ({
  changeBranch: (...args: unknown[]) => h.changeBranch(...args),
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: Object.assign(vi.fn(), {
    getState: () => ({ setActiveBranch: h.setActiveBranch }),
  }),
}));
vi.mock("@/components/data-table/list-pane", () => ({
  ListPane: () => <div data-testid="list" />,
}));
vi.mock("../mobile-drill", () => ({ MobileLocationsDrill: () => null }));
vi.mock("../location-panel", () => ({
  LocationPanel: (props: { location: { id: string } }) => {
    h.panel(props.location.id);
    return <div data-testid="panel">{props.location.id}</div>;
  },
}));
vi.mock("../../print-location-labels-dialog", () => ({ PrintLocationLabelsDialog: () => null }));

import { LocationsWorkspace } from "../locations-workspace";

const location = (id: string) =>
  ({ id, name: id, code: null, parent_id: null, sort_order: 0 }) as never;

const props = {
  path: "/dashboard/warehouse/locations",
  locations: [location("loc-a-1")],
  kinds: [],
  groups: [],
  snapshot: { balances: [], movements: [], containers: [], fixed: [] } as never,
  qrAssignments: null,
  canManage: false,
  set: {
    ids: [],
    labels: {},
    widths: {},
    shownByDefault: [],
    pinned: { id: "name", label: "", width: 1 },
  } as never,
  layout: [] as never,
  widths: {} as never,
  cookie: "c",
};

const setUrl = (url: string) => window.history.replaceState(null, "", url);
const crossUrl =
  "http://localhost/dashboard/warehouse/locations?selected=loc-b-1&crossBranch=branch-b";

describe("LocationsWorkspace — a location in another branch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUrl("http://localhost/dashboard/warehouse/locations");
  });

  it("opens a location of this branch with no question", () => {
    setUrl("http://localhost/dashboard/warehouse/locations?selected=loc-a-1");
    render(<LocationsWorkspace {...props} />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("panel")).toHaveTextContent("loc-a-1");
    expect(h.changeBranch).not.toHaveBeenCalled();
  });

  it("asks first and opens nothing while it asks", () => {
    setUrl(crossUrl);
    render(<LocationsWorkspace {...props} />);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(h.panel).not.toHaveBeenCalled();
    expect(h.changeBranch).not.toHaveBeenCalled();
  });

  it("cancel keeps the branch and clears the hint", () => {
    setUrl(crossUrl);
    render(<LocationsWorkspace {...props} />);
    fireEvent.click(screen.getByText("crossBranch.cancel"));
    expect(h.changeBranch).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(window.location.search).not.toContain("crossBranch");
  });

  it("confirm switches the branch and opens the exact location", async () => {
    h.changeBranch.mockResolvedValue({ success: true });
    setUrl(crossUrl);
    render(<LocationsWorkspace {...props} />);
    fireEvent.click(screen.getByText("crossBranch.confirm"));
    await waitFor(() => expect(h.changeBranch).toHaveBeenCalledWith("branch-b"));
    expect(h.setActiveBranch).toHaveBeenCalledWith("branch-b");
    expect(h.replace).toHaveBeenCalledWith({
      pathname: "/dashboard/warehouse/locations",
      query: { selected: "loc-b-1" },
    });
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("a refused switch keeps the old branch and the question", async () => {
    h.changeBranch.mockResolvedValue({ success: false, error: "No access" });
    setUrl(crossUrl);
    render(<LocationsWorkspace {...props} />);
    fireEvent.click(screen.getByText("crossBranch.confirm"));
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith("No access"));
    expect(h.setActiveBranch).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
