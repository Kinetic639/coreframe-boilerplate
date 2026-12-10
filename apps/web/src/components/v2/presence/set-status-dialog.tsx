"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { SmilePlus, X } from "lucide-react";
import { toast } from "react-toastify";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { EmojiPickerPanel } from "@/components/v2/messages/emoji-picker";
import { cn } from "@/lib/utils";
import {
  CLEAR_AFTER,
  STATUS_PRESETS,
  STATUS_TEXT_MAX,
  clearAfterUntil,
  inputFromRecord,
  liveRecord,
  type ClearAfter,
} from "@/lib/presence/status";
import { useOptionalPresence } from "./presence-provider";
import { StatusMark } from "./status-mark";
import { formatStatusTime } from "./use-status-text";

const DND_MAX_MS = 31 * 24 * 60 * 60 * 1000;

/** "2026-12-10T14:00" for <input type="datetime-local"> */
function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * "Ustaw status": emoji + text (up to 80 characters), ready-made suggestions,
 * when it clears and an optional "Nie przeszkadzać" for the same time.
 */
export function SetStatusDialog({
  open,
  onOpenChange,
  startWithDnd = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opened from "Nie przeszkadzać → Wybierz datę i godzinę…" */
  startWithDnd?: boolean;
}) {
  const t = useTranslations("presence");
  const locale = useLocale();
  const presence = useOptionalPresence();
  const [emoji, setEmoji] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [clearAfter, setClearAfter] = useState<ClearAfter>("today");
  const [customAt, setCustomAt] = useState("");
  const [alsoDnd, setAlsoDnd] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Start from the current status each time the dialog opens
  useEffect(() => {
    if (!open || !presence) return;
    const live = liveRecord(presence.myRecord, Date.now());
    setEmoji(live.emoji);
    setText(live.text ?? "");
    const end = live.textUntil ?? (live.availability === "dnd" ? live.until : null);
    if (end) {
      setClearAfter("custom");
      setCustomAt(toLocalInput(new Date(end)));
    } else {
      setClearAfter(live.text || live.emoji ? "never" : startWithDnd ? "1h" : "today");
      setCustomAt(toLocalInput(new Date(Date.now() + 60 * 60_000)));
    }
    setAlsoDnd(startWithDnd || live.availability === "dnd");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open
  }, [open]);

  if (!presence) return null;

  const options: ClearAfter[] = [...CLEAR_AFTER, "custom"];
  const hasText = !!text.trim() || !!emoji;

  const save = async (clear = false) => {
    const now = new Date();
    const until = clearAfterUntil(
      clearAfter,
      now,
      clearAfter === "custom" && customAt ? new Date(customAt) : null
    );
    const current = inputFromRecord(presence.myRecord, now.getTime());
    let next = { ...current };
    if (clear) {
      next = { ...current, emoji: null, text: null, textUntil: null };
    } else {
      if (until && until.getTime() <= now.getTime()) return setError(t("dialog.pastDate"));
      if (alsoDnd && !until) return setError(t("dialog.alsoDndNeedsEnd"));
      if (alsoDnd && until && until.getTime() - now.getTime() > DND_MAX_MS) {
        return setError(t("dialog.tooFar"));
      }
      next = {
        availability: alsoDnd
          ? "dnd"
          : current.availability === "dnd"
            ? "auto"
            : current.availability,
        availabilityUntil: alsoDnd
          ? until
          : current.availability === "dnd"
            ? null
            : current.availabilityUntil,
        emoji: emoji,
        text: text.trim() ? text.trim().slice(0, STATUS_TEXT_MAX) : null,
        textUntil: hasText ? until : null,
      };
    }
    setSaving(true);
    try {
      await presence.setStatus(next);
      onOpenChange(false);
    } catch {
      toast.error(t("menu.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const until = clearAfterUntil(
    clearAfter,
    new Date(),
    clearAfter === "custom" && customAt ? new Date(customAt) : null
  );
  const hasCurrent = !!(presence.me.text || presence.me.emoji);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]" data-testid="set-status-dialog">
        <DialogHeader>
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>{t("dialog.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="status-text">{t("dialog.textLabel")}</Label>
            <div className="flex h-9 items-center gap-1 rounded-md border border-input bg-background pl-1 pr-2 focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/50">
              <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("dialog.emoji")}
                    title={t("dialog.emoji")}
                    className="flex size-7 shrink-0 items-center justify-center rounded text-base text-muted-foreground hover:bg-muted"
                  >
                    {emoji ?? <SmilePlus className="size-4" />}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-auto p-0">
                  <EmojiPickerPanel
                    onSelect={(value) => {
                      setEmoji(value);
                      setEmojiOpen(false);
                    }}
                  />
                </PopoverContent>
              </Popover>
              <input
                id="status-text"
                value={text}
                maxLength={STATUS_TEXT_MAX}
                onChange={(event) => {
                  setText(event.target.value);
                  setError(null);
                }}
                placeholder={t("dialog.placeholder")}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                autoFocus
              />
              {hasText ? (
                <button
                  type="button"
                  aria-label={t("dialog.clear")}
                  title={t("dialog.clear")}
                  onClick={() => {
                    setText("");
                    setEmoji(null);
                  }}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {text.length}/{STATUS_TEXT_MAX}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("dialog.presets")}
            </span>
            <div className="flex flex-col">
              {STATUS_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  data-testid={`status-preset-${preset.key}`}
                  onClick={() => {
                    setEmoji(preset.emoji);
                    setText(t(`presets.${preset.key}`));
                    setClearAfter(preset.clearAfter);
                    setAlsoDnd(preset.dnd);
                    setError(null);
                  }}
                  className="flex h-8 items-center gap-2.5 rounded-md px-2 text-left text-sm hover:bg-muted"
                >
                  <span className="w-5 text-center text-base">{preset.emoji}</span>
                  <span className="flex-1">{t(`presets.${preset.key}`)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(`clearAfter.${preset.clearAfter}`)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>{t("dialog.clearAfter")}</Label>
            <Select
              value={clearAfter}
              onValueChange={(value) => {
                setClearAfter(value as ClearAfter);
                setError(null);
              }}
            >
              <SelectTrigger data-testid="status-clear-after">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => {
                  const at = option === "custom" ? null : clearAfterUntil(option, new Date());
                  return (
                    <SelectItem key={option} value={option}>
                      {t(`clearAfter.${option}`)}
                      {at ? (
                        <span className="ml-1 text-muted-foreground">
                          ({formatStatusTime(at.toISOString(), locale)})
                        </span>
                      ) : null}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {clearAfter === "custom" ? (
              <Input
                type="datetime-local"
                aria-label={t("dialog.customDate")}
                value={customAt}
                min={toLocalInput(new Date())}
                onChange={(event) => {
                  setCustomAt(event.target.value);
                  setError(null);
                }}
              />
            ) : null}
          </div>

          <label
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2.5",
              alsoDnd && "border-red-500/40 bg-red-500/5"
            )}
          >
            <StatusMark availability="dnd" size={10} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-medium">{t("dialog.alsoDnd")}</span>
              <span className="text-xs text-muted-foreground">
                {until ? t("dialog.alsoDndHint") : t("dialog.alsoDndNeedsEnd")}
              </span>
            </span>
            <Switch
              checked={alsoDnd}
              onCheckedChange={(value) => {
                setAlsoDnd(value);
                setError(null);
              }}
              data-testid="status-also-dnd"
            />
          </label>

          {error ? (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {hasCurrent ? (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground"
              disabled={saving}
              onClick={() => void save(true)}
            >
              {t("dialog.clear")}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("dialog.cancel")}
            </Button>
            <Button
              type="button"
              disabled={saving || (!hasText && !alsoDnd)}
              onClick={() => void save()}
              data-testid="status-save"
            >
              {t("dialog.save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
