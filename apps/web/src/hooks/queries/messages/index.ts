"use client";

import { useCallback } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  deleteMessageAction,
  editMessageAction,
  markConversationReadAction,
  sendMessageAction,
  type ChatPerson,
} from "@/app/actions/messages";
import {
  applyMessageUpdateToList,
  applyReaction,
  clearUnread,
  setMessageReactions,
  replaceMessage,
  flattenMessages,
  upsertMessage,
  type MessagesInfiniteData,
  type PendingChatMessage,
} from "@/lib/messages/cache";
import { createReadBatcher } from "@/lib/messages/read-batcher";
import {
  autocompleteUrl,
  categoriesUrl,
  gifSearchUrl,
  hideRecentUrl,
  itemsUrl,
  parseCategories,
  parseGifResponse,
  parseTerms,
  recentUrl,
  shareUrl,
  suggestionsUrl,
  type GifResult,
  type GifSearchPage,
  type KlipyAccess,
  type KlipyKind,
} from "@/lib/messages/gif";
import { createClient } from "@/utils/supabase/client";
import type {
  ChatConversationDetail,
  ChatConversationSummary,
  ChatInvitation,
  ChatMedia,
  ChatMessage,
  ChatPendingInvite,
  ChatReplyPreview,
  ChatMessageCursor,
  ChatMessagesPage,
} from "@/lib/messages/types";
import { appRead } from "@/lib/read";

export const messagesKeys = {
  all: ["messages"] as const,
  conversations: (orgId: string) => ["messages", "conversations", orgId] as const,
  conversation: (conversationId: string) => ["messages", "conversation", conversationId] as const,
  thread: (conversationId: string) => ["messages", "thread", conversationId] as const,
  people: (orgId: string) => ["messages", "people", orgId] as const,
  invitations: (orgId: string) => ["messages", "invitations", orgId] as const,
  replyPreview: (messageId: string) => ["messages", "reply-preview", messageId] as const,
  pendingInvites: (conversationId: string) =>
    ["messages", "pending-invites", conversationId] as const,
};

