"use client";

import { Check, SmilePlus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DND_PRESETS,
  dndPresetUntil,
  inputFromRecord,
  type StatusInput,
} from "@/lib/presence/status";
import { useOptionalPresence } from "./presence-provider";
import { StatusMark } from "./status-mark";
import { useStatusText } from "./use-status-text";

/**
 * Status part of the user menu: own status (opens the dialog), then
 * Automatycznie / Zaraz wracam / Nie przeszkadzać ▸ for how long.
 */
export function StatusMenuSection({
  onOpenDialog,
}: {
  /** Opens "Ustaw status" (with "Nie przeszkadzać" switched on for a custom end) */
  onOpenDialog: (withDnd: boolean) => void;
}) {
  const t = useTranslations("presence");
  const presence = useOptionalPresence();
  const text = useStatusText();
  if (!presence) return null;

  const { me } = presence;
  const manual = inputFromRecord(presence.myRecord, presence.now);
  const own = text.own(me);

  const apply = async (patch: Partial<StatusInput>) => {
    try {
      await presence.setStatus({ ...inputFromRecord(presence.myRecord, Date.now()), ...patch });
    } catch {
      toast.error(t("menu.saveFailed"));
    }
  };

  return (
    <>
      {own ? (
        <DropdownMenuItem
          onSelect={() => onOpenDialog(false)}
          className="gap-2"
          data-testid="user-menu-own-status"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">{own}</span>
            {me.textUntil ? (
              <span className="block text-[11px] text-muted-foreground">
                {t("menu.clearsAt", { time: text.at(me.textUntil) })}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            aria-label={t("menu.clearStatus")}
            title={t("menu.clearStatus")}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              void apply({ emoji: null, text: null, textUntil: null });
            }}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onSelect={() => onOpenDialog(false)} data-testid="user-menu-set-status">
          <SmilePlus />
          {t("menu.setStatus")}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t("menu.section")}
      </DropdownMenuLabel>
      <DropdownMenuItem
        onSelect={() => void apply({ availability: "auto", availabilityUntil: null })}
        data-testid="status-auto"
      >
        <StatusMark
          availability={me.availability === "away" && !me.manual ? "away" : "available"}
        />
        <span className="flex-1">{t("menu.auto")}</span>
        {manual.availability === "auto" ? <Check className="size-3.5" /> : null}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => void apply({ availability: "away", availabilityUntil: null })}
        data-testid="status-away"
      >
        <StatusMark availability="away" />
        <span className="flex-1">{t("menu.away")}</span>
        {manual.availability === "away" ? <Check className="size-3.5" /> : null}
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="status-dnd" className="gap-2">
          <StatusMark availability="dnd" />
          <span className="flex-1">{t("menu.dnd")}</span>
          {manual.availability === "dnd" && manual.availabilityUntil ? (
            <span className="text-[11px] text-muted-foreground">
              {text.until(manual.availabilityUntil.toISOString())}
            </span>
          ) : null}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-60">
          <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t("menu.dndFor")}
          </DropdownMenuLabel>
          {DND_PRESETS.map((preset) => {
            const until = dndPresetUntil(preset, new Date(presence.now));
            if (!until) return null;
            return (
              <DropdownMenuItem
                key={preset}
                onSelect={() => {
                  // Computed again on click: the menu may have been open a while
                  const end = dndPresetUntil(preset, new Date());
                  if (end) void apply({ availability: "dnd", availabilityUntil: end });
                }}
                data-testid={`status-dnd-${preset}`}
              >
                <span className="flex-1">{t(`dndPreset.${preset}`)}</span>
                <span className="text-[11px] text-muted-foreground">
                  {text.until(until.toISOString())}
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onOpenDialog(true)}>
            {t("menu.dndCustom")}
          </DropdownMenuItem>
          {manual.availability === "dnd" ? (
            <DropdownMenuItem
              onSelect={() => void apply({ availability: "auto", availabilityUntil: null })}
              data-testid="status-dnd-off"
            >
              {t("menu.dndOff")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <p className="px-2 py-1.5 text-[11px] leading-[15px] text-muted-foreground">
            {t("menu.dndHint")}
          </p>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
