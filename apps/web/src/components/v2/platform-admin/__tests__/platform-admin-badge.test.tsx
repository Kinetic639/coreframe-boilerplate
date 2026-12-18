import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => ({ platformAdmin: "Administrator Ambry" })[key] ?? key,
}));

import { PlatformAdminsProvider } from "../platform-admins-context";
import { PlatformAdminBadge, WithPlatformAdminBadge } from "../platform-admin-badge";
import { ChatAvatar } from "@/components/v2/messages/chat-avatar";
import { UserAvatar } from "@/components/primitives/avatar/user-avatar";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const withAdmins = (ui: React.ReactNode) =>
  render(<PlatformAdminsProvider userIds={[ADMIN]}>{ui}</PlatformAdminsProvider>);

describe("Ambra admin badge", () => {
  it("shows the badge only for an Ambra administrator", () => {
    withAdmins(
      <>
        <PlatformAdminBadge userId={ADMIN} />
        <PlatformAdminBadge userId={OTHER} />
        <PlatformAdminBadge userId={null} />
      </>
    );
    expect(screen.getAllByRole("img", { name: "Administrator Ambry" })).toHaveLength(1);
  });

  it("shows no badge without the provider", () => {
    render(<PlatformAdminBadge userId={ADMIN} />);
    expect(screen.queryByRole("img", { name: "Administrator Ambry" })).toBeNull();
  });

  it("puts the badge on a chat avatar of a person, never of a group", () => {
    const { container } = withAdmins(
      <>
        <ChatAvatar initials="AB" userId={ADMIN} statusTooltip={false} />
        <ChatAvatar initials="GR" userId={ADMIN} group statusTooltip={false} />
        <ChatAvatar initials="CD" userId={OTHER} statusTooltip={false} />
      </>
    );
    expect(container.querySelectorAll("[data-platform-admin]")).toHaveLength(1);
  });

  it("puts the badge on a user avatar and keeps the avatar unclipped for it", () => {
    const { container } = withAdmins(
      <>
        <UserAvatar userId={ADMIN} fallback="AB" disabledPopover />
        <UserAvatar userId={OTHER} fallback="CD" disabledPopover />
      </>
    );
    const badges = container.querySelectorAll("[data-platform-admin]");
    expect(badges).toHaveLength(1);
    expect(badges[0].closest("[data-slot=avatar]")?.className).toContain("overflow-visible");
  });

  it("leaves a hand-drawn avatar untouched for anyone else", () => {
    const { container } = withAdmins(
      <>
        <WithPlatformAdminBadge userId={OTHER}>
          <span data-testid="plain" />
        </WithPlatformAdminBadge>
        <WithPlatformAdminBadge userId={ADMIN}>
          <span data-testid="admin" />
        </WithPlatformAdminBadge>
      </>
    );
    expect(screen.getByTestId("plain").parentElement).toBe(container);
    expect(
      screen.getByTestId("admin").parentElement?.querySelector("[data-platform-admin]")
    ).not.toBeNull();
  });
});
