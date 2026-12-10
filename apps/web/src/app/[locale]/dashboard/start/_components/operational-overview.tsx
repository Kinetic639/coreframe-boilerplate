import { loadAttention, loadOpenTaskCount, loadPutawayCount } from "../_lib/data";
import type { HomeCopy } from "../_lib/copy";
import type { HomeAction } from "../_lib/model";
import { QuickActions, type ActionMetric } from "./home-sections";

/** One row of shortcuts; each count is shown once, on the tile it belongs to. */
export async function OperationalOverview({
  actions,
  copy,
  attentionResult,
  taskResult,
  putawayResult = null,
}: {
  actions: HomeAction[];
  copy: HomeCopy;
  attentionResult: ReturnType<typeof loadAttention> | null;
  taskResult: ReturnType<typeof loadOpenTaskCount> | null;
  putawayResult?: ReturnType<typeof loadPutawayCount> | null;
}) {
  const [attention, tasks, putaway] = await Promise.all([
    attentionResult ?? Promise.resolve(null),
    taskResult ?? Promise.resolve(null),
    putawayResult ?? Promise.resolve(null),
  ]);
  const metrics: Partial<Record<HomeAction, ActionMetric>> = {};
  if (attention?.state === "ready") {
    const value = attention.data.totalCount;
    metrics.tickets = {
      value,
      label: copy.attentionMetricDescription,
      tone: value > 0 ? "attention" : "default",
    };
  }
  if (putaway?.state === "ready") {
    const value = putaway.data.totalCount;
    metrics.putaway = {
      value,
      label: copy.putawayMetricDescription,
      tone: value > 0 ? "attention" : "default",
    };
  }
  if (tasks?.state === "ready") {
    metrics.tasks = {
      value: tasks.data.totalCount,
      label: copy.tasksMetricDescription,
      tone: "default",
    };
  }
  return <QuickActions actions={actions} copy={copy} metrics={metrics} />;
}
