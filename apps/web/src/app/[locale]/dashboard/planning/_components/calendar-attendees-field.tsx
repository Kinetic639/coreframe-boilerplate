"use client";

import { useMemo } from "react";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MultiSelect } from "@/components/primitives/multi-select/multi-select";

interface AttendeeMember {
  user_id: string;
  name: string | null;
  email: string | null;
}

interface CalendarAttendeesFieldProps {
  id: string;
  members: AttendeeMember[];
  value: string[];
  onChange: (value: string[]) => void;
  labels: {
    label: string;
    none: string;
    search: string;
    empty: string;
    clear: (count: number) => string;
    more: (count: number) => string;
  };
}

export function memberDisplayName(member: AttendeeMember): string {
  return member.name || member.email || "—";
}

/** The people taking part in an event: a button listing them, a searchable list to pick. */
export function CalendarAttendeesField({
  id,
  members,
  value,
  onChange,
  labels,
}: CalendarAttendeesFieldProps) {
  const options = useMemo(
    () =>
      members
        .map((member) => ({ value: member.user_id, label: memberDisplayName(member) }))
        .sort((left, right) => left.label.localeCompare(right.label, "pl")),
    [members]
  );
  const chosen = options.filter((option) => value.includes(option.value));
  const summary =
    chosen.length === 0
      ? labels.none
      : chosen.length <= 2
        ? chosen.map((option) => option.label).join(", ")
        : `${chosen
            .slice(0, 2)
            .map((option) => option.label)
            .join(", ")} ${labels.more(chosen.length - 2)}`;

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{labels.label}</Label>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            className="h-9 justify-start gap-2 font-normal"
          >
            <Users className="text-muted-foreground h-4 w-4 shrink-0" />
            <span className={`truncate ${chosen.length === 0 ? "text-muted-foreground" : ""}`}>
              {summary}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-2">
          <MultiSelect
            options={options}
            value={value}
            onChange={onChange}
            searchPlaceholder={labels.search}
            emptyText={labels.empty}
            clearLabel={labels.clear}
            maxHeight={240}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
