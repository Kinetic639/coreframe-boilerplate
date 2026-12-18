"use client";

import { PlatformAdminBadge } from "@/components/v2/platform-admin/platform-admin-badge";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Download, MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CrmContactDetail } from "@/server/services/crm-contacts.service";
import type { ContactDirectoryRow } from "@/lib/contacts/types";
import { useOptionalChat } from "@/components/v2/messages/chat-provider";
import { useCanMessage, useStartDirectChat } from "@/components/v2/messages/use-start-direct-chat";
import { memberInitials } from "@/lib/messages/display";
import { contactToVCard } from "@/lib/crm/vcard";
import { cn } from "@/lib/utils";
import {
  CardAvatar,
  CardHeader,
  CardMenuTrigger,
  CardTabs,
  Panel,
  Row,
  Rows,
} from "../../_components/crm-card";
import { ContactDetailsPanel, downloadText } from "./contact-card";
import { useOptionalPresence, usePersonStatus } from "@/components/v2/presence/presence-provider";
import { StatusMark } from "@/components/v2/presence/status-mark";
import { useStatusText } from "@/components/v2/presence/use-status-text";

/** Detail of a row: an employee (read-only, from their profile) or an external contact */
export type MemberContactDetail = ContactDirectoryRow & { kind: "member" };
export type ContactDetail = CrmContactDetail | MemberContactDetail;

export function isMemberDetail(detail: ContactDetail): detail is MemberContactDetail {
  return "kind" in detail && detail.kind === "member";
}

/**
 * An employee's card: the same header, tabs and panels as an external
 * contact's card, read-only (the data comes from their profile).
 */
export function MemberContactPanel({ member }: { member: MemberContactDetail }) {
  const t = useTranslations("modules.crm");
  const tu = useTranslations("modules.crm.ui");
  const chat = useOptionalChat();
  const startChat = useStartDirectChat();
  const canMessage = useCanMessage();
  const [tab, setTab] = useState<"przeglad">("przeglad");
  const isMe = !!member.user_id && member.user_id === chat?.meId;
  const presence = useOptionalPresence();
  const status = usePersonStatus(member.user_id);
  const statusText = useStatusText();
  const messageable = !!startChat && !!member.user_id && !isMe && canMessage(member.user_id);

  const vcard = () => {
    const text = contactToVCard({
      display_name: member.display_name,
      first_name: member.first_name,
      last_name: member.last_name,
      email: member.email,
      phone: member.phone,
      mobile: member.mobile,
      job_title: member.job_title,
      notes: null,
    });
    const name = member.display_name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
    downloadText(`${name || "kontakt"}.vcf`, text);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="member-contact-panel">
      <CardHeader
        avatar={
          <CardAvatar
            initials={memberInitials(member)}
            src={member.avatar_url}
            badge={
              member.user_id ? (
                <>
                  {presence ? (
                    <StatusMark
                      availability={status.availability}
                      until={status.until}
                      tooltip
                      size={10}
                      className="absolute -right-0.5 -bottom-0.5 ring-2 ring-background"
                    />
                  ) : null}
                  <PlatformAdminBadge
                    userId={member.user_id}
                    tooltip
                    size={10}
                    className="absolute -bottom-0.5 -left-0.5 ring-2 ring-background"
                  />
                </>
              ) : null
            }
          />
        }
        title={member.display_name}
        badges={
          <>
            <Badge className="bg-primary/10 font-normal text-primary hover:bg-primary/10">
              {t("directory.kinds.member")}
            </Badge>
            {isMe ? (
              <Badge variant="outline" className="font-normal text-muted-foreground">
                {t("directory.you")}
              </Badge>
            ) : null}
          </>
        }
        subtitle={[member.job_title, member.branch_name].filter(Boolean).join(" · ") || null}
        menu={
          <div className="flex shrink-0 items-center gap-1.5">
            {messageable ? (
              <Button
                size="sm"
                variant="outline"
                className="size-8 p-0"
                aria-label={t("directory.messageMember")}
                title={t("directory.messageMember")}
                onClick={() => void startChat?.(member.user_id as string)}
              >
                <MessageSquare className="size-4" />
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <CardMenuTrigger label={tu("card.more")} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {messageable ? (
                  <DropdownMenuItem onSelect={() => void startChat?.(member.user_id as string)}>
                    <MessageSquare className="mr-2 size-4" />
                    {t("directory.messageMember")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={vcard}>
                  <Download className="mr-2 size-4" />
                  {tu("contact.vcard")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      <CardTabs
        label={member.display_name}
        tabs={[{ id: "przeglad" as const, label: tu("card.tabs.overview") }]}
        active={tab}
        onTab={setTab}
      />

      <div role="tabpanel" className="p-4 sm:p-5">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="grid min-w-0 content-start gap-4">
            <ContactDetailsPanel
              email={member.email}
              phone={member.phone}
              mobile={member.mobile}
              jobTitle={member.job_title}
              branch={member.branch_name}
            />
          </div>
          <div className="grid min-w-0 content-start gap-4">
            <Panel title={tu("contact.profile")}>
              <Rows>
                {presence && member.user_id && statusText.own(status) ? (
                  <Row label={tu("contact.status")}>{statusText.own(status)}</Row>
                ) : null}
              </Rows>
              <p
                className={cn(
                  "text-xs text-muted-foreground",
                  presence && member.user_id && "mt-3"
                )}
              >
                {t("directory.memberNote")}
              </p>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
