"use client";

import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  AlertCircle,
  ArrowDown,
  CheckCheck,
  Loader2,
  Pencil,
  Reply,
  Swords,
  Trash2,
} from "lucide-react";
import { toast } from "react-toastify";
import { TypingIndicator, type TypingPerson } from "@repo/rich-text/comments";
import type { MentionItem } from "@repo/rich-text/mention-utils";
import { RichTextRenderer } from "@repo/rich-text/rich-text-renderer";
import { normalizeRichText } from "@repo/rich-text/rich-text-utils";
import { cn } from "@/lib/utils";
import { useAttachmentsQuery } from "@/hooks/queries/attachments";
import {
  useMessageChanges,
  useMessages,
  useReactToMessage,
  useReplyPreview,
} from "@/hooks/queries/messages";
import { useMentionAccess } from "@/hooks/queries/mentions";
import { MentionChip } from "@/components/v2/mentions/mention-chip";
import type { PendingChatMessage } from "@/lib/messages/cache";
import { memberName } from "@/lib/messages/display";
import {
  CHAT_GROUP_WINDOW_MS,
  chatDayKey,
  chatDayLabel,
  formatChatTime,
} from "@/lib/messages/format";
import {
  CHAT_EDIT_WINDOW_MS,
  type ChatConversationDetail,
  type ChatMemberProfile,
  type ChatReplyPreview,
} from "@/lib/messages/types";
import { isImageMimeType } from "@/components/primitives/attachments/attachment-utils";
import type { AppAttachment } from "@/server/services/attachments.service";
import { useChat } from "./chat-provider";
import { MessageCard } from "./cards/message-card";
import { ChatPeoplePopover } from "./chat-people-popover";
import { systemEventText } from "./chat-text";
import {
  ChatAttachments,
  ChatGif,
  MessageReactions,
  QuickReactions,
  ReplyQuote,
  isEmojiOnly,
} from "./chat-message-parts";

const CHAT_TARGET = "chat.conversation";
/** Swipe (touch) this far to the right to answer a message */
const SWIPE_REPLY_PX = 48;
const SWIPE_MAX_PX = 72;
/** Older pages loaded at most while looking for a quoted message */
const JUMP_MAX_PAGES = 25;
/** How long the message a quote points to stays highlighted */
const HIGHLIGHT_MS = 1600;

/**
 * Messages of one conversation, oldest at the top: day separators, one name /
 * time line per run of messages, system lines, attachments, "seen" under the
 * last own message, "typing…". Scrolls to the bottom on open and on new
 * messages while the reader is at the bottom; older pages load at the top.
 */
/** An item shown among the messages at its time (see ChatThread's `inline`) */
export interface ThreadInline {
  /** Unique; also its data-message-id, to scroll to it */
  key: string;
  /** ISO time it belongs at */
  at: string;
  node: ReactNode;
}

