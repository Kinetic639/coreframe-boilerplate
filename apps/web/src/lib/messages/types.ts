/**
 * Messages (chat between employees) — shapes shared by the server service,
 * the actions and the client. Rows come from the chat RPCs / RLS reads of
 * migration 20261009193050_chat_foundation.sql.
 */

export type ChatConversationKind = "direct" | "group";
export type ChatMemberRole = "owner" | "member";

export interface ChatMemberProfile {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  avatar_url: string | null;
  role: ChatMemberRole;
  last_read_at: string;
  joined_at?: string;
  left_at?: string | null;
  muted_until?: string | null;
}

export type ChatSystemAction =
  | "created"
  | "added"
  | "removed"
  | "left"
  | "renamed"
  | "invited"
  | "joined"
  | "declined"
  | "withdrawn"
  /** The group photo was set or (removed: true) taken off */
  | "avatar"
  /** A duel ended (hidden games): its result */
  | "duel";

export interface ChatSystemEvent {
  action: ChatSystemAction;
  /** Group name (created, renamed) or the person's name (joined, declined) */
  name?: string;
  user_ids?: string[];
  /** Names of the invited people, in the order of user_ids (they are not members yet) */
  names?: string[];
  /** "avatar": the photo was removed */
  removed?: boolean;
  /**
   * "duel": what happened (the author challenged, declined, withdrew or won;
   * user_ids: the other player) and the game
   */
  stage?: "challenged" | "declined" | "withdrawn" | "expired" | "won";
  game_id?: string;
  game_key?: string;
}

/** An invitation to a group waiting for the user's answer */
export interface ChatInvitation {
  conversation_id: string;
  name: string | null;
  created_at: string;
  member_count: number;
  invited_by: {
    user_id: string;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    avatar_url: string | null;
  } | null;
}

/** A person invited to a conversation who has not answered yet */
export interface ChatPendingInvite {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
  /** Who invited: that person (and the group's owner) can withdraw the invitation */
  invited_by: string | null;
}

/** "card": a static card from a feature (a game invitation), shown by the card registry */
export type ChatMessageKind = "text" | "system" | "card";

/**
 * What a card message points at (chat_messages.card_ref). The card is static:
 * it only opens the feature, the feature shows the current state.
 */
export interface ChatCardRef {
  type: string;
  id: string;
  [key: string]: unknown;
}

export interface ChatLastMessage {
  id: string;
  author_id: string | null;
  kind: ChatMessageKind;
  body_plain: string;
  system_event: ChatSystemEvent | null;
  attachment_count: number;
  created_at: string;
  deleted: boolean;
}

/** One row of the conversation list (bar, page) */
export interface ChatConversationSummary {
  id: string;
  kind: ChatConversationKind;
  name: string | null;
  created_at: string;
  /** Time of the last message, or of creation */
  activity_at: string;
  unread_count: number;
  muted: boolean;
  member_count: number;
  /** Signed URL of the group photo (groups only) */
  avatar_url?: string | null;
  /** First members (up to 6), the caller included */
  members: ChatMemberProfile[];
  last_message: ChatLastMessage | null;
}

/** One conversation with every member, former ones included (author names) */
export interface ChatConversationDetail {
  id: string;
  organization_id: string;
  kind: ChatConversationKind;
  name: string | null;
  created_by: string | null;
  created_at: string;
  /** Signed URL of the group photo (groups only) */
  avatar_url?: string | null;
  members: ChatMemberProfile[];
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  author_id: string | null;
  kind: ChatMessageKind;
  body_plain: string;
  body_rich: unknown | null;
  mentions: unknown[];
  attachment_ids: string[];
  system_event: ChatSystemEvent | null;
  client_id: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  /** Emoji → ids of the people who reacted with it (missing before the reactions migration) */
  reactions?: ChatReactions | null;
  /** A GIF sent as the message (no text) */
  media?: ChatMedia | null;
  /** The message this one answers (missing before the replies migration) */
  reply_to_id?: string | null;
  /** Kind "card" only: what the card opens (missing before the games migration) */
  card_ref?: ChatCardRef | null;
  /**
   * The answered message as loaded with the page: the quote still shows when
   * the original is older than the loaded pages (null when it was removed)
   */
  reply_to?: ChatReplyPreview | null;
}

/** What a quote shows of the answered message */
export interface ChatReplyPreview {
  id: string;
  author_id: string | null;
  kind: ChatMessageKind;
  body_plain: string;
  deleted_at: string | null;
  media?: ChatMedia | null;
  attachment_ids: string[];
}

/** Emoji → user ids, in the order people reacted */
export type ChatReactions = Record<string, string[]>;

/** What a picked KLIPY item is: an animated GIF, a transparent sticker or a still meme */
export type ChatMediaKind = "gif" | "sticker" | "meme";

/** A GIF, sticker or meme picked from KLIPY; the file stays on KLIPY's CDN */
export interface ChatMedia {
  kind: ChatMediaKind;
  provider: "klipy" | "giphy" | "tenor";
  id: string;
  url: string;
  preview_url?: string | null;
  /** Looping video of the same GIF, shown instead of it when present */
  mp4_url?: string | null;
  width: number;
  height: number;
  title?: string | null;
}

/** Keyset cursor for older messages */
export interface ChatMessageCursor {
  createdAt: string;
  id: string;
}

export interface ChatMessagesPage {
  /** Oldest first */
  messages: ChatMessage[];
  /** Cursor for the next (older) page, null at the start of the conversation */
  nextCursor: ChatMessageCursor | null;
}

/** Events on the private "user:<uid>:inbox" channel (sent by database triggers) */
export type ChatInboxEvent =
  | { type: "message"; conversation_id: string; message: ChatMessage }
  /** An existing message was edited or deleted (never counts as unread) */
  | { type: "message_updated"; conversation_id: string; message: ChatMessage }
  /** A message left the conversation without a trace (a finished game's invitation card) */
  | { type: "message_removed"; conversation_id: string; message_id: string }
  | { type: "read"; conversation_id: string; user_id: string; last_read_at: string }
  | { type: "membership"; conversation_id: string; active: boolean }
  /** The user was invited to a group */
  | { type: "invitation"; conversation_id: string };

/** Error codes the chat actions return (mapped from Postgres errors) */
export type ChatErrorCode = "forbidden" | "invalid" | "tooLong" | "notFound" | "failed";

export const CHAT_MESSAGE_MAX_LENGTH = 8000;
export const CHAT_GROUP_NAME_MAX_LENGTH = 80;
/** Largest group photo accepted (the bucket's limit; the crop dialog sends ~100 KB) */
export const CHAT_GROUP_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const CHAT_MESSAGES_PAGE_SIZE = 40;
/** The author may edit a message this long after sending (enforced by chat_edit_message) */
export const CHAT_EDIT_WINDOW_MS = 15 * 60_000;
/** Quick reactions offered on hover, like Messenger and Slack */
export const CHAT_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
/** Different emoji allowed on one message (enforced by chat_react) */
export const CHAT_REACTIONS_MAX = 40;
