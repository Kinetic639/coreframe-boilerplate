import type { StartNotesData } from "../_lib/data";
import type { WidgetResult } from "../_lib/model";
import { PinnedNotes } from "./pinned-notes";

/** The "Pinned" notes on Start, once they are loaded (nothing when they could not be). */
export async function StartNotesSection({
  resultPromise,
  canCreate,
}: {
  resultPromise: Promise<WidgetResult<StartNotesData>>;
  canCreate: boolean;
}) {
  const result = await resultPromise;
  if (result.state !== "ready") return null;
  return (
    <PinnedNotes notes={result.data.notes} people={result.data.people} canCreate={canCreate} />
  );
}
