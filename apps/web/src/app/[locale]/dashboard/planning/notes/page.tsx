import { cookies } from "next/headers";
import { redirect as redirectUrl } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getPathname, redirect } from "@/i18n/navigation";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { createClient } from "@/utils/supabase/server";
import { PlanningNotesService } from "@/server/services/planning-notes.service";
import { noteViewer } from "@/server/planning/notes-viewer";
import { loadNotePeople } from "@/server/planning/note-people";
import { parseLayout, parseWidths } from "@/components/data-table/columns";
import { NotesWorkspace } from "./_components/notes-workspace";
import { loadNoteState, noteColumnSet, noteHref } from "./_components/notes-state";
import "@/components/data-table/ambra-list.css";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function cookieValue(value: string | undefined) {
  try {
    return value ? decodeURIComponent(value) : null;
  } catch {
    return null;
  }
}

/** Notes (data table list): every note the person sees in the active branch. */
export default async function PlanningNotesPage({ searchParams }: PageProps = {}) {
  const [locale, context, t] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    getTranslations("modules.planning.notes"),
  ]);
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

  const path = getPathname({ locale, href: "/dashboard/planning/notes" });
  const state = loadNoteState(searchParams ? await searchParams : {});
  if (state.strona < 1) return redirectUrl(noteHref(path, state, { strona: 1 }));

  const supabase = await createClient();
  const [notes, people] = await Promise.all([
    PlanningNotesService.list(supabase, viewer),
    loadNotePeople(supabase, orgId),
  ]);

  const labels: Record<string, string> = {
    locale,
    title: t("title"),
    column_title: t("columns.title"),
    column_scope: t("columns.scope"),
    column_start: t("columns.start"),
    column_author: t("columns.author"),
    column_updated: t("columns.updated"),
    search: t("search"),
    empty: t("emptyFiltered"),
    emptyAll: t("emptyAll"),
    loadError: t("errors.load"),
    retry: t("retry"),
    loading: t("loading"),
    countSuffix: t("countSuffix"),
  };
  const set = noteColumnSet(labels);
  const cookie = `ambra_planning_notes_${viewer.userId}_${orgId}`;
  const jar = await cookies();
  const layout = parseLayout(set, cookieValue(jar.get(cookie)?.value));
  const widths = parseWidths(cookieValue(jar.get(`${cookie}_widths`)?.value), set);

  return (
    <NotesWorkspace
      orgId={orgId}
      branchId={viewer.branchId}
      branchName={context.app.activeBranch?.name ?? null}
      initialNotes={notes.success ? notes.data : []}
      path={path}
      set={set}
      layout={layout}
      widths={widths}
      cookie={cookie}
      labels={labels}
      people={people}
      currentUserId={viewer.userId}
      permissions={viewer.permissions}
    />
  );
}
