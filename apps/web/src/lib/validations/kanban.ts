import { z } from "zod";

/**
 * Who sees a board, besides its owner and the people added to it:
 * nobody else (private), one branch, or the whole organization.
 */
export const KANBAN_VISIBILITIES = ["private", "branch", "organization"] as const;
export type KanbanVisibility = (typeof KANBAN_VISIBILITIES)[number];

export const KANBAN_MEMBER_ROLES = ["editor", "viewer"] as const;
export type KanbanMemberRole = (typeof KANBAN_MEMBER_ROLES)[number];

const kanbanBoardFields = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  visibility: z.enum(KANBAN_VISIBILITIES).default("private"),
  /** Required for, and only kept with, the branch scope. */
  branch_id: z.string().uuid().nullable().optional(),
  /** Offered as a template when making a new board; left out to keep it as it is. */
  is_template: z.boolean().optional(),
});

const branchScopeHasBranch = (value: { visibility: KanbanVisibility; branch_id?: string | null }) =>
  value.visibility !== "branch" || Boolean(value.branch_id);
const branchScopeMessage = { message: "Choose a branch", path: ["branch_id"] };

export const createKanbanBoardSchema = kanbanBoardFields
  .extend({
    /** People added to the board right away (same as adding them in its settings). */
    members: z
      .array(
        z.object({
          user_id: z.string().uuid(),
          role: z.enum(KANBAN_MEMBER_ROLES),
        })
      )
      .max(100)
      .optional(),
    /** A template board to start from: its labels, lists and cards are copied. */
    template_id: z.string().uuid().optional(),
  })
  .refine(branchScopeHasBranch, branchScopeMessage);

export const updateKanbanBoardSchema = kanbanBoardFields
  .extend({ id: z.string().uuid() })
  .refine(branchScopeHasBranch, branchScopeMessage);

export const addKanbanBoardMemberSchema = z.object({
  board_id: z.string().uuid(),
  user_id: z.string().uuid(),
  role: z.enum(KANBAN_MEMBER_ROLES).default("editor"),
});

export const updateKanbanBoardMemberSchema = z.object({
  board_id: z.string().uuid(),
  user_id: z.string().uuid(),
  role: z.enum(KANBAN_MEMBER_ROLES),
});

export const removeKanbanBoardMemberSchema = z.object({
  board_id: z.string().uuid(),
  user_id: z.string().uuid(),
});

export const KANBAN_TASK_STATUSES = ["open", "in_progress", "completed", "cancelled"] as const;

export const createKanbanColumnSchema = z.object({
  board_id: z.string().uuid(),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  /** A task moved into the column takes this status; null = the column is just a group. */
  status_category: z.enum(KANBAN_TASK_STATUSES).nullable().optional(),
  /** Soft limit of cards in the column (null = none); left out to keep it. */
  wip_limit: z.number().int().min(1).max(999).nullable().optional(),
});

export const updateKanbanColumnSchema = createKanbanColumnSchema.extend({
  id: z.string().uuid(),
});

export const kanbanColumnRefSchema = z.object({
  board_id: z.string().uuid(),
  id: z.string().uuid(),
});

export const createKanbanCardSchema = z.object({
  board_id: z.string().uuid(),
  column_id: z.string().uuid(),
  /** Where in the column; left out for the bottom. */
  position: z.number().int().min(0).optional(),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(4000).nullable().optional(),
  description_rich: z.unknown().nullable().optional(),
  due_at: z.string().datetime().nullable().optional(),
  label: z.string().trim().max(80).nullable().optional(),
  label_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  /** Who does it; a new card goes to its author unless they choose otherwise. */
  assigned_to: z.string().uuid().nullable().optional(),
});

export const updateKanbanCardSchema = createKanbanCardSchema
  .omit({ board_id: true, column_id: true, position: true })
  .extend({
    id: z.string().uuid(),
    /** Empty for a task in the inbox. */
    board_id: z.string().uuid().nullable(),
    /** A new column on the same board; left out to keep the task where it is. */
    column_id: z.string().uuid().nullable().optional(),
    /** A card is a task: its status and assignee can be changed from the board. */
    status: z.enum(KANBAN_TASK_STATUSES).optional(),
    assigned_to: z.string().uuid().nullable().optional(),
  });

