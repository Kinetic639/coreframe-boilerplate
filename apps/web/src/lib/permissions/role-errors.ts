/**
 * Errors raised by the role guards in the database
 * (migration 20270105090000_roles_stage1_guards_and_catalog).
 * Each starts with a stable prefix; the action layer swaps it for a
 * translated message.
 */
export type RoleErrorKey =
  | "grantNotAllowed"
  | "lastOwner"
  | "unknownPermissions"
  | "unknownAccessLevel"
  | "ownerOnly"
  | "confirmNameMismatch"
  | "transferTargetInvalid"
  | "seatLimit";

const PREFIXES: ReadonlyArray<[string, RoleErrorKey]> = [
  ["ROLE_GRANT_NOT_ALLOWED", "grantNotAllowed"],
  ["LAST_OWNER", "lastOwner"],
  ["UNKNOWN_PERMISSIONS", "unknownPermissions"],
  // Stage 2 and 3 (migrations 20270112090000, 20270119090000)
  ["UNKNOWN_ACCESS_LEVEL", "unknownAccessLevel"],
  ["OWNER_ONLY", "ownerOnly"],
  ["CONFIRM_NAME_MISMATCH", "confirmNameMismatch"],
  ["TRANSFER_TARGET_INVALID", "transferTargetInvalid"],
  ["SEAT_LIMIT", "seatLimit"],
];

export function roleErrorKey(message: string | null | undefined): RoleErrorKey | null {
  if (!message) return null;
  for (const [prefix, key] of PREFIXES) {
    if (message.startsWith(prefix)) return key;
  }
  return null;
}

/** Display names of the two system roles, keyed by their name in the database. */
export const SYSTEM_ROLE_NAMES = ["org_owner", "org_member"] as const;
export type SystemRoleName = (typeof SYSTEM_ROLE_NAMES)[number];

export function isSystemRoleName(name: string): name is SystemRoleName {
  return (SYSTEM_ROLE_NAMES as readonly string[]).includes(name);
}