export function useConversations(orgId: string | null | undefined) {
  return useQuery({
    queryKey: messagesKeys.conversations(orgId ?? ""),
    queryFn: async (): Promise<ChatConversationSummary[]> => {
      const result = await appRead("conversations", { limit: 100 });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

export function useConversation(conversationId: string | null | undefined) {
  return useQuery({
    queryKey: messagesKeys.conversation(conversationId ?? ""),
    queryFn: async (): Promise<ChatConversationDetail> => {
      const result = await appRead("conversation", { conversationId });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!conversationId,
    staleTime: 60_000,
  });
}

/** Messages of one conversation, newest page first; `fetchNextPage` loads older ones */
export function useMessages(conversationId: string | null | undefined) {
  const query = useInfiniteQuery({
    queryKey: messagesKeys.thread(conversationId ?? ""),
    queryFn: async ({ pageParam }): Promise<ChatMessagesPage> => {
      const result = await appRead("messages", {
        conversationId,
        before: (pageParam as ChatMessageCursor | null) ?? null,
      });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    initialPageParam: null as ChatMessageCursor | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!conversationId,
    staleTime: 60_000,
  });
  return { ...query, messages: flattenMessages(query.data as MessagesInfiniteData | undefined) };
}

/**
 * What the quote of a reply shows: the original when it is among the loaded
 * messages (live: edits and deletes show at once), else the copy loaded with
 * the reply, else one fetch (a reply that came in realtime to an old message).
 */
export function useReplyPreview(
  replyToId: string | null | undefined,
  loaded: ChatReplyPreview | undefined,
  embedded: ChatReplyPreview | null | undefined
): { preview: ChatReplyPreview | null; missing: boolean } {
  const query = useQuery({
    queryKey: messagesKeys.replyPreview(replyToId ?? ""),
    queryFn: async (): Promise<ChatReplyPreview | null> => {
      const result = await appRead("replyPreview", { messageId: replyToId });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!replyToId && !loaded && !embedded,
    staleTime: 5 * 60_000,
  });
  const preview = loaded ?? embedded ?? query.data ?? null;
  return { preview, missing: !preview && (query.isSuccess || query.isError) };
}

/** Groups the user was invited to and has not answered yet */
export function useChatInvitations(orgId: string | null | undefined) {
  return useQuery({
    queryKey: messagesKeys.invitations(orgId ?? ""),
    queryFn: async (): Promise<ChatInvitation[]> => {
      const result = await appRead("chatInvitations");
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!orgId,
    staleTime: 60_000,
  });
}

/** People invited to a conversation who have not answered yet */
export function usePendingChatInvites(conversationId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: messagesKeys.pendingInvites(conversationId ?? ""),
    queryFn: async (): Promise<ChatPendingInvite[]> => {
      const result = await appRead("pendingChatInvites", { conversationId });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!conversationId && enabled,
    staleTime: 30_000,
  });
}

export function useChatPeople(orgId: string | null | undefined) {
  return useQuery({
    queryKey: messagesKeys.people(orgId ?? ""),
    queryFn: async (): Promise<ChatPerson[]> => {
      const result = await appRead("chatPeople");
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    enabled: !!orgId,
    staleTime: 5 * 60_000,
  });
}

function setThread(queryClient: QueryClient, conversationId: string, message: PendingChatMessage) {
  queryClient.setQueryData<MessagesInfiniteData>(messagesKeys.thread(conversationId), (data) =>
    upsertMessage(data, message)
  );
}

export interface SendMessageVariables {
  conversationId: string;
  bodyPlain: string;
  bodyRich?: unknown | null;
  attachmentIds?: string[];
  /** A GIF sent as the message */
  media?: ChatMedia | null;
  /** The message this one answers */
  replyToId?: string | null;
  /** Generated by the caller; a retry reuses it so the message is stored once */
  clientId: string;
}

/** Sends with an optimistic message; the stored one replaces it (matched by client id) */
export function useSendMessage(meId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: SendMessageVariables) => {
      const result = await sendMessageAction(variables);
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    onMutate: (variables) => {
      if (!meId) return;
      setThread(queryClient, variables.conversationId, {
        id: `pending:${variables.clientId}`,
        conversation_id: variables.conversationId,
        author_id: meId,
        kind: "text",
        body_plain: variables.bodyPlain,
        body_rich: variables.bodyRich ?? null,
        mentions: [],
        attachment_ids: variables.attachmentIds ?? [],
        system_event: null,
        client_id: variables.clientId,
        created_at: new Date().toISOString(),
        edited_at: null,
        deleted_at: null,
        reactions: {},
        media: variables.media ?? null,
        reply_to_id: variables.replyToId ?? null,
        pending: true,
      });
    },
    onSuccess: (message) => setThread(queryClient, message.conversation_id, message),
    onError: (_error, variables) => {
      queryClient.setQueryData<MessagesInfiniteData>(
        messagesKeys.thread(variables.conversationId),
        (data) => {
          const pending = flattenMessages(data).find((m) => m.client_id === variables.clientId);
          return pending ? upsertMessage(data, { ...pending, pending: false, failed: true }) : data;
        }
      );
    },
  });
}

/** Edit and delete of an own message; the stored row replaces the cached one */
export function useMessageChanges(orgId: string | null | undefined) {
  const queryClient = useQueryClient();
  const apply = useCallback(
    (message: ChatMessage) => {
      queryClient.setQueryData<MessagesInfiniteData>(
        messagesKeys.thread(message.conversation_id),
        (data) => replaceMessage(data, message)
      );
      if (orgId) {
        queryClient.setQueryData<ChatConversationSummary[]>(
          messagesKeys.conversations(orgId),
          (list) => applyMessageUpdateToList(list, message)
        );
      }
    },
    [orgId, queryClient]
  );
  const editMessage = useMutation({
    mutationFn: async (variables: { messageId: string; bodyPlain: string; bodyRich?: unknown }) => {
      const result = await editMessageAction(variables);
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    onSuccess: apply,
  });
  const deleteMessage = useMutation({
    mutationFn: async (messageId: string) => {
      const result = await deleteMessageAction({ messageId });
      if (!result.success) throw new Error((result as { error: string }).error);
      return result.data;
    },
    onSuccess: apply,
  });
  return { editMessage, deleteMessage };
}

/**
 * Adds or removes the user's reaction. Straight to the chat_react RPC from the
 * browser (it checks membership itself), so a click costs one small request
 * and no server render; the cache changes at once and every member gets the
 * stored row through the inbox channel ("message_updated").
 */
export function useReactToMessage(meId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: {
      conversationId: string;
      messageId: string;
      emoji: string;
      on: boolean;
    }) => {
      const { data, error } = await createClient().rpc("chat_react", {
        p_message_id: variables.messageId,
        p_emoji: variables.emoji,
        p_on: variables.on,
      });
      if (error) throw new Error(error.code === "22023" ? "invalid" : "failed");
      return data as ChatMessage;
    },
    onMutate: ({ conversationId, messageId, emoji, on }) => {
      if (!meId) return;
      queryClient.setQueryData<MessagesInfiniteData>(messagesKeys.thread(conversationId), (data) =>
        setMessageReactions(data, messageId, (reactions) =>
          applyReaction(reactions, emoji, meId, on)
        )
      );
    },
    onSuccess: (message) => {
      queryClient.setQueryData<MessagesInfiniteData>(
        messagesKeys.thread(message.conversation_id),
        (data) => replaceMessage(data, message)
      );
    },
    onError: (_error, { conversationId, messageId, emoji, on }) => {
      if (!meId) return;
      queryClient.setQueryData<MessagesInfiniteData>(messagesKeys.thread(conversationId), (data) =>
        setMessageReactions(data, messageId, (reactions) =>
          applyReaction(reactions, emoji, meId, !on)
        )
      );
    },
  });
}

/**
 * KLIPY access for the picker (key + anonymous customer id), from our server
 * to signed-in users only. Everything else goes from the browser straight to
 * KLIPY, as its integration requirements ask.
 */
export function useKlipyAccess(enabled: boolean) {
  return useQuery({
    queryKey: ["messages", "gifs", "access"] as const,
    queryFn: async (): Promise<KlipyAccess> => {
      const response = await fetch("/api/chat/gifs");
      const body = (await response.json().catch(() => null)) as
        | (Partial<KlipyAccess> & { error?: string })
        | null;
      if (!response.ok || !body?.key || !body.customerId) throw new Error(body?.error ?? "failed");
      return { key: body.key, customerId: body.customerId };
    },
    enabled,
    staleTime: Infinity,
    retry: (count, error) => error.message !== "not_configured" && count < 1,
  });
}

async function klipyJson(url: string, signal?: AbortSignal, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal });
  if (!response.ok) throw new Error(response.status === 429 ? "rate_limited" : "failed");
  return response.json();
}

/**
 * Recently sent items, kept on this device as KLIPY slugs only (never files
 * or links): shown fresh from KLIPY's Items API when KLIPY's own Recent list
 * for the user is still empty.
 */
const RECENT_MAX = 30;
function recentStoreKey(access: KlipyAccess, kind: KlipyKind) {
  return `ambra.klipy.recent.${access.customerId}.${kind}`;
}
function readLocalRecent(access: KlipyAccess, kind: KlipyKind): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(recentStoreKey(access, kind)) ?? "[]");
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}
function writeLocalRecent(access: KlipyAccess, kind: KlipyKind, slugs: string[]) {
  try {
    localStorage.setItem(recentStoreKey(access, kind), JSON.stringify(slugs.slice(0, RECENT_MAX)));
  } catch {
    // storage full or blocked: Recent simply stays as KLIPY keeps it
  }
}

