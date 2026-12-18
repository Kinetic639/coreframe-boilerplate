"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { HexColorPicker } from "react-colorful";
import { toast } from "react-toastify";
import { Check, Pipette, Plus, RotateCcw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  createNoteLookPresetAction,
  deleteNoteLookPresetAction,
} from "@/app/actions/planning/notes";
import {
  NOTE_LOOK_PRESETS,
  NOTE_SWATCHES,
  normalizeHex,
  noteLook,
  type NoteLook,
} from "@/lib/planning/note-look";
import type { NoteLookPreset } from "@/lib/types/planning-notes";
import { cn } from "@/utils";
import { NOTE_ICON_GROUPS, NOTE_ICONS } from "./note-icons";
import { noteKeys, noteLookPresetsQuery } from "./note-queries";

type Own = { icon: string | null; color: string | null };

/** A note's icon in its colour; `badge` adds a tinted square behind it. */
export function NoteLookIcon({
  look,
  badge = false,
  className,
  label,
}: {
  look: NoteLook;
  badge?: boolean;
  className?: string;
  /** Spoken name; without it the icon is decorative. */
  label?: string;
}) {
  const Icon = NOTE_ICONS[look.icon] ?? NOTE_ICONS.StickyNote!;
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
  if (!badge) {
    return <Icon {...a11y} className={cn("shrink-0", className)} style={{ color: look.color }} />;
  }
  return (
    <span
      {...a11y}
      className={cn("inline-grid shrink-0 place-items-center rounded-md", className)}
      style={{ color: look.color, background: `${look.color}1F` }}
    >
      <Icon className="size-[62%]" />
    </span>
  );
}

/**
 * A title that takes the look's colour on hover: put the style on the title and
 * `LOOK_HOVER_TEXT` (or `LOOK_GROUP_HOVER_TEXT` under a `group/look`) in its class.
 */
export function lookHoverStyle(look: NoteLook | null): CSSProperties | undefined {
  return look ? ({ "--look-color": look.color } as CSSProperties) : undefined;
}
export const LOOK_HOVER_TEXT = "hover:text-[var(--look-color)]";
export const LOOK_GROUP_HOVER_TEXT = "group-hover/look:text-[var(--look-color)]";

/** The coloured left edge of a card or row; it thickens when its `group` is hovered. */
export const LOOK_EDGE =
  "pointer-events-none absolute inset-y-0 left-0 w-px motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out group-hover:w-[3px]";

/** The accent a note's look gives a card or row (its left edge). */
export function lookAccent(look: NoteLook | null): CSSProperties | undefined {
  return look ? { background: look.color } : undefined;
}

/**
 * Picks a note's look: ready presets, the person's own presets, a colour
 * (swatches or any colour) and an icon. Changes show at once and save when the
 * picker closes.
 */
export function NoteLookPicker({
  orgId,
  value,
  isImportant,
  onChange,
  resolveLook,
  title,
  children,
}: {
  orgId: string;
  value: Own;
  isImportant: boolean;
  onChange: (look: Own) => void;
  /** How an icon and colour become a look; notes by default. */
  resolveLook?: (own: Own) => NoteLook | null;
  /** The picker's heading; "Note look" by default. */
  title?: string;
  /** The trigger; it receives the draft look while the picker is open. */
  children: (look: NoteLook | null) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Own>(value);
  const shown = open ? draft : value;
  const look = resolveLook ? resolveLook(shown) : noteLook({ ...shown, isImportant });

  const toggle = (next: boolean) => {
    if (next) setDraft(value);
    else if (draft.icon !== value.icon || draft.color !== value.color) onChange(draft);
    setOpen(next);
  };

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>{children(look)}</PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem] p-0">
        <LookEditor
          orgId={orgId}
          draft={draft}
          look={look}
          title={title}
          onDraft={setDraft}
          onReset={() => setDraft({ icon: null, color: null })}
        />
      </PopoverContent>
    </Popover>
  );
}

