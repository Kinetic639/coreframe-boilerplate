/**
 * Stable error texts for location writes, shared by the server (which returns
 * them) and the client (which shows each as a translated sentence).
 */
export const LOCATION_ARCHIVE_ERRORS = {
  LOCATION_HAS_STOCK: "Location still holds stock",
  LOCATION_HAS_CONTAINERS: "Location still holds containers",
  LOCATION_HAS_CHILDREN: "Location still has child locations",
  LOCATION_IS_RECEIVING: "Location is the branch receiving location",
  LOCATION_NOT_FOUND: "Location not found",
} as const;

/** The receiving location keeps its behaviour; the form cannot change it. */
export const LOCATION_RECEIVING_LOCKED = "The receiving location keeps its behaviour";

export const LOCATION_CODE_TAKEN = "A location with this code already exists in this branch";
export const LOCATION_CODE_TAKEN_SAME_PARENT =
  "A location with this code already exists under the same parent location";

/** The archive RPC raises a code; this turns it into its stable text. */
export function archiveErrorMessage(message: string): string {
  for (const [code, text] of Object.entries(LOCATION_ARCHIVE_ERRORS)) {
    if (message.includes(code)) return text;
  }
  return message;
}

/** A unique-violation on a location code, by the index that refused it. */
export function duplicateCodeMessage(error: { message?: string; details?: string | null }) {
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  return text.includes("wl_code_unique_in_branch_idx")
    ? LOCATION_CODE_TAKEN
    : LOCATION_CODE_TAKEN_SAME_PARENT;
}
