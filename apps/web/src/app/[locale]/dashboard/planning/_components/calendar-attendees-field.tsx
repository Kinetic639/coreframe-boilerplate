"use client";

import { Label } from "@/components/ui/label";
import { PeopleField, personLabel, type PersonOption } from "@/components/people";

interface CalendarAttendeesFieldProps {
  id: string;
  members: PersonOption[];
  value: string[];
  onChange: (value: string[]) => void;
  currentUserId?: string | null;
  labels: {
    label: string;
    none: string;
  };
}

export function memberDisplayName(member: PersonOption): string {
  return personLabel(member);
}

/** The people taking part in an event: the shared people field (search, avatars). */
export function CalendarAttendeesField({
  id,
  members,
  value,
  onChange,
  currentUserId,
  labels,
}: CalendarAttendeesFieldProps) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{labels.label}</Label>
      <PeopleField
        id={id}
        people={members}
        value={value}
        onChange={onChange}
        currentUserId={currentUserId}
        placeholder={labels.none}
        title={labels.label}
      />
    </div>
  );
}