function LookEditor({
  orgId,
  draft,
  look,
  title,
  onDraft,
  onReset,
}: {
  orgId: string;
  draft: Own;
  look: NoteLook | null;
  title?: string;
  onDraft: (next: Own) => void;
  onReset: () => void;
}) {
  const t = useTranslations("modules.planning.notes.look");
  const current: NoteLook = look ?? { icon: "StickyNote", color: "#64748B" };
  const isSame = (preset: NoteLook) =>
    draft.icon === preset.icon && draft.color?.toUpperCase() === preset.color.toUpperCase();

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <NoteLookIcon look={current} badge className="size-7" />
        <p className="min-w-0 flex-1 text-sm font-medium">{title ?? t("title")}</p>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-muted-foreground"
          onClick={onReset}
          disabled={!draft.icon && !draft.color}
        >
          <RotateCcw className="size-3.5" />
          {t("reset")}
        </Button>
      </div>

      <section className="border-b px-3 py-2.5">
        <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("presetsTitle")}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {NOTE_LOOK_PRESETS.map((preset) => (
            <PresetChip
              key={preset.key}
              look={preset}
              label={t(`presets.${preset.key}`)}
              selected={isSame(preset)}
              onClick={() => onDraft({ icon: preset.icon, color: preset.color })}
            />
          ))}
        </div>
        <MyPresets orgId={orgId} current={current} isSame={isSame} onPick={onDraft} />
      </section>

      <Tabs defaultValue="icon" className="gap-0">
        <TabsList className="mx-3 mt-2.5 grid h-8 grid-cols-2">
          <TabsTrigger value="icon" className="text-xs">
            {t("icon")}
          </TabsTrigger>
          <TabsTrigger value="color" className="text-xs">
            {t("color")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="icon" className="mt-0">
          <IconGrid
            value={draft.icon}
            color={current.color}
            onPick={(icon) => onDraft({ ...draft, icon })}
          />
        </TabsContent>
        <TabsContent value="color" className="mt-0">
          <ColorChooser
            value={draft.color ?? current.color}
            selected={draft.color}
            onPick={(color) => onDraft({ ...draft, color })}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** A preset as its icon on its tint; the name is the tooltip. */
function PresetChip({
  look,
  label,
  selected,
  onClick,
  onRemove,
  removeLabel,
}: {
  look: NoteLook;
  label: string;
  selected: boolean;
  onClick: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <span className="group/chip relative">
      <button
        type="button"
        aria-pressed={selected}
        aria-label={label}
        title={label}
        onClick={onClick}
        className={cn(
          "grid size-8 place-items-center rounded-md transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          selected && "ring-2 ring-foreground/50 ring-offset-1 ring-offset-background"
        )}
        style={{ color: look.color, background: `${look.color}1F` }}
      >
        <NoteLookIcon look={look} className="size-4" />
      </button>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          title={removeLabel}
          onClick={onRemove}
          className="absolute -right-1 -top-1 hidden size-4 place-items-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground focus-visible:grid group-hover/chip:grid"
        >
          <X className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

/** The person's own looks: pick, remove, and save the current one. */
function MyPresets({
  orgId,
  current,
  isSame,
  onPick,
}: {
  orgId: string;
  current: NoteLook;
  isSame: (look: NoteLook) => boolean;
  onPick: (look: Own) => void;
}) {
  const t = useTranslations("modules.planning.notes.look");
  const queryClient = useQueryClient();
  const presets = useQuery(noteLookPresetsQuery(orgId));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const key = noteKeys.lookPresets(orgId);

  const create = useMutation({
    mutationFn: async (preset: { name: string } & NoteLook) => {
      const result = await createNoteLookPresetAction(preset);
      if ("error" in result) throw new Error(result.error);
      return result.data;
    },
    onSuccess: (preset) => {
      queryClient.setQueryData<NoteLookPreset[]>(key, (list) => [...(list ?? []), preset]);
      setNaming(false);
      setName("");
    },
    onError: () => toast.error(t("saveFailed")),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const result = await deleteNoteLookPresetAction({ id });
      if ("error" in result) throw new Error(result.error);
    },
    onMutate: (id) => {
      const previous = queryClient.getQueryData<NoteLookPreset[]>(key);
      queryClient.setQueryData<NoteLookPreset[]>(key, (list) =>
        (list ?? []).filter((preset) => preset.id !== id)
      );
      return { previous };
    },
    onError: (_error, _id, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(t("removeFailed"));
    },
  });

  const save = () => {
    const trimmed = name.trim();
    if (trimmed) create.mutate({ name: trimmed, ...current });
  };

  return (
    <>
      <h3 className="mb-1.5 mt-2.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {t("myPresetsTitle")}
      </h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {(presets.data ?? []).map((preset) => (
          <PresetChip
            key={preset.id}
            look={preset}
            label={preset.name}
            selected={isSame(preset)}
            onClick={() => onPick({ icon: preset.icon, color: preset.color })}
            onRemove={() => remove.mutate(preset.id)}
            removeLabel={t("removePreset", { name: preset.name })}
          />
        ))}
        {naming ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <NoteLookIcon look={current} className="size-3.5" />
            <Input
              autoFocus
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setNaming(false);
                }
              }}
              placeholder={t("presetName")}
              aria-label={t("presetName")}
              className="h-7 w-36 text-xs"
            />
            <Button
              type="submit"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={t("savePreset")}
              disabled={!name.trim() || create.isPending}
            >
              <Check className="size-3.5" />
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setNaming(true)}
            aria-label={t("savePreset")}
            title={t("savePreset")}
            className="grid size-8 place-items-center rounded-md border border-dashed text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="size-4" />
          </button>
        )}
      </div>
    </>
  );
}

