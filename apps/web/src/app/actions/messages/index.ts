"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { extractMentions } from "@repo/rich-text/mention-utils";
import { extractPlainText, normalizeRichText } from "@repo/rich-text/rich-text-utils";
import { UUID_RE } from "@/lib/mentions";
import { isAllowedGifUrl } from "@/lib/messages/gif";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { MESSAGES_USE } from "@/lib/constants/permissions";
import { ChatService, type SendChatMessageInput } from "@/server/services/chat.service";
import { OrgMembersService } from "@/server/services/organization.service";
import { OrgMemberPublicProfileService } from "@/server/services/org-member-public-profile.service";
import { CHAT_AVATAR_BUCKET } from "@/server/storage/chat-avatar-signed-url";
import { createServiceClient } from "@/utils/supabase/service";
import {
  CHAT_GROUP_AVATAR_MAX_BYTES,
  CHAT_GROUP_NAME_MAX_LENGTH,
  CHAT_MESSAGE_MAX_LENGTH,
  type ChatConversationDetail,
  type ChatConversationSummary,
  type ChatErrorCode,
  type ChatInvitation,
  type ChatPendingInvite,
  type ChatMessage,
  type ChatReplyPreview,
  type ChatMessageCursor,
  type ChatMessagesPage,
} from "@/lib/messages/types";

type ActionResult<T> = { success: true; data: T } | { success: false; error: ChatErrorCode };

/** A colleague the user can start a conversation with */
export interface ChatPerson {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  avatarUrl: string | null;
}

const uuid = z.string().uuid();
const isoDate = z.string().datetime({ offset: true });

const listConversationsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  before: isoDate.nullish(),
});
const listMessagesSchema = z.object({
  conversationId: uuid,
  before: z.object({ createdAt: isoDate, id: uuid }).nullish(),
});
const sendSchema = z.object({
  conversationId: uuid,
  bodyPlain: z.string().max(CHAT_MESSAGE_MAX_LENGTH),
  bodyRich: z.unknown().nullish(),
  clientId: uuid.nullish(),
  attachmentIds: z.array(uuid).max(10).optional(),
  media: z
    .object({
      kind: z.enum(["gif", "sticker", "meme"]),
      provider: z.enum(["klipy", "giphy", "tenor"]),
      id: z.string().min(1).max(200),
      url: z.string().refine(isAllowedGifUrl),
      preview_url: z.string().refine(isAllowedGifUrl).nullish(),
      mp4_url: z.string().refine(isAllowedGifUrl).nullish(),
      width: z.number().int().min(1).max(4096),
      height: z.number().int().min(1).max(4096),
      title: z.string().max(200).nullish(),
    })
    .nullish(),
  /** The answered message (same conversation; checked by chat_send) */
  replyToId: uuid.nullish(),
});
/** A rich body is a small document; anything bigger is not a chat message */
const RICH_BODY_MAX_BYTES = 64_000;
const MENTIONS_MAX = 50;
const editSchema = z.object({
  messageId: uuid,
  bodyPlain: z.string().max(CHAT_MESSAGE_MAX_LENGTH),
  bodyRich: z.unknown().nullish(),
});
const markReadSchema = z.object({ conversationId: uuid, until: isoDate.nullish() });
const openDirectSchema = z.object({ userId: uuid });
const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(CHAT_GROUP_NAME_MAX_LENGTH),
  userIds: z.array(uuid).min(1).max(99),
});
const membersSchema = z.object({ conversationId: uuid, userIds: z.array(uuid).min(1).max(99) });
const memberSchema = z.object({ conversationId: uuid, userId: uuid });
const renameSchema = z.object({
  conversationId: uuid,
  name: z.string().trim().min(1).max(CHAT_GROUP_NAME_MAX_LENGTH),
});
const muteSchema = z.object({ conversationId: uuid, until: isoDate.nullable() });

/** Session, organization and the `messages.use` permission */
async function getChatContext() {
  const supabase = await createClient();
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  const userId = context?.user.user?.id;
  if (!context || !orgId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, MESSAGES_USE)) return null;
  return { supabase, orgId, userId };
}

