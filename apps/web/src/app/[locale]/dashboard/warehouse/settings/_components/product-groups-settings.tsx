"use client";

import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import {
  archiveProductGroupAction,
  createProductGroupAction,
  updateProductGroupAction,
} from "@/app/actions/warehouse/inventory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  InventoryCustomFieldDefinition,
  InventoryProductGroupRow,
  InventoryProductGroupSettings,
} from "@/lib/warehouse/inventory-types";
import { resolveProductGroup } from "@/lib/warehouse/product-groups";

type UnitOption = { id: string; code: string; name: string };

type ProductType = NonNullable<InventoryProductGroupSettings["default_product_type"]>;
const PRODUCT_TYPES: ProductType[] = ["stocked", "consumable", "service"];

type Draft = {
  id: string | null;
  parent_id: string | null;
  name: string;
  description: string;
  color: string;
  default_product_type: ProductType | "";
  default_unit_id: string;
  /** "" inherits from the main group (subgroups only). */
  require_supplier: "" | "yes" | "no";
  fields: Map<string, boolean>;
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 pr-9 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function emptyDraft(parentId: string | null): Draft {
  return {
    id: null,
    parent_id: parentId,
    name: "",
    description: "",
    color: "",
    default_product_type: "",
    default_unit_id: "",
    require_supplier: parentId ? "" : "no",
    fields: new Map(),
  };
}

function draftFromGroup(group: InventoryProductGroupRow): Draft {
  const supplier = group.settings.require_supplier;
  return {
    id: group.id,
    parent_id: group.parent_id,
    name: group.name,
    description: group.description ?? "",
    color: group.color ?? "",
    default_product_type: group.settings.default_product_type ?? "",
    default_unit_id: group.settings.default_unit_id ?? "",
    require_supplier:
      supplier === true ? "yes" : supplier === false ? "no" : group.parent_id ? "" : "no",
    fields: new Map(group.fields.map((field) => [field.field_id, field.is_required])),
  };
}

/** Starting groups taken from AutoStacja, added in one click when the list is empty. */
const EXAMPLE_GROUPS: Array<{
  name: string;
  settings: InventoryProductGroupSettings;
  subgroups?: string[];
}> = [
  { name: "Towary z importu", settings: { default_product_type: "stocked" } },
  { name: "Oryginalne z VGP", settings: { default_product_type: "stocked" } },
  { name: "Spoza VGP", settings: { default_product_type: "stocked" } },
  {
    name: "Materiały lakiernicze",
    settings: { default_product_type: "consumable" },
    subgroups: ["z VGP", "spoza VGP"],
  },
];

export function ProductGroupsSettings({
  groups,
  customFields,
  units,
  canManage,
}: {
  groups: InventoryProductGroupRow[];
  customFields: InventoryCustomFieldDefinition[];
  units: UnitOption[];
  canManage: boolean;
}) {
  const t = useTranslations("warehouseInventory.productGroups");
  const [rows, setRows] = useState(groups);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toArchive, setToArchive] = useState<InventoryProductGroupRow | null>(null);
  const [isPending, startTransition] = useTransition();

  const productFields = useMemo(
    () => customFields.filter((field) => field.entity_type === "product"),
    [customFields]
  );
  const fieldName = (id: string) => productFields.find((field) => field.id === id)?.name ?? "";
  const unitLabel = (id: string | undefined) => {
    const unit = units.find((item) => item.id === id);
    return unit ? `${unit.code} (${unit.name})` : "";
  };
  const mainGroups = rows.filter((group) => !group.parent_id);
  const subgroupsOf = (id: string) => rows.filter((group) => group.parent_id === id);
  const parentOfDraft = draft?.parent_id
    ? rows.find((group) => group.id === draft.parent_id)
    : null;

  const typeLabel = (type: ProductType) => t(`types.${type}`);

  const reload = (next: InventoryProductGroupRow[]) => setRows(next);

  const save = () => {
    if (!draft) return;
    const settings = {
      default_product_type: draft.default_product_type || null,
      default_unit_id: draft.default_unit_id || null,
      require_supplier: draft.require_supplier === "" ? null : draft.require_supplier === "yes",
    };
    const fields = [...draft.fields.entries()].map(([field_id, is_required]) => ({
      field_id,
      is_required,
    }));
    const payload = {
      name: draft.name,
      description: draft.description || null,
      color: draft.color || null,
      settings,
      fields,
    };
    startTransition(async () => {
      const result = draft.id
        ? await updateProductGroupAction({ id: draft.id, ...payload })
        : await createProductGroupAction({ parent_id: draft.parent_id, ...payload });
      if (!result.success || !("data" in result)) {
        toast.error("error" in result ? result.error : t("saveFailed"));
        return;
      }
      const saved: InventoryProductGroupRow = {
        id: result.data.id,
        parent_id: draft.parent_id,
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        color: draft.color || null,
        sort_order: 0,
        settings: {
          ...(settings.default_product_type
            ? { default_product_type: settings.default_product_type }
            : {}),
          ...(settings.default_unit_id ? { default_unit_id: settings.default_unit_id } : {}),
          ...(settings.require_supplier !== null
            ? { require_supplier: settings.require_supplier }
            : {}),
        },
        fields: fields.map((field, index) => ({ ...field, sort_order: index })),
        product_count: rows.find((group) => group.id === result.data.id)?.product_count ?? 0,
      };
      reload(
        draft.id ? rows.map((group) => (group.id === saved.id ? saved : group)) : [...rows, saved]
      );
      toast.success(draft.id ? t("saved") : t("created", { name: saved.name }));
      setDraft(null);
    });
  };

  const archive = () => {
    if (!toArchive) return;
    const group = toArchive;
    startTransition(async () => {
      const result = await archiveProductGroupAction({ id: group.id });
      if (!result.success) {
        toast.error("error" in result ? result.error : t("removeFailed"));
        return;
      }
      reload(rows.filter((row) => row.id !== group.id));
      toast.success(t("removed", { name: group.name }));
      setToArchive(null);
    });
  };

  const addExamples = () => {
    startTransition(async () => {
      const created: InventoryProductGroupRow[] = [];
      for (const example of EXAMPLE_GROUPS) {
        if (rows.some((row) => !row.parent_id && row.name === example.name)) continue;
        const result = await createProductGroupAction({
          name: example.name,
          settings: example.settings,
          fields: [],
        });
        if (!result.success || !("data" in result)) {
          toast.error("error" in result ? result.error : t("saveFailed"));
          break;
        }
        const parentId = result.data.id;
        created.push({
          id: parentId,
          parent_id: null,
          name: example.name,
          description: null,
          color: null,
          sort_order: 0,
          settings: example.settings,
          fields: [],
          product_count: 0,
        });
        for (const name of example.subgroups ?? []) {
          const sub = await createProductGroupAction({
            parent_id: parentId,
            name,
            settings: {},
            fields: [],
          });
          if (sub.success && "data" in sub) {
            created.push({
              id: sub.data.id,
              parent_id: parentId,
              name,
              description: null,
              color: null,
              sort_order: 0,
              settings: {},
              fields: [],
              product_count: 0,
            });
          }
        }
      }
      reload([...rows, ...created]);
      if (created.length) toast.success(t("examplesAdded", { count: created.length }));
    });
  };

  const summary = (group: InventoryProductGroupRow) => {
    const effective = resolveProductGroup(rows, group.id);
    const settings = effective?.settings ?? {};
    const badges: string[] = [];
    if (settings.default_product_type) badges.push(typeLabel(settings.default_product_type));
    if (settings.default_unit_id) badges.push(unitLabel(settings.default_unit_id));
    if (settings.require_supplier) badges.push(t("requiresSupplier"));
    const fieldCount = effective?.fields.length ?? 0;
    if (fieldCount) badges.push(t("fieldCount", { count: fieldCount }));
    return badges;
  };

  const groupRow = (group: InventoryProductGroupRow, isSub: boolean) => (
    <div
      key={group.id}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 ${isSub ? "pl-7" : ""}`}
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full border border-border"
        style={group.color ? { backgroundColor: group.color, borderColor: group.color } : undefined}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={isSub ? "text-sm" : "text-sm font-medium"}>{group.name}</span>
          <span className="text-xs text-muted-foreground">
            {t("productCount", { count: group.product_count })}
          </span>
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {summary(group).map((badge) => (
            <Badge key={badge} variant="secondary" className="font-normal">
              {badge}
            </Badge>
          ))}
        </div>
      </div>
      {canManage ? (
        <div className="flex items-center gap-1">
          {!isSub ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={t("addSubgroup")}
                  onClick={() => setDraft(emptyDraft(group.id))}
                  disabled={isPending}
                >
                  <FolderPlus className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("addSubgroup")}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={t("edit")}
                onClick={() => setDraft(draftFromGroup(group))}
                disabled={isPending}
              >
                <Pencil className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("edit")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                aria-label={t("remove")}
                onClick={() => setToArchive(group)}
                disabled={isPending}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("remove")}</TooltipContent>
          </Tooltip>
        </div>
      ) : null}
    </div>
  );

  const inheritedFieldIds = new Set(parentOfDraft?.fields.map((field) => field.field_id) ?? []);
  const archiveHasSubgroups = toArchive ? subgroupsOf(toArchive.id).length > 0 : false;

  return (
    <TooltipProvider delayDuration={300}>
      <section className="mx-auto grid w-full max-w-7xl gap-4 px-4 md:px-6">
        <div className="grid gap-4 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-medium">{t("title")}</h2>
              <p className="max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
            </div>
            {canManage ? (
              <Button type="button" size="sm" onClick={() => setDraft(emptyDraft(null))}>
                <Plus className="mr-2 h-4 w-4" />
                {t("add")}
              </Button>
            ) : null}
          </div>

          {mainGroups.length === 0 ? (
            <div className="grid justify-items-start gap-3 rounded-md border border-dashed p-4">
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
              {canManage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addExamples}
                  disabled={isPending}
                >
                  {t("addExamples")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="divide-y rounded-md border px-3">
              {mainGroups.map((group) => (
                <div key={group.id}>
                  {groupRow(group, false)}
                  {subgroupsOf(group.id).map((sub) => groupRow(sub, true))}
                </div>
              ))}
            </div>
          )}
        </div>

        <Dialog open={!!draft} onOpenChange={(open) => (!open ? setDraft(null) : null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            {draft ? (
              <form
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  save();
                }}
              >
                <DialogHeader>
                  <DialogTitle>
                    {draft.id
                      ? t("editTitle", { name: draft.name })
                      : parentOfDraft
                        ? t("newSubgroupTitle", { parent: parentOfDraft.name })
                        : t("newTitle")}
                  </DialogTitle>
                  <DialogDescription>
                    {parentOfDraft
                      ? t("subgroupHint", { parent: parentOfDraft.name })
                      : t("mainHint")}
                  </DialogDescription>
                </DialogHeader>

                <div className="grid gap-1.5">
                  <Label htmlFor="group-name">{t("name")}</Label>
                  <Input
                    id="group-name"
                    value={draft.name}
                    maxLength={80}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    autoFocus
                  />
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="group-description">{t("descriptionLabel")}</Label>
                  <Textarea
                    id="group-description"
                    value={draft.description}
                    maxLength={500}
                    rows={2}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="group-type">{t("defaultType")}</Label>
                    <select
                      id="group-type"
                      className={selectClass}
                      value={draft.default_product_type}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          default_product_type: event.target.value as ProductType | "",
                        })
                      }
                    >
                      <option value="">
                        {parentOfDraft
                          ? t("inherit", {
                              value: parentOfDraft.settings.default_product_type
                                ? typeLabel(parentOfDraft.settings.default_product_type)
                                : t("none"),
                            })
                          : t("none")}
                      </option>
                      {PRODUCT_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {typeLabel(type)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="group-unit">{t("defaultUnit")}</Label>
                    <select
                      id="group-unit"
                      className={selectClass}
                      value={draft.default_unit_id}
                      onChange={(event) =>
                        setDraft({ ...draft, default_unit_id: event.target.value })
                      }
                    >
                      <option value="">
                        {parentOfDraft
                          ? t("inherit", {
                              value: unitLabel(parentOfDraft.settings.default_unit_id) || t("none"),
                            })
                          : t("none")}
                      </option>
                      {units.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.code} ({unit.name})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="group-supplier">{t("requireSupplier")}</Label>
                  <select
                    id="group-supplier"
                    className={selectClass}
                    value={draft.require_supplier}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        require_supplier: event.target.value as Draft["require_supplier"],
                      })
                    }
                  >
                    {parentOfDraft ? (
                      <option value="">
                        {t("inherit", {
                          value: parentOfDraft.settings.require_supplier ? t("yes") : t("no"),
                        })}
                      </option>
                    ) : null}
                    <option value="no">{t("supplierOptional")}</option>
                    <option value="yes">{t("supplierRequired")}</option>
                  </select>
                  <p className="text-xs text-muted-foreground">{t("requireSupplierHint")}</p>
                </div>

                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium">{t("fields")}</legend>
                  <p className="text-xs text-muted-foreground">{t("fieldsHint")}</p>
                  {productFields.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("noFields")}</p>
                  ) : (
                    <div className="divide-y rounded-md border">
                      {productFields.map((field) => {
                        const inherited = inheritedFieldIds.has(field.id);
                        const checked = inherited || draft.fields.has(field.id);
                        return (
                          <div key={field.id} className="flex items-center gap-3 px-3 py-2">
                            <Checkbox
                              id={`group-field-${field.id}`}
                              checked={checked}
                              disabled={inherited}
                              onCheckedChange={(value) => {
                                const next = new Map(draft.fields);
                                if (value) next.set(field.id, false);
                                else next.delete(field.id);
                                setDraft({ ...draft, fields: next });
                              }}
                            />
                            <Label
                              htmlFor={`group-field-${field.id}`}
                              className="flex-1 text-sm font-normal"
                            >
                              {field.name}
                              {inherited ? (
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {t("fromMainGroup")}
                                </span>
                              ) : null}
                            </Label>
                            {checked && !inherited ? (
                              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                <Checkbox
                                  checked={draft.fields.get(field.id) ?? false}
                                  onCheckedChange={(value) => {
                                    const next = new Map(draft.fields);
                                    next.set(field.id, value === true);
                                    setDraft({ ...draft, fields: next });
                                  }}
                                  aria-label={t("requiredField", { name: fieldName(field.id) })}
                                />
                                {t("required")}
                              </label>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </fieldset>

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                    {t("cancel")}
                  </Button>
                  <Button type="submit" disabled={isPending || !draft.name.trim()}>
                    {draft.id ? t("save") : t("create")}
                  </Button>
                </DialogFooter>
              </form>
            ) : null}
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={!!toArchive}
          onOpenChange={(open) => (!open ? setToArchive(null) : null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("removeTitle", { name: toArchive?.name ?? "" })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {archiveHasSubgroups
                  ? t("removeHasSubgroups")
                  : t("removeDescription", { count: toArchive?.product_count ?? 0 })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              {!archiveHasSubgroups ? (
                <AlertDialogAction
                  onClick={(event) => {
                    event.preventDefault();
                    archive();
                  }}
                  disabled={isPending}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {t("removeConfirm", { name: toArchive?.name ?? "" })}
                </AlertDialogAction>
              ) : null}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    </TooltipProvider>
  );
}
