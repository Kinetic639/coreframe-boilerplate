"use client";

import { useEffect, useMemo, useRef } from "react";
import { useTranslations } from "next-intl";
import { MessageCircle, X } from "lucide-react";
import { useTypingIndicator } from "@repo/rich-text/comments";
import { cn } from "@/lib/utils";
import { useConversation, useMessages } from "@/hooks/queries/messages";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { ChatComposer, type ChatComposerHandle } from "@/components/v2/messages/chat-composer";
import { ChatThread } from "@/components/v2/messages/chat-thread";
import { chatTypingTopic, useReadWhileVisible } from "@/components/v2/messages/chat-window";

/**
 * A lobby's chat: the app's ordinary thread and message box (emoji, GIFs,
 * files, reactions, replies), on a conversation that belongs to the game and
 * stays out of the conversation list.
 */
export function GameConversation({
  gameId,
  conversationId,
}: {
  gameId: string;
  conversationId: string;
}) {
  const { meId, meName, supabase } = useChat();
  const detail = useConversation(conversationId);
  const composerRef = useRef<ChatComposerHandle>(null);
  const markChatSeen = useGamesWindowStore((s) => s.markChatSeen);
  const { messages } = useMessages(conversationId);
  const { typing, notifyTyping, notifyStopped } = useTypingIndicator({
    client: supabase,
    topic: chatTypingTopic(conversationId),
    me: { id: meId, name: meName },
  });
  useReadWhileVisible(conversationId, true);
  useEffect(() => {
    markChatSeen(gameId);
  }, [gameId, markChatSeen, messages.length]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="game-conversation">
      <ChatThread
        conversationId={conversationId}
        conversation={detail.data}
        typing={typing}
        onRetry={(message) => composerRef.current?.retry(message)}
        onEdit={(message) => composerRef.current?.edit(message)}
        onReply={(message) => composerRef.current?.reply(message)}
      />
      <ChatComposer
        ref={composerRef}
        conversationId={conversationId}
        onTyping={notifyTyping}
        onStopped={notifyStopped}
        commandsEnabled={false}
      />
    </div>
  );
}

/** A message from someone else arrived since I last had the chat open */
function useUnseenMessages(gameId: string, conversationId: string | null): boolean {
  const { meId } = useChat();
  const { messages } = useMessages(conversationId);
  const seenAt = useGamesWindowStore((s) => s.chatSeenAt[gameId] ?? 0);
  return useMemo(() => {
    const last = [...messages].reverse().find((m) => m.author_id && m.author_id !== meId);
    return !!last && Date.parse(last.created_at) > seenAt;
  }, [meId, messages, seenAt]);
}

/** During a game: the button that opens the chat over the board */
export function GameChatToggle({
  gameId,
  conversationId,
}: {
  gameId: string;
  conversationId: string | null;
}) {
  const t = useTranslations("games.chat");
  const chatOpen = useGamesWindowStore((s) => s.chatOpen);
  const toggleChat = useGamesWindowStore((s) => s.toggleChat);
  const unseen = useUnseenMessages(gameId, conversationId);
  if (!conversationId) return null;
  return (
    <button
      type="button"
      aria-label={t("toggle")}
      title={t("toggle")}
      aria-pressed={chatOpen}
      onClick={() => toggleChat()}
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center rounded-md border hover:bg-muted",
        chatOpen && "border-primary bg-primary/10"
      )}
      data-testid="game-chat-toggle"
    >
      <MessageCircle className="size-4" />
      {unseen && !chatOpen ? (
        <span
          className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-primary"
          aria-hidden
        />
      ) : null}
    </button>
  );
}

/** During a game: the chat over the lower part of the board */
export function GameChatPanel({
  gameId,
  conversationId,
}: {
  gameId: string;
  conversationId: string;
}) {
  const t = useTranslations("games.chat");
  const toggleChat = useGamesWindowStore((s) => s.toggleChat);
  return (
    <div
      className="absolute inset-x-0 bottom-0 z-10 flex h-[70%] flex-col border-t bg-background shadow-[0_-8px_20px_-8px_rgba(0,0,0,0.3)]"
      data-testid="game-chat"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs font-semibold">
        <MessageCircle className="size-3.5 text-primary" aria-hidden />
        <span className="flex-1">{t("title")}</span>
        <button
          type="button"
          aria-label={t("close")}
          title={t("close")}
          onClick={() => toggleChat(false)}
          className="flex size-7 items-center justify-center rounded hover:bg-muted"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <GameConversation gameId={gameId} conversationId={conversationId} />
    </div>
  );
}