function IconGrid({
  value,
  color,
  onPick,
}: {
  value: string | null;
  color: string;
  onPick: (icon: string) => void;
}) {
  const t = useTranslations("modules.planning.notes.look");
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const words = query.trim().toLocaleLowerCase("pl").split(/\s+/).filter(Boolean);
    if (words.length === 0) return NOTE_ICON_GROUPS;
    return NOTE_ICON_GROUPS.map((group) => ({
      ...group,
      icons: group.icons.filter((icon) => {
        const text = `${icon.name} ${icon.words}`.toLocaleLowerCase("pl");
        return words.every((word) => text.includes(word));
      }),
    })).filter((group) => group.icons.length > 0);
  }, [query]);

  return (
    <div>
      <div className="relative px-3 pt-2.5">
        <Search className="pointer-events-none absolute left-5 top-1/2 mt-1 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchIcons")}
          aria-label={t("searchIcons")}
          className="h-8 pl-7 text-xs"
        />
      </div>
      <ScrollArea className="h-56">
        <div className="px-3 pb-3">
          {groups.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{t("noIcons")}</p>
          ) : (
            groups.map((group) => (
              <div key={group.key} role="group" aria-label={t(`groups.${group.key}`)}>
                <p className="pb-1 pt-2.5 text-[11px] font-medium text-muted-foreground">
                  {t(`groups.${group.key}`)}
                </p>
                <div className="grid grid-cols-9 gap-0.5">
                  {group.icons.map(({ name, Icon, words }) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={value === name}
                      aria-label={words.split(" ")[0]}
                      title={words.split(" ")[0]}
                      onClick={() => onPick(name)}
                      className={cn(
                        "grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        value === name && "ring-2 ring-foreground/40"
                      )}
                      style={value === name ? { color, background: `${color}1F` } : undefined}
                    >
                      <Icon className="size-4" />
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

function ColorChooser({
  value,
  selected,
  onPick,
}: {
  value: string;
  selected: string | null;
  onPick: (color: string) => void;
}) {
  const t = useTranslations("modules.planning.notes.look");
  const [hex, setHex] = useState(value);
  const [custom, setCustom] = useState(
    () => !!selected && !NOTE_SWATCHES.some((swatch) => swatch === selected.toUpperCase())
  );
  const pick = (color: string) => {
    setHex(color);
    onPick(color);
  };

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-8 gap-1.5" role="radiogroup" aria-label={t("swatches")}>
        {NOTE_SWATCHES.map((swatch) => {
          const active = selected?.toUpperCase() === swatch;
          return (
            <button
              key={swatch}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={swatch}
              title={swatch}
              onClick={() => pick(swatch)}
              className={cn(
                "grid h-7 place-items-center rounded-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                active && "ring-2 ring-foreground/60 ring-offset-1 ring-offset-background"
              )}
              style={{ background: swatch }}
            >
              {active ? <Check className="size-3.5 text-white" /> : null}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant={custom ? "secondary" : "outline"}
          size="sm"
          className="h-8 gap-1.5 px-2 text-xs"
          aria-expanded={custom}
          onClick={() => setCustom((on) => !on)}
        >
          <Pipette className="size-3.5" />
          {t("customColor")}
        </Button>
        <span
          aria-hidden="true"
          className="size-8 shrink-0 rounded-md border"
          style={{ background: value }}
        />
        <Input
          value={hex}
          maxLength={7}
          onChange={(event) => {
            setHex(event.target.value);
            const color = normalizeHex(event.target.value);
            if (color) onPick(color);
          }}
          onBlur={() => setHex(normalizeHex(hex) ?? value)}
          aria-label={t("hex")}
          className="h-8 flex-1 font-mono text-xs uppercase"
        />
      </div>
      {custom ? (
        <HexColorPicker
          color={value}
          onChange={(color) => pick(color.toUpperCase())}
          className="!h-36 !w-full"
        />
      ) : null}
    </div>
  );
}
