"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, UserX, Users } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useIsMobile } from "@/components/hooks/use-mobile";
import { MemberAvatar } from "@/components/planning/member-avatar";
import { cn } from "@/utils";
import {
  UNASSIGNED_PERSON,
  groupPeople,
  personLabel,
  readRecentPeople,
  type PersonOption,
} from "./people";

/** An empty circle: how "nobody" looks everywhere a person could be. */
export function NobodyAvatar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-6 w-6 shrink-0 rounded-full border-[1.5px] border-dashed border-muted-foreground/60",
        className
      )}
    />
  );
}

export interface PersonPickerListProps {
  people: PersonOption[];
  /** The chosen user ids. */
  value: string[];
  multiple?: boolean;
  currentUserId?: string | null;
  /** The label of a "nobody" choice (single choice; null hides it). */
  noneLabel?: string | null;
  /** The label of an "everyone" choice (filters). */
  allLabel?: string | null;
  allSelected?: boolean;
  /** Whether "nobody" is the current choice (default: nothing chosen). */
  noneSelected?: boolean;
  /** Called with a user id, null for "nobody", or "all". */
  onPick: (choice: string | null) => void;
  onClear?: () => void;
  /** A line under the list, e.g. why only you can be picked. */
  note?: string | null;
  large?: boolean;
}

/**
 * The searchable list of people used by every field, chip and filter: you on
 * top, "nobody", recently picked people, then everyone A–Z, each with an
 * avatar, name and e-mail.
 */
export function PersonPickerList({
  people,
  value,
  multiple = false,
  currentUserId,
  noneLabel,
  allLabel,
  allSelected = false,
  noneSelected,
  onPick,
  onClear,
  note,
  large = false,
}: PersonPickerListProps) {
  const t = useTranslations("components.people");
  const [query, setQuery] = useState("");
  const [recentIds] = useState(readRecentPeople);
  const groups = useMemo(
    () => groupPeople(people, { currentUserId, query, recentIds }),
    [people, currentUserId, query, recentIds]
  );
  const known = new Set(people.map((person) => person.user_id));
  // Someone chosen who is no longer a member: shown so they can be removed.
  const former = query.trim()
    ? []
    : value.filter((id) => !known.has(id) && id !== UNASSIGNED_PERSON);
  const showNone = !multiple && noneLabel && !query.trim();
  const showAll = Boolean(allLabel) && !query.trim();
  const rowClass = cn("gap-2.5", large && "min-h-12 text-base");

  const personRow = (person: PersonOption) => {
    const chosen = value.includes(person.user_id);
    return (
      <CommandItem
        key={person.user_id}
        value={person.user_id}
        onSelect={() => onPick(person.user_id)}
        className={rowClass}
        data-testid="person-option"
        data-chosen={chosen || undefined}
      >
        {multiple ? <Tick checked={chosen} /> : null}
        <MemberAvatar
          userId={person.user_id}
          name={person.name}
          email={person.email}
          src={person.avatar_url}
          className={large ? "h-8 w-8" : "h-6 w-6"}
          fallbackClassName="text-[10px]"
          disabledPopover
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">
            {personLabel(person)}
            {person.user_id === currentUserId ? (
              <span className="text-muted-foreground"> ({t("you")})</span>
            ) : null}
          </span>
          {person.name && person.email ? (
            <span className="truncate text-xs text-muted-foreground">{person.email}</span>
          ) : null}
        </span>
        {!multiple && chosen ? <Check className="h-4 w-4 shrink-0 text-primary" /> : null}
      </CommandItem>
    );
  };

  return (
    <Command shouldFilter={false} className="rounded-none">
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={t("search")}
        className={large ? "text-base" : undefined}
      />
      <CommandList className={large ? "max-h-[60vh]" : "max-h-72"}>
        <CommandEmpty>
          <span className="flex flex-col items-center gap-1 py-2 text-sm text-muted-foreground">
            <UserX className="h-5 w-5" />
            {t("empty")}
          </span>
        </CommandEmpty>
        {showAll || groups.me || showNone || former.length ? (
          <CommandGroup>
            {showAll ? (
              <CommandItem value="__all__" onSelect={() => onPick("all")} className={rowClass}>
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted">
                  <Users className="h-3.5 w-3.5 text-muted-foreground" />
                </span>
                <span className="flex-1">{allLabel}</span>
                {allSelected ? <Check className="h-4 w-4 text-primary" /> : null}
              </CommandItem>
            ) : null}
            {groups.me ? personRow(groups.me) : null}
            {showNone ? (
              <CommandItem
                value="__none__"
                onSelect={() => onPick(null)}
                className={cn(rowClass, "text-muted-foreground")}
                data-testid="person-option-none"
              >
                <NobodyAvatar className={large ? "h-8 w-8" : undefined} />
                <span className="flex-1">{noneLabel}</span>
                {(noneSelected ?? value.length === 0) ? (
                  <Check className="h-4 w-4 text-primary" />
                ) : null}
              </CommandItem>
            ) : null}
            {former.map((id) => (
              <CommandItem
                key={id}
                value={id}
                onSelect={() => onPick(id)}
                className={cn(rowClass, "text-muted-foreground")}
              >
                {multiple ? <Tick checked /> : null}
                <NobodyAvatar className={large ? "h-8 w-8" : undefined} />
                <span className="flex-1">{t("formerMember")}</span>
                {!multiple ? <Check className="h-4 w-4 text-primary" /> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {groups.recent.length ? (
          <CommandGroup heading={t("recent")}>{groups.recent.map(personRow)}</CommandGroup>
        ) : null}
        {groups.rest.length ? (
          <CommandGroup heading={query.trim() ? undefined : t("everyone")}>
            {groups.rest.map(personRow)}
          </CommandGroup>
        ) : null}
      </CommandList>
      {note ? <p className="border-t px-3 py-2 text-xs text-muted-foreground">{note}</p> : null}
      {multiple && onClear ? (
        <div className="flex items-center justify-between border-t px-3 py-2 text-xs">
          <span className="text-muted-foreground">{t("selected", { count: value.length })}</span>
          {value.length ? (
            <button
              type="button"
              onClick={onClear}
              className="font-medium text-primary hover:underline"
            >
              {t("clear")}
            </button>
          ) : null}
        </div>
      ) : null}
    </Command>
  );
}

function Tick({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
        checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50"
      )}
    >
      {checked ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
    </span>
  );
}

/**
 * Where the list opens: a popover next to the control, or a sheet from the
 * bottom on a phone.
 */
export function PersonPickerSurface({
  open,
  onOpenChange,
  trigger,
  title,
  align = "start",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  title: string;
  align?: "start" | "center" | "end";
  children: (large: boolean) => React.ReactNode;
}) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85vh] rounded-t-xl p-0">
          <SheetHeader className="px-4 pt-4 pb-2 text-left">
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          {children(true)}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align={align} className="w-80 p-0">
        {children(false)}
      </PopoverContent>
    </Popover>
  );
}
