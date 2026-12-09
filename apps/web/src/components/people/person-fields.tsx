"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronsUpDown, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/planning/member-avatar";
import { cn } from "@/utils";
import {
  UNASSIGNED_PERSON,
  peopleSummary,
  personLabel,
  rememberRecentPerson,
  type PersonOption,
} from "./people";
import { NobodyAvatar, PersonPickerList, PersonPickerSurface } from "./person-picker";
import { PeopleStack } from "./person-display";

interface SingleProps {
  people: PersonOption[];
  /** The chosen user id, or null for nobody. */
  value: string | null;
  onChange: (userId: string | null) => void;
  currentUserId?: string | null;
  /** Lets the choice be "nobody" (default true). */
  allowNone?: boolean;
  disabled?: boolean;
  /** A line under the list, e.g. why only you can be picked. */
  note?: string | null;
  /** The title of the list (and of the sheet on a phone). */
  title?: string;
  /** What the field says when nobody is chosen (default "Unassigned"). */
  placeholder?: string;
  /** The label of the "nobody" choice in the list (default "Nobody"). */
  noneLabel?: string;
}

function useSingle({ people, value, onChange }: SingleProps) {
  const [open, setOpen] = useState(false);
  const chosen = value ? (people.find((person) => person.user_id === value) ?? null) : null;
  const pick = (choice: string | null) => {
    setOpen(false);
    if (choice && choice !== "all") rememberRecentPerson(choice);
    if (choice === "all") return;
    if (choice !== value) onChange(choice);
  };
  return { open, setOpen, chosen, pick };
}

function ChosenName({
  value,
  chosen,
  currentUserId,
  avatarClassName,
  nobodyLabel,
}: {
  value: string | null;
  chosen: PersonOption | null;
  currentUserId?: string | null;
  avatarClassName: string;
  nobodyLabel: string;
}) {
  const t = useTranslations("components.people");
  if (!value) {
    return (
      <>
        <NobodyAvatar className={avatarClassName} />
        <span className="truncate text-muted-foreground">{nobodyLabel}</span>
      </>
    );
  }
  return (
    <>
      <MemberAvatar
        userId={value}
        name={chosen?.name}
        email={chosen?.email}
        src={chosen?.avatar_url}
        className={avatarClassName}
        fallbackClassName="text-[9px]"
        disabledPopover
      />
      <span className="truncate">
        {chosen ? personLabel(chosen) : t("formerMember")}
        {value === currentUserId ? (
          <span className="text-muted-foreground"> ({t("you")})</span>
        ) : null}
      </span>
    </>
  );
}

/**
 * A form field for one person: the chosen person (or "unassigned") and, when
 * it is someone else, a quick "Assign to me".
 */
export function PersonField(props: SingleProps & { id?: string; className?: string }) {
  const t = useTranslations("components.people");
  const { people, value, currentUserId, allowNone = true, disabled, note, id, className } = props;
  const { open, setOpen, chosen, pick } = useSingle(props);
  const canTakeIt =
    !disabled &&
    Boolean(currentUserId) &&
    value !== currentUserId &&
    people.some((person) => person.user_id === currentUserId);

  return (
    <div className={cn("flex flex-col items-start gap-1.5", className)}>
      <PersonPickerSurface
        open={open}
        onOpenChange={setOpen}
        title={props.title ?? t("assignTo")}
        trigger={
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            data-testid="person-field"
            className="h-10 w-full justify-start gap-2 px-3 font-normal"
          >
            <ChosenName
              value={value}
              chosen={chosen}
              currentUserId={currentUserId}
              avatarClassName="h-6 w-6"
              nobodyLabel={props.placeholder ?? t("unassigned")}
            />
            <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
          </Button>
        }
      >
        {(large) => (
          <PersonPickerList
            people={people}
            value={value ? [value] : []}
            currentUserId={currentUserId}
            noneLabel={allowNone ? (props.noneLabel ?? t("nobody")) : null}
            onPick={pick}
            note={note}
            large={large}
          />
        )}
      </PersonPickerSurface>
      {canTakeIt ? (
        <button
          type="button"
          onClick={() => currentUserId && pick(currentUserId)}
          className="text-xs font-medium text-primary hover:underline"
        >
          {t("assignToMe")}
        </button>
      ) : null}
    </div>
  );
}

/** A compact property chip (task editor, checklist rows): same list, smaller trigger. */
export function PersonChip(
  props: SingleProps & { className?: string; unassignedLabel?: string; ariaLabel?: string }
) {
  const t = useTranslations("components.people");
  const { people, value, currentUserId, allowNone = true, disabled, note, className } = props;
  const { open, setOpen, chosen, pick } = useSingle(props);
  return (
    <PersonPickerSurface
      open={open}
      onOpenChange={setOpen}
      title={props.title ?? t("assignTo")}
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={props.ariaLabel}
          data-testid="person-chip"
          className={cn("h-7 max-w-full gap-1.5 px-2 font-normal", className)}
        >
          <ChosenName
            value={value}
            chosen={chosen}
            currentUserId={currentUserId}
            avatarClassName="h-5 w-5"
            nobodyLabel={props.unassignedLabel ?? props.placeholder ?? t("unassigned")}
          />
        </Button>
      }
    >
      {(large) => (
        <PersonPickerList
          people={people}
          value={value ? [value] : []}
          currentUserId={currentUserId}
          noneLabel={allowNone ? (props.noneLabel ?? t("nobody")) : null}
          onPick={pick}
          note={note}
          large={large}
        />
      )}
    </PersonPickerSurface>
  );
}