/**
 * Moves a task to a board column (board_id + column_id) or to its author's
 * inbox (both null), at a position in the destination list.
 */
export const moveKanbanTaskSchema = z
  .object({
    card_id: z.string().uuid(),
    board_id: z.string().uuid().nullable(),
    column_id: z.string().uuid().nullable(),
    position: z.number().int().min(0),
  })
  .refine((value) => (value.board_id === null) === (value.column_id === null), {
    message: "A column needs its board",
    path: ["column_id"],
  });

export const KANBAN_TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/**
 * Saves some fields of a task (the editor saves each field on its own).
 * Only the fields present are changed.
 */
export const patchKanbanTaskSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  description_rich: z.unknown().nullable().optional(),
  priority: z.enum(KANBAN_TASK_PRIORITIES).optional(),
  due_at: z.string().datetime().nullable().optional(),
  label: z.string().trim().max(80).nullable().optional(),
  label_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  status: z.enum(KANBAN_TASK_STATUSES).optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  /**
   * Start and due together: a start day (YYYY-MM-DD) and the due moment
   * (a plain day is sent as 12:00 UTC with due_has_time false).
   */
  dates: z
    .object({
      start_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable(),
      due_at: z.string().datetime().nullable(),
      due_has_time: z.boolean(),
      timezone: z.string().trim().min(1).max(64),
    })
    .optional(),
  cover_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  cover_attachment_id: z.string().uuid().nullable().optional(),
  /** The task's look: an icon name and a colour (null = default). */
  icon: z
    .string()
    .regex(/^[A-Za-z0-9]{1,48}$/)
    .nullable()
    .optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  /** Offered as a template in its column's "New card from template". */
  is_template: z.boolean().optional(),
  /** The task this one is a sub-task of (null = none). */
  parent_task_id: z.string().uuid().nullable().optional(),
  /** How the task repeats (null = it does not). */
  recurrence: z
    .lazy(() => kanbanRecurrenceSchema)
    .nullable()
    .optional(),
});

/** "Repeat every …"; the database checks the same shape. */
export const kanbanRecurrenceSchema = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
    interval: z.number().int().min(1).max(365).optional(),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
    monthday: z.number().int().min(1).max(31).optional(),
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    /** Days the series leaves out (an occurrence moved on its own). */
    skip: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .max(100)
      .optional(),
  })
  .strict();

/** What a card copy takes along (comments, attachments and history never). */
export const KANBAN_COPY_PARTS = [
  "description",
  "labels",
  "checklists",
  "assignee",
  "dates",
  "cover",
  "priority",
  "fields",
] as const;
export type KanbanCopyPart = (typeof KANBAN_COPY_PARTS)[number];

export const copyKanbanCardSchema = z.object({
  card_id: z.string().uuid(),
  column_id: z.string().uuid(),
  /** Where in the column; left out for the bottom. */
  position: z.number().int().min(0).optional(),
  title: z.string().trim().max(300).optional(),
  keep: z
    .array(z.enum(KANBAN_COPY_PARTS))
    .max(KANBAN_COPY_PARTS.length)
    .default([...KANBAN_COPY_PARTS]),
  /** The copy is itself a template. */
  as_template: z.boolean().default(false),
});

export const copyKanbanColumnSchema = z.object({
  column_id: z.string().uuid(),
  /** Another board; left out for a copy next to the original. */
  board_id: z.string().uuid().optional(),
  title: z.string().trim().max(120).optional(),
});

export const copyKanbanBoardSchema = z.object({
  board_id: z.string().uuid(),
  title: z.string().trim().min(1).max(160),
  with_cards: z.boolean().default(true),
  as_template: z.boolean().default(false),
});

export const createKanbanSubtaskSchema = z.object({
  parent_id: z.string().uuid(),
  title: z.string().trim().min(1).max(300),
});

export const kanbanDependencySchema = z.object({
  task_id: z.string().uuid(),
  depends_on_task_id: z.string().uuid(),
});

