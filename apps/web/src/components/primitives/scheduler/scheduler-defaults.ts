import type { SchedulerSettings } from "./scheduler-types";

/** Settings a scheduler starts with; kept apart from the demo data so it stays out of the bundle. */
export const INITIAL_SETTINGS: SchedulerSettings = {
  showWeekends: true,
  showBackgroundEvents: true,
  showTaskPool: true,
  showWeekNumbers: true,
  showCurrentTimeIndicator: true,
  theme: "system",
  locale: "pl",
  timezone: "Europe/Warsaw",
  timeFormat: "24h",
  dayStartHour: 0,
  dayEndHour: 24,
  autoTimeScale: false,
  visibleCategories: {
    meeting: true,
    task: true,
    workshop: true,
    warehouse: true,
    reminder: true,
    personal: true,
  },
};
