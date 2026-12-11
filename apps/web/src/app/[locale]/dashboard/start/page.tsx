import { Suspense } from "react";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import {
  loadAttention,
  loadHomeContext,
  loadOpenTaskCount,
  loadPlanningSummary,
  loadPutawayCount,
  loadStartNotes,
} from "./_lib/data";
import { homeCopy } from "./_lib/copy";
import { formatRefreshTime } from "./_lib/model";
import { HomeRefreshControl, HomeScopeBoundary } from "./_components/scope-boundary";
import { OverviewSkeleton, WidgetSkeleton } from "./_components/home-sections";
import { OperationalOverview } from "./_components/operational-overview";
import { AttentionWidget } from "./_components/attention-widget";
import { ActivityWidget } from "./_components/activity-widget";
import { PlanningWidget } from "./_components/planning-widget";
import { StartNotesSection } from "./_components/start-notes-section";
import { GettingStarted } from "./_components/getting-started";

export default async function DashboardStartPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string | string[] }>;
}) {
  const [locale, params] = await Promise.all([getLocale(), searchParams]);
  const context = await loadHomeContext(
    typeof params.branch === "string" ? params.branch : undefined
  );
  if (!context) return redirect({ href: "/sign-in", locale });
  const copy = homeCopy(locale);
  const attentionResult =
    context.orgId && context.branchId && context.actions.includes("tickets")
      ? loadAttention(context.orgId, context.branchId)
      : null;
  const taskResult =
    context.orgId && context.branchId && context.actions.includes("tasks")
      ? loadOpenTaskCount(context.orgId, context.branchId)
      : null;
  const putawayResult =
    context.orgId && context.branchId && context.actions.includes("putaway")
      ? loadPutawayCount(context.orgId, context.branchId)
      : null;
  const refreshedAt = formatRefreshTime(new Date().toISOString(), locale);
  const notesResult =
    context.orgId && context.branchId && context.notes
      ? loadStartNotes(context.orgId, context.branchId)
      : null;
  const planningResult =
    context.orgId && context.branchId && context.actions.includes("tasks")
      ? loadPlanningSummary(context.orgId, context.branchId)
      : null;
  return (
    <div className="w-full pb-6">
      <HomeScopeBoundary
        orgId={context.orgId}
        branchId={context.branchId}
        loadingLabel={copy.changingBranch}
      >
        <>
          <h1 className="sr-only">{copy.title}</h1>
          {!context.orgId || !context.branchId ? (
            <p className="text-sm text-foreground/80">{copy.noContext}</p>
          ) : null}
          {context.orgId ? (
            <Suspense fallback={null}>
              <GettingStarted />
            </Suspense>
          ) : null}
          <Suspense fallback={<OverviewSkeleton label={copy.loading} />}>
            <OperationalOverview
              actions={context.actions}
              copy={copy}
              attentionResult={attentionResult}
              taskResult={taskResult}
              putawayResult={putawayResult}
            />
          </Suspense>
          {context.orgId ? (
            <div
              className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] xl:[&:has([data-attention-compact])>*]:col-span-2"
              key={`${context.orgId}:${context.branchId}`}
            >
              {planningResult ? (
                <div className="order-2 xl:order-1 xl:col-span-2">
                  <Suspense fallback={<WidgetSkeleton label={copy.loading} />}>
                    <PlanningWidget resultPromise={planningResult} copy={copy} locale={locale} />
                  </Suspense>
                </div>
              ) : null}
              {notesResult ? (
                <div className="order-2 xl:order-1 xl:col-span-2">
                  <Suspense fallback={<WidgetSkeleton label={copy.loading} />}>
                    <StartNotesSection
                      key={`notes:${context.orgId}:${context.branchId}`}
                      resultPromise={notesResult}
                      canCreate={context.notePermissions?.canCreate ?? false}
                    />
                  </Suspense>
                </div>
              ) : null}
              {context.actions.includes("tickets") && context.branchId ? (
                <div className="order-1 xl:order-2">
                  <Suspense fallback={<WidgetSkeleton label={copy.loading} />}>
                    <AttentionWidget
                      orgId={context.orgId}
                      branchId={context.branchId}
                      locale={locale}
                      copy={copy}
                      resultPromise={attentionResult ?? undefined}
                    />
                  </Suspense>
                </div>
              ) : null}
              <div className="order-3">
                <Suspense fallback={<WidgetSkeleton label={copy.loading} />}>
                  <ActivityWidget branchId={context.branchId} locale={locale} copy={copy} />
                </Suspense>
              </div>
            </div>
          ) : null}
          <div className="flex justify-end">
            <HomeRefreshControl
              refreshLabel={copy.refresh}
              refreshedAtLabel={
                refreshedAt ? copy.refreshedAt.replace("{time}", refreshedAt) : null
              }
            />
          </div>
        </>
      </HomeScopeBoundary>
    </div>
  );
}
