"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MessageCircle, Send, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { GAME_CHAT_MAX_LENGTH, useGameChatStore } from "@/lib/stores/v2/game-chat-store";
import { useGameChannel } from "./game-channel";
import { useGamePeople } from "./use-game-people";

const EMPTY: never[] = [];

/** Footer button that opens the game's chat, with a count of unread messages */
export function GameChatToggle({ gameId }: { gameId: string }) {
  const t = useTranslations("games.chat");
  const chatOpen = useGamesWindowStore((s) => s.chatOpen);
  const toggleChat = useGamesWindowStore((s) => s.toggleChat);
  const unread = useGameChatStore((s) => s.unread[gameId] ?? 0);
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
      {unread > 0 && !chatOpen ? (
        <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
          {unread}
        </span>
      ) : null}
    </button>
  );
}

/**
 * The game's chat over the lower part of the window: for the players while
 * the lobby and the game are open. Messages are not stored anywhere.
 */
export function GameChatPanel({ gameId }: { gameId: string }) {
  const t = useTranslations("games.chat");
  const { meId, shortName } = useGamePeople();
  const { sendChat } = useGameChannel();
  const toggleChat = useGamesWindowStore((s) => s.toggleChat);
  const messages = useGameChatStore((s) => s.messages[gameId] ?? EMPTY);
  const markRead = useGameChatStore((s) => s.markRead);
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    markRead(gameId);
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [gameId, markRead, messages.length]);

  const submit = () => {
    if (!text.trim()) return;
    sendChat(text);
    setText("");
  };

  return (
    <div
      className="absolute inset-x-0 bottom-0 z-10 flex h-[55%] flex-col border-t bg-background shadow-[0_-8px_20px_-8px_rgba(0,0,0,0.3)]"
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
      <div
        ref={listRef}
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3 text-[13px]"
      >
        {messages.length === 0 ? (
          <p className="m-auto max-w-[240px] text-center text-xs text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          messages.map((message) => {
            const mine = message.userId === meId;
            return (
              <div
                key={message.id}
                className={cn(
                  "max-w-[85%] rounded-lg px-2.5 py-1.5",
                  mine ? "self-end bg-primary/15" : "self-start bg-muted"
                )}
              >
                {!mine ? (
                  <span className="block text-[11px] font-semibold text-muted-foreground">
                    {shortName(message.userId)}
                  </span>
                ) : null}
                <span className="whitespace-pre-wrap break-words">{message.text}</span>
              </div>
            );
          })
        )}
      </div>
      <form
        className="flex shrink-0 items-center gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={GAME_CHAT_MAX_LENGTH}
          placeholder={t("placeholder")}
          aria-label={t("placeholder")}
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-[13px] outline-none focus:border-primary"
        />
        <button
          type="submit"
          aria-label={t("send")}
          title={t("send")}
          disabled={!text.trim()}
          className="flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-50"
        >
          <Send className="size-4" />
        </button>
      </form>
    </div>
  );
}
