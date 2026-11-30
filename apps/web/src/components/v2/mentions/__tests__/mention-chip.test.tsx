import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MentionChip } from "../mention-chip";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
let granted: string[] = [];
vi.mock("@/hooks/v2/use-permissions", () => ({
  usePermissions: () => ({ can: (permission: string) => granted.includes(permission) }),
}));
let profileSlugs = new Map<string, string>();
vi.mock("@/hooks/queries/mentions", () => ({
  useMemberProfileSlugs: () => ({ data: profileSlugs }),
}));
vi.mock("@/lib/stores/v2/app-store", () => ({
  useAppStoreV2: (select: (state: { activeOrgId: string }) => unknown) =>
    select({ activeOrgId: "org-1" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...rest
  }: {
    href:
      | string
      | { pathname: string; query?: Record<string, string>; params?: Record<string, string> };
    children: React.ReactNode;
  }) => {
    let url = typeof href === "string" ? href : href.pathname;
    if (typeof href !== "string") {
      for (const [key, value] of Object.entries(href.params ?? {})) {
        url = url.replace(`[${key}]`, value);
      }
      if (href.query) url += `?${new URLSearchParams(href.query)}`;
    }
    return (
      <a href={url} {...rest}>
        {children}
      </a>
    );
  },
}));

const order = {
  type: "repairOrder",
  id: "r1",
  label: "Golf VII — wymiana klocków",
  code: "174232",
  href: "/dashboard/workshop/r1",
};

const PERSON_ID = "832858c3-0a9f-4f9f-a230-fc7e47855e78";

describe("MentionChip", () => {
  it("a person links to their public profile, whatever the reader's permissions", () => {
    for (const permissions of [["crm.contacts.read"], ["members.read"], []]) {
      granted = permissions;
      const { unmount } = render(
        <MentionChip mention={{ type: "person", id: PERSON_ID, label: "Anna Nowak" }} access="ok" />
      );
      expect(screen.getByRole("link", { name: "@Anna Nowak" })).toHaveAttribute(
        "href",
        `/dashboard/organization/public-profile/members/${PERSON_ID}`
      );
      unmount();
    }
  });

  it("a person with a slug links to /members/<slug>, without a redirect from the id", () => {
    profileSlugs = new Map([[PERSON_ID, "anna-nowak"]]);
    render(
      <MentionChip mention={{ type: "person", id: PERSON_ID, label: "Anna Nowak" }} access="ok" />
    );
    expect(screen.getByRole("link", { name: "@Anna Nowak" })).toHaveAttribute(
      "href",
      "/dashboard/organization/public-profile/members/anna-nowak"
    );
    profileSlugs = new Map();
  });

  it("a person is a tag; the reader's own mention stands out", () => {
    granted = [];
    const { rerender } = render(
      <MentionChip mention={{ type: "person", id: "u1", label: "Anna Nowak" }} access="ok" />
    );
    expect(screen.getByText("@Anna Nowak")).not.toHaveClass("bg-amber-200/80");
    rerender(
      <MentionChip
        mention={{ type: "person", id: "u1", label: "Anna Nowak" }}
        access="ok"
        meId="u1"
      />
    );
    expect(screen.getByText("@Anna Nowak")).toHaveClass("bg-amber-200/80");
  });

  it("an object the reader may open is a link with its number", () => {
    render(<MentionChip mention={order} access="ok" />);
    const link = screen.getByRole("link", { name: "174232" });
    expect(link).toHaveAttribute("href", "/dashboard/workshop/r1");
    expect(link).toHaveAttribute("title", "Golf VII — wymiana klocków");
  });

  it("without access: a neutral tag, no number, no name, no link", () => {
    render(<MentionChip mention={order} access="denied" />);
    expect(screen.getByText("noAccess")).toBeInTheDocument();
    expect(screen.queryByText("174232")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("while access is being checked the number shows without a link", () => {
    render(<MentionChip mention={order} access="pending" />);
    expect(screen.getByText("174232")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("never links outside the dashboard, whatever the stored href says", () => {
    render(<MentionChip mention={{ ...order, href: "https://evil.example/x" }} access="ok" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("174232")).toBeInTheDocument();
  });

  it("links a ticket by its number, even when the saved link used its internal id", () => {
    const id = "1d557143-d529-4046-bb07-5adce1b68100";
    render(
      <MentionChip
        mention={{
          type: "ticket",
          id,
          label: "Drukarka nie działa",
          code: "HD-000001",
          href: `/dashboard/help-desk/tickets/${id}`,
        }}
        access="ok"
      />
    );
    expect(screen.getByRole("link", { name: "HD-000001" })).toHaveAttribute(
      "href",
      "/dashboard/help-desk/tickets?selected=HD-000001"
    );
  });

  it("links a task by its number in the task list", () => {
    render(
      <MentionChip
        mention={{
          type: "task",
          id: "2d557143-d529-4046-bb07-5adce1b68100",
          label: "Inwentaryzacja",
          code: "PT-000042",
          href: "/dashboard/planning/tasks/2d557143-d529-4046-bb07-5adce1b68100",
        }}
        access="ok"
      />
    );
    expect(screen.getByRole("link", { name: "PT-000042" })).toHaveAttribute(
      "href",
      "/dashboard/planning/tasks?selected=PT-000042"
    );
  });
});
