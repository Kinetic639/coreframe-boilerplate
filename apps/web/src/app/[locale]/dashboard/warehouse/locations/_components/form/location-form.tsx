"use client";

import { useMemo, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { ChevronDown, ChevronRight, Save, X } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { createLocationAction, updateLocationAction } from "@/app/actions/warehouse/locations";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import {
  LOCATION_CODE_TAKEN,
  LOCATION_CODE_TAKEN_SAME_PARENT,
  LOCATION_RECEIVING_LOCKED,
} from "@/lib/warehouse/location-errors";
import { childrenIndex, forbiddenParents, locationPath } from "@/lib/warehouse/location-tree-view";
import { LocationIcon, locationLook } from "@/components/warehouse/locations/location-icon";
import { LocationTreePicker } from "@/components/warehouse/locations/location-tree-picker";
import { cn } from "@/lib/utils";
import { suggestLocationCode } from "./suggest-code";

type Behaviour = "standard" | "fixed";

const CODE_PATTERN = /^[A-Za-z0-9_/-]+$/;

function cm(meters: number | null | undefined) {
  return meters ? String(Math.round(meters * 1000) / 10) : "";
}
function meters(text: string): number | null {
  const value = Number(text.replace(",", "."));
  return text.trim() && Number.isFinite(value) && value > 0 ? value / 100 : null;
}

/**
 * The location form on its own page: where it is (a tree picker), name, code
 * (suggested from the kind and the place), kind, whether it holds stock and
 * its behaviour; dimensions, capacity and a description are optional.
 */
export function LocationForm({
  locations,
  kinds,
  location,
  initialParentId,
}: {
  locations: WarehouseLocation[];
  kinds: WarehouseLocationKind[];
  /** Set when editing. */
  location?: WarehouseLocation;
  initialParentId?: string | null;
}) {
  const t = useTranslations("warehouseLocations.form");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const editing = !!location;
  const listPath = "/dashboard/warehouse/locations" as const;
  const back = location?.id ?? initialParentId ?? null;
  const listHref = back ? { pathname: listPath, query: { selected: back } } : listPath;
  const isReceiving = location?.purpose === "receiving";

  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const children = useMemo(() => childrenIndex(locations), [locations]);
  const shownKinds = kinds.filter((k) => !k.is_hidden || k.id === location?.kind_id);

  const [parentId, setParentId] = useState<string | null>(
    location
      ? location.parent_id
      : initialParentId && byId.has(initialParentId)
        ? initialParentId
        : null
  );
  const [name, setName] = useState(location?.name ?? "");
  const [kindId, setKindId] = useState<string | null>(location?.kind_id ?? null);
  const [code, setCode] = useState(location?.code ?? "");
  const [codeTouched, setCodeTouched] = useState(editing);
  const [holdsStock, setHoldsStock] = useState(location?.can_store_inventory ?? true);
  const [behaviour, setBehaviour] = useState<Behaviour>(
    location?.purpose === "fixed" ? "fixed" : "standard"
  );
  const [onlyAssigned, setOnlyAssigned] = useState(location?.only_assigned_items ?? false);
  const [moreOpen, setMoreOpen] = useState(
    !!(
      location?.physical_width_m ||
      location?.physical_depth_m ||
      location?.physical_height_m ||
      location?.weight_capacity_kg ||
      location?.description
    )
  );
  const [width, setWidth] = useState(cm(location?.physical_width_m));
  const [depth, setDepth] = useState(cm(location?.physical_depth_m));
  const [height, setHeight] = useState(cm(location?.physical_height_m));
  const [capacity, setCapacity] = useState(
    location?.weight_capacity_kg ? String(location.weight_capacity_kg) : ""
  );
  const [description, setDescription] = useState(location?.description ?? "");
  const [errors, setErrors] = useState<Partial<Record<"name" | "code" | "form", string>>>({});

  const disabledIds = useMemo(() => {
    const out = new Set(forbiddenParents(locations, location?.id ?? null));
    for (const l of locations) if (l.purpose === "receiving") out.add(l.id);
    return out;
  }, [location?.id, locations]);

  const kind = kindId ? kinds.find((k) => k.id === kindId) : undefined;
  const parent = parentId ? byId.get(parentId) : undefined;
  const suggested = useMemo(
    () =>
      suggestLocationCode({
        parentCode: parent?.code ?? null,
        prefix: kind?.code_prefix ?? null,
        siblingCodes: (children.get(parentId) ?? [])
          .filter((l) => l.id !== location?.id)
          .map((l) => l.code),
      }),
    [children, kind?.code_prefix, location?.id, parent?.code, parentId]
  );
  const shownCode = codeTouched ? code : (suggested?.code ?? "");

  const validate = () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = t("errors.nameRequired");
    const finalCode = shownCode.trim();
    if (finalCode && (finalCode.length > 20 || !CODE_PATTERN.test(finalCode))) {
      next.code = t("errors.codeFormat");
    }
    setErrors(next);
    return !Object.keys(next).length;
  };

  const submit = (another: boolean) => {
    if (!validate()) return;
    const payload = {
      name: name.trim(),
      code: shownCode.trim() || null,
      parent_id: parentId,
      kind_id: kindId,
      can_store_inventory: holdsStock,
      ...(isReceiving
        ? {}
        : { purpose: behaviour, only_assigned_items: behaviour === "fixed" && onlyAssigned }),
      physical_width_m: meters(width),
      physical_depth_m: meters(depth),
      physical_height_m: meters(height),
      weight_capacity_kg: (() => {
        const value = Number(capacity.replace(",", "."));
        return capacity.trim() && Number.isFinite(value) && value > 0 ? value : null;
      })(),
      description: description.trim() || null,
    };
    startTransition(async () => {
      const result = location
        ? await updateLocationAction({ id: location.id, ...payload })
        : await createLocationAction(payload);
      if (!result.success) {
        const message = "error" in result ? String(result.error) : "";
        if (message === LOCATION_CODE_TAKEN || message === LOCATION_CODE_TAKEN_SAME_PARENT) {
          setErrors({ code: t("errors.codeTaken") });
        } else if (message === LOCATION_RECEIVING_LOCKED) {
          setErrors({ form: t("errors.receivingLocked") });
        } else {
          setErrors({ form: t("errors.save") });
        }
        return;
      }
      const saved = (result as { data: WarehouseLocation }).data;
      toast.success(editing ? t("saved") : t("created", { name: saved.name }));
      if (another) {
        setName("");
        setCode("");
        setCodeTouched(false);
        setErrors({});
        router.refresh();
        return;
      }
      router.push({ pathname: listPath, query: { selected: saved.id } });
      router.refresh();
    });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(false);
  };

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-background"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 md:px-6">
        <h1 className="truncate text-lg font-semibold tracking-tight">
          {editing ? t("editTitle", { name: location.name }) : t("newTitle")}
        </h1>
        <Link
          href={listHref}
          aria-label={t("cancel")}
          className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted"
        >
          <X className="size-4" />
        </Link>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-6 px-4 py-5 md:px-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-5">
            {errors.form ? (
              <p
                role="alert"
                className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {errors.form}
              </p>
            ) : null}

            <Field id="location-parent" label={t("parent")} required hint={t("parentHint")}>
              <LocationTreePicker
                id="location-parent"
                locations={locations}
                kinds={kinds}
                value={parentId}
                onChange={setParentId}
                disabledIds={disabledIds}
                allowTop
              />
            </Field>

            <Field id="location-name" label={t("name")} required error={errors.name}>
              <Input
                id="location-name"
                value={name}
                maxLength={200}
                autoFocus={!editing}
                aria-invalid={!!errors.name || undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  if (errors.name) setErrors((e) => ({ ...e, name: undefined }));
                }}
                onBlur={() => {
                  if (!name.trim() && name)
                    setErrors((e) => ({ ...e, name: t("errors.nameRequired") }));
                }}
                className="h-10"
              />
            </Field>

            <Field id="location-code" label={t("code")} hint={t("codeHint")} error={errors.code}>
              <div className="relative">
                <Input
                  id="location-code"
                  value={shownCode}
                  maxLength={20}
                  aria-invalid={!!errors.code || undefined}
                  onChange={(event) => {
                    setCodeTouched(true);
                    setCode(event.target.value.toUpperCase());
                    if (errors.code) setErrors((e) => ({ ...e, code: undefined }));
                  }}
                  className="h-10 pr-28 font-mono"
                />
                {!codeTouched && suggested ? (
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    {t("suggested")}
                  </span>
                ) : null}
              </div>
            </Field>

            <Field label={t("kind")} hint={t("kindHint")}>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("kind")}>
                <KindChip active={!kindId} onClick={() => setKindId(null)}>
                  <span className="text-muted-foreground">{t("noKind")}</span>
                </KindChip>
                {shownKinds.map((k) => (
                  <KindChip key={k.id} active={kindId === k.id} onClick={() => setKindId(k.id)}>
                    <LocationIcon icon={k.icon_name} color={k.color ?? "#64748B"} size={20} />
                    {k.name}
                  </KindChip>
                ))}
              </div>
            </Field>

            <Field label={t("holdsStock")}>
              <label className="flex min-h-10 items-center gap-3 text-sm">
                <Switch checked={holdsStock} onCheckedChange={setHoldsStock} />
                {holdsStock ? t("holdsStockYes") : t("holdsStockNo")}
              </label>
            </Field>

            <Field label={t("behaviour")}>
              {isReceiving ? (
                <p className="rounded-md border bg-muted/30 px-3 py-2.5 text-sm">
                  <b className="font-medium">{t("receiving")}</b>
                  <span className="block text-xs text-muted-foreground">{t("receivingHint")}</span>
                </p>
              ) : (
                <div className="space-y-2">
                  <div
                    className="grid gap-2 sm:grid-cols-2"
                    role="radiogroup"
                    aria-label={t("behaviour")}
                  >
                    <BehaviourCard
                      active={behaviour === "standard"}
                      title={t("standard")}
                      text={t("standardHint")}
                      onClick={() => setBehaviour("standard")}
                    />
                    <BehaviourCard
                      active={behaviour === "fixed"}
                      title={t("fixed")}
                      text={t("fixedHint")}
                      onClick={() => setBehaviour("fixed")}
                    />
                  </div>
                  {behaviour === "fixed" ? (
                    <label className="flex items-start gap-3 rounded-md border px-3 py-2.5 text-sm">
                      <Switch
                        checked={onlyAssigned}
                        onCheckedChange={setOnlyAssigned}
                        className="mt-0.5"
                      />
                      <span>
                        {t("onlyAssigned")}
                        <span className="block text-xs text-muted-foreground">
                          {t("onlyAssignedHint")}
                        </span>
                      </span>
                    </label>
                  ) : null}
                </div>
              )}
            </Field>

            <Field label="">
              <div className="rounded-md border">
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((v) => !v)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm"
                >
                  {moreOpen ? (
                    <ChevronDown className="size-4" />
                  ) : (
                    <ChevronRight className="size-4" />
                  )}
                  <b className="font-medium">{t("more")}</b>
                  <span className="truncate text-muted-foreground">· {t("moreHint")}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {t("optional")}
                  </span>
                </button>
                {moreOpen ? (
                  <div className="space-y-4 border-t px-3 py-3">
                    <div>
                      <span className="mb-1.5 block text-xs text-muted-foreground">
                        {t("dimensions")}
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        <Measure label={t("width")} value={width} onChange={setWidth} unit="cm" />
                        <Measure label={t("depth")} value={depth} onChange={setDepth} unit="cm" />
                        <Measure
                          label={t("height")}
                          value={height}
                          onChange={setHeight}
                          unit="cm"
                        />
                      </div>
                    </div>
                    <div className="max-w-[200px]">
                      <Measure
                        label={t("capacity")}
                        value={capacity}
                        onChange={setCapacity}
                        unit="kg"
                      />
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-xs text-muted-foreground">
                        {t("description")}
                      </span>
                      <Textarea
                        value={description}
                        maxLength={1000}
                        rows={3}
                        onChange={(event) => setDescription(event.target.value)}
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            </Field>
          </div>

          <aside className="hidden lg:block">
            <PreviewTree
              byId={byId}
              childIndex={children}
              kinds={kinds}
              parentId={parentId}
              editingId={location?.id ?? null}
              name={name.trim() || t("newName")}
              code={shownCode.trim()}
              kind={kind}
              title={t("previewTitle")}
              hint={
                !codeTouched && suggested?.from === "siblings" && suggested.after
                  ? t("suggestedAfter", { code: suggested.after })
                  : !codeTouched && suggested && kind?.code_prefix
                    ? t("suggestedHint", {
                        kind: kind.name,
                        prefix: kind.code_prefix,
                        parent: parent?.code ?? parent?.name ?? t("top"),
                      })
                    : null
              }
            />
          </aside>
        </div>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-3 md:px-6">
        <Button type="submit" disabled={pending} className="h-9 gap-2">
          <Save className="size-4" aria-hidden="true" />
          {pending ? t("saving") : t("save")}
        </Button>
        {!editing ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            className="h-9"
            onClick={() => submit(true)}
          >
            {t("saveAndAdd")}
          </Button>
        ) : null}
        <Button asChild type="button" variant="ghost" className="h-9">
          <Link href={listHref}>{t("cancel")}</Link>
        </Button>
      </footer>
    </form>
  );
}

