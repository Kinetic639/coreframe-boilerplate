"use client";

import { useTranslations } from "next-intl";
import { Mail, MessageSquare, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { CrmContactDetail } from "@/server/services/crm-contacts.service";
import type { ContactDirectoryRow } from "@/lib/contacts/types";
import { ChatAvatar } from "@/components/v2/messages/chat-avatar";
import { useOptionalChat } from "@/components/v2/messages/chat-provider";
import { useCanMessage, useStartDirectChat } from "@/components/v2/messages/use-start-direct-chat";
import { memberInitials } from "@/lib/messages/display";

/** Detail of a row: an employee (read-only, from their profile) or an external contact */
export type MemberContactDetail = ContactDirectoryRow & { kind: "member" };
export type ContactDetail = CrmContactDetail | MemberContactDetail;

export function isMemberDetail(detail: ContactDetail): detail is MemberContactDetail {
  return "kind" in detail && detail.kind === "member";
}

/** An employee: profile data, read-only, with "send a message" */
export function MemberContactPanel({ member }: { member: MemberContactDetail }) {
  const t = useTranslations("modules.crm");
  const chat = useOptionalChat();
  const startChat = useStartDirectChat();
  const canMessage = useCanMessage();
  const isMe = !!member.user_id && member.user_id === chat?.meId;
  const online = !!member.user_id && !!chat?.onlineIds.has(member.user_id);
  const phone = member.phone || member.mobile;
  const fields: [string, React.ReactNode][] = [
    [
      t("fields.email"),
      member.email ? (
        <a
          href={`mailto:${member.email}`}
          className="inline-flex items-center gap-1.5 hover:underline"
        >
          <Mail className="h-3.5 w-3.5 text-muted-foreground" />
          {member.email}
        </a>
      ) : null,
    ],
    [
      t("fields.phone"),
      phone ? (
        <a href={`tel:${phone}`} className="inline-flex items-center gap-1.5 hover:underline">
          <Phone className="h-3.5 w-3.5 text-muted-foreground" />
          {phone}
        </a>
      ) : null,
    ],
    [t("fields.jobTitle"), member.job_title],
    [t("directory.branchField"), member.branch_name],
  ];

  return (
    <div
      className="flex h-full flex-col gap-5 overflow-auto p-6"
      data-testid="member-contact-panel"
    >
      <div className="flex items-center gap-3">
        <ChatAvatar
          initials={memberInitials(member)}
          src={member.avatar_url}
          online={online}
          size={32}
          ringClassName="ring-background"
        />
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{member.display_name}</h2>
          <div className="mt-0.5 flex items-center gap-2">
            <Badge className="bg-primary/10 text-primary hover:bg-primary/10">
              {t("directory.kinds.member")}
            </Badge>
            {isMe ? (
              <span className="text-xs text-muted-foreground">{t("directory.you")}</span>
            ) : null}
          </div>
        </div>
      </div>

      {startChat && member.user_id && !isMe && canMessage(member.user_id) ? (
        <Button
          type="button"
          size="sm"
          className="w-fit gap-1.5"
          onClick={() => void startChat(member.user_id as string)}
        >
          <MessageSquare className="h-4 w-4" />
          {t("directory.messageMember")}
        </Button>
      ) : null}

      <dl className="divide-y rounded-lg border border-border text-sm">
        {fields.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value || "—"}</dd>
          </div>
        ))}
      </dl>

      <p className="text-xs text-muted-foreground">{t("directory.memberNote")}</p>
    </div>
  );
}
