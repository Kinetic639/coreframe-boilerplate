import "server-only";
import { checkPermission } from "@/lib/utils/permissions";
import {
  PLANNING_NOTES_CREATE,
  PLANNING_NOTES_IMPORTANT,
  PLANNING_NOTES_MANAGE,
  PLANNING_NOTES_PUBLISH,
  PLANNING_NOTES_READ,
} from "@/lib/constants/permissions";
import type { NotePermissions } from "@/lib/types/planning-notes";
import type { NoteViewer } from "@/server/services/planning-notes.service";

type Snapshot = Parameters<typeof checkPermission>[0];

/** The caller's note rights in the active branch, from their permission snapshot. */
export function notePermissions(snapshot: Snapshot): NotePermissions {
  return {
    canCreate: checkPermission(snapshot, PLANNING_NOTES_CREATE),
    canPublish: checkPermission(snapshot, PLANNING_NOTES_PUBLISH),
    canMarkImportant: checkPermission(snapshot, PLANNING_NOTES_IMPORTANT),
    canManage: checkPermission(snapshot, PLANNING_NOTES_MANAGE),
  };
}

/** The viewer of notes, or null when they may not read notes or have no branch. */
export function noteViewer(input: {
  snapshot: Snapshot;
  userId: string | null | undefined;
  orgId: string | null | undefined;
  branchId: string | null | undefined;
}): NoteViewer | null {
  const { snapshot, userId, orgId, branchId } = input;
  if (!userId || !orgId || !branchId) return null;
  if (!checkPermission(snapshot, PLANNING_NOTES_READ)) return null;
  return { userId, orgId, branchId, permissions: notePermissions(snapshot) };
}