/** A form field for several people: stacked avatars and their names. */
export function PeopleField({
  id,
  people,
  value,
  onChange,
  currentUserId,
  disabled,
  placeholder,
  note,
  title,
  className,
  max,
}: {
  id?: string;
  people: PersonOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  currentUserId?: string | null;
  disabled?: boolean;
  placeholder?: string;
  note?: string | null;
  title?: string;
  className?: string;
  /** The most people that can be chosen. */
  max?: number;
}) {
  const t = useTranslations("components.people");
  const [open, setOpen] = useState(false);
  const chosen = value.map(
    (userId) =>
      people.find((person) => person.user_id === userId) ?? {
        user_id: userId,
        name: t("formerMember"),
        email: null,
      }
  );
  const toggle = (choice: string | null) => {
    if (!choice || choice === "all") return;
    if (value.includes(choice)) {
      onChange(value.filter((userId) => userId !== choice));
      return;
    }
    if (max && value.length >= max) return;
    rememberRecentPerson(choice);
    onChange([...value, choice]);
  };

  return (
    <PersonPickerSurface
      open={open}
      onOpenChange={setOpen}
      title={title ?? placeholder ?? t("choosePeople")}
      trigger={
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          data-testid="people-field"
          className={cn("h-10 w-full justify-start gap-2 px-3 font-normal", className)}
        >
          {chosen.length ? (
            <>
              <PeopleStack people={chosen} max={3} size="sm" interactive={false} />
              <span className="truncate">
                {peopleSummary(chosen, (count) => t("andMore", { count }))}
              </span>
            </>
          ) : (
            <span className="truncate text-muted-foreground">
              {placeholder ?? t("choosePeople")}
            </span>
          )}
          <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
        </Button>
      }
    >
      {(large) => (
        <PersonPickerList
          people={people}
          value={value}
          multiple
          currentUserId={currentUserId}
          onPick={toggle}
          onClear={() => onChange([])}
          note={note}
          large={large}
        />
      )}
    </PersonPickerSurface>
  );
}

/**
 * A filter by person: everyone, you, unassigned (optional) or one person.
 * The value is null for everyone, UNASSIGNED_PERSON, or a user id.
 */
export function PersonFilter({
  id,
  people,
  value,
  onChange,
  currentUserId,
  withUnassigned = false,
  label,
  className,
  variant = "field",
}: {
  id?: string;
  people: PersonOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  currentUserId?: string | null;
  withUnassigned?: boolean;
  label?: string;
  className?: string;
  variant?: "field" | "button";
}) {
  const t = useTranslations("components.people");
  const [open, setOpen] = useState(false);
  const chosen = value ? (people.find((person) => person.user_id === value) ?? null) : null;
  const pick = (choice: string | null) => {
    setOpen(false);
    if (choice === "all") onChange(null);
    else if (choice === null) onChange(UNASSIGNED_PERSON);
    else {
      rememberRecentPerson(choice);
      onChange(choice);
    }
  };
  const text =
    value === null
      ? t("everyone")
      : value === UNASSIGNED_PERSON
        ? t("unassigned")
        : chosen
          ? personLabel(chosen)
          : t("formerMember");

  return (
    <PersonPickerSurface
      open={open}
      onOpenChange={setOpen}
      title={label ?? t("person")}
      trigger={
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          data-testid="person-filter"
          className={cn(
            "justify-start gap-2 font-normal",
            variant === "field" ? "h-9 w-full px-3" : "h-8 px-2.5",
            className
          )}
        >
          {variant === "button" ? <Filter className="h-3.5 w-3.5 text-muted-foreground" /> : null}
          {value && value !== UNASSIGNED_PERSON ? (
            <MemberAvatar
              userId={value}
              name={chosen?.name}
              email={chosen?.email}
              src={chosen?.avatar_url}
              className="h-5 w-5"
              fallbackClassName="text-[9px]"
              disabledPopover
            />
          ) : null}
          <span className="truncate">
            {variant === "button" && label ? `${label}: ${text}` : text}
          </span>
          {variant === "field" ? (
            <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
          ) : null}
        </Button>
      }
    >
      {(large) => (
        <PersonPickerList
          people={people}
          value={value && value !== UNASSIGNED_PERSON ? [value] : []}
          currentUserId={currentUserId}
          allLabel={t("everyone")}
          allSelected={value === null}
          noneLabel={withUnassigned ? t("unassigned") : null}
          noneSelected={value === UNASSIGNED_PERSON}
          onPick={pick}
          large={large}
        />
      )}
    </PersonPickerSurface>
  );
}
