"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isGameChat } from "@/lib/games/game-chats";
import { gamesKeys } from "@/lib/games/query-keys";
import { emitGameNudge, isGameNudge } from "@/lib/games/nudges";
import type { GameInboxEvent } from "@/lib/games/types";
import { createClient } from "@/utils/supabase/client";
import { messagesKeys } from "@/hooks/queries/messages";
import {
  applyMessageToList,
  applyMessageUpdateToList,
  removeMessage,
  replaceMessage,
  applyReadReceipt,
  upsertMessage,
  type MessagesInfiniteData,
} from "@/lib/messages/cache";
import type {
  ChatConversationDetail,
  ChatConversationSummary,
  ChatInboxEvent,
  ChatMessage,
} from "@/lib/messages/types";

type InboxListener = (event: ChatInboxEvent) => void;

interface ChatContextValue {
  orgId: string;
  meId: string;
  meName: string;
  /** Browser Supabase client (typing channels use the same socket) */
  supabase: ReturnType<typeof createClient>;
  /** Conversations shown on screen (window open and expanded, or the page) */
  setVisible: (conversationId: string, visible: boolean) => void;
  isVisible: (conversationId: string) => boolean;
  /** Raw inbox events (e.g. to open a chat window on a new message) */
  subscribe: (listener: InboxListener) => () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChat(): ChatContextValue {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat must be used inside <ChatProvider>");
  return value;
}

/** Same as useChat, null outside the provider (no permission, no organization) */
export function useOptionalChat(): ChatContextValue | null {
  return useContext(ChatContext);
}

/**
 * Messages realtime for the whole dashboard, mounted once in the layout:
 * - "user:<uid>:inbox" (private broadcast, sent by database triggers): new messages,
 *   read receipts, membership changes → TanStack Query cache;
 * Who is online lives in PresenceProvider (whole dashboard, every member).
 * Re-joins after a dropped connection refetch, since events sent meanwhile are lost.
 */
export function ChatProvider({
  orgId,
  meId,
  meName,
  children,
}: {
  orgId: string;
  meId: string;
  meName: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const supabase = useMemo(() => createClient(), []);
  const listeners = useRef(new Set<InboxListener>());
  const visible = useRef(new Map<string, number>());

  const isVisible = useCallback(
    (conversationId: string) => (visible.current.get(conversationId) ?? 0) > 0,
    []
  );
  const setVisible = useCallback((conversationId: string, on: boolean) => {
    const count = (visible.current.get(conversationId) ?? 0) + (on ? 1 : -1);
    if (count > 0) visible.current.set(conversationId, count);
    else visible.current.delete(conversationId);
  }, []);
  const subscribe = useCallback((listener: InboxListener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    const listKey = messagesKeys.conversations(orgId);

    const onMessage = (message: ChatMessage) => {
      queryClient.setQueryData<MessagesInfiniteData>(
        messagesKeys.thread(message.conversation_id),
        (data) => upsertMessage(data, message)
      );
      const known = queryClient
        .getQueryData<ChatConversationSummary[]>(listKey)
        ?.some((conversation) => conversation.id === message.conversation_id);
      // A lobby's chat is not in the list and never will be
      if (isGameChat(queryClient, message.conversation_id)) return;
      if (known) {
        queryClient.setQueryData<ChatConversationSummary[]>(listKey, (list) =>
          // An open window in a background tab is not being read: it counts as
          // unread (tab title) until the tab is shown again (the window marks it read)
          applyMessageToList(
            list,
            message,
            meId,
            isVisible(message.conversation_id) && !document.hidden
          )
        );
      } else {
        void queryClient.invalidateQueries({ queryKey: listKey });
      }
      // Membership and names change with system messages
      if (message.kind === "system") {
        void queryClient.invalidateQueries({
          queryKey: messagesKeys.conversation(message.conversation_id),
        });
        void queryClient.invalidateQueries({ queryKey: listKey });
      }
    };

    const handle = (event: ChatInboxEvent) => {
      if (event.type === "message") {
        onMessage(event.message);
        // Someone answered an invitation: the list of people still invited changes
        const action = event.message.system_event?.action;
        if (
          action === "joined" ||
          action === "declined" ||
          action === "invited" ||
          action === "withdrawn"
        ) {
          void queryClient.invalidateQueries({
            queryKey: messagesKeys.pendingInvites(event.conversation_id),
          });
        }
      }
      if (event.type === "message_updated") {
        queryClient.setQueryData<MessagesInfiniteData>(
          messagesKeys.thread(event.conversation_id),
          (data) => replaceMessage(data, event.message)
        );
        queryClient.setQueryData<ChatConversationSummary[]>(listKey, (list) =>
          applyMessageUpdateToList(list, event.message)
        );
      }
      if (event.type === "message_removed") {
        queryClient.setQueryData<MessagesInfiniteData>(
          messagesKeys.thread(event.conversation_id),
          (data) => removeMessage(data, event.message_id)
        );
        // The preview, time and unread count fall back to the messages that remain
        void queryClient.invalidateQueries({ queryKey: listKey });
      }
      if (event.type === "read") {
        queryClient.setQueryData<ChatConversationDetail>(
          messagesKeys.conversation(event.conversation_id),
          (detail) => applyReadReceipt(detail, event.user_id, event.last_read_at)
        );
        queryClient.setQueryData<ChatConversationSummary[]>(listKey, (list) =>
          list?.map((conversation) =>
            conversation.id === event.conversation_id
              ? (applyReadReceipt(conversation, event.user_id, event.last_read_at) ?? conversation)
              : conversation
          )
        );
      }
      if (event.type === "invitation") {
        void queryClient.invalidateQueries({ queryKey: messagesKeys.invitations(orgId) });
      }
      if (event.type === "membership") {
        void queryClient.invalidateQueries({ queryKey: listKey });
        void queryClient.invalidateQueries({
          queryKey: messagesKeys.conversation(event.conversation_id),
        });
      }
      // Lobby chats stay in the games window: no chat window, sound or badge
      if (event.type === "message" && isGameChat(queryClient, event.conversation_id)) return;
      listeners.current.forEach((listener) => listener(event));
    };

    let active = true;
    let joined = false;
    let inbox: ReturnType<typeof supabase.channel> | null = null;

    void (async () => {
      // Session to Realtime first, or the private join is rejected
      await supabase.realtime.setAuth().catch(() => undefined);
      // supabase-js hands back an existing channel with the same topic; a remount must not
      // attach to the one still being removed
      const stale = supabase
        .getChannels()
        .find((channel) => channel.topic === `realtime:user:${meId}:inbox`);
      if (stale) await supabase.removeChannel(stale);
      if (!active) return;

      inbox = supabase
        .channel(`user:${meId}:inbox`, { config: { private: true } })
        .on("broadcast", { event: "chat" }, ({ payload }) => handle(payload as ChatInboxEvent))
        // Hidden games: a lobby or a game changed; the games window refetches
        .on("broadcast", { event: "game" }, ({ payload }) => {
          // Another player reminds me it is my turn
          if (isGameNudge(payload)) {
            emitGameNudge(payload);
            return;
          }
          const event = payload as GameInboxEvent;
          void queryClient.invalidateQueries({ queryKey: gamesKeys.list(orgId) });
          void queryClient.invalidateQueries({ queryKey: gamesKeys.game(event.game_id) });
        })
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          // Re-joined after a dropped connection: events sent meanwhile were lost
          if (joined) {
            void queryClient.invalidateQueries({ queryKey: messagesKeys.all });
            void queryClient.invalidateQueries({ queryKey: gamesKeys.all });
          }
          joined = true;
        });
    })();

    return () => {
      active = false;
      if (inbox) void supabase.removeChannel(inbox);
    };
  }, [isVisible, meId, orgId, queryClient, supabase]);

  const value = useMemo<ChatContextValue>(
    () => ({ orgId, meId, meName, supabase, setVisible, isVisible, subscribe }),
    [isVisible, meId, meName, orgId, setVisible, subscribe, supabase]
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
