import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CRM_CONTACTS_READ,
  CRM_CONTACTS_UPDATE,
  CRM_PARTIES_READ,
  CRM_PARTIES_UPDATE,
  HELPDESK_TICKETS_MANAGE,
  HELPDESK_TICKETS_READ,
  MESSAGES_USE,
} from "@/lib/constants/permissions";
import {
  WORKSHOP_REPAIR_ORDERS_MANAGE_ALL,
  WORKSHOP_REPAIR_ORDERS_READ,
} from "@/lib/constants/permissions";
import {
  PLANNING_BOARDS_READ,
  PLANNING_BOARDS_UPDATE,
  PLANNING_NOTES_MANAGE,
  PLANNING_NOTES_READ,
  PLANNING_TASKS_READ,
  PLANNING_TASKS_UPDATE,
} from "@/lib/constants/permissions";

/** A CRM record's comments: the record must be live and in the organization. */
function crmTarget(
  type: string,
  table: "crm_parties" | "crm_contacts",
  read: string,
  moderate: string
): CommentTargetDescriptor {
  return {
    type,
    requiredReadPermission: read,
    requiredCommentPermission: read,
    requiredAttachmentPermission: read,
    requiredModeratePermission: moderate,
    async validate({ supabase, targetId, orgId }) {
      // RLS: a contact the person may not see is not found.
      const { data, error } = await supabase
        .from(table)
        .select("id, organization_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();
      if (error || !data) return { valid: false, organizationId: null, error: "NOT_FOUND" };
      const row = data as { organization_id: string; deleted_at: string | null };
      if (row.deleted_at !== null)
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      if (row.organization_id !== orgId)
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      return { valid: true, organizationId: orgId };
    },
  };
}

export interface CommentTargetValidationResult {
  valid: boolean;
  organizationId: string | null;
  error?: "NOT_FOUND" | "WRONG_ORG" | "SOFT_DELETED" | "UNSUPPORTED_TYPE";
}

export interface CommentTargetDescriptor {
  type: string;
  requiredReadPermission: string;
  requiredCommentPermission: string;
  requiredModeratePermission?: string;
  requiredAttachmentPermission?: string;

  validate(params: {
    supabase: SupabaseClient;
    targetId: string;
    orgId: string;
  }): Promise<CommentTargetValidationResult>;

  afterCommentCreated?(params: {
    supabase: SupabaseClient;
    orgId: string;
    targetId: string;
    actorId: string;
    visibility: "default" | "internal";
  }): Promise<void>;

  afterAttachmentCreated?(params: {
    supabase: SupabaseClient;
    orgId: string;
    targetId: string;
    actorId: string;
    attachmentId: string;
    fileName: string;
  }): Promise<void>;
}

export const COMMENT_TARGET_REGISTRY: Readonly<Record<string, CommentTargetDescriptor>> = {
  // Database access: can_access_comment_target branches "crm.party" / "crm.contact"
  // (migration 20261228090000).
  "crm.party": crmTarget("crm.party", "crm_parties", CRM_PARTIES_READ, CRM_PARTIES_UPDATE),
  "crm.contact": crmTarget("crm.contact", "crm_contacts", CRM_CONTACTS_READ, CRM_CONTACTS_UPDATE),
  // Database access: can_access_comment_target branch "planning.note" (whoever
  // sees the note comments; its author or planning.notes.manage moderates).
  "planning.note": {
    type: "planning.note",
    requiredReadPermission: PLANNING_NOTES_READ,
    requiredCommentPermission: PLANNING_NOTES_READ,
    requiredAttachmentPermission: PLANNING_NOTES_READ,
    requiredModeratePermission: PLANNING_NOTES_MANAGE,
    async validate({ supabase, targetId, orgId }) {
      // RLS: a note the person may not see is not found.
      const { data, error } = await supabase
        .from("planning_notes")
        .select("id, organization_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();
      if (error || !data) return { valid: false, organizationId: null, error: "NOT_FOUND" };
      const row = data as { organization_id: string; deleted_at: string | null };
      if (row.deleted_at !== null)
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      if (row.organization_id !== orgId)
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      return { valid: true, organizationId: orgId };
    },
  },
  "helpdesk.ticket": {
    type: "helpdesk.ticket",
    requiredReadPermission: HELPDESK_TICKETS_READ,
    requiredCommentPermission: HELPDESK_TICKETS_READ,
    requiredAttachmentPermission: HELPDESK_TICKETS_READ,
    requiredModeratePermission: HELPDESK_TICKETS_MANAGE,

    async validate({ supabase, targetId, orgId }) {
      const { data, error } = await supabase
        .from("helpdesk_tickets")
        .select("id, org_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();

      if (error || !data) {
        return { valid: false, organizationId: null, error: "NOT_FOUND" };
      }
      if ((data as { deleted_at: string | null }).deleted_at !== null) {
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      }
      if ((data as { org_id: string }).org_id !== orgId) {
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      }

      return { valid: true, organizationId: orgId };
    },

    async afterCommentCreated({ supabase, orgId, targetId, actorId, visibility }) {
      // A private note leaves no trace in the ticket's history (others see the history)
      if (visibility === "internal") return;
      await supabase.from("helpdesk_ticket_activity").insert({
        ticket_id: targetId,
        org_id: orgId,
        actor_id: actorId,
        event_type: "comment_added",
        payload: { is_internal: false },
      });
    },

    async afterAttachmentCreated({ supabase, orgId, targetId, actorId, attachmentId, fileName }) {
      await supabase.from("helpdesk_ticket_activity").insert({
        ticket_id: targetId,
        org_id: orgId,
        actor_id: actorId,
        event_type: "attachment_added",
        payload: { attachment_id: attachmentId, file_name: fileName },
      });
    },
  },
  // Zone 3 / Phase 12: photos of signed delivery documents etc. on a RepairOrder.
  // Database access: can_access_comment_target branch "workshop.repair_order".
  "workshop.repair_order": {
    type: "workshop.repair_order",
    requiredReadPermission: WORKSHOP_REPAIR_ORDERS_READ,
    requiredCommentPermission: WORKSHOP_REPAIR_ORDERS_READ,
    requiredAttachmentPermission: WORKSHOP_REPAIR_ORDERS_READ,
    requiredModeratePermission: WORKSHOP_REPAIR_ORDERS_MANAGE_ALL,

    async validate({ supabase, targetId, orgId }) {
      const { data, error } = await supabase
        .from("repair_orders")
        .select("id, organization_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();

      if (error || !data) {
        return { valid: false, organizationId: null, error: "NOT_FOUND" };
      }
      if ((data as { deleted_at: string | null }).deleted_at !== null) {
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      }
      if ((data as { organization_id: string }).organization_id !== orgId) {
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      }

      return { valid: true, organizationId: orgId };
    },
  },
  // Messages: attachments of a conversation (no comments). Members only (RLS).
  "chat.conversation": {
    type: "chat.conversation",
    requiredReadPermission: MESSAGES_USE,
    requiredCommentPermission: MESSAGES_USE,
    requiredAttachmentPermission: MESSAGES_USE,

    async validate({ supabase, targetId, orgId }) {
      const { data, error } = await supabase
        .from("chat_conversations")
        .select("id, organization_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();

      if (error || !data) {
        return { valid: false, organizationId: null, error: "NOT_FOUND" };
      }
      if ((data as { deleted_at: string | null }).deleted_at !== null) {
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      }
      if ((data as { organization_id: string }).organization_id !== orgId) {
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      }

      return { valid: true, organizationId: orgId };
    },
  },
  "planning.task": {
    type: "planning.task",
    requiredReadPermission: PLANNING_TASKS_READ,
    requiredCommentPermission: PLANNING_TASKS_READ,
    requiredAttachmentPermission: PLANNING_TASKS_READ,
    requiredModeratePermission: PLANNING_TASKS_UPDATE,

    async validate({ supabase, targetId, orgId }) {
      const { data, error } = await supabase
        .from("planning_tasks")
        .select("id, organization_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();

      if (error || !data) {
        return { valid: false, organizationId: null, error: "NOT_FOUND" };
      }
      if ((data as { deleted_at: string | null }).deleted_at !== null) {
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      }
      if ((data as { organization_id: string }).organization_id !== orgId) {
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      }

      return { valid: true, organizationId: orgId };
    },

    async afterCommentCreated({ supabase, orgId, targetId, actorId, visibility }) {
      await supabase.from("planning_task_activity").insert({
        organization_id: orgId,
        task_id: targetId,
        actor_id: actorId,
        activity_type: "comment_added",
        message: "Comment added",
        metadata: { visibility },
      });
    },

    async afterAttachmentCreated({ supabase, orgId, targetId, actorId, attachmentId, fileName }) {
      await supabase.from("planning_task_activity").insert({
        organization_id: orgId,
        task_id: targetId,
        actor_id: actorId,
        activity_type: "attachment_added",
        message: "Attachment added",
        metadata: { attachment_id: attachmentId, file_name: fileName },
      });
    },
  },
  "planning.kanban_card": {
    type: "planning.kanban_card",
    requiredReadPermission: PLANNING_BOARDS_READ,
    requiredCommentPermission: PLANNING_BOARDS_READ,
    requiredAttachmentPermission: PLANNING_BOARDS_READ,
    requiredModeratePermission: PLANNING_BOARDS_UPDATE,

    async validate({ supabase, targetId, orgId }) {
      const { data, error } = await supabase
        .from("planning_kanban_cards")
        .select("id, organization_id, board_id, deleted_at")
        .eq("id", targetId)
        .maybeSingle();

      if (error || !data) {
        return { valid: false, organizationId: null, error: "NOT_FOUND" };
      }
      if ((data as { deleted_at: string | null }).deleted_at !== null) {
        return { valid: false, organizationId: null, error: "SOFT_DELETED" };
      }
      if ((data as { organization_id: string }).organization_id !== orgId) {
        return { valid: false, organizationId: null, error: "WRONG_ORG" };
      }

      return { valid: true, organizationId: orgId };
    },

    async afterCommentCreated({ supabase, orgId, targetId, actorId, visibility }) {
      const { data } = await supabase
        .from("planning_kanban_cards")
        .select("board_id")
        .eq("organization_id", orgId)
        .eq("id", targetId)
        .maybeSingle();

      const boardId = (data as { board_id?: string } | null)?.board_id;
      if (!boardId) return;

      await supabase.from("planning_kanban_card_activity").insert({
        organization_id: orgId,
        board_id: boardId,
        card_id: targetId,
        actor_id: actorId,
        activity_type: "comment_added",
        message: "Comment added",
        metadata: { visibility },
      });
    },

    async afterAttachmentCreated({ supabase, orgId, targetId, actorId, attachmentId, fileName }) {
      const { data } = await supabase
        .from("planning_kanban_cards")
        .select("board_id")
        .eq("organization_id", orgId)
        .eq("id", targetId)
        .maybeSingle();

      const boardId = (data as { board_id?: string } | null)?.board_id;
      if (!boardId) return;

      await supabase.from("planning_kanban_card_activity").insert({
        organization_id: orgId,
        board_id: boardId,
        card_id: targetId,
        actor_id: actorId,
        activity_type: "attachment_added",
        message: "Attachment added",
        metadata: { attachment_id: attachmentId, file_name: fileName },
      });
    },
  },
} as const;

export function getCommentTargetDescriptor(targetType: string): CommentTargetDescriptor | null {
  return COMMENT_TARGET_REGISTRY[targetType] ?? null;
}

export function isSupportedCommentTargetType(targetType: string): boolean {
  return Object.prototype.hasOwnProperty.call(COMMENT_TARGET_REGISTRY, targetType);
}

export const SUPPORTED_COMMENT_TARGET_TYPES = Object.keys(COMMENT_TARGET_REGISTRY);