export function ChatThread({
  conversationId,
  conversation,
  typing,
  onRetry,
  onEdit,
  onReply,
  jumpToId,
  density = "compact",
  inline,
}: {
  conversationId: string;
  conversation: ChatConversationDetail | undefined;
  typing: TypingPerson[];
  onRetry: (message: PendingChatMessage) => void;
  /** Loads an own message into the composer for editing */
  onEdit?: (message: PendingChatMessage) => void;
  /** Sets the message as the one the composer answers */
  onReply?: (message: PendingChatMessage) => void;
  /** Message to show once loaded (a notification about a reply or a mention) */
  jumpToId?: string | null;
  density?: "compact" | "comfortable";
  /**
   * Something shown in the thread among the messages, at its time, that is
   * not a message (a duel's board): nothing is stored in the conversation
   */
  inline?: ThreadInline | null;
}) {
  const t = useTranslations("chat");
  const locale = useLocale();
  const { meId, orgId } = useChat();
  const thread = useMessages(conversationId);
  const { messages } = thread;
  const { deleteMessage } = useMessageChanges(orgId);
  // Delete asks once more on the same button
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // "Edit" disappears when the 15-minute window closes
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const reactTo = useReactToMessage(meId);
  // Message whose actions a tap showed (touch screens)
  const [activeId, setActiveId] = useState<string | null>(null);
  const react = (message: PendingChatMessage, emoji: string, on: boolean) => {
    setActiveId(null);
    reactTo.mutate(
      { conversationId, messageId: message.id, emoji, on },
      { onError: () => toast.error(t("reactions.failed")) }
    );
  };
  const remove = (messageId: string) => {
    setConfirmDeleteId(null);
    deleteMessage.mutate(messageId, { onError: () => toast.error(t("errors.failed")) });
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const lastIdRef = useRef<string | null>(null);
  const heightBeforeOlderRef = useRef<number | null>(null);

  const hasAttachments = messages.some((m) => m.attachment_ids.length > 0);
  const attachments = useAttachmentsQuery({ targetType: CHAT_TARGET, targetId: conversationId });
  const attachmentById = useMemo(
    () => new Map((hasAttachments ? (attachments.data ?? []) : []).map((a) => [a.id, a])),
    [attachments.data, hasAttachments]
  );
  // A message arrived with a file not in the list yet: refresh the list
  const missingAttachment = messages.some((m) =>
    m.attachment_ids.some((id) => !attachmentById.has(id))
  );
  const refetchAttachments = attachments.refetch;
  useEffect(() => {
    if (missingAttachment && !attachments.isFetching) void refetchAttachments();
  }, [attachments.isFetching, missingAttachment, refetchAttachments]);

  // Mentioned objects link only when the reader may open them (one batched check)
  const richBodies = useMemo(
    () => messages.filter((m) => m.body_rich && !m.deleted_at).map((m) => m.body_rich),
    [messages]
  );
  const mentionAccess = useMentionAccess(orgId, richBodies);
  const renderMention = useCallback(
    (mention: MentionItem) => (
      <MentionChip mention={mention} access={mentionAccess(mention)} meId={meId} />
    ),
    [meId, mentionAccess]
  );

  const members = useMemo(() => conversation?.members ?? [], [conversation?.members]);
  const others = members.filter((m) => m.user_id !== meId && !m.left_at);

  // Last own message the others have read (direct: "Seen"; group: "Seen by N")
  const readInfo = useMemo(() => {
    const own = [...messages]
      .reverse()
      .find((m) => m.author_id === meId && m.kind === "text" && !m.pending);
    if (!own) return null;
    const readers = others.filter((m) => m.last_read_at >= own.created_at);
    return readers.length > 0 ? { messageId: own.id, readers } : null;
  }, [messages, meId, others]);

  // New messages that came in while the reader was scrolled up ("↓ N new" button)
  const [unseenCount, setUnseenCount] = useState(0);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (smooth && !reduced) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
    setUnseenCount(0);
    setAwayFromBottom(false);
  }, []);

  // Keep the view pinned to the bottom; keep the position when older pages load
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const last = messages[messages.length - 1];
    const lastId = last?.id ?? null;
    if (heightBeforeOlderRef.current !== null) {
      el.scrollTop += el.scrollHeight - heightBeforeOlderRef.current;
      heightBeforeOlderRef.current = null;
    } else if (lastId !== lastIdRef.current) {
      const first = lastIdRef.current === null;
      // My own message always brings me down (like Messenger / Slack); a pending one
      // turning into the stored one keeps the position
      const mine = !!last && last.author_id === meId && !lastIdRef.current?.startsWith("pending:");
      if (first || atBottomRef.current || mine) {
        el.scrollTop = el.scrollHeight;
        atBottomRef.current = true;
        setUnseenCount(0);
      } else if (last && last.kind === "text") {
        setUnseenCount((count) => count + 1);
      }
    }
    lastIdRef.current = lastId;
  }, [messages, meId]);

  // Content that grows after it is shown (images and GIFs loading, reactions, a quote,
  // "typing…", fonts) keeps the view at the bottom while the reader is there
  const contentRef = useRef<HTMLDivElement>(null);
  const hasContent = !thread.isLoading && !thread.isError && (messages.length > 0 || !!inline);
  // The inline item goes before the first message written after it
  const inlineIndex = inline ? messages.findIndex((m) => m.created_at > inline.at) : -2;
  const inlineNode = inline ? (
    <div key={inline.key} data-message-id={inline.key} className="scroll-my-2">
      {inline.node}
    </div>
  ) : null;
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && heightBeforeOlderRef.current === null) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(content);
    // The box itself changes too (window expanded, composer growing, keyboard on phones)
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasContent]);

  const loadOlder = () => {
    const el = scrollRef.current;
    if (el) heightBeforeOlderRef.current = el.scrollHeight;
    void thread.fetchNextPage();
  };

  // Going to a quoted message: highlight it, loading older pages until it is there
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const jumpRef = useRef<{ id: string; pages: number } | null>(null);
  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightId]);
  const scrollToMessage = useCallback((id: string) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(id)}"]`
    );
    if (!el) return false;
    // Going up to it: growing content must not pull the view back down meanwhile
    atBottomRef.current = false;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    setHighlightId(id);
    return true;
  }, []);
  const jumpTo = (id: string) => {
    if (scrollToMessage(id)) return;
    jumpRef.current = { id, pages: 0 };
    continueJump();
  };
  const continueJump = () => {
    const jump = jumpRef.current;
    if (!jump || thread.isFetchingNextPage) return;
    if (scrollToMessage(jump.id)) {
      jumpRef.current = null;
    } else if (thread.hasNextPage && jump.pages < JUMP_MAX_PAGES) {
      jump.pages += 1;
      loadOlder();
    } else {
      jumpRef.current = null;
      toast.info(t("window.originalNotFound"));
    }
  };
  // Each loaded page: look again
  useEffect(() => {
    if (jumpRef.current && !thread.isLoading) continueJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, thread.isFetchingNextPage, thread.isLoading]);
  // Opened from a notification: go to that message once the thread is there
  const jumpedToRef = useRef<string | null>(null);
  useEffect(() => {
    if (!jumpToId || thread.isLoading || jumpedToRef.current === jumpToId) return;
    jumpedToRef.current = jumpToId;
    jumpTo(jumpToId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToId, thread.isLoading]);

  // Swipe right on a touch screen answers the message (like Messenger / WhatsApp)
  const swipeRef = useRef<{
    id: string;
    x: number;
    y: number;
    dx: number;
    axis: "x" | "y" | null;
  } | null>(null);
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const endSwipe = () => {
    swipeRef.current = null;
    setSwipe(null);
  };

  const comfortable = density === "comfortable";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          atBottomRef.current = atBottom;
          setAwayFromBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 200);
          if (atBottom) setUnseenCount(0);
          if (el.scrollTop < 40 && thread.hasNextPage && !thread.isFetchingNextPage) loadOlder();
        }}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]",
          comfortable ? "px-5 py-4" : "px-2 pb-1 pt-2"
        )}
        data-testid="chat-thread"
      >
        {thread.isLoading ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : thread.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            {t("window.loadFailed")}
            <button
              type="button"
              onClick={() => void thread.refetch()}
              className="text-primary underline"
            >
              {t("window.retry")}
            </button>
          </div>
        ) : messages.length === 0 && !inline ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {t("window.empty")}
          </div>
        ) : (
          <div ref={contentRef} className={cn("flex flex-col", comfortable ? "gap-2.5" : "gap-2")}>
            {thread.hasNextPage ? (
              <button
                type="button"
                onClick={loadOlder}
                className="mx-auto text-[11px] text-muted-foreground hover:text-foreground"
              >
                {thread.isFetchingNextPage ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  t("window.loadOlder")
                )}
              </button>
            ) : null}
            {messages.map((message, index) => {
              const previous = messages[index - 1];
              const newDay =
                !previous || chatDayKey(previous.created_at) !== chatDayKey(message.created_at);
              const grouped =
                !newDay &&
                previous?.kind === "text" &&
                message.kind === "text" &&
                previous.author_id === message.author_id &&
                new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() <
                  CHAT_GROUP_WINDOW_MS;
              const mine = message.author_id === meId;
              const author = members.find((m) => m.user_id === message.author_id);

              return (
                <Fragment key={message.id}>
                  {index === inlineIndex ? inlineNode : null}
                  {newDay ? (
                    <div className="my-1 flex items-center gap-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      <span className="h-px flex-1 bg-border/70" />
                      {chatDayLabel(message.created_at, locale, {
                        today: t("window.today"),
                        yesterday: t("window.yesterday"),
                      })}
                      <span className="h-px flex-1 bg-border/70" />
                    </div>
                  ) : null}

                  {message.kind === "system" && message.system_event?.action === "duel" ? (
                    // A duel's result: one compact line, like a reply's quote
                    <p className="mx-auto flex max-w-[90%] items-center gap-1.5 rounded border-l-2 border-primary/60 bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground">
                      <Swords className="size-3 shrink-0 text-primary" aria-hidden />
                      <span className="min-w-0 truncate">
                        {systemEventText(message.system_event, message.author_id, members, meId, t)}
                      </span>
                    </p>
                  ) : message.kind === "system" ? (
                    <p className="text-center text-[11px] text-muted-foreground">
                      {systemEventText(message.system_event, message.author_id, members, meId, t)}
                    </p>
                  ) : message.kind === "card" ? (
                    <div
                      className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}
                      data-message-id={message.id}
                    >
                      <span className="px-0.5 text-[10px] text-muted-foreground">
                        {formatChatTime(message.created_at, locale)}
                      </span>
                      <MessageCard
                        message={message}
                        mine={mine}
                        authorName={author ? memberName(author) : t("system.someone")}
                      />
                    </div>
                  ) : (
                    <div
                      className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}
                      data-message-id={message.id}
                    >
                      {!grouped ? (
                        <span className="flex max-w-full min-w-0 px-0.5 text-[10px] text-muted-foreground">
                          {!mine ? (
                            <span
                              className="min-w-0 truncate font-semibold text-foreground/80"
                              title={author ? memberName(author) : undefined}
                            >
                              {author ? memberName(author) : t("system.someone")}
                            </span>
                          ) : null}
                          {!mine ? <span className="shrink-0 whitespace-pre"> · </span> : null}
                          <span className="shrink-0">
                            {formatChatTime(message.created_at, locale)}
                          </span>
                        </span>
                      ) : null}
                      {message.deleted_at ? (
                        <span className="rounded-md border border-dashed px-2 py-1 text-xs italic text-muted-foreground">
                          {t("window.deleted")}
                        </span>
                      ) : (
                        <div
                          className={cn(
                            "group/msg relative flex w-full",
                            mine ? "justify-end" : "justify-start"
                          )}
                          onMouseLeave={() => setConfirmDeleteId(null)}
                          onPointerDown={(event) => {
                            if (
                              event.pointerType !== "touch" ||
                              !onReply ||
                              message.pending ||
                              message.failed
                            ) {
                              return;
                            }
                            swipeRef.current = {
                              id: message.id,
                              x: event.clientX,
                              y: event.clientY,
                              dx: 0,
                              axis: null,
                            };
                          }}
                          onPointerMove={(event) => {
                            const current = swipeRef.current;
                            if (!current || current.id !== message.id) return;
                            const dx = event.clientX - current.x;
                            const dy = event.clientY - current.y;
                            if (!current.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
                              current.axis = dx > 0 && Math.abs(dx) > Math.abs(dy) ? "x" : "y";
                            }
                            if (current.axis !== "x") return;
                            current.dx = Math.min(Math.max(dx, 0), SWIPE_MAX_PX);
                            setSwipe({ id: message.id, dx: current.dx });
                          }}
                          onPointerCancel={endSwipe}
                          onPointerUp={(event) => {
                            const current = swipeRef.current;
                            endSwipe();
                            if (current?.axis === "x") {
                              if (current.dx >= SWIPE_REPLY_PX && onReply) {
                                navigator.vibrate?.(10);
                                onReply(message);
                              }
                              return;
                            }
                            // Touch screens have no hover: a tap shows the message's actions
                            if (event.pointerType === "touch") setActiveId(message.id);
                          }}
                          style={
                            swipe?.id === message.id
                              ? { transform: `translateX(${swipe.dx}px)` }
                              : undefined
                          }
                        >
                          {swipe?.id === message.id ? (
                            <span
                              aria-hidden
                              className="absolute -left-9 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-primary/15 text-primary"
                              style={{ opacity: Math.min(swipe.dx / SWIPE_REPLY_PX, 1) }}
                            >
                              <Reply className="size-3.5" />
                            </span>
                          ) : null}
                          {!message.pending && !message.failed ? (
                            <span
                              className={cn(
                                "absolute -top-3 z-10 flex items-center gap-0.5",
                                // Over the empty side of the row, like Slack: the bubble stays readable
                                mine ? "left-0" : "right-0"
                              )}
                            >
                              <QuickReactions
                                visible={activeId === message.id}
                                onPick={(emoji) => react(message, emoji, true)}
                              />
                              {mine || onReply ? (
                                <span
                                  className={cn(
                                    "flex shrink-0 items-center gap-0.5 rounded-full border bg-background px-0.5 shadow-sm",
                                    activeId === message.id
                                      ? "opacity-100"
                                      : "opacity-0 focus-within:opacity-100 group-hover/msg:opacity-100"
                                  )}
                                >
                                  {onReply && confirmDeleteId !== message.id ? (
                                    <button
                                      type="button"
                                      aria-label={t("window.reply")}
                                      title={t("window.reply")}
                                      onClick={() => {
                                        setActiveId(null);
                                        onReply(message);
                                      }}
                                      className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                                    >
                                      <Reply className="size-3" />
                                    </button>
                                  ) : null}
                                  {!mine ? null : confirmDeleteId === message.id ? (
                                    <button
                                      type="button"
                                      onClick={() => remove(message.id)}
                                      className="rounded px-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10"
                                    >
                                      {t("window.deleteConfirm")}
                                    </button>
                                  ) : (
                                    <>
                                      {onEdit &&
                                      message.body_plain &&
                                      !message.media &&
                                      now - new Date(message.created_at).getTime() <
                                        CHAT_EDIT_WINDOW_MS ? (
                                        <button
                                          type="button"
                                          aria-label={t("window.edit")}
                                          title={t("window.edit")}
                                          onClick={() => onEdit(message)}
                                          className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                                        >
                                          <Pencil className="size-3" />
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        aria-label={t("window.delete")}
                                        title={t("window.delete")}
                                        onClick={() => setConfirmDeleteId(message.id)}
                                        className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                                      >
                                        <Trash2 className="size-3" />
                                      </button>
                                    </>
                                  )}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                          <div
                            className={cn(
                              "flex min-w-0 max-w-[86%] flex-col gap-1 rounded-xl transition-[background-color,box-shadow] duration-300",
                              mine ? "items-end" : "items-start",
                              highlightId === message.id &&
                                "bg-primary/10 ring-2 ring-primary/50 ring-offset-2 ring-offset-background"
                            )}
                          >
                            {message.reply_to_id ? (
                              <ThreadReplyQuote
                                message={message}
                                messages={messages}
                                members={members}
                                meId={meId}
                                mine={mine}
                                comfortable={comfortable}
                                attachmentById={attachmentById}
                                onJump={jumpTo}
                              />
                            ) : null}
                            {message.body_plain &&
                            isEmojiOnly(message.body_plain) &&
                            !message.failed ? (
                              <span
                                className={cn(
                                  "px-0.5 text-[28px] leading-[34px]",
                                  message.pending && "opacity-60"
                                )}
                              >
                                {message.body_plain}
                              </span>
                            ) : message.body_plain ? (
                              /* A failed message is a button (retry); a sent one is text with links */
                              <div
                                role={message.failed ? "button" : undefined}
                                tabIndex={message.failed ? 0 : undefined}
                                onClick={message.failed ? () => onRetry(message) : undefined}
                                onKeyDown={
                                  message.failed
                                    ? (event) => {
                                        if (event.key === "Enter") onRetry(message);
                                      }
                                    : undefined
                                }
                                className={cn(
                                  // No frame: the fill alone separates the bubble (own ones in the theme colour)
                                  "max-w-full whitespace-pre-wrap break-words rounded-xl px-2.5 py-1.5 text-left text-[12.5px] leading-[18px]",
                                  message.failed && "cursor-pointer",
                                  comfortable && "px-3 text-[13px] leading-[19px]",
                                  mine
                                    ? "bg-primary/25 dark:bg-primary/[0.28]"
                                    : "bg-foreground/[0.07] dark:bg-foreground/[0.09]",
                                  message.pending && "opacity-60",
                                  message.failed && "ring-1 ring-destructive/60"
                                )}
                              >
                                {normalizeRichText(message.body_rich) ? (
                                  <RichTextRenderer
                                    value={normalizeRichText(message.body_rich)}
                                    prose={false}
                                    renderMention={renderMention}
                                    className="text-[length:inherit] [&_p]:leading-[inherit]"
                                  />
                                ) : (
                                  message.body_plain
                                )}
                              </div>
                            ) : null}
                            {message.media ? (
                              message.failed ? (
                                <button
                                  type="button"
                                  onClick={() => onRetry(message)}
                                  className="rounded-lg ring-1 ring-destructive/60"
                                >
                                  <ChatGif media={message.media} pending />
                                </button>
                              ) : (
                                <ChatGif media={message.media} pending={message.pending} />
                              )
                            ) : null}
                            <ChatAttachments
                              ids={message.attachment_ids}
                              attachmentById={attachmentById}
                              mine={mine}
                            />
                          </div>
                        </div>
                      )}
                      {!message.deleted_at ? (
                        <MessageReactions
                          reactions={message.reactions}
                          members={members}
                          meId={meId}
                          mine={mine}
                          onToggle={(emoji, on) => react(message, emoji, on)}
                          onAdd={(emoji) => react(message, emoji, true)}
                        />
                      ) : null}
                      {message.edited_at && !message.deleted_at ? (
                        <span className="px-0.5 text-[10px] italic text-muted-foreground">
                          {t("window.edited")}
                        </span>
                      ) : null}
                      {message.failed ? (
                        <span className="flex items-center gap-1 text-[10px] text-destructive">
                          <AlertCircle className="size-3" /> {t("window.failed")}
                        </span>
                      ) : message.pending ? (
                        <span className="text-[10px] text-muted-foreground">
                          {t("window.sending")}
                        </span>
                      ) : readInfo?.messageId === message.id ? (
                        conversation?.kind === "group" ? (
                          <ChatPeoplePopover
                            people={readInfo.readers}
                            title={t("window.readByList")}
                            emptyText={t("window.noReaders")}
                            side="top"
                            align="end"
                            className="text-[10px] text-muted-foreground"
                          >
                            <CheckCheck className="size-3 text-primary" />
                            {t("window.readBy", { count: readInfo.readers.length })}
                          </ChatPeoplePopover>
                        ) : (
                          <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <CheckCheck className="size-3 text-primary" />
                            {t("window.read")}
                          </span>
                        )
                      ) : null}
                    </div>
                  )}
                </Fragment>
              );
            })}
            {inlineIndex === -1 ? inlineNode : null}
            <TypingIndicator people={typing} className="text-[10px]" />
          </div>
        )}
      </div>
      {unseenCount > 0 || awayFromBottom ? (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className={cn(
            "absolute bottom-2 left-1/2 z-10 flex h-7 -translate-x-1/2 items-center gap-1 rounded-full border bg-background px-2.5 text-[11px] font-medium shadow-md hover:bg-muted",
            unseenCount > 0 ? "text-primary" : "text-muted-foreground"
          )}
          data-testid="chat-scroll-bottom"
        >
          <ArrowDown className="size-3" />
          {unseenCount > 0 ? t("window.newMessages", { count: unseenCount }) : t("window.toLatest")}
        </button>
      ) : null}
    </div>
  );
}

