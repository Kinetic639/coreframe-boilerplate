"use client";

import {
  BadgeCheck,
  Bug,
  ChevronsUpDown,
  Globe,
  Home,
  LogOut,
  Shield,
  Sparkles,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useTranslations } from "next-intl";
import { useRouter, usePathname } from "@/i18n/navigation";
import { signOutAction } from "@/app/[locale]/actions";
import { useReportFeedbackStore } from "@/lib/platform-feedback/report-store";
import { useWhatsNewStore } from "@/components/app-version/whats-new-store";
import { appUrl } from "@repo/app-urls";
import { useState } from "react";
import { useOptionalPresence } from "@/components/v2/presence/presence-provider";
import { AmbraAdminMark } from "@/components/v2/platform-admin/platform-admin-badge";
import { useIsPlatformAdmin } from "@/components/v2/platform-admin/platform-admins-context";
import { StatusMark } from "@/components/v2/presence/status-mark";
import { StatusMenuSection } from "@/components/v2/presence/status-menu";
import { SetStatusDialog } from "@/components/v2/presence/set-status-dialog";
import { useStatusText } from "@/components/v2/presence/use-status-text";

export function NavUser({
  user,
  isAdmin = false,
}: {
  user: {
    /** Shows the Ambra badge when this user is an Ambra administrator showing it */
    id?: string | null;
    name: string;
    email: string;
    avatar: string;
  };
  isAdmin?: boolean;
}) {
  const { isMobile } = useSidebar();
  const showAdminBadge = useIsPlatformAdmin(user.id);
  const t = useTranslations("dashboard.header.userMenu");

  const initials =
    user.name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("") || "?";
  const router = useRouter();
  const pathname = usePathname();
  const isInAdminPanel = pathname.startsWith("/admin");

  const handleGoToAccount = () => {
    router.push("/dashboard/account");
  };

  const handleGoToAdmin = () => {
    router.push("/admin");
  };

  const handleGoToStart = () => {
    router.push("/dashboard/start");
  };

  const openReportFeedback = useReportFeedbackStore((state) => state.setOpen);
  const openWhatsNew = useWhatsNewStore((state) => state.setOpen);
  const whatsNewEnabled = useWhatsNewStore((state) => state.enabled);
  const tVersion = useTranslations("appVersion");
  const presence = useOptionalPresence();
  const statusText = useStatusText();
  const [statusDialog, setStatusDialog] = useState<{ open: boolean; dnd: boolean }>({
    open: false,
    dnd: false,
  });
  const me = presence?.me ?? null;

  const avatar = (
    <span className="relative flex shrink-0">
      <Avatar className="h-8 w-8 rounded-lg">
        <AvatarImage src={user.avatar} alt={user.name} />
        <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
      </Avatar>
      {me ? (
        <StatusMark
          availability={me.availability}
          size={10}
          // Sticks out of the avatar's corner (the menu button below lets it overflow)
          className="absolute -bottom-1 -right-1 ring-2 ring-muted"
        />
      ) : null}
      {showAdminBadge ? (
        <AmbraAdminMark
          size={10}
          tooltip
          // Opposite corner to the status mark
          className="absolute -bottom-1 -left-1 ring-2 ring-muted"
        />
      ) : null}
    </span>
  );

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              // overflow-visible: the status mark sticks out of the avatar, a clipped
              // button would cut its corner off (collapsed sidebar: button = avatar)
              className="overflow-visible data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              {avatar}
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold" title={user.name}>
                  {user.name}
                </span>
                <span className="truncate text-xs">{user.email}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                {avatar}
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold" title={user.name}>
                    {user.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {(me && statusText.own(me)) || user.email}
                  </span>
                </div>
              </div>
            </DropdownMenuLabel>
            {presence ? (
              <StatusMenuSection onOpenDialog={(dnd) => setStatusDialog({ open: true, dnd })} />
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {/* "Start" stays in the app; the public website is a separate, labelled link. */}
              <DropdownMenuItem onClick={handleGoToStart}>
                <Home />
                {t("home")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleGoToAccount}>
                <BadgeCheck />
                {t("account")}
              </DropdownMenuItem>
              {isAdmin && !isInAdminPanel && (
                <DropdownMenuItem onClick={handleGoToAdmin}>
                  <Shield />
                  {t("adminPanel")}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href={appUrl("site")} className="flex items-center gap-2 cursor-default">
                <Globe className="size-4" />
                {t("website")}
              </a>
            </DropdownMenuItem>
            {/* The dialog lives in the dashboard header, not in the admin panel */}
            {!isInAdminPanel && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => openReportFeedback(true)}
                  data-testid="user-menu-report-feedback"
                >
                  <Bug />
                  {t("reportFeedback")}
                </DropdownMenuItem>
              </>
            )}
            {whatsNewEnabled && (
              <DropdownMenuItem
                onClick={() => openWhatsNew(true)}
                data-testid="user-menu-whats-new"
              >
                <Sparkles />
                {tVersion("whatsNew")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <form action={signOutAction} className="w-full">
                <button type="submit" className="flex w-full items-center gap-2 cursor-default">
                  <LogOut className="size-4" />
                  {t("logOut")}
                </button>
              </form>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {presence ? (
          <SetStatusDialog
            open={statusDialog.open}
            startWithDnd={statusDialog.dnd}
            onOpenChange={(open) => setStatusDialog((state) => ({ ...state, open }))}
          />
        ) : null}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