async function run<I, T>(
  schema: z.ZodType<I>,
  rawInput: unknown,
  scope: string,
  fn: (
    ctx: NonNullable<Awaited<ReturnType<typeof getChatContext>>>,
    input: I
  ) => Promise<{ success: true; data: T } | { success: false; error: string }>
): Promise<ActionResult<T>> {
  try {
    const parsed = schema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "invalid" };
    const ctx = await getChatContext();
    if (!ctx) return { success: false, error: "forbidden" };
    const result = await fn(ctx, parsed.data);
    if (result.success) return result;
    return { success: false, error: (result as { error: string }).error as ChatErrorCode };
  } catch (error) {
    console.error(`[messages.${scope}]`, error);
    return { success: false, error: "failed" };
  }
}

export async function listConversationsAction(
  rawInput: unknown = {}
): Promise<ActionResult<ChatConversationSummary[]>> {
  return run(listConversationsSchema, rawInput, "listConversations", (ctx, input) =>
    ChatService.listConversations(ctx.supabase, ctx.orgId, input)
  );
}

export async function getConversationAction(
  rawInput: unknown
): Promise<ActionResult<ChatConversationDetail>> {
  return run(z.object({ conversationId: uuid }), rawInput, "getConversation", (ctx, input) =>
    ChatService.getConversation(ctx.supabase, input.conversationId)
  );
}

export async function listMessagesAction(
  rawInput: unknown
): Promise<ActionResult<ChatMessagesPage>> {
  return run(listMessagesSchema, rawInput, "listMessages", (ctx, input) =>
    ChatService.listMessages(ctx.supabase, input.conversationId, {
      // apps/web runs without strictNullChecks: zod's inferred fields are all optional
      before: (input.before ?? null) as ChatMessageCursor | null,
    })
  );
}

/** The answered message of a quote, when it is older than the loaded pages */
export async function getReplyPreviewAction(
  rawInput: unknown
): Promise<ActionResult<ChatReplyPreview | null>> {
  return run(z.object({ messageId: uuid }), rawInput, "getReplyPreview", (ctx, input) =>
    ChatService.getReplyPreview(ctx.supabase, input.messageId)
  );
}

/**
 * Body of a message as stored. With a document, the document is the source of
 * truth: the plain text (previews, search) and the list of mentions (who gets
 * notified) are read from it here, never taken from the client.
 */
function messageBody(input: { bodyPlain: string; bodyRich?: unknown | null }):
  | {
      ok: true;
      bodyPlain: string;
      bodyRich: unknown | null;
      mentions: { type: string; id: string }[];
    }
  | { ok: false; error: ChatErrorCode } {
  if (input.bodyRich == null) {
    return { ok: true, bodyPlain: input.bodyPlain, bodyRich: null, mentions: [] };
  }
  const bodyRich = normalizeRichText(input.bodyRich);
  if (!bodyRich || JSON.stringify(bodyRich).length > RICH_BODY_MAX_BYTES) {
    return { ok: false, error: "invalid" };
  }
  const bodyPlain = extractPlainText(bodyRich);
  if (bodyPlain.length > CHAT_MESSAGE_MAX_LENGTH) return { ok: false, error: "tooLong" };
  const mentions = extractMentions(bodyRich)
    .filter((mention) => UUID_RE.test(mention.id) && mention.type.length <= 40)
    .slice(0, MENTIONS_MAX)
    .map((mention) => ({ type: mention.type, id: mention.id }));
  return { ok: true, bodyPlain, bodyRich, mentions };
}

export async function sendMessageAction(rawInput: unknown): Promise<ActionResult<ChatMessage>> {
  return run(sendSchema, rawInput, "send", async (ctx, rawSend) => {
    const input = rawSend as SendChatMessageInput;
    const body = messageBody(input);
    if (body.ok === false) return { success: false, error: body.error };
    const { bodyPlain, bodyRich, mentions } = body;
    return ChatService.send(ctx.supabase, { ...input, bodyPlain, bodyRich, mentions });
  });
}

/** Edits an own message (the database allows it for 15 minutes after sending) */
export async function editMessageAction(rawInput: unknown): Promise<ActionResult<ChatMessage>> {
  return run(editSchema, rawInput, "edit", async (ctx, rawEdit) => {
    const input = rawEdit as { messageId: string; bodyPlain: string; bodyRich?: unknown | null };
    const body = messageBody(input);
    if (body.ok === false) return { success: false, error: body.error };
    const { bodyPlain, bodyRich, mentions } = body;
    return ChatService.editMessage(ctx.supabase, {
      messageId: input.messageId,
      bodyPlain,
      bodyRich,
      mentions,
    });
  });
}

