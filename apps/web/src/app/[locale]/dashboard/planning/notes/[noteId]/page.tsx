import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { PlanningNotesService } from "@/server/services/planning-notes.service";
import { noteViewer } from "@/server/planning/notes-viewer";
import { loadNotePeople } from "@/server/planning/note-people";
import { NoteEditor, noteKeys } from "@/components/planning/notes";

type PageProps = {
  params: Promise<{ noteId: string }>;
};

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** A note on its own page: the same editor as beside the list. */
export default async function PlanningNotePage({ params }: PageProps) {
  const locale = await getLocale();
  const context = await loadDashboardContextV2();
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });

  const orgId = context.app.activeOrgId;
  const viewer = noteViewer({
    snapshot: context.user.permissionSnapshot,
    userId: context.user.user?.id,
    orgId,
    branchId: context.app.activeBranchId,
  });
  if (!viewer) {
    return redirect({
      href: {
        pathname: "/dashboard/access-denied",
        query: { reason: "planning_notes_read_required" },
      },
      locale,
    });
  }

  const { noteId } = await params;
  if (!UUID.test(noteId)) notFound();
  const supabase = await createClient();
  const [note, people] = await Promise.all([
    PlanningNotesService.get(supabase, viewer, noteId),
    loadNotePeople(supabase, orgId),
  ]);
  if (!note.success) notFound();

  const queryClient = new QueryClient();
  queryClient.setQueryData(noteKeys.note(orgId, noteId), note.data);
  const branch = context.app.availableBranches?.find(
    (candidate) => candidate.id === note.data.note.branchId
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border bg-background">
        <NoteEditor
          orgId={orgId}
          noteId={noteId}
          people={people}
          currentUserId={viewer.userId}
          permissions={viewer.permissions}
          branchName={branch?.name ?? null}
          showOpenFull={false}
        />
      </div>
    </HydrationBoundary>
  );
}
