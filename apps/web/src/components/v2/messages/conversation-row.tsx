"use client";

import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import {
  conversationAvatarUrl,
  conversationInitials,
  conversationTitle,
  directPeer,
} from "@/lib/messages/display";
import { formatChatListTime } from "@/lib/messages/format";
import type { ChatConversationSummary } from "@/lib/messages/types";
import { ChatAvatar, ChatCountBadge } from "./chat-avatar";
import { useChat } from "./chat-provider";
import { lastMessagePreview } from "./chat-text";
import { usePersonStatus } from "@/components/v2/presence/presence-provider";

/** One conversation in a list (bar, Messages page): avatar, name, time, preview, unread */
export function ConversationRow({
  conversation,
  active = false,
  onSelect,
  ringClassName = "ring-sidebar",
}: {
  conversation: ChatConversationSummary;
  active?: boolean;
  onSelect: (conversationId: string) => void;
  ringClassName?: string;
}) {
  const t = useTranslations("chat");
  const locale = useLocale();
  const { meId } = useChat();
  const peer = directPeer(conversation, meId);
  const peerStatus = usePersonStatus(peer?.user_id);
  const hasUnread = conversation.unread_count > 0 && !conversation.muted;

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-1.5 py-[5px] text-left hover:bg-background",
        active && "bg-primary/10 ring-1 ring-inset ring-primary/25"
      )}
    >
      <ChatAvatar
        initials={conversationInitials(conversation, meId)}
        src={conversationAvatarUrl(conversation, meId)}
        group={conversation.kind === "group"}
        userId={peer?.user_id}
        status={peer ? peerStatus : undefined}
        ringClassName={ringClassName}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs",
              hasUnread ? "font-semibold" : "font-medium"
            )}
            title={conversationTitle(conversation, meId)}
          >
            {conversationTitle(conversation, meId)}
            {peer && peerStatus.emoji ? (
              <span className="ml-1 font-normal" title={peerStatus.text ?? undefined}>
                {peerStatus.emoji}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            {formatChatListTime(conversation.activity_at, locale)}
          </span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[11px] leading-[15px]",
              hasUnread ? "text-foreground" : "text-muted-foreground"
            )}
          >
            {lastMessagePreview(conversation, meId, t)}
          </span>
          {hasUnread ? <ChatCountBadge count={conversation.unread_count} /> : null}
        </span>
      </span>
    </button>
  );
}