/** Quote of the answered message, read live from the loaded messages when it is there */
function ThreadReplyQuote({
  message,
  messages,
  members,
  meId,
  mine,
  comfortable,
  attachmentById,
  onJump,
}: {
  message: PendingChatMessage;
  messages: PendingChatMessage[];
  members: ChatMemberProfile[];
  meId: string;
  mine: boolean;
  comfortable: boolean;
  attachmentById: Map<string, AppAttachment>;
  onJump: (id: string) => void;
}) {
  const t = useTranslations("chat");
  const replyToId = message.reply_to_id ?? null;
  const loaded = useMemo<ChatReplyPreview | undefined>(
    () => messages.find((m) => m.id === replyToId),
    [messages, replyToId]
  );
  const { preview, missing } = useReplyPreview(replyToId, loaded, message.reply_to);
  if (!replyToId) return null;
  const author = preview ? members.find((m) => m.user_id === preview.author_id) : undefined;
  const authorName = !preview
    ? ""
    : preview.author_id === meId
      ? t("window.you")
      : author
        ? memberName(author)
        : t("system.someone");
  const firstFile = preview?.attachment_ids[0];
  const photo = !!firstFile && isImageMimeType(attachmentById.get(firstFile)?.content_type ?? "");
  return (
    <ReplyQuote
      preview={preview}
      missing={missing}
      authorName={authorName}
      mine={mine}
      comfortable={comfortable}
      photo={photo}
      onJump={() => onJump(replyToId)}
    />
  );
}