export type KlipyFeed = "browse" | "recent";

/**
 * KLIPY items for the picker: Trending (no query) or Search, or the user's
 * Recent list; pages load on scroll. Called straight from the browser,
 * results kept in KLIPY's order. Only this session's memory holds a page,
 * briefly; nothing is stored.
 */
export function useGifSearch(
  kind: KlipyKind,
  query: string,
  locale: string,
  feed: KlipyFeed,
  enabled: boolean
) {
  const accessQuery = useKlipyAccess(enabled);
  const access = accessQuery.data;
  const search = useInfiniteQuery({
    queryKey: ["messages", "gifs", feed, kind, locale, feed === "recent" ? "" : query] as const,
    queryFn: async ({ pageParam, signal }): Promise<GifSearchPage> => {
      if (feed === "recent") {
        const page = parseGifResponse(
          await klipyJson(recentUrl(access!, kind, pageParam), signal),
          kind
        );
        if (page.results.length > 0 || pageParam) return page;
        const slugs = readLocalRecent(access!, kind);
        if (slugs.length === 0) return page;
        const items = parseGifResponse(
          await klipyJson(itemsUrl(access!, kind, slugs), signal),
          kind
        );
        return { results: items.results, next: null };
      }
      return parseGifResponse(
        await klipyJson(gifSearchUrl(access!, kind, query, locale, pageParam), signal),
        kind
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next,
    enabled: enabled && !!access,
    staleTime: feed === "recent" ? 0 : 60_000,
    gcTime: 5 * 60_000,
    retry: (count, error) => error.message !== "rate_limited" && count < 1,
  });
  return { search, accessError: accessQuery.error?.message ?? null, access: access ?? null };
}

/** KLIPY's categories for a content type (chips before anything is typed) */
export function useKlipyCategories(access: KlipyAccess | null, kind: KlipyKind, locale: string) {
  return useQuery({
    queryKey: ["messages", "gifs", "categories", kind, locale] as const,
    queryFn: async ({ signal }) =>
      parseCategories(await klipyJson(categoriesUrl(access!, kind, locale), signal)),
    enabled: !!access,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/**
 * Search help from KLIPY: completions while typing ("autocomplete") or related
 * searches for the finished query ("suggestions").
 */
export function useKlipyTerms(
  access: KlipyAccess | null,
  mode: "autocomplete" | "suggestions",
  text: string
) {
  const value = text.trim();
  return useQuery({
    queryKey: ["messages", "gifs", mode, value] as const,
    queryFn: async ({ signal }) =>
      parseTerms(
        await klipyJson(
          mode === "autocomplete"
            ? autocompleteUrl(access!, value)
            : suggestionsUrl(access!, value),
          signal
        )
      ),
    enabled: !!access && value.length >= (mode === "autocomplete" ? 2 : 1),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Tells KLIPY that an item was sent (Share Trigger: analytics, personalisation
 * and the user's Recent list), from the browser, and keeps its slug for the
 * local Recent fallback. Fire and forget: a failure never stops the message.
 */
export function registerGifShare(access: KlipyAccess | null, gif: GifResult, query: string) {
  if (!access) return;
  const slugs = readLocalRecent(access, gif.kind).filter((slug) => slug !== gif.id);
  writeLocalRecent(access, gif.kind, [gif.id, ...slugs]);
  try {
    void fetch(shareUrl(access, gif.kind, gif.id), {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customer_id: access.customerId, q: query.trim().slice(0, 100) }),
    }).catch(() => {});
  } catch {
    // never block sending
  }
}

/** Removes an item from the user's Recent list, at KLIPY and on this device */
export function useHideRecent(access: KlipyAccess | null, kind: KlipyKind, locale: string) {
  const queryClient = useQueryClient();
  return useCallback(
    (slug: string) => {
      if (!access) return;
      writeLocalRecent(
        access,
        kind,
        readLocalRecent(access, kind).filter((item) => item !== slug)
      );
      queryClient.setQueryData<{ pages: GifSearchPage[]; pageParams: unknown[] }>(
        ["messages", "gifs", "recent", kind, locale, ""],
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              results: page.results.filter((gif) => gif.id !== slug),
            })),
          }
      );
      void fetch(hideRecentUrl(access, kind, slug), { method: "DELETE" }).catch(() => {});
    },
    [access, kind, locale, queryClient]
  );
}

const readBatcher = createReadBatcher((conversationId) => {
  void markConversationReadAction({ conversationId });
});
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => readBatcher.flush());
}

/** Marks a conversation read: the local unread count at once, the server in batches */
export function useMarkConversationRead(orgId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useCallback(
    (conversationId: string) => {
      if (!orgId) return;
      queryClient.setQueryData<ChatConversationSummary[]>(
        messagesKeys.conversations(orgId),
        (list) => clearUnread(list, conversationId)
      );
      // The server call is batched: at most one per conversation every 2.5 s
      readBatcher.request(conversationId);
    },
    [orgId, queryClient]
  );
}