function Field({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id?: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5 md:grid-cols-[180px_minmax(0,1fr)] md:gap-4">
      <label htmlFor={id} className="pt-2.5 text-sm text-muted-foreground">
        {label}
        {required ? <span className="text-destructive">*</span> : null}
      </label>
      <div className="min-w-0">
        {children}
        {error ? (
          <p role="alert" className="mt-1.5 text-xs text-destructive">
            {error}
          </p>
        ) : hint ? (
          <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}

function KindChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-md border px-2.5 text-sm",
        active ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted"
      )}
    >
      {children}
    </button>
  );
}

function BehaviourCard({
  active,
  title,
  text,
  onClick,
}: {
  active: boolean;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left",
        active ? "border-primary bg-primary/10" : "hover:bg-muted/50"
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
          active && "border-primary"
        )}
      >
        {active ? <span className="size-2 rounded-full bg-primary" /> : null}
      </span>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}

function Measure({
  label,
  value,
  onChange,
  unit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-muted-foreground">{label}</span>
      <span className="relative block">
        <Input
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, ""))}
          className="h-9 pr-9 tabular-nums"
        />
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          {unit}
        </span>
      </span>
    </label>
  );
}

/** Where the location will sit: its ancestors, its siblings and itself. */
function PreviewTree({
  byId,
  childIndex,
  kinds,
  parentId,
  editingId,
  name,
  code,
  kind,
  title,
  hint,
}: {
  byId: Map<string, WarehouseLocation>;
  childIndex: Map<string | null, WarehouseLocation[]>;
  kinds: WarehouseLocationKind[];
  parentId: string | null;
  editingId: string | null;
  name: string;
  code: string;
  kind: WarehouseLocationKind | undefined;
  title: string;
  hint: string | null;
}) {
  const kindsById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const path = locationPath(byId, parentId);
  const siblings = (childIndex.get(parentId) ?? []).filter((l) => l.id !== editingId).slice(0, 8);
  const depth = path.length;
  const line = (
    key: string,
    level: number,
    icon: ReactNode,
    label: string,
    sub: string | null,
    mine = false
  ) => (
    <div
      key={key}
      className={cn(
        "flex h-9 items-center gap-2 rounded pr-2 text-[13px]",
        mine && "bg-primary/10 font-medium shadow-[inset_2px_0_0_var(--primary)]"
      )}
      style={{ paddingLeft: 8 + level * 16 }}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {sub ? (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{sub}</span>
      ) : null}
    </div>
  );
  return (
    <div className="sticky top-0 rounded-lg border">
      <h2 className="border-b px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      <div className="p-1.5">
        {path.map((l, i) =>
          line(l.id, i, <LocationIcon {...locationLook(l, kindsById)} size={22} />, l.name, l.code)
        )}
        {siblings.map((l) =>
          line(
            l.id,
            depth,
            <LocationIcon {...locationLook(l, kindsById)} size={22} />,
            l.name,
            l.code
          )
        )}
        {line(
          "__new__",
          depth,
          <LocationIcon
            icon={kind?.icon_name ?? "Box"}
            color={kind?.color ?? "#64748B"}
            size={22}
          />,
          name,
          code || null,
          true
        )}
      </div>
      {hint ? <p className="border-t px-3 py-2.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
