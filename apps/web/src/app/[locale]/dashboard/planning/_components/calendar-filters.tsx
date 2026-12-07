"use client";

import { useTranslations } from "next-intl";
import { Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { TASK_PRIORITIES } from "@/lib/validations/planning";
import {
  activeCalendarFilterCount,
  type CalendarFilters,
  NO_CALENDAR_FILTERS,
} from "../_lib/calendar-state";

interface Member {
  user_id: string;
  name: string | null;
  email: string | null;
}

interface CalendarFiltersButtonProps {
  filters: CalendarFilters;
  members: Member[];
  onChange: (filters: CalendarFilters) => void;
}

/** The calendar's filter button: whose tasks, which priorities, completed or not. */
export function CalendarFiltersButton({ filters, members, onChange }: CalendarFiltersButtonProps) {
  const t = useTranslations("modules.planning.calendar");
  const tTasks = useTranslations("modules.planning.tasks");
  const count = activeCalendarFilterCount(filters);

  const togglePriority = (priority: string, checked: boolean) =>
    onChange({
      ...filters,
      priorities: checked
        ? [...filters.priorities, priority]
        : filters.priorities.filter((value) => value !== priority),
    });

  return (
    <Popover>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant={count ? "secondary" : "outline"}
                size="sm"
                className="h-8 gap-1.5"
                aria-label={t("filters")}
              >
                <Filter className="h-3.5 w-3.5" />
                {count ? <span className="text-xs font-semibold">{count}</span> : null}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{t("filters")}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent align="end" className="w-72">
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="calendar-filter-mine" className="font-normal">
              {t("filterMine")}
            </Label>
            <Switch
              id="calendar-filter-mine"
              checked={filters.mineOnly}
              onCheckedChange={(mineOnly) => onChange({ ...filters, mineOnly })}
            />
          </div>

          {!filters.mineOnly && (
            <div className="grid gap-2">
              <Label htmlFor="calendar-filter-person">{tTasks("assignee")}</Label>
              <Select
                value={filters.assignee ?? "all"}
                onValueChange={(value) =>
                  onChange({ ...filters, assignee: value === "all" ? null : value })
                }
              >
                <SelectTrigger id="calendar-filter-person">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filterEveryone")}</SelectItem>
                  {members.map((member) => (
                    <SelectItem key={member.user_id} value={member.user_id}>
                      {member.name ?? member.email ?? member.user_id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{tTasks("priority")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {TASK_PRIORITIES.map((priority) => (
                <div key={priority} className="flex items-center gap-2">
                  <Checkbox
                    id={`calendar-filter-priority-${priority}`}
                    checked={filters.priorities.includes(priority)}
                    onCheckedChange={(checked) => togglePriority(priority, checked === true)}
                  />
                  <Label htmlFor={`calendar-filter-priority-${priority}`} className="font-normal">
                    {tTasks(priority)}
                  </Label>
                </div>
              ))}
            </div>
          </fieldset>

          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="calendar-filter-completed" className="font-normal">
              {t("filterHideCompleted")}
            </Label>
            <Switch
              id="calendar-filter-completed"
              checked={filters.hideCompleted}
              onCheckedChange={(hideCompleted) => onChange({ ...filters, hideCompleted })}
            />
          </div>

          {count > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-self-start"
              onClick={() => onChange(NO_CALENDAR_FILTERS)}
            >
              {t("filterClear")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