/** Deletes an own message; a "message deleted" placeholder stays in the thread */
export async function deleteMessageAction(rawInput: unknown): Promise<ActionResult<ChatMessage>> {
  return run(z.object({ messageId: uuid }), rawInput, "delete", (ctx, input) =>
    ChatService.deleteMessage(ctx.supabase, (input as { messageId: string }).messageId)
  );
}

export async function markConversationReadAction(rawInput: unknown): Promise<ActionResult<string>> {
  return run(markReadSchema, rawInput, "markRead", (ctx, input) =>
    ChatService.markRead(ctx.supabase, input.conversationId, input.until)
  );
}

export async function openDirectConversationAction(
  rawInput: unknown
): Promise<ActionResult<string>> {
  return run(openDirectSchema, rawInput, "openDirect", (ctx, input) =>
    ChatService.openDirect(ctx.supabase, ctx.orgId, input.userId)
  );
}

export async function createGroupConversationAction(
  rawInput: unknown
): Promise<ActionResult<string>> {
  return run(createGroupSchema, rawInput, "createGroup", (ctx, input) =>
    ChatService.createGroup(ctx.supabase, ctx.orgId, input.name, input.userIds)
  );
}

/** Groups the user was invited to (pending) */
export async function listChatInvitationsAction(): Promise<ActionResult<ChatInvitation[]>> {
  return run(z.object({}).optional(), undefined, "listInvitations", (ctx) =>
    ChatService.listInvitations(ctx.supabase, ctx.orgId)
  );
}

/** Joins or declines a group invitation */
export async function respondToChatInvitationAction(
  rawInput: unknown
): Promise<ActionResult<null>> {
  return run(
    z.object({ conversationId: uuid, accept: z.boolean() }),
    rawInput,
    "respondToInvitation",
    (ctx, input) => {
      const { conversationId, accept } = input as { conversationId: string; accept: boolean };
      return ChatService.respondToInvitation(ctx.supabase, conversationId, accept);
    }
  );
}

/** Takes back a group invitation that has not been answered (inviter or owner) */
export async function withdrawChatInvitationAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(memberSchema, rawInput, "withdrawInvitation", (ctx, input) =>
    ChatService.withdrawInvitation(ctx.supabase, input.conversationId, input.userId)
  );
}

/** People invited to a conversation who have not answered yet */
export async function listPendingChatInvitesAction(
  rawInput: unknown
): Promise<ActionResult<ChatPendingInvite[]>> {
  return run(z.object({ conversationId: uuid }), rawInput, "listPendingInvites", (ctx, input) =>
    ChatService.listPendingInvites(
      ctx.supabase,
      ctx.orgId,
      (input as { conversationId: string }).conversationId
    )
  );
}

/** Invites people to a group; each of them decides whether to join */
export async function addConversationMembersAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(membersSchema, rawInput, "addMembers", (ctx, input) =>
    ChatService.addMembers(ctx.supabase, input.conversationId, input.userIds)
  );
}

export async function removeConversationMemberAction(
  rawInput: unknown
): Promise<ActionResult<null>> {
  return run(memberSchema, rawInput, "removeMember", (ctx, input) =>
    ChatService.removeMember(ctx.supabase, input.conversationId, input.userId)
  );
}

export async function leaveConversationAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(z.object({ conversationId: uuid }), rawInput, "leave", (ctx, input) =>
    ChatService.removeMember(ctx.supabase, input.conversationId, ctx.userId)
  );
}

export async function renameConversationAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(renameSchema, rawInput, "rename", (ctx, input) =>
    ChatService.rename(ctx.supabase, input.conversationId, input.name)
  );
}

type NullResult = { success: true; data: null } | { success: false; error: string };

const AVATAR_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Deletes a replaced group photo; failure only leaves an orphaned file */
async function removeGroupAvatarFile(conversationId: string, path: string | null) {
  if (!path || !path.startsWith(`${conversationId}/`)) return;
  try {
    const { error } = await createServiceClient().storage.from(CHAT_AVATAR_BUCKET).remove([path]);
    if (error) console.error("[messages.groupAvatar] cleanup failed", error);
  } catch (error) {
    console.error("[messages.groupAvatar] cleanup failed", error);
  }
}

