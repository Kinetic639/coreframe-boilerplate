"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Eye, EyeOff, Loader2, Plus, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IconRenderer } from "@/app/[locale]/dashboard/warehouse/locations/_ambra/components/locations/location-icons";
import { LOCATION_ICON_NAMES, type WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import {
  createLocationKindAction,
  deleteLocationKindAction,
  updateLocationKindAction,
} from "@/app/actions/warehouse/location-kinds";

type Draft = { name: string; icon_name: string; color: string; code_prefix: string };

const EMPTY_DRAFT: Draft = { name: "", icon_name: "Box", color: "#64748B", code_prefix: "" };

function toDraft(kind: WarehouseLocationKind): Draft {
  return {
    name: kind.name,
    icon_name: kind.icon_name,
    color: kind.color ?? "#64748B",
    code_prefix: kind.code_prefix ?? "",
  };
}

/**
 * Settings → Lokalizacje → Rodzaje. A kind is only how a location looks
 * (name, icon, colour, code prefix for the generator); it never changes how
 * stock behaves.
 */
export function LocationKindsSettings({
  kinds,
  canManage,
}: {
  kinds: WarehouseLocationKind[];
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

  const run = (action: () => Promise<{ success: boolean; error?: string }>, ok: string) =>
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        toast.error(errorText((result as { error: string }).error));
        return;
      }
      toast.success(t(ok));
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
    name: d.name,
    icon_name: d.icon_name,
    color: d.color,
    code_prefix: d.code_prefix.trim() || null,
  });

  const row = (
    draft: Draft,
    onChange: (next: Draft) => void,
    idPrefix: string,
    disabled: boolean
  ) => (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:grid-cols-[auto_minmax(0,14rem)_9rem_6rem] sm:items-end">
      <div className="grid gap-1">
        <Label htmlFor={`${idPrefix}-color`} className="text-xs">
          {t("color")}
        </Label>
        <input
          id={`${idPrefix}-color`}
          type="color"
          value={draft.color}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, color: e.target.value })}
          className="h-9 w-11 cursor-pointer rounded-md border border-input bg-background p-1"
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${idPrefix}-name`} className="text-xs">
          {t("name")}
        </Label>
        <Input
          id={`${idPrefix}-name`}
          value={draft.name}
          maxLength={40}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          className="h-9"
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${idPrefix}-icon`} className="text-xs">
          {t("icon")}
        </Label>
        <Select
          value={draft.icon_name}
          onValueChange={(v) => onChange({ ...draft, icon_name: v })}
          disabled={disabled}
        >
          <SelectTrigger id={`${idPrefix}-icon`} className="h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCATION_ICON_NAMES.map((name) => (
              <SelectItem key={name} value={name}>
                <span className="flex items-center gap-2">
                  <IconRenderer name={name} className="h-4 w-4" />
                  {name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${idPrefix}-prefix`} className="text-xs">
          {t("prefix")}
        </Label>
        <Input
          id={`${idPrefix}-prefix`}
          value={draft.code_prefix}
          maxLength={4}
          disabled={disabled}
          placeholder="R"
          onChange={(e) =>
            onChange({ ...draft, code_prefix: e.target.value.replace(/[^A-Za-z0-9]/g, "") })
          }
          className="h-9 uppercase"
        />
      </div>
    </div>
  );

  return (
    <section className="rounded-lg border p-4" data-testid="location-kinds-settings">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      <p className="text-muted-foreground mb-4 text-sm">{t("description")}</p>

      <ul className="grid gap-3">
        {kinds.map((kind) => {
          const draft = drafts[kind.id] ?? toDraft(kind);
          return (
            <li
              key={kind.id}
              className={`grid gap-2 rounded-md border p-3 ${kind.is_hidden ? "opacity-60" : ""}`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-md"
                  style={{ backgroundColor: `${draft.color}22`, color: draft.color }}
                >
                  <IconRenderer name={draft.icon_name} className="h-4 w-4" />
                </span>
                <span className="text-sm font-medium">{kind.name}</span>
                {kind.is_hidden && (
                  <span className="text-muted-foreground text-xs">{t("hidden")}</span>
                )}
                {canManage && (
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      disabled={isPending}
                      aria-label={kind.is_hidden ? t("show") : t("hide")}
                      title={kind.is_hidden ? t("show") : t("hide")}
                      onClick={() =>
                        run(
                          () =>
                            updateLocationKindAction({ id: kind.id, is_hidden: !kind.is_hidden }),
                          "saved"
                        )
                      }
                    >
                      {kind.is_hidden ? (
                        <Eye className="h-4 w-4" />
                      ) : (
                        <EyeOff className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-destructive"
                      disabled={isPending}
                      aria-label={t("delete", { name: kind.name })}
                      title={t("delete", { name: kind.name })}
                      onClick={() =>
                        run(() => deleteLocationKindAction({ id: kind.id }), "deleted")
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {canManage &&
                row(
                  draft,
                  (next) => setDrafts((prev) => ({ ...prev, [kind.id]: next })),
                  `kind-${kind.id}`,
                  isPending
                )}
              {canManage && isDirty(kind) && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending || !draft.name.trim()}
                    onClick={() =>
                      run(
                        () => updateLocationKindAction({ id: kind.id, ...payload(draft) }),
                        "saved"
                      )
                    }
                  >
                    {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {t("save")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {canManage && (
        <div className="mt-4 grid gap-2 rounded-md border border-dashed p-3">
          <span className="text-sm font-medium">{t("addTitle")}</span>
          {row(newDraft, setNewDraft, "kind-new", isPending)}
          <div>
            <Button
              type="button"
              size="sm"
              disabled={isPending || !newDraft.name.trim()}
              onClick={() =>
                startTransition(async () => {
                  const result = await createLocationKindAction(payload(newDraft));
                  if (!result.success) {
                    toast.error(errorText((result as { error: string }).error));
                    return;
                  }
                  toast.success(t("added"));
                  setNewDraft(EMPTY_DRAFT);
                  router.refresh();
                })
              }
            >
              <Plus className="mr-2 h-4 w-4" />
              {t("add")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