export const searchKanbanTasksSchema = z.object({
  query: z.string().trim().max(120),
  /** Left out of the results (the task being edited). */
  exclude_id: z.string().uuid().optional(),
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const createKanbanBoardLabelSchema = z.object({
  board_id: z.string().uuid(),
  name: z.string().trim().max(60).default(""),
  color: hexColor,
});

export const updateKanbanBoardLabelSchema = createKanbanBoardLabelSchema.extend({
  id: z.string().uuid(),
});

export const kanbanBoardLabelRefSchema = z.object({
  board_id: z.string().uuid(),
  id: z.string().uuid(),
});

export const setKanbanTaskLabelsSchema = z.object({
  task_id: z.string().uuid(),
  label_ids: z.array(z.string().uuid()).max(30),
});

export const createKanbanChecklistSchema = z.object({
  task_id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
});

export const updateKanbanChecklistSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
});

export const kanbanChecklistRefSchema = z.object({
  id: z.string().uuid(),
});

export const createKanbanChecklistItemSchema = z.object({
  checklist_id: z.string().uuid(),
  task_id: z.string().uuid(),
  title: z.string().trim().min(1).max(500),
});

export const updateKanbanChecklistItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(500).optional(),
  is_done: z.boolean().optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  due_at: z.string().datetime().nullable().optional(),
});

export const checklistTemplateItemSchema = z.object({
  title: z.string().trim().min(1).max(500),
  assigned_to: z.string().uuid().nullable().default(null),
  due_offset_days: z.number().int().min(0).max(365).nullable().default(null),
});

export const saveChecklistTemplateSchema = z.object({
  /** Missing for a new template. */
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200),
  items: z.array(checklistTemplateItemSchema).max(200),
});

export const checklistTemplateRefSchema = z.object({
  id: z.string().uuid(),
});

export const applyChecklistTemplateSchema = z.object({
  task_id: z.string().uuid(),
  template_id: z.string().uuid(),
});

export const checklistToTemplateSchema = z.object({
  checklist_id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
});

export const kanbanTaskWatchSchema = z.object({
  task_id: z.string().uuid(),
  watching: z.boolean(),
});

export const kanbanBoardStarSchema = z.object({
  board_id: z.string().uuid(),
  starred: z.boolean(),
});

/** A task by id, or by its number (TSK-0042) as the address shows it. */
export const kanbanTaskLookupSchema = z.object({
  ref: z.string().trim().min(1).max(64),
});

export const kanbanBoardRefSchema = z.object({
  id: z.string().uuid(),
});

export const kanbanCardRefSchema = z.object({
  card_id: z.string().uuid(),
});

export const reorderKanbanColumnsSchema = z.object({
  board_id: z.string().uuid(),
  column_ids: z.array(z.string().uuid()).min(1),
});