/**
 * Sets the group photo (owner or creator of the group). The file goes to the
 * private "chat-avatars" bucket with the user's own session, so the storage
 * policy checks the right too; the database function checks it again, stores
 * the path and posts "changed the group photo". FormData: conversationId, file.
 */
export async function setGroupAvatarAction(formData: FormData): Promise<ActionResult<null>> {
  const file = formData.get("file");
  const input = { conversationId: formData.get("conversationId") };
  return run(
    z.object({ conversationId: uuid }),
    input,
    "setGroupAvatar",
    async (ctx, parsed): Promise<NullResult> => {
      if (!(file instanceof File) || file.size === 0) return { success: false, error: "invalid" };
      const ext = AVATAR_TYPES[file.type];
      if (!ext) return { success: false, error: "invalid" };
      if (file.size > CHAT_GROUP_AVATAR_MAX_BYTES) return { success: false, error: "tooLong" };

      const path = `${parsed.conversationId}/${randomUUID()}.${ext}`;
      const { error: uploadError } = await ctx.supabase.storage
        .from(CHAT_AVATAR_BUCKET)
        .upload(path, await file.arrayBuffer(), {
          contentType: file.type,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) {
        // The storage policy refused (not the owner) or the bucket is missing
        console.error("[messages.setGroupAvatar] upload failed", uploadError);
        return { success: false, error: "forbidden" };
      }

      const result = await ChatService.setAvatar(ctx.supabase, parsed.conversationId, path);
      if (!result.success) {
        await removeGroupAvatarFile(parsed.conversationId, path);
        return { success: false, error: (result as { error: string }).error };
      }
      await removeGroupAvatarFile(parsed.conversationId, result.data);
      return { success: true, data: null };
    }
  );
}

/** Removes the group photo (owner or creator); the group shows its initials again */
export async function removeGroupAvatarAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(
    z.object({ conversationId: uuid }),
    rawInput,
    "removeGroupAvatar",
    async (ctx, input): Promise<NullResult> => {
      const result = await ChatService.setAvatar(ctx.supabase, input.conversationId, null);
      if (!result.success) return { success: false, error: (result as { error: string }).error };
      await removeGroupAvatarFile(input.conversationId, result.data);
      return { success: true, data: null };
    }
  );
}

export async function muteConversationAction(rawInput: unknown): Promise<ActionResult<null>> {
  return run(muteSchema, rawInput, "mute", (ctx, input) =>
    ChatService.setMuted(ctx.supabase, input.conversationId, input.until)
  );
}

/** Colleagues of the active organization (the caller excluded), for new conversations */
export async function listChatPeopleAction(): Promise<ActionResult<ChatPerson[]>> {
  return run(z.object({}).optional(), undefined, "listPeople", async (ctx) => {
    const [result, reachable] = await Promise.all([
      OrgMembersService.listMembers(ctx.supabase, ctx.orgId),
      ChatService.listPeopleIds(ctx.supabase, ctx.orgId),
    ]);
    if (!result.success) {
      console.error("[messages.listPeople]", (result as { error: string }).error);
      return { success: false, error: "failed" };
    }
    if (!reachable.success)
      return { success: false, error: (reachable as { error: string }).error };
    // Only colleagues who can open the messenger (ERP + messages.use)
    const canMessage = reachable.data;
    const active = result.data.filter(
      (member) =>
        member.user_id !== ctx.userId &&
        member.status === "active" &&
        (!canMessage || canMessage.has(member.user_id))
    );
    // Uploaded avatars are private storage objects: sign them (one call for the list)
    const avatars = await OrgMemberPublicProfileService.avatarUrls(
      ctx.supabase,
      ctx.orgId,
      active.map((member) => member.user_id)
    );
    const people = active.map((member) => ({
      userId: member.user_id,
      firstName: member.user_first_name,
      lastName: member.user_last_name,
      email: member.user_email,
      avatarUrl: avatars.get(member.user_id) ?? member.user_avatar_url,
    }));
    return { success: true, data: people };
  });
}
