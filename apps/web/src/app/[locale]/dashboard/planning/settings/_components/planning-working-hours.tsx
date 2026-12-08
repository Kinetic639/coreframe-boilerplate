"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveWorkingHoursAction } from "@/app/actions/planning/working-hours";
import { timeToMinutes, type PlanningWorkingHours } from "@/lib/planning/working-hours";

/** Monday first, as the calendar draws weeks. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

interface PlanningWorkingHoursFormProps {
  initial: PlanningWorkingHours;
}

/** Working days and hours of the organization (shaded in the calendar, capacity in Zespół). */
export function PlanningWorkingHoursForm({ initial }: PlanningWorkingHoursFormProps) {
  const t = useTranslations("modules.planning.calendar.workingHours");
  const [hours, setHours] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);

  const invalid = timeToMinutes(hours.start) >= timeToMinutes(hours.end);
  const dirty = JSON.stringify(hours) !== JSON.stringify(saved);

  const toggleDay = (day: number) =>
    setHours((current) => ({
      ...current,
      days: current.days.includes(day)
        ? current.days.filter((item) => item !== day)
        : [...current.days, day].sort(),
    }));

  const save = async () => {
    setSaving(true);
    const result = await saveWorkingHoursAction(hours);
    setSaving(false);
    if ("error" in result) {
      toast.error(t("failed"));
      return;
    }
    setHours(result.data);
    setSaved(result.data);
    toast.success(t("saved"));
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) void save();
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("days")}</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day) => {
            const active = hours.days.includes(day);
            return (
              <Button
                key={day}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                className="h-8 w-12"
                onClick={() => toggleDay(day)}
              >
                {t(`weekday.${day}`)}
              </Button>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="planning-working-start">{t("start")}</Label>
          <Input
            id="planning-working-start"
            type="time"
            step={900}
            value={hours.start}
            onChange={(event) => setHours({ ...hours, start: event.target.value })}
            className="h-9 w-32"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="planning-working-end">{t("end")}</Label>
          <Input
            id="planning-working-end"
            type="time"
            step={900}
            value={hours.end}
            aria-invalid={invalid}
            aria-describedby={invalid ? "planning-working-error" : undefined}
            onChange={(event) => setHours({ ...hours, end: event.target.value })}
            className="h-9 w-32"
          />
        </div>
        <Button type="submit" size="sm" className="h-9" disabled={saving || invalid || !dirty}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
      {invalid && (
        <p id="planning-working-error" className="text-destructive text-sm">
          {t("endBeforeStart")}
        </p>
      )}
    </form>
  );
}
