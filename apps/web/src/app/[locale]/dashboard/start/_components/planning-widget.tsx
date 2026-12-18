import type { HomeCopy } from "../_lib/copy";
import type { HomePlanningSummary, WidgetResult } from "../_lib/model";
import { StartPlanningPanels } from "./start-planning-panels";

/** Work planning on Start: calendar, tasks and a board, each with its own switches. */
export async function PlanningWidget({
  resultPromise,
  copy,
  locale,
}: {
  resultPromise: Promise<WidgetResult<HomePlanningSummary>>;
  copy: HomeCopy;
  locale: string;
}) {
  const result = await resultPromise;
  if (result.state !== "ready") return null;
  return <StartPlanningPanels data={result.data} copy={copy} locale={locale} />;
}