export type CreateKanbanBoardInput = z.infer<typeof createKanbanBoardSchema>;
export type UpdateKanbanBoardInput = z.infer<typeof updateKanbanBoardSchema>;
export type KanbanBoardRefInput = z.infer<typeof kanbanBoardRefSchema>;
export type KanbanCardRefInput = z.infer<typeof kanbanCardRefSchema>;
export type PatchKanbanTaskInput = z.infer<typeof patchKanbanTaskSchema>;
export type KanbanBoardStarInput = z.infer<typeof kanbanBoardStarSchema>;
export type CreateKanbanBoardLabelInput = z.infer<typeof createKanbanBoardLabelSchema>;
export type UpdateKanbanBoardLabelInput = z.infer<typeof updateKanbanBoardLabelSchema>;
export type KanbanBoardLabelRefInput = z.infer<typeof kanbanBoardLabelRefSchema>;
export type SetKanbanTaskLabelsInput = z.infer<typeof setKanbanTaskLabelsSchema>;
export type CreateKanbanChecklistInput = z.infer<typeof createKanbanChecklistSchema>;
export type UpdateKanbanChecklistInput = z.infer<typeof updateKanbanChecklistSchema>;
export type CreateKanbanChecklistItemInput = z.infer<typeof createKanbanChecklistItemSchema>;
export type UpdateKanbanChecklistItemInput = z.infer<typeof updateKanbanChecklistItemSchema>;
export type SaveChecklistTemplateInput = z.input<typeof saveChecklistTemplateSchema>;
export type SaveChecklistTemplateData = z.infer<typeof saveChecklistTemplateSchema>;
export type ApplyChecklistTemplateInput = z.infer<typeof applyChecklistTemplateSchema>;
export type ChecklistToTemplateInput = z.infer<typeof checklistToTemplateSchema>;
export type KanbanTaskWatchInput = z.infer<typeof kanbanTaskWatchSchema>;
export type CopyKanbanCardInput = z.input<typeof copyKanbanCardSchema>;
export type CopyKanbanColumnInput = z.infer<typeof copyKanbanColumnSchema>;
export type CopyKanbanBoardInput = z.input<typeof copyKanbanBoardSchema>;
export type CreateKanbanSubtaskInput = z.infer<typeof createKanbanSubtaskSchema>;
export type KanbanDependencyInput = z.infer<typeof kanbanDependencySchema>;
export type SearchKanbanTasksInput = z.infer<typeof searchKanbanTasksSchema>;
export type KanbanTaskDatesInput = NonNullable<PatchKanbanTaskInput["dates"]>;
export type KanbanTaskPriority = (typeof KANBAN_TASK_PRIORITIES)[number];
export type CreateKanbanColumnInput = z.infer<typeof createKanbanColumnSchema>;
export type UpdateKanbanColumnInput = z.infer<typeof updateKanbanColumnSchema>;
export type KanbanColumnRefInput = z.infer<typeof kanbanColumnRefSchema>;
export type CreateKanbanCardInput = z.infer<typeof createKanbanCardSchema>;
export type UpdateKanbanCardInput = z.infer<typeof updateKanbanCardSchema>;
export type MoveKanbanTaskInput = z.infer<typeof moveKanbanTaskSchema>;
export type ReorderKanbanColumnsInput = z.infer<typeof reorderKanbanColumnsSchema>;
export type AddKanbanBoardMemberInput = z.infer<typeof addKanbanBoardMemberSchema>;
export type UpdateKanbanBoardMemberInput = z.infer<typeof updateKanbanBoardMemberSchema>;
export type RemoveKanbanBoardMemberInput = z.infer<typeof removeKanbanBoardMemberSchema>;

// ── Custom fields (stage 6b) ────────────────────────────────────────────────

const customFieldOptionSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const customFieldFields = {
  name: z.string().trim().min(1).max(80),
  options: z.array(customFieldOptionSchema).max(50).optional(),
  show_on_card: z.boolean().optional(),
};

export const createKanbanCustomFieldSchema = z.object({
  board_id: z.string().uuid(),
  field_type: z.enum(["text", "number", "date", "select", "checkbox"]),
  ...customFieldFields,
});

export const updateKanbanCustomFieldSchema = z.object({
  id: z.string().uuid(),
  board_id: z.string().uuid(),
  name: customFieldFields.name.optional(),
  options: customFieldFields.options,
  show_on_card: customFieldFields.show_on_card,
  position: z.number().int().min(0).max(1000).optional(),
});

export const deleteKanbanCustomFieldSchema = z.object({
  id: z.string().uuid(),
  board_id: z.string().uuid(),
});

/** A task's value for a field; null clears it. The database checks it fits the field. */
export const setKanbanCustomFieldValueSchema = z.object({
  task_id: z.string().uuid(),
  field_id: z.string().uuid(),
  value: z.union([z.string().max(2000), z.number().finite(), z.boolean()]).nullable(),
});

export type CreateKanbanCustomFieldInput = z.infer<typeof createKanbanCustomFieldSchema>;
export type UpdateKanbanCustomFieldInput = z.infer<typeof updateKanbanCustomFieldSchema>;
export type DeleteKanbanCustomFieldInput = z.infer<typeof deleteKanbanCustomFieldSchema>;
export type SetKanbanCustomFieldValueInput = z.infer<typeof setKanbanCustomFieldValueSchema>;
