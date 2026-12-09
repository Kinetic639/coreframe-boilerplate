"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

const MAX_TAG = 40;

/**
 * Tags typed one by one: Enter or a comma adds the text, Backspace in an
 * empty field removes the last one. The organization's tags are offered.
 */
export function TagInput({
  id,
  value,
  onChange,
  suggestions = [],
  placeholder,
  removeLabel,
  className,
}: {
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  /** "Usuń tag {tag}" (with the tag in place of {tag}). */
  removeLabel: (tag: string) => string;
  className?: string;
}) {
  const listId = useId();
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const tag = raw.trim().replace(/,+$/, "").slice(0, MAX_TAG);
    if (tag && !value.some((item) => item.toLowerCase() === tag.toLowerCase())) {
      onChange([...value, tag]);
    }
    setText("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      if (!text.trim()) return;
      event.preventDefault();
      add(text);
    } else if (event.key === "Backspace" && !text && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  const offered = suggestions.filter(
    (tag) => !value.some((item) => item.toLowerCase() === tag.toLowerCase())
  );
  return (
    <div
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 shadow-sm focus-within:ring-2 focus-within:ring-ring",
        className
      )}
    >
      {value.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs"
        >
          {tag}
          <button
            type="button"
            onClick={() => onChange(value.filter((item) => item !== tag))}
            className="rounded text-muted-foreground hover:text-foreground"
            aria-label={removeLabel(tag)}
          >
            <X className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={text}
        list={offered.length ? listId : undefined}
        onChange={(event) => {
          const next = event.target.value;
          // Picking a suggestion fills the whole text at once: take it.
          if (offered.includes(next)) add(next);
          else setText(next);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => text.trim() && add(text)}
        placeholder={value.length ? undefined : placeholder}
        className="min-w-[8rem] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
      />
      {offered.length ? (
        <datalist id={listId}>
          {offered.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}
