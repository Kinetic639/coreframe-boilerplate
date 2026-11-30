"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Check, Home, Inbox, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LocationIcon } from "@/components/warehouse/locations/location-icon";
import { LOCATION_ICON_NAMES, type WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import {
  createLocationKindAction,
  deleteLocationKindAction,
  updateLocationKindAction,
} from "@/app/actions/warehouse/location-kinds";
import { cn } from "@/lib/utils";

type Draft = { name: string; icon_name: string; color: string; code_prefix: string };

const EMPTY_DRAFT: Draft = { name: "", icon_name: "Box", color: "#64748B", code_prefix: "" };
const SWATCHES = [
  "#6366F1",
  "#8B5CF6",
  "#3B82F6",
  "#06B6D4",
  "#10B981",
  "#F59E0B",
  "#EF4444",
  "#64748B",
];

function toDraft(kind: WarehouseLocationKind): Draft {
  return {
    name: kind.name,
    icon_name: kind.icon_name,
    color: kind.color ?? "#64748B",
    code_prefix: kind.code_prefix ?? "",
  };
}

const TH = "h-9 border-b px-3 text-left text-xs font-medium text-muted-foreground";
const TD = "h-11 border-b px-3 align-middle";
const CELL_INPUT =
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm outline-none hover:border-input focus:border-input focus:ring-2 focus:ring-ring disabled:cursor-default disabled:hover:border-transparent";

/**
 * Settings → location kinds, as a compact table edited in place, and the three
 * behaviours next to it. A kind is only how a location looks (name, icon,
 * colour, code prefix); the behaviour is what changes how stock is handled.
 */
export function LocationKindsSettings({
  kinds,
  usage,
  canManage,
}: {
  kinds: WarehouseLocationKind[];
  usage: Record<string, number>;
  canManage: boolean;
}) {
  const t = useTranslations("warehouseInventory.locationKinds");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(kinds.map((k) => [k.id, toDraft(k)]))
  );
  const [newDraft, setNewDraft] = useState<Draft>(EMPTY_DRAFT);

  const errorText = (code: string) =>
    t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unexpected");

  const run = (
    action: () => Promise<{ success: boolean; error?: string }>,
    ok: string,
    after?: () => void
  ) =>
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        toast.error(errorText((result as { error: string }).error));
        return;
      }
      toast.success(t(ok));
      after?.();
      router.refresh();
    });

  const isDirty = (kind: WarehouseLocationKind) => {
    const d = drafts[kind.id];
    const o = toDraft(kind);
    return (
      !!d &&
      (d.name !== o.name ||
        d.icon_name !== o.icon_name ||
        d.color.toLowerCase() !== o.color.toLowerCase() ||
        d.code_prefix !== o.code_prefix)
    );
  };

  const payload = (d: Draft) => ({
    name: d.name.trim(),
    icon_name: d.icon_name,
    color: d.color,
    code_prefix: d.code_prefix.trim() || null,
  });

  const save = (kind: WarehouseLocationKind) => {
    const draft = drafts[kind.id];
    if (!draft || !isDirty(kind) || !draft.name.trim()) return;
    run(() => updateLocationKindAction({ id: kind.id, ...payload(draft) }), "saved");
  };

  const look = (draft: Draft, onChange: (next: Draft) => void, label: string) => (
    <Popover>
      <PopoverTrigger asChild disabled={!canManage || isPending}>
        <button
          type="button"
          aria-label={t("lookOf", { name: label })}
          className="grid place-items-center rounded-md disabled:cursor-default"
        >
          <LocationIcon icon={draft.icon_name} color={draft.color} size={26} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[264px] p-3">
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t("color")}</p>
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {SWATCHES.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              onClick={() => onChange({ ...draft, color })}
              className="grid size-6 place-items-center rounded-full"
              style={{ background: color }}
            >
              {draft.color.toLowerCase() === color.toLowerCase() ? (
                <Check className="size-3.5 text-white" />
              ) : null}
            </button>
          ))}
          <input
            type="color"
            aria-label={t("color")}
            value={draft.color}
            onChange={(e) => onChange({ ...draft, color: e.target.value })}
            className="h-6 w-8 cursor-pointer rounded border border-input bg-background p-0.5"
          />
        </div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t("icon")}</p>
        <div className="grid grid-cols-7 gap-1">
          {LOCATION_ICON_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              title={name}
              onClick={() => onChange({ ...draft, icon_name: name })}
              className={cn(
                "grid place-items-center rounded-md p-0.5",
                draft.icon_name === name && "ring-2 ring-primary"
              )}
            >
              <LocationIcon icon={name} color={draft.color} size={26} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="grid gap-6">
      <section className="overflow-hidden rounded-lg border" data-testid="location-kinds-settings">
        <header className="flex items-baseline gap-2 border-b px-4 py-3">
          <h2 className="text-base font-semibold">{t("title")}</h2>
          <span className="text-xs tabular-nums text-muted-foreground">{kinds.length}</span>
        </header>
        <p className="border-b px-4 py-2.5 text-xs text-muted-foreground">{t("description")}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-sm">
            <thead>
              <tr>
                <th className={cn(TH, "w-14")}>
                  <span className="sr-only">{t("icon")}</span>
                </th>
                <th className={TH}>{t("name")}</th>
                <th className={cn(TH, "w-40")}>{t("prefix")}</th>
                <th className={cn(TH, "w-28 text-right")}>{t("used")}</th>
                <th className={cn(TH, "w-28")}>{t("visible")}</th>
                <th className={cn(TH, "w-36")}>
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {kinds.map((kind) => {
                const draft = drafts[kind.id] ?? toDraft(kind);
                const set = (next: Draft) => setDrafts((prev) => ({ ...prev, [kind.id]: next }));
                const used = usage[kind.id] ?? 0;
                const dirty = isDirty(kind);
                return (
                  <tr key={kind.id} className={cn(kind.is_hidden && "text-muted-foreground")}>
                    <td className={TD}>{look(draft, set, kind.name)}</td>
                    <td className={cn(TD, "px-1")}>
                      <input
                        aria-label={t("name")}
                        value={draft.name}
                        maxLength={40}
                        disabled={!canManage || isPending}
                        onChange={(e) => set({ ...draft, name: e.target.value })}
                        onKeyDown={(e) => e.key === "Enter" && save(kind)}
                        className={cn(CELL_INPUT, "font-medium")}
                      />
                    </td>
                    <td className={cn(TD, "px-1")}>
                      <input
                        aria-label={t("prefix")}
                        value={draft.code_prefix}
                        maxLength={4}
                        disabled={!canManage || isPending}
                        onChange={(e) =>
                          set({
                            ...draft,
                            code_prefix: e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase(),
                          })
                        }
                        onKeyDown={(e) => e.key === "Enter" && save(kind)}
                        className={cn(CELL_INPUT, "font-mono")}
                      />
                    </td>
                    <td className={cn(TD, "text-right tabular-nums")}>{used}</td>
                    <td className={TD}>
                      <Switch
                        checked={!kind.is_hidden}
                        disabled={!canManage || isPending}
                        aria-label={kind.is_hidden ? t("show") : t("hide")}
                        onCheckedChange={(visible) =>
                          run(
                            () => updateLocationKindAction({ id: kind.id, is_hidden: !visible }),
                            "saved"
                          )
                        }
                      />
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {canManage ? (
                        <span className="inline-flex items-center gap-1">
                          {dirty ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                className="h-7"
                                disabled={isPending || !draft.name.trim()}
                                onClick={() => save(kind)}
                              >
                                {t("save")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7"
                                disabled={isPending}
                                onClick={() => set(toDraft(kind))}
                              >
                                {t("undo")}
                              </Button>
                            </>
                          ) : null}
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7 text-muted-foreground hover:text-destructive"
                            disabled={isPending || used > 0}
                            aria-label={t("delete", { name: kind.name })}
                            title={used > 0 ? t("inUseHint") : t("delete", { name: kind.name })}
                            onClick={() =>
                              run(() => deleteLocationKindAction({ id: kind.id }), "deleted")
                            }
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {canManage ? (
                <tr>
                  <td className={cn(TD, "border-b-0")}>
                    {look(newDraft, setNewDraft, t("addTitle"))}
                  </td>
                  <td className={cn(TD, "border-b-0 px-1")}>
                    <input
                      aria-label={t("addTitle")}
                      placeholder={t("newPlaceholder")}
                      value={newDraft.name}
                      maxLength={40}
                      disabled={isPending}
                      onChange={(e) => setNewDraft({ ...newDraft, name: e.target.value })}
                      className={cn(CELL_INPUT, "border-input")}
                    />
                  </td>
                  <td className={cn(TD, "border-b-0 px-1")}>
                    <input
                      aria-label={t("prefix")}
                      placeholder="K"
                      value={newDraft.code_prefix}
                      maxLength={4}
                      disabled={isPending}
                      onChange={(e) =>
                        setNewDraft({
                          ...newDraft,
                          code_prefix: e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase(),
                        })
                      }
                      className={cn(CELL_INPUT, "border-input font-mono")}
                    />
                  </td>
                  <td className={cn(TD, "border-b-0")} colSpan={2} />
                  <td className={cn(TD, "border-b-0 text-right")}>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8"
                      disabled={isPending || !newDraft.name.trim()}
                      onClick={() =>
                        run(
                          () => createLocationKindAction(payload(newDraft)),
                          "added",
                          () => setNewDraft(EMPTY_DRAFT)
                        )
                      }
                    >
                      {t("add")}
                    </Button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border">
        <header className="flex items-baseline gap-2 border-b px-4 py-3">
          <h2 className="text-base font-semibold">{t("behaviours.title")}</h2>
          <span className="text-xs tabular-nums text-muted-foreground">3</span>
        </header>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={cn(TH, "w-40")}>{t("behaviours.behaviour")}</th>
              <th className={TH}>{t("behaviours.does")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={TD}>
                <span className="inline-flex items-center gap-1.5 rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
                  <span className="size-1.5 rounded-full bg-muted-foreground" />
                  {t("behaviours.standard")}
                </span>
              </td>
              <td className={TD}>{t("behaviours.standardText")}</td>
            </tr>
            <tr>
              <td className={TD}>
                <span className="inline-flex items-center gap-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                  <Home className="size-3" aria-hidden="true" />
                  {t("behaviours.fixed")}
                </span>
              </td>
              <td className={TD}>{t("behaviours.fixedText")}</td>
            </tr>
            <tr>
              <td className={TD}>
                <span className="inline-flex items-center gap-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                  <Inbox className="size-3" aria-hidden="true" />
                  {t("behaviours.receiving")}
                </span>
              </td>
              <td className={TD}>{t("behaviours.receivingText")}</td>
            </tr>
          </tbody>
        </table>
        <p className="px-4 py-2.5 text-xs text-muted-foreground">{t("behaviours.footer")}</p>
      </section>
    </div>
  );
}
