"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { DragEvent, ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Layers,
  Plus,
  RotateCw,
  Star,
  Tag,
  X,
} from "lucide-react";
import NextLink from "next/link";
import { useRouter as useAppRouter, useSearchParams } from "next/navigation";
import { toast } from "react-toastify";
import { Link, useRouter } from "@/i18n/navigation";
import {
  addInventoryVariantCodeAction,
  generateInventoryVariantsAction,
  removeInventoryVariantCodeAction,
  saveInventoryProductAction,
  setProductGroupAction,
  updateInventoryProductImagesAction,
  updateInventoryVariantAction,
  updateInventoryVariantOptionsAction,
  registerInventoryItemImageAction,
} from "@/app/actions/warehouse/inventory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { useInventoryImageUploads } from "@/hooks/queries/warehouse/use-inventory-image-uploads";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { resolveProductGroup } from "@/lib/warehouse/product-groups";
import type {
  InventoryCustomFieldDefinition,
  InventoryMasterDataRow,
  InventoryProductDetail,
  InventoryProductGroupRow,
  InventoryProductImageRow,
  InventoryProductUnitConversionRow,
  InventoryTaxRateRow,
  InventoryVariantCodeRow,
} from "@/lib/warehouse/inventory-types";
import { cn } from "@/utils";
import { InventoryRichTextFormField } from "../../../_components/inventory-rich-text";
import { inventoryProductKeys } from "../../../_components/inventory-product-query";
import {
  FieldError,
  FoldCard,
  FormCard,
  FormField,
  SavedMark,
  SectionNav,
  Segmented,
  type SectionStatus,
} from "../../../new/_components/product-form-parts";
import { safeReturnPath, useLeaveGuard } from "../../../_components/unsaved-changes";
import { ProductGroupDialog } from "../../../new/_components/product-group-dialog";
import { ProductPhotoUploadState } from "../../../new/_components/product-photo-upload-state";
import {
  formatMoney,
  kindFromProductType,
  parseMoney,
  priceSummary,
  productTypeFor,
  trackingFromProductType,
  type ProductKind,
  type ProductTracking,
} from "../../../new/_components/product-form-utils";
import { CrmItemSuppliersPanel } from "./crm-item-suppliers-panel";

type UnitOption = { id: string; code: string; name: string };
type ProductStatus = "active" | "discontinued" | "archived";
type VariantDraft = {
  sku: string;
  name: string;
  status: ProductStatus;
  barcode: string;
  purchase_price: string;
  sales_price: string;
  price_currency: string;
  reorder_point: string;
  default_supplier_id: string;
  options_text: string;
};
/** A variant added on this page, saved together with the product. */
type NewVariantDraft = VariantDraft & { key: string };

type ConversionDraft = InventoryProductUnitConversionRow & { draftId: string; factorText: string };

type SectionId =
  | "basics"
  | "photos"
  | "prices"
  | "fields"
  | "codes"
  | "stock"
  | "variants"
  | "units"
  | "dimensions"
  | "suppliers"
  | "accounting"
  | "description";

type FormIssue = { section: SectionId; field?: string; message: string };

const FOLD_SECTIONS: SectionId[] = [
  "units",
  "dimensions",
  "suppliers",
  "accounting",
  "description",
];

const selectClass =
  "h-10 rounded-md border border-input bg-background px-3 pr-9 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type DroppedFileSystemEntry = {
  isFile: boolean;
  isDirectory: boolean;
  file?: (success: (file: File) => void, error?: (error: DOMException) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: DroppedFileSystemEntry[]) => void,
      error?: (error: DOMException) => void
    ) => void;
  };
};

type DataTransferItemWithEntry = DataTransferItem & {
  webkitGetAsEntry?: () => DroppedFileSystemEntry | null;
};

function n(value: number | null | undefined) {
  return value == null ? "" : String(value);
}

function textOrNull(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim();
  return text || null;
}

function numberOrNull(value: FormDataEntryValue | string | null) {
  const text = String(value ?? "")
    .replace(/\s/g, "")
    .replace(",", ".");
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function formatVariantOptions(
  options: InventoryProductDetail["variants"][number]["option_values"] | undefined
) {
  return (options ?? [])
    .map((option) => `${option.option_group_name}: ${option.value}`)
    .join(" | ");
}

function parseVariantOptions(value: string) {
  return value
    .split("|")
    .map((part) => {
      const [name, ...rest] = part.split(":");
      return { name: name?.trim() ?? "", value: rest.join(":").trim() };
    })
    .filter((option) => option.name && option.value);
}

function safeParseTokens(value: string) {
  if (!value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
  } catch {
    // Legacy comma-separated values are still accepted.
  }
  return value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function filesFromEntry(entry: DroppedFileSystemEntry): Promise<File[]> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) =>
      entry.file?.(
        (file) => resolve([file]),
        () => resolve([])
      )
    );
  }
  if (!entry.isDirectory || !entry.createReader) return [];
  const reader = entry.createReader();
  const files: File[] = [];
  while (true) {
    const entries = await new Promise<DroppedFileSystemEntry[]>((resolve) =>
      reader.readEntries(resolve, () => resolve([]))
    );
    if (entries.length === 0) break;
    const nested = await Promise.all(entries.map(filesFromEntry));
    files.push(...nested.flat());
  }
  return files;
}

async function imageFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const entries: DroppedFileSystemEntry[] = [];
  for (const item of Array.from(dataTransfer.items ?? [])) {
    const entry = (item as DataTransferItemWithEntry).webkitGetAsEntry?.() as
      | DroppedFileSystemEntry
      | null
      | undefined;
    if (entry) entries.push(entry);
  }
  if (entries.length === 0) return Array.from(dataTransfer.files ?? []);
  const files = await Promise.all(entries.map(filesFromEntry));
  return files.flat();
}

function customFieldPayload(
  field: InventoryCustomFieldDefinition,
  value: string | boolean | string[],
  target: { product_id?: string | null; variant_id?: string | null }
) {
  const base = {
    field_id: field.id,
    product_id: target.product_id ?? null,
    variant_id: target.variant_id ?? null,
    lot_id: null,
    serial_id: null,
  };
  if (field.field_type === "boolean") return { ...base, value_boolean: Boolean(value) };
  if (field.field_type === "number") {
    // An emptied number field clears the value instead of saving 0.
    if (typeof value === "string" && !value.trim()) return base;
    const number = Number(String(value).replace(",", "."));
    return Number.isFinite(number) ? { ...base, value_number: number } : base;
  }
  if (field.field_type === "date") return value ? { ...base, value_date: String(value) } : base;
  if (field.field_type === "multi_select") {
    const tokens = Array.isArray(value) ? value : safeParseTokens(String(value));
    return tokens.length ? { ...base, value_json: tokens } : base;
  }
  return value ? { ...base, value_text: String(value) } : base;
}

function variantDraftOf(variant: InventoryProductDetail["variants"][number]): VariantDraft {
  return {
    sku: variant.sku,
    name: variant.name,
    status: (variant.status as ProductStatus) ?? "active",
    barcode: variant.barcode ?? "",
    purchase_price: n(variant.purchase_price),
    sales_price: n(variant.sales_price),
    price_currency: variant.price_currency ?? "PLN",
    reorder_point: n(variant.reorder_point),
    default_supplier_id: variant.default_supplier_id ?? "",
    options_text: formatVariantOptions(variant.option_values),
  };
}

const sameDraft = (a: VariantDraft, b: VariantDraft) =>
  (Object.keys(a) as Array<keyof VariantDraft>).every(
    (key) => String(a[key]).trim() === String(b[key]).trim()
  );

/**
 * Editing a product, in the same layout as creating one: sections in cards, a
 * list of sections with the save button beside them, optional parts folded.
 * Product data and variants save together with one button; photos, other codes
 * and CRM suppliers save at once, because they are separate records.
 */
type EditClientProps = {
  product: InventoryProductDetail;
  units: UnitOption[];
  brands: InventoryMasterDataRow[];
  manufacturers: InventoryMasterDataRow[];
  taxRates: InventoryTaxRateRow[];
  customFields: InventoryCustomFieldDefinition[];
  groups: InventoryProductGroupRow[];
  canUseCrm: boolean;
  /** Number of an open stock count (CNT-…) this product is counted in, if any:
   * its unit, type, status and SKUs stay as they are until it closes. */
  openCountNumber?: string | null;
};

/**
 * The edit page. "Odrzuć" in the unsaved-changes bar starts the form over:
 * at once from what the page has, and again once the page has reloaded the
 * product (photos, codes and suppliers saved meanwhile included).
 */
export function InventoryProductEditClient(props: EditClientProps) {
  const router = useRouter();
  const [formKey, setFormKey] = useState(0);
  const reloading = useRef(false);
  useEffect(() => {
    if (!reloading.current) return;
    reloading.current = false;
    setFormKey((key) => key + 1);
  }, [props.product]);
  return (
    <ProductEditForm
      key={formKey}
      {...props}
      onDiscard={() => {
        reloading.current = true;
        setFormKey((key) => key + 1);
        router.refresh();
      }}
    />
  );
}

function ProductEditForm({
  product,
  units,
  brands,
  manufacturers,
  taxRates,
  customFields,
  groups,
  canUseCrm,
  openCountNumber = null,
  onDiscard,
}: EditClientProps & { onDiscard: () => void }) {
  const countLocked = Boolean(openCountNumber);
  const t = useTranslations("warehouseInventory.edit");
  const tf = useTranslations("warehouseInventory.productForm");
  const te = useTranslations("warehouseInventory.productForm.editForm");
  const tc = useTranslations("warehouseInventory.common");
  const tCreate = useTranslations("warehouseInventory.create");
  const router = useRouter();
  const appRouter = useAppRouter();
  const searchParams = useSearchParams();
  // Opened from the list's panel: saving or cancelling goes back to that list.
  const returnTo = safeReturnPath(searchParams.get("wroc"));
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<FormIssue[]>([]);
  const [openFolds, setOpenFolds] = useState<Set<SectionId>>(new Set());

  const [name, setName] = useState(product.name);
  const [status, setStatus] = useState<ProductStatus>(
    (["active", "discontinued", "archived"] as const).includes(product.status as ProductStatus)
      ? (product.status as ProductStatus)
      : "active"
  );
  const [unitId, setUnitId] = useState(product.base_unit_id);
  const [kind, setKind] = useState<ProductKind>(kindFromProductType(product.product_type));
  const [tracking, setTracking] = useState<ProductTracking>(
    trackingFromProductType(product.product_type)
  );
  // A type the form cannot show (e.g. a bundle) is kept until Typ or Śledzenie is changed.
  const [typeTouched, setTypeTouched] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(product.group_id ?? null);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [tags, setTags] = useState(product.tags ?? []);

  const [images, setImages] = useState((product.images ?? []).filter((image) => !image.variant_id));
  const [variantImages, setVariantImages] = useState(
    (product.images ?? []).filter((image) => image.variant_id)
  );
  const [codes, setCodes] = useState<InventoryVariantCodeRow[]>(product.codes ?? []);
  const [codeDraft, setCodeDraft] = useState("");
  const [unitConversions, setUnitConversions] = useState<ConversionDraft[]>(
    (product.unit_conversions ?? []).map((conversion) => ({
      ...conversion,
      draftId: conversion.id,
      factorText: String(conversion.factor),
    }))
  );

  const originalDrafts = useMemo(
    () =>
      Object.fromEntries(product.variants.map((variant) => [variant.id, variantDraftOf(variant)])),
    [product.variants]
  );
  const [variantDrafts, setVariantDrafts] = useState<Record<string, VariantDraft>>(originalDrafts);
  // Variants saved while part of the save failed come back on refresh: give them drafts too.
  useEffect(() => {
    setVariantDrafts((current) => ({ ...originalDrafts, ...current }));
  }, [originalDrafts]);
  const storedHasVariants = product.variant_count > 1 || product.variants.length > 1;
  // A simple product being turned into one with variants (its own variant becomes the first).
  const [convertingToVariants, setConvertingToVariants] = useState(false);
  const [newVariants, setNewVariants] = useState<NewVariantDraft[]>([]);
  const hasVariants = storedHasVariants || convertingToVariants;
  const defaultVariant =
    product.variants.find((variant) => variant.id === product.default_variant_id) ??
    product.variants.find((variant) => variant.is_default) ??
    product.variants[0] ??
    null;
  const simple = !hasVariants && defaultVariant ? variantDrafts[defaultVariant.id] : null;

  const productCustomFields = customFields.filter((field) => field.entity_type === "product");
  const variantCustomFields = customFields.filter((field) => field.entity_type === "variant");

  const selectedTaxPresetId =
    taxRates.find(
      (tax) =>
        tax.code === product.tax_code &&
        Number(tax.rate_percent) === Number(product.tax_rate_percent)
    )?.id ?? "";
  const [taxRateId, setTaxRateId] = useState(selectedTaxPresetId);
  // Rates outside the list (typed by hand earlier) are kept until another rate is picked.
  const [taxTouched, setTaxTouched] = useState(false);
  const taxRate = taxRates.find((tax) => tax.id === taxRateId) ?? null;
  const vatPercent = taxTouched
    ? (taxRate?.rate_percent ?? null)
    : (taxRate?.rate_percent ?? product.tax_rate_percent ?? null);

  const [productCustomTokens, setProductCustomTokens] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      productCustomFields
        .filter((field) => field.field_type === "multi_select")
        .map((field) => [field.id, safeParseTokens(product.custom_field_values?.[field.id] ?? "")])
    )
  );
  const [variantCustomValues, setVariantCustomValues] = useState<
    Record<string, Record<string, string>>
  >(() =>
    Object.fromEntries(
      product.variants.map((variant) => [variant.id, { ...(variant.custom_field_values ?? {}) }])
    )
  );

  // ---- Unsaved changes ----

  // Typed fields mark the form changed through their change events; the
  // controlled ones (selects, lists, variants) through what they hold.
  const [touched, setTouched] = useState(false);
  const stateSignature = JSON.stringify([
    name,
    status,
    unitId,
    kind,
    tracking,
    groupId,
    tags,
    unitConversions,
    variantDrafts,
    newVariants,
    convertingToVariants,
    taxRateId,
    productCustomTokens,
    variantCustomValues,
  ]);
  const baseline = useRef<string | null>(null);
  if (baseline.current === null) baseline.current = stateSignature;
  const dirty = touched || stateSignature !== baseline.current;
  const markClean = () => {
    setTouched(false);
    baseline.current = null;
  };
  const leaveGuard = useLeaveGuard(dirty);

  // Sections that save at once say so for a moment after each save.
  const [savedSection, setSavedSection] = useState<string | null>(null);
  const savedTimer = useRef<number | undefined>(undefined);
  const markSaved = useCallback((section: string) => {
    window.clearTimeout(savedTimer.current);
    setSavedSection(section);
    savedTimer.current = window.setTimeout(() => setSavedSection(null), 4000);
  }, []);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  // ---- Group: its fields and what it requires ----

  const group = useMemo(() => resolveProductGroup(groups, groupId), [groupId, groups]);
  const groupRow = groups.find((item) => item.id === groupId) ?? null;
  const groupParent = groupRow?.parent_id
    ? (groups.find((item) => item.id === groupRow.parent_id) ?? null)
    : null;
  const groupLabel = groupRow
    ? groupParent
      ? `${groupParent.name} / ${groupRow.name}`
      : groupRow.name
    : null;
  const requiredGroupFieldIds = new Set(
    (group?.fields ?? []).filter((field) => field.is_required).map((field) => field.field_id)
  );
  const isFieldRequired = (field: InventoryCustomFieldDefinition) =>
    field.is_required || requiredGroupFieldIds.has(field.id);
  const isService = kind === "service";

  const prices = priceSummary(
    parseMoney(simple?.purchase_price),
    parseMoney(simple?.sales_price),
    vatPercent
  );

  // ---- Issues ----

  const fieldError = (field: string) => issues.find((issue) => issue.field === field)?.message;
  const clearFieldError = (field: string) =>
    setIssues((current) => current.filter((issue) => issue.field !== field));
  const sectionIssues = (section: SectionId) => issues.filter((issue) => issue.section === section);
  const statusOf = (section: SectionId, filled: boolean): SectionStatus =>
    sectionIssues(section).length > 0 ? "error" : filled ? "done" : "empty";

  const focusIssue = (issue: FormIssue) => {
    if (FOLD_SECTIONS.includes(issue.section)) {
      setOpenFolds((current) => new Set(current).add(issue.section));
    }
    window.requestAnimationFrame(() => {
      const target =
        (issue.field && document.getElementById(`field-${issue.field}`)) ||
        document.getElementById(`section-${issue.section}`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      (target as HTMLElement | null)?.focus({ preventScroll: true });
    });
  };

  // The card's "Uzupełnij" links open the form at the section to fill in.
  const focusIssueRef = useRef(focusIssue);
  focusIssueRef.current = focusIssue;
  useEffect(() => {
    const match = /^#section-([a-z]+)$/.exec(window.location.hash);
    if (match) focusIssueRef.current({ section: match[1] as SectionId, message: "" });
  }, []);

  const fold = (section: SectionId) => ({
    open: openFolds.has(section),
    onOpenChange: (open: boolean) =>
      setOpenFolds((current) => {
        const next = new Set(current);
        if (open) next.add(section);
        else next.delete(section);
        return next;
      }),
  });

  const updateVariantDraft = (variantId: string, patch: Partial<VariantDraft>) =>
    setVariantDrafts((drafts) => ({ ...drafts, [variantId]: { ...drafts[variantId], ...patch } }));

  const updateNewVariant = (key: string, patch: Partial<VariantDraft>) =>
    setNewVariants((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  /** Adds an empty variant row, with the prices of the last variant to start from. */
  const addVariantRow = () => {
    const last =
      newVariants[newVariants.length - 1] ??
      (product.variants.length
        ? variantDrafts[product.variants[product.variants.length - 1].id]
        : undefined);
    const key = crypto.randomUUID();
    setNewVariants((rows) => [
      ...rows,
      {
        key,
        sku: "",
        name: "",
        status: "active",
        barcode: "",
        purchase_price: last?.purchase_price ?? "",
        sales_price: last?.sales_price ?? "",
        price_currency: last?.price_currency || "PLN",
        reorder_point: last?.reorder_point ?? "",
        default_supplier_id: "",
        options_text: "",
      },
    ]);
    clearFieldError("variants-new");
    window.requestAnimationFrame(() =>
      document.getElementById(`field-new-variant-${key}`)?.focus()
    );
  };

  const removeVariantRow = (key: string) => {
    setNewVariants((rows) => rows.filter((row) => row.key !== key));
    clearFieldError(`new-variant-${key}`);
  };

  const startConvertingToVariants = () => {
    if (defaultVariant && !variantDrafts[defaultVariant.id]?.name.trim()) {
      updateVariantDraft(defaultVariant.id, { name });
    }
    setConvertingToVariants(true);
    if (newVariants.length === 0) addVariantRow();
    window.requestAnimationFrame(() =>
      document.getElementById("section-variants")?.scrollIntoView({ behavior: "smooth" })
    );
  };

  const cancelConverting = () => {
    setConvertingToVariants(false);
    setNewVariants([]);
    setIssues((current) => current.filter((issue) => issue.section !== "variants"));
  };

  const setVariantCustomValue = (variantId: string, fieldId: string, value: string) =>
    setVariantCustomValues((current) => ({
      ...current,
      [variantId]: { ...(current[variantId] ?? {}), [fieldId]: value },
    }));

  // ---- Validation and saving ----

  const validate = (formData: FormData): FormIssue[] => {
    const found: FormIssue[] = [];
    if (!name.trim()) found.push({ section: "basics", field: "name", message: tf("errors.name") });
    if (simple && !simple.sku.trim()) {
      found.push({ section: "basics", field: "sku", message: tf("errors.sku") });
    }
    if (!unitId) found.push({ section: "basics", field: "unit", message: tf("errors.unit") });
    if (hasVariants) {
      for (const variant of product.variants) {
        const draft = variantDrafts[variant.id];
        if (draft && !draft.sku.trim()) {
          found.push({
            section: "variants",
            field: `variant-${variant.id}`,
            message: tf("errors.variantSku", { name: draft.name || variant.name }),
          });
        }
      }
      newVariants.forEach((row, index) => {
        if (!row.sku.trim()) {
          found.push({
            section: "variants",
            field: `new-variant-${row.key}`,
            message: te("newVariantSku", { number: index + 1 }),
          });
        }
      });
      const skus = [
        ...product.variants.map((variant) => variantDrafts[variant.id]?.sku ?? ""),
        ...newVariants.map((row) => row.sku),
      ]
        .map((sku) => sku.trim().toLowerCase())
        .filter(Boolean);
      const repeated = skus.find((sku, index) => skus.indexOf(sku) !== index);
      if (repeated) {
        found.push({
          section: "variants",
          message: te("variantSkuRepeated", { sku: repeated.toUpperCase() }),
        });
      }
      if (convertingToVariants && newVariants.length === 0) {
        found.push({ section: "variants", field: "variants-new", message: te("addOneVariant") });
      }
    }
    for (const field of productCustomFields) {
      if (!isFieldRequired(field) || field.field_type === "boolean") continue;
      const filled =
        field.field_type === "multi_select"
          ? (productCustomTokens[field.id] ?? []).length > 0
          : Boolean(String(formData.get(`custom_field_${field.id}`) ?? "").trim());
      if (!filled) {
        found.push({
          section: "fields",
          field: `custom-${field.id}`,
          message: tf("errors.customField", { name: field.name }),
        });
      }
    }
    return found;
  };

  const save = (formData: FormData) => {
    setMessage(null);
    const found = validate(formData);
    setIssues(found);
    if (found.length > 0) {
      focusIssue(found[0]);
      return;
    }

    startTransition(async () => {
      const customFieldValues = [
        ...productCustomFields.map((field) =>
          customFieldPayload(
            field,
            field.field_type === "multi_select"
              ? (productCustomTokens[field.id] ?? [])
              : field.field_type === "boolean"
                ? formData.get(`custom_field_${field.id}`) === "on"
                : String(formData.get(`custom_field_${field.id}`) ?? ""),
            { product_id: product.id }
          )
        ),
        ...product.variants.flatMap((variant) =>
          variantCustomFields.map((field) => {
            const raw = variantCustomValues[variant.id]?.[field.id] ?? "";
            return customFieldPayload(
              field,
              field.field_type === "boolean" ? raw === "true" || raw === "Yes" : raw,
              { variant_id: variant.id }
            );
          })
        ),
      ];

      const result = await saveInventoryProductAction({
        id: product.id,
        name: name.trim(),
        description: textOrNull(formData.get("description")),
        status,
        product_type: typeTouched ? productTypeFor(kind, tracking) : product.product_type,
        base_unit_id: unitId,
        returnable: formData.get("returnable") === "on",
        brand_name: textOrNull(formData.get("brand_name")),
        manufacturer_name: textOrNull(formData.get("manufacturer_name")),
        length_value: numberOrNull(formData.get("length_value")),
        width_value: numberOrNull(formData.get("width_value")),
        height_value: numberOrNull(formData.get("height_value")),
        dimension_unit: textOrNull(formData.get("dimension_unit")),
        weight_value: numberOrNull(formData.get("weight_value")),
        weight_unit: textOrNull(formData.get("weight_unit")),
        // One description now: the old sales and purchase texts are kept as they are.
        sales_description: product.sales_description ?? null,
        purchase_description: product.purchase_description ?? null,
        // Suppliers come from CRM, the old single supplier is left untouched.
        preferred_supplier_id: product.preferred_supplier_id,
        sales_account_code: textOrNull(formData.get("sales_account_code")),
        purchase_account_code: textOrNull(formData.get("purchase_account_code")),
        tax_code: taxTouched ? (taxRate?.code ?? null) : product.tax_code,
        tax_rate_percent: taxTouched ? (taxRate?.rate_percent ?? null) : product.tax_rate_percent,
        tags,
        unit_conversions: unitConversions
          .map((conversion) => ({
            from_unit_id: conversion.from_unit_id,
            to_unit_id: conversion.to_unit_id,
            factor: Number(conversion.factorText.replace(",", ".")),
            rounding_mode: conversion.rounding_mode,
          }))
          .filter(
            (conversion) =>
              conversion.from_unit_id && conversion.to_unit_id && conversion.factor > 0
          ),
        custom_field_values: customFieldValues,
      });
      if (!result.success) {
        setMessage("error" in result ? result.error : t("unexpectedError"));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // The rest is saved after the product; what fails is listed, the product stays saved.
      const problems: string[] = [];

      if ((product.group_id ?? null) !== groupId) {
        const groupResult = await setProductGroupAction({
          product_id: product.id,
          group_id: groupId,
        });
        if (!groupResult.success) {
          problems.push("error" in groupResult ? groupResult.error : te("groupFailed"));
        }
      }

      for (const variant of product.variants) {
        const draft = variantDrafts[variant.id];
        const original = originalDrafts[variant.id];
        if (!draft || !original || sameDraft(draft, original)) continue;
        const variantResult = await updateInventoryVariantAction({
          variant_id: variant.id,
          sku: draft.sku.trim(),
          name: (hasVariants ? draft.name : name).trim() || draft.sku.trim(),
          status: hasVariants ? draft.status : status,
          barcode: draft.barcode.trim() || null,
          purchase_price: numberOrNull(draft.purchase_price),
          sales_price: numberOrNull(draft.sales_price),
          price_currency: draft.price_currency.trim().toUpperCase() || "PLN",
          reorder_point: numberOrNull(draft.reorder_point),
          preferred_supplier_id: null,
          default_supplier_id: draft.default_supplier_id || null,
        });
        if (!variantResult.success) {
          problems.push(
            `${draft.sku}: ${"error" in variantResult ? variantResult.error : t("variantSaveFailed")}`
          );
          continue;
        }
        if (hasVariants && draft.options_text.trim() !== original.options_text.trim()) {
          const optionsResult = await updateInventoryVariantOptionsAction({
            variant_id: variant.id,
            options: parseVariantOptions(draft.options_text),
          });
          if (!optionsResult.success) {
            problems.push(
              `${draft.sku}: ${
                "error" in optionsResult ? optionsResult.error : t("variantAttributesSaveFailed")
              }`
            );
          }
        }
      }

      // New variants one by one, so a taken SKU stops only its own row.
      const savedRows: string[] = [];
      for (const row of newVariants) {
        const sku = row.sku.trim();
        const created = await generateInventoryVariantsAction({
          product_id: product.id,
          variants: [
            {
              sku,
              name: row.name.trim() || sku,
              option_value_ids: [],
              barcode: row.barcode.trim() || null,
              purchase_price: numberOrNull(row.purchase_price),
              sales_price: numberOrNull(row.sales_price),
              price_currency: row.price_currency.trim().toUpperCase() || "PLN",
            },
          ],
        });
        const variantId =
          created.success && "data" in created ? created.data.variant_ids[0] : undefined;
        if (!variantId) {
          problems.push(`${sku}: ${"error" in created ? created.error : t("variantSaveFailed")}`);
          continue;
        }
        savedRows.push(row.key);
        const options = parseVariantOptions(row.options_text);
        if (options.length > 0) {
          const optionsResult = await updateInventoryVariantOptionsAction({
            variant_id: variantId,
            options,
          });
          if (!optionsResult.success) {
            problems.push(
              `${sku}: ${"error" in optionsResult ? optionsResult.error : t("variantAttributesSaveFailed")}`
            );
          }
        }
        if (row.reorder_point.trim() || row.status !== "active") {
          const detailsResult = await updateInventoryVariantAction({
            variant_id: variantId,
            sku,
            name: row.name.trim() || sku,
            status: row.status,
            barcode: row.barcode.trim() || null,
            purchase_price: numberOrNull(row.purchase_price),
            sales_price: numberOrNull(row.sales_price),
            price_currency: row.price_currency.trim().toUpperCase() || "PLN",
            reorder_point: numberOrNull(row.reorder_point),
            preferred_supplier_id: null,
            default_supplier_id: null,
          });
          if (!detailsResult.success) {
            problems.push(
              `${sku}: ${"error" in detailsResult ? detailsResult.error : t("variantSaveFailed")}`
            );
          }
        }
      }
      if (savedRows.length > 0) {
        setNewVariants((rows) => rows.filter((row) => !savedRows.includes(row.key)));
      }

      await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
      if (problems.length > 0) {
        setMessage(te("partlySaved", { details: problems.join(" ") }));
        markClean();
        window.scrollTo({ top: 0, behavior: "smooth" });
        router.refresh();
        return;
      }
      toast.success(t("productSaved"));
      leaveGuard.allowLeave();
      if (returnTo) appRouter.push(returnTo);
      else
        router.push({
          pathname: "/dashboard/warehouse/items/[productId]",
          params: { productId: product.id },
        });
    });
  };

  // ---- Photos: saved at once ----

  // Each photo appears at once with its own progress bar and is sent straight
  // to storage, the way task attachments are; once it is there it is recorded
  // on the product (or its variant) and takes its place among the photos.
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const variantImagesRef = useRef(variantImages);
  variantImagesRef.current = variantImages;
  const activeOrgId = useAppStoreV2((state) => state.activeOrgId);
  const photoUploads = useInventoryImageUploads(activeOrgId, (upload) => {
    void (async () => {
      const variantId = upload.variantId;
      const current = variantId
        ? variantImagesRef.current.filter((image) => image.variant_id === variantId)
        : imagesRef.current;
      const result = await registerInventoryItemImageAction({
        product_id: product.id,
        variant_id: variantId,
        storage_path: upload.payload!.storagePath,
        file_name: upload.payload!.fileName,
        is_primary: current.length === 0,
      });
      photoUploads.remove(upload.id);
      if (!result.success || !("data" in result)) {
        toast.error("error" in result ? result.error : t("imageUploadFailed"));
        return;
      }
      const row = {
        product_id: product.id,
        variant_id: variantId,
        sort_order: current.length,
        is_primary: current.length === 0,
        ...result.data,
      } as InventoryProductImageRow;
      if (variantId) setVariantImages((list) => [...list, row]);
      else setImages((list) => [...list, row]);
      markSaved("photos");
      await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
    })();
  });

  const uploadImages = (files: FileList | File[] | null, variantId: string | null = null) => {
    if (!files) return;
    const stored = variantId
      ? variantImages.filter((image) => image.variant_id === variantId).length
      : images.length;
    const pending = photoUploads.items.filter((item) => item.variantId === variantId).length;
    const { skipped } = photoUploads.add(files, {
      limit: 15 - stored - pending,
      variantId,
    });
    if (skipped > 0) toast.warning(t("imageSkipped"));
  };

  const pendingTiles = (variantId: string | null, small = false) =>
    photoUploads.items
      .filter((item) => item.variantId === variantId)
      .map((item) => (
        <div
          key={item.id}
          className={cn(
            "relative overflow-hidden border bg-muted/30",
            small ? "size-14 rounded-md" : "aspect-square rounded-lg"
          )}
          data-testid="photo-upload"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
          <img src={item.preview} alt="" className="size-full object-cover" />
          {small ? (
            item.status === "failed" ? (
              <button
                type="button"
                onClick={() => photoUploads.retry(item.id)}
                className="absolute inset-0 grid place-items-center bg-destructive/80 text-white"
                aria-label={tf("photoUpload.retry", { name: item.name })}
              >
                <RotateCw className="size-4" />
              </button>
            ) : item.status === "uploading" ? (
              <span className="absolute inset-x-1 bottom-1 h-1 overflow-hidden rounded-full bg-background/80">
                <span
                  className="block h-full bg-primary transition-[width]"
                  style={{ width: `${Math.round(item.progress * 100)}%` }}
                />
              </span>
            ) : null
          ) : (
            <ProductPhotoUploadState image={item} onRetry={() => photoUploads.retry(item.id)} />
          )}
          {item.status === "failed" && !small ? (
            <button
              type="button"
              onClick={() => photoUploads.remove(item.id)}
              aria-label={tf("removePhoto", { number: images.length + 1 })}
              className="absolute right-2 top-2 grid size-7 place-items-center rounded-md bg-background/90 text-muted-foreground shadow-sm hover:text-destructive"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      ));

  const handleImageDrop = async (event: DragEvent<HTMLElement>, variantId: string | null) => {
    event.preventDefault();
    event.stopPropagation();
    uploadImages(await imageFilesFromDataTransfer(event.dataTransfer), variantId);
  };

  const updateImages = (
    payload: Parameters<typeof updateInventoryProductImagesAction>[0],
    failText: string
  ) =>
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction(payload);
      if (!result.success) toast.error("error" in result ? result.error : failText);
      else {
        markSaved("photos");
        await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
      }
    });

  const moveImage = (index: number, step: -1 | 1) => {
    const next = [...images];
    const target = index + step;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setImages(next);
    updateImages(
      {
        product_id: product.id,
        images: next.map((image, order) => ({ id: image.id, sort_order: order })),
      },
      t("imageUpdateFailed")
    );
  };

  const setPrimaryImage = (imageId: string, variantId: string | null = null) => {
    if (variantId) {
      setVariantImages((list) =>
        list.map((image) =>
          image.variant_id === variantId ? { ...image, is_primary: image.id === imageId } : image
        )
      );
    } else {
      setImages((list) => list.map((image) => ({ ...image, is_primary: image.id === imageId })));
    }
    updateImages(
      {
        product_id: product.id,
        ...(variantId ? { variant_id: variantId } : {}),
        images: [{ id: imageId, is_primary: true }],
      },
      t("imageUpdateFailed")
    );
  };

  const removeImage = (imageId: string, variantId: string | null = null) => {
    if (variantId) setVariantImages((list) => list.filter((image) => image.id !== imageId));
    else setImages((list) => list.filter((image) => image.id !== imageId));
    updateImages(
      {
        product_id: product.id,
        ...(variantId ? { variant_id: variantId } : {}),
        images: [{ id: imageId, deleted: true }],
      },
      t("imageUpdateFailed")
    );
  };

  // ---- Other codes: saved at once ----

  const addCode = () => {
    const code = codeDraft.trim();
    if (!code || !defaultVariant) return;
    startTransition(async () => {
      const result = await addInventoryVariantCodeAction({
        product_id: product.id,
        variant_id: defaultVariant.id,
        code,
      });
      if (!result.success || !("data" in result)) {
        toast.error("error" in result ? result.error : te("codeFailed"));
        return;
      }
      setCodes((list) => [...list, result.data as InventoryVariantCodeRow]);
      setCodeDraft("");
      markSaved("codes");
      toast.success(te("codeAdded", { code }));
    });
  };

  const removeCode = (code: InventoryVariantCodeRow) =>
    startTransition(async () => {
      const result = await removeInventoryVariantCodeAction({
        product_id: product.id,
        code_id: code.id,
      });
      if (!result.success) {
        toast.error("error" in result ? result.error : te("codeFailed"));
        return;
      }
      setCodes((list) => list.filter((item) => item.id !== code.id));
      markSaved("codes");
      toast.success(te("codeRemoved", { code: code.code }));
    });

  // ---- What the side list shows ----

  const requiredDone = [
    Boolean(name.trim()),
    !simple || Boolean(simple.sku.trim()),
    Boolean(unitId),
  ].length;
  const requiredFilled = [
    Boolean(name.trim()),
    !simple || Boolean(simple.sku.trim()),
    Boolean(unitId),
  ].filter(Boolean).length;
  const fieldsShown =
    productCustomFields.length > 0 || (!hasVariants && variantCustomFields.length > 0);
  const navSections: Array<{
    id: SectionId;
    label: string;
    status: SectionStatus;
    optional?: boolean;
  }> = [
    {
      id: "basics",
      label: tf("sections.basics"),
      status: statusOf("basics", requiredFilled === requiredDone),
    },
    {
      id: "prices",
      label: tf("sections.prices"),
      status: statusOf(
        "prices",
        hasVariants || Boolean(simple?.sales_price || simple?.purchase_price)
      ),
    },
    { id: "photos", label: tf("sections.photos"), status: statusOf("photos", images.length > 0) },
    ...(fieldsShown
      ? [
          {
            id: "fields" as const,
            label: groupRow ? tf("sections.groupFields") : tf("sections.fields"),
            status: statusOf("fields", false),
          },
        ]
      : []),
    ...(simple
      ? [
          {
            id: "codes" as const,
            label: tf("sections.codes"),
            status: statusOf("codes", Boolean(simple.barcode || codes.length)),
          },
        ]
      : []),
    ...(simple && !isService
      ? [
          {
            id: "stock" as const,
            label: tf("sections.stock"),
            status: statusOf("stock", Boolean(simple.reorder_point)),
          },
        ]
      : []),
    ...(hasVariants
      ? [
          {
            id: "variants" as const,
            label: tf("sections.variants"),
            status: statusOf("variants", true),
          },
        ]
      : []),
    {
      id: "units",
      label: tf("sections.units"),
      status: statusOf("units", unitConversions.length > 0),
      optional: true,
    },
    {
      id: "dimensions",
      label: tf("sections.dimensions"),
      status: statusOf("dimensions", product.length_value != null || product.weight_value != null),
      optional: true,
    },
    ...(canUseCrm
      ? [
          {
            id: "suppliers" as const,
            label: tf("sections.suppliers"),
            status: statusOf("suppliers", false),
            optional: true,
          },
        ]
      : []),
    {
      id: "accounting",
      label: tf("sections.accounting"),
      status: statusOf(
        "accounting",
        Boolean(product.sales_account_code || product.purchase_account_code)
      ),
      optional: true,
    },
    {
      id: "description",
      label: tf("sections.description"),
      status: statusOf("description", Boolean(product.description)),
      optional: true,
    },
  ];

  const cardHref = {
    pathname: "/dashboard/warehouse/items/[productId]" as const,
    params: { productId: product.id },
  };

  const saveBox = (
    <div className="grid gap-2">
      {issues.length > 0 ? (
        <p className="text-xs font-medium text-destructive">
          {tf("issuesCount", { count: issues.length })}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{te("saveHint")}</p>
      )}
      <Button type="submit" disabled={isPending} className="w-full">
        {isPending ? tf("saving") : te("save")}
      </Button>
      <Button asChild type="button" variant="ghost" size="sm" className="w-full">
        {returnTo ? (
          <NextLink href={returnTo}>{tc("cancel")}</NextLink>
        ) : (
          <Link href={cardHref}>{tc("cancel")}</Link>
        )}
      </Button>
      <p className="text-[11px] text-muted-foreground">
        <kbd className="rounded border px-1">Ctrl</kbd> +{" "}
        <kbd className="rounded border px-1">Enter</kbd> {tf("shortcut")}
      </p>
    </div>
  );

  const productFieldControl = (field: InventoryCustomFieldDefinition) => (
    <CustomFieldInput
      key={field.id}
      id={`field-custom-${field.id}`}
      field={field}
      required={isFieldRequired(field)}
      error={fieldError(`custom-${field.id}`)}
      name={`custom_field_${field.id}`}
      defaultValue={product.custom_field_values?.[field.id] ?? ""}
      tokens={productCustomTokens[field.id] ?? []}
      onTokensChange={(tokens) =>
        setProductCustomTokens((current) => ({ ...current, [field.id]: tokens }))
      }
      onChange={() => clearFieldError(`custom-${field.id}`)}
    />
  );

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
      onChange={(event) => {
        if ((event.target as HTMLElement).closest?.("[data-saves-at-once]")) return;
        setTouched(true);
      }}
      onInput={(event) => {
        if ((event.target as HTMLElement).closest?.("[data-saves-at-once]")) return;
        setTouched(true);
      }}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          formRef.current?.requestSubmit();
        }
      }}
      className="flex min-h-[calc(100vh-4rem)] flex-col bg-muted/30 text-foreground"
    >
      {dirty ? (
        <div
          role="region"
          aria-label={te("unsaved")}
          className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b bg-foreground px-4 text-sm text-background sm:px-6"
        >
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          <span className="truncate font-medium">{te("unsaved")}</span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isPending}
              className="text-background hover:bg-background/15 hover:text-background"
              onClick={onDiscard}
            >
              {te("discard")}
            </Button>
            <Button type="submit" size="sm" variant="secondary" disabled={isPending}>
              {isPending ? tf("saving") : te("save")}
            </Button>
          </div>
        </div>
      ) : (
        <nav
          aria-label={tf("breadcrumb")}
          className="sticky top-0 z-30 flex h-12 items-center gap-1.5 border-b bg-background px-4 text-sm sm:px-6"
        >
          <Link
            href="/dashboard/warehouse/items"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {tf("products")}
          </Link>
          <span className="text-muted-foreground" aria-hidden>
            /
          </span>
          <Link
            href={cardHref}
            className="truncate font-mono text-muted-foreground hover:text-foreground"
          >
            {product.sku}
          </Link>
          <span className="text-muted-foreground" aria-hidden>
            /
          </span>
          <span className="font-medium">{t("title")}</span>
        </nav>
      )}

      <div className="mx-auto grid w-full max-w-[1280px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <div className="sticky top-6 grid gap-4">
            <SectionNav
              title={t("title")}
              optionalLabel={tf("optional")}
              sections={navSections}
              statusLabels={{
                done: tf("status.done"),
                error: tf("status.error"),
                empty: tf("status.empty"),
              }}
              onSelect={(id) => focusIssue({ section: id as SectionId, message: "" })}
            />
            <div className="rounded-xl border bg-background p-3 shadow-sm">{saveBox}</div>
          </div>
        </aside>

        <div className="grid min-w-0 max-w-4xl content-start gap-4">
          <header className="grid gap-1">
            <h1 className="text-2xl font-semibold">{name.trim() || product.name}</h1>
            <p className="text-sm text-muted-foreground">{te("intro")}</p>
          </header>

          {countLocked ? (
            <div
              role="status"
              data-testid="product-count-lock"
              className="flex gap-3 rounded-xl border border-amber-400/60 bg-amber-50 p-4 text-sm dark:border-amber-900/40 dark:bg-amber-950/30"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              <p>{te("countLock", { number: openCountNumber ?? "" })}</p>
            </div>
          ) : null}

          {message || issues.length > 0 ? (
            <div
              role="alert"
              className="flex gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <div className="grid gap-1">
                {issues.length > 0 ? (
                  <>
                    <p className="font-medium">{te("notSaved", { count: issues.length })}</p>
                    <p className="flex flex-wrap gap-x-2 gap-y-1">
                      {issues.map((issue, index) => (
                        <button
                          key={`${issue.section}-${issue.field ?? ""}-${index}`}
                          type="button"
                          className="text-left underline underline-offset-2 hover:no-underline"
                          onClick={() => focusIssue(issue)}
                        >
                          {issue.message}
                        </button>
                      ))}
                    </p>
                  </>
                ) : (
                  <p>{message}</p>
                )}
              </div>
            </div>
          ) : null}

          {groups.length > 0 ? (
            <div
              className={cn(
                "flex items-center gap-3 rounded-xl border p-4",
                groupRow ? "border-primary/40 bg-primary/5" : "bg-background"
              )}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background text-primary shadow-sm">
                <Tag className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">{tf("group.label")}</p>
                <p className="truncate font-medium">{groupLabel ?? tf("group.none")}</p>
                {group?.fields.length ? (
                  <p className="text-xs text-muted-foreground">
                    {tf("group.fields", { count: group.fields.length })}
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setGroupDialogOpen(true)}
              >
                {groupRow ? tf("group.change") : tf("group.choose")}
              </Button>
            </div>
          ) : null}

          <FormCard id="basics" title={tf("sections.basics")}>
            <FormField id="field-name" label={tf("name")} required error={fieldError("name")}>
              <Input
                id="field-name"
                value={name}
                maxLength={200}
                aria-required
                aria-invalid={Boolean(fieldError("name"))}
                aria-describedby={fieldError("name") ? "field-name-error" : undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  clearFieldError("name");
                }}
              />
            </FormField>

            <div className="grid gap-4 sm:grid-cols-2">
              {simple && defaultVariant ? (
                <FormField
                  id="field-sku"
                  label={tc("sku")}
                  required
                  error={fieldError("sku")}
                  hint={tf("skuHint")}
                >
                  <Input
                    id="field-sku"
                    value={simple.sku}
                    maxLength={100}
                    disabled={countLocked}
                    className="font-mono"
                    aria-required
                    aria-invalid={Boolean(fieldError("sku"))}
                    aria-describedby={fieldError("sku") ? "field-sku-error" : "field-sku-hint"}
                    onChange={(event) => {
                      updateVariantDraft(defaultVariant.id, { sku: event.target.value });
                      clearFieldError("sku");
                    }}
                  />
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-primary hover:underline"
                    onClick={startConvertingToVariants}
                    data-testid="product-convert-to-variants"
                  >
                    <Layers className="size-3.5" aria-hidden />
                    {te("convertToVariants")}
                  </button>
                </FormField>
              ) : (
                <FormField id="field-sku" label={tc("sku")} hint={te("skuInVariants")}>
                  <Input id="field-sku" value={product.sku} disabled className="font-mono" />
                </FormField>
              )}

              <FormField id="field-unit" label={tf("unit")} required error={fieldError("unit")}>
                <select
                  id="field-unit"
                  value={unitId}
                  aria-required
                  disabled={countLocked}
                  onChange={(event) => {
                    setUnitId(event.target.value);
                    clearFieldError("unit");
                  }}
                  className={cn(selectClass, "w-full")}
                >
                  <option value="">{tCreate("selectUnit")}</option>
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name} ({unit.code})
                    </option>
                  ))}
                </select>
              </FormField>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={tf("kindLabel")} hint={tf(`kindHint.${kind}`)}>
                <Segmented
                  label={tf("kindLabel")}
                  value={kind}
                  disabled={countLocked}
                  options={(["stocked", "consumable", "service"] as const).map((value) => ({
                    value,
                    label: tf(`kind.${value}`),
                  }))}
                  onChange={(value) => {
                    setKind(value);
                    if (value !== "stocked") setTracking("none");
                    setTypeTouched(true);
                  }}
                />
              </FormField>
              {kind === "stocked" ? (
                <FormField label={tf("trackingLabel")} hint={tf(`trackingHint.${tracking}`)}>
                  <Segmented
                    label={tf("trackingLabel")}
                    value={tracking}
                    disabled={countLocked}
                    options={(["none", "serial", "batch"] as const).map((value) => ({
                      value,
                      label: tf(`tracking.${value}`),
                    }))}
                    onChange={(value) => {
                      setTracking(value);
                      setTypeTouched(true);
                    }}
                  />
                </FormField>
              ) : null}
            </div>

            <FormField label={tc("status")}>
              <Segmented
                label={tc("status")}
                value={status}
                disabled={countLocked}
                options={(["active", "discontinued", "archived"] as const).map((value) => ({
                  value,
                  label: t(value),
                }))}
                onChange={(value) => setStatus(value)}
              />
            </FormField>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="field-brand" label={tCreate("brand")}>
                <Input
                  id="field-brand"
                  name="brand_name"
                  list="edit-brand-options"
                  maxLength={160}
                  defaultValue={product.brand_name ?? ""}
                />
              </FormField>
              <FormField id="field-manufacturer" label={tCreate("manufacturer")}>
                <Input
                  id="field-manufacturer"
                  name="manufacturer_name"
                  list="edit-manufacturer-options"
                  maxLength={160}
                  defaultValue={product.manufacturer_name ?? ""}
                />
              </FormField>
              <datalist id="edit-brand-options">
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.name} />
                ))}
              </datalist>
              <datalist id="edit-manufacturer-options">
                {manufacturers.map((manufacturer) => (
                  <option key={manufacturer.id} value={manufacturer.name} />
                ))}
              </datalist>
            </div>

            <FormField label={tc("tags")}>
              <TokenInput
                value={tags}
                onChange={setTags}
                placeholder={t("tagPlaceholder")}
                removeLabel={(token) => t("removeToken", { name: token })}
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="returnable"
                defaultChecked={product.returnable}
                className="accent-primary"
              />
              {tCreate("returnableItem")}
            </label>
          </FormCard>

          <FormCard id="prices" title={tf("sections.prices")}>
            {simple && defaultVariant ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <MoneyField
                  id="field-purchase-price"
                  label={tf("purchaseNet")}
                  value={simple.purchase_price}
                  onChange={(value) =>
                    updateVariantDraft(defaultVariant.id, { purchase_price: value })
                  }
                />
                <MoneyField
                  id="field-sales-price"
                  label={tf("salesNet")}
                  value={simple.sales_price}
                  onChange={(value) =>
                    updateVariantDraft(defaultVariant.id, { sales_price: value })
                  }
                />
                <MoneyField
                  id="field-gross-price"
                  label={tf("gross")}
                  value={prices.gross == null ? "" : formatMoney(prices.gross)}
                  readOnly
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{tf("pricesInVariants")}</p>
            )}
            <FormField label={tf("vat")}>
              {taxRates.length > 0 ? (
                <div className="grid gap-1">
                  <Segmented
                    label={tf("vat")}
                    value={taxRateId}
                    options={[
                      ...taxRates.map((tax) => ({
                        value: tax.id,
                        label: tax.name || `${tax.rate_percent}%`,
                      })),
                      { value: "", label: tf("noVat") },
                    ]}
                    onChange={(value) => {
                      setTaxRateId(value);
                      setTaxTouched(true);
                    }}
                  />
                  {!taxTouched && !selectedTaxPresetId && product.tax_rate_percent != null ? (
                    <p className="text-xs text-muted-foreground">
                      {te("otherRate", { rate: product.tax_rate_percent })}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {tf("noTaxRates")}{" "}
                  <Link
                    href={{ pathname: "/dashboard/warehouse/settings", query: { tab: "tax" } }}
                    className="text-primary underline"
                  >
                    {tf("settings")}
                  </Link>
                </p>
              )}
            </FormField>
            {simple && prices.profit != null ? (
              <dl className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">{tf("margin")}</dt>
                  <dd className="font-medium tabular-nums">
                    {prices.margin == null ? "—" : `${formatMoney(prices.margin, 1)}%`}
                  </dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">{tf("markup")}</dt>
                  <dd className="font-medium tabular-nums">
                    {prices.markup == null ? "—" : `${formatMoney(prices.markup, 1)}%`}
                  </dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">{tf("profit")}</dt>
                  <dd
                    className={cn(
                      "font-medium tabular-nums",
                      prices.profit < 0 && "text-destructive"
                    )}
                  >
                    {formatMoney(prices.profit)} zł
                  </dd>
                </div>
              </dl>
            ) : null}
          </FormCard>

          <FormCard
            id="photos"
            title={tf("sections.photos")}
            hint={te("photosHint")}
            savesAtOnce
            aside={savedSection === "photos" ? <SavedMark label={te("savedNow")} /> : null}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {images.map((image, index) => {
                const url = image.public_url ?? image.storage_path;
                const primary =
                  image.is_primary || (!images.some((i) => i.is_primary) && index === 0);
                return (
                  <div
                    key={image.id}
                    className={cn(
                      "group relative aspect-square overflow-hidden rounded-lg border bg-muted/30",
                      primary && "ring-2 ring-primary"
                    )}
                  >
                    {url ? (
                      <InventoryImage
                        src={url}
                        variant="thumb"
                        width={240}
                        height={240}
                        className="size-full object-cover"
                      />
                    ) : null}
                    {primary ? (
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground">
                        <Star className="size-3" aria-hidden />
                        {tc("primaryImage")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPrimaryImage(image.id)}
                        className="absolute left-2 top-2 rounded-md bg-background/90 px-1.5 py-0.5 text-[11px] opacity-0 shadow-sm focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        {tc("setPrimaryImage")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeImage(image.id)}
                      aria-label={tf("removePhoto", { number: index + 1 })}
                      className="absolute right-2 top-2 grid size-7 place-items-center rounded-md bg-background/90 text-muted-foreground opacity-0 shadow-sm hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <X className="size-3.5" />
                    </button>
                    <div className="absolute inset-x-2 bottom-2 flex justify-between opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveImage(index, -1)}
                        aria-label={te("moveLeft", { number: index + 1 })}
                        className="grid size-7 place-items-center rounded-md bg-background/90 shadow-sm disabled:invisible"
                      >
                        <ChevronLeft className="size-4" />
                      </button>
                      <button
                        type="button"
                        disabled={index === images.length - 1}
                        onClick={() => moveImage(index, 1)}
                        aria-label={te("moveRight", { number: index + 1 })}
                        className="grid size-7 place-items-center rounded-md bg-background/90 shadow-sm disabled:invisible"
                      >
                        <ChevronRight className="size-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {pendingTiles(null)}
              <label
                className="relative flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-background p-3 text-center text-xs text-muted-foreground transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-muted/50"
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                }}
                onDrop={(event) => void handleImageDrop(event, null)}
              >
                <ImageIcon className="mb-1 size-5" aria-hidden />
                <span className="font-medium text-foreground">{tf("photosDrop")}</span>
                <span>{tCreate("imageLimit")}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    uploadImages(event.target.files);
                    event.target.value = "";
                  }}
                />
              </label>
            </div>

            {hasVariants ? (
              <div className="grid gap-3 border-t pt-4">
                <p className="text-sm font-medium">{t("variantGalleries")}</p>
                {product.variants.map((variant) => {
                  const rows = variantImages.filter((image) => image.variant_id === variant.id);
                  return (
                    <div key={variant.id} className="flex flex-wrap items-center gap-2">
                      <span className="w-40 min-w-0 truncate text-sm">
                        {variant.name}
                        <span className="block truncate font-mono text-xs text-muted-foreground">
                          {variant.sku}
                        </span>
                      </span>
                      {rows.map((image) => {
                        const url = image.public_url ?? image.storage_path;
                        return (
                          <div
                            key={image.id}
                            className={cn(
                              "group relative size-14 overflow-hidden rounded-md border",
                              image.is_primary && "ring-2 ring-primary"
                            )}
                          >
                            {url ? (
                              <InventoryImage
                                src={url}
                                variant="thumb"
                                width={56}
                                height={56}
                                className="size-14 object-cover"
                              />
                            ) : null}
                            <button
                              type="button"
                              className="absolute left-0.5 top-0.5 grid size-5 place-items-center rounded bg-background/90 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              onClick={() => setPrimaryImage(image.id, variant.id)}
                              aria-label={t("setPrimaryVariantImage")}
                            >
                              <Star className="size-3" />
                            </button>
                            <button
                              type="button"
                              className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded bg-background/90 text-destructive opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              onClick={() => removeImage(image.id, variant.id)}
                              aria-label={t("removeVariantImage")}
                            >
                              <X className="size-3" />
                            </button>
                          </div>
                        );
                      })}
                      {pendingTiles(variant.id, true)}
                      <label
                        className="relative grid size-14 cursor-pointer place-items-center rounded-md border border-dashed text-muted-foreground hover:bg-muted/50 focus-within:ring-2 focus-within:ring-ring"
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "copy";
                        }}
                        onDrop={(event) => void handleImageDrop(event, variant.id)}
                      >
                        <Plus className="size-4" aria-hidden />
                        <span className="sr-only">
                          {te("addVariantPhoto", { name: variant.name })}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="sr-only"
                          onChange={(event) => {
                            uploadImages(event.target.files, variant.id);
                            event.target.value = "";
                          }}
                        />
                      </label>
                      {rows.length === 0 &&
                      !photoUploads.items.some((item) => item.variantId === variant.id) ? (
                        <span className="text-xs text-muted-foreground">
                          {t("variantGalleryFallback")}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </FormCard>

          {fieldsShown ? (
            <FormCard
              id="fields"
              title={groupRow ? tf("sections.groupFields") : tf("sections.fields")}
              hint={groupLabel ?? undefined}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                {productCustomFields.map(productFieldControl)}
                {!hasVariants && defaultVariant
                  ? variantCustomFields.map((field) => (
                      <CustomFieldInput
                        key={field.id}
                        id={`field-variant-custom-${field.id}`}
                        field={field}
                        required={field.is_required}
                        value={variantCustomValues[defaultVariant.id]?.[field.id] ?? ""}
                        onValueChange={(value) =>
                          setVariantCustomValue(defaultVariant.id, field.id, value)
                        }
                      />
                    ))
                  : null}
              </div>
            </FormCard>
          ) : null}

          {simple && defaultVariant ? (
            <FormCard
              id="codes"
              title={tf("sections.codes")}
              hint={tf("codesHint")}
              aside={savedSection === "codes" ? <SavedMark label={te("savedNow")} /> : null}
            >
              <FormField id="field-barcode" label={tf("barcode")}>
                <Input
                  id="field-barcode"
                  value={simple.barcode}
                  maxLength={120}
                  inputMode="numeric"
                  className="font-mono sm:max-w-sm"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { barcode: event.target.value })
                  }
                />
              </FormField>
              <FormField id="field-other-code" label={tf("otherCodes")} hint={te("codesHint")}>
                <div className="grid gap-2" data-saves-at-once="">
                  {codes.length > 0 ? (
                    <ul className="flex flex-wrap gap-1.5" aria-label={tf("otherCodes")}>
                      {codes.map((code) => (
                        <li
                          key={code.id}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-muted px-2 font-mono text-xs"
                        >
                          {code.code}
                          <button
                            type="button"
                            disabled={isPending}
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => removeCode(code)}
                            aria-label={te("removeCode", { code: code.code })}
                          >
                            <X className="size-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="flex gap-2 sm:max-w-sm">
                    <Input
                      id="field-other-code"
                      value={codeDraft}
                      maxLength={100}
                      placeholder={tf("otherCodesPlaceholder")}
                      className="font-mono"
                      onChange={(event) => setCodeDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addCode();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isPending || !codeDraft.trim()}
                      onClick={addCode}
                    >
                      {tc("add")}
                    </Button>
                  </div>
                </div>
              </FormField>
            </FormCard>
          ) : null}

          {simple && defaultVariant && !isService ? (
            <FormCard id="stock" title={tf("sections.stock")}>
              <FormField
                id="field-reorder"
                label={tCreate("reorderPoint")}
                hint={tf("reorderHint")}
              >
                <Input
                  id="field-reorder"
                  inputMode="decimal"
                  value={simple.reorder_point}
                  className="text-right tabular-nums sm:max-w-[12rem]"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { reorder_point: event.target.value })
                  }
                />
              </FormField>
            </FormCard>
          ) : null}

          {hasVariants ? (
            <FormCard
              id="variants"
              title={tf("sections.variants")}
              hint={convertingToVariants ? te("convertHint") : te("variantsHint")}
            >
              <div className="-mx-5 overflow-x-auto border-y">
                <table className="w-full min-w-[960px] border-collapse text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-2 py-2 text-left font-medium">{tf("variant")}</th>
                      <th className="px-2 py-2 text-left font-medium">SKU</th>
                      <th className="px-2 py-2 text-left font-medium">{tc("attributes")}</th>
                      <th className="px-2 py-2 text-left font-medium">EAN</th>
                      <th className="px-2 py-2 text-left font-medium">{tf("purchaseNet")}</th>
                      <th className="px-2 py-2 text-left font-medium">{tf("salesNet")}</th>
                      {!isService ? (
                        <th className="px-2 py-2 text-left font-medium">
                          {tCreate("reorderPoint")}
                        </th>
                      ) : null}
                      <th className="px-2 py-2 text-left font-medium">{tc("status")}</th>
                      {variantCustomFields.map((field) => (
                        <th key={field.id} className="px-2 py-2 text-left font-medium">
                          {field.name}
                        </th>
                      ))}
                      {newVariants.length > 0 ? (
                        <th className="w-10 px-2 py-2">
                          <span className="sr-only">{te("removeNewVariant")}</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {product.variants.map((variant) => {
                      const draft = variantDrafts[variant.id];
                      if (!draft) return null;
                      return (
                        <VariantEditRow
                          key={variant.id}
                          fieldId={`variant-${variant.id}`}
                          label={variant.name}
                          draft={draft}
                          countLocked={countLocked}
                          error={fieldError(`variant-${variant.id}`)}
                          isService={isService}
                          trailingCell={newVariants.length > 0}
                          onChange={(patch) => {
                            updateVariantDraft(variant.id, patch);
                            if (patch.sku !== undefined) clearFieldError(`variant-${variant.id}`);
                          }}
                          customCells={variantCustomFields.map((field) => (
                            <td key={field.id} className="px-2 py-2">
                              <CustomFieldInput
                                compact
                                field={field}
                                value={variantCustomValues[variant.id]?.[field.id] ?? ""}
                                onValueChange={(value) =>
                                  setVariantCustomValue(variant.id, field.id, value)
                                }
                              />
                            </td>
                          ))}
                        />
                      );
                    })}
                    {newVariants.map((row, index) => {
                      const label = te("newVariantLabel", { number: index + 1 });
                      return (
                        <VariantEditRow
                          key={row.key}
                          fieldId={`new-variant-${row.key}`}
                          label={label}
                          draft={row}
                          isNew
                          error={fieldError(`new-variant-${row.key}`)}
                          isService={isService}
                          trailingCell
                          onChange={(patch) => {
                            updateNewVariant(row.key, patch);
                            if (patch.sku !== undefined) clearFieldError(`new-variant-${row.key}`);
                          }}
                          customCells={variantCustomFields.map((field) => (
                            <td
                              key={field.id}
                              className="px-2 py-2 align-middle text-xs text-muted-foreground"
                            >
                              {te("fieldAfterSave")}
                            </td>
                          ))}
                          onRemove={() => removeVariantRow(row.key)}
                          removeLabel={te("removeNewVariantNamed", { name: label })}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  id="field-variants-new"
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addVariantRow}
                  data-testid="product-add-variant"
                >
                  <Plus className="size-4" aria-hidden />
                  {te("addVariant")}
                </Button>
                {newVariants.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {te("newVariantsPending", { count: newVariants.length })}
                  </span>
                ) : null}
                {convertingToVariants && !storedHasVariants ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    onClick={cancelConverting}
                  >
                    {te("cancelConvert")}
                  </Button>
                ) : null}
              </div>
              {fieldError("variants-new") ? (
                <FieldError>{fieldError("variants-new")}</FieldError>
              ) : null}
              {sectionIssues("variants")
                .filter((issue) => !issue.field)
                .map((issue) => (
                  <FieldError key={issue.message}>{issue.message}</FieldError>
                ))}
            </FormCard>
          ) : null}

          <FoldCard
            id="units"
            title={tf("sections.units")}
            summary={
              unitConversions.length > 0
                ? te("conversionsCount", { count: unitConversions.length })
                : tf("unitsSummary")
            }
            {...fold("units")}
          >
            {unitConversions.map((conversion) => {
              const patch = (next: Partial<ConversionDraft>) =>
                setUnitConversions((rows) =>
                  rows.map((row) =>
                    row.draftId === conversion.draftId ? { ...row, ...next } : row
                  )
                );
              return (
                <div
                  key={conversion.draftId}
                  className="grid items-center gap-2 sm:grid-cols-[1fr_auto_1fr_1fr_1fr_auto]"
                >
                  <select
                    aria-label={tCreate("fromUnit")}
                    className={selectClass}
                    value={conversion.from_unit_id}
                    onChange={(event) => patch({ from_unit_id: event.target.value })}
                  >
                    <option value="">{tCreate("fromUnit")}</option>
                    {units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        1 {unit.code}
                      </option>
                    ))}
                  </select>
                  <span className="text-center text-muted-foreground" aria-hidden>
                    =
                  </span>
                  <Input
                    aria-label={tCreate("factor")}
                    value={conversion.factorText}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    onChange={(event) => patch({ factorText: event.target.value })}
                  />
                  <select
                    aria-label={tCreate("toUnit")}
                    className={selectClass}
                    value={conversion.to_unit_id}
                    onChange={(event) => patch({ to_unit_id: event.target.value })}
                  >
                    <option value="">{tCreate("toUnit")}</option>
                    {units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.code}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={te("rounding")}
                    className={selectClass}
                    value={conversion.rounding_mode}
                    onChange={(event) =>
                      patch({ rounding_mode: event.target.value as "half_up" | "up" | "down" })
                    }
                  >
                    <option value="half_up">{tCreate("halfUp")}</option>
                    <option value="up">{tCreate("up")}</option>
                    <option value="down">{tCreate("down")}</option>
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={tCreate("removeUnitConversion")}
                    onClick={() =>
                      setUnitConversions((rows) =>
                        rows.filter((row) => row.draftId !== conversion.draftId)
                      )
                    }
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              );
            })}
            <button
              type="button"
              className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              onClick={() =>
                setUnitConversions((rows) => [
                  ...rows,
                  {
                    id: crypto.randomUUID(),
                    draftId: crypto.randomUUID(),
                    product_id: product.id,
                    from_unit_id: "",
                    to_unit_id: unitId,
                    factor: 0,
                    factorText: "",
                    rounding_mode: "half_up",
                  },
                ])
              }
            >
              <Plus className="size-4" aria-hidden />
              {tCreate("addConversion")}
            </button>
          </FoldCard>

          <FoldCard
            id="dimensions"
            title={tf("sections.dimensions")}
            summary={tf("dimensionsSummary")}
            {...fold("dimensions")}
          >
            <div className="grid gap-4 sm:grid-cols-4">
              <NumberInput
                id="field-length"
                name="length_value"
                label={tCreate("length")}
                value={product.length_value}
              />
              <NumberInput
                id="field-width"
                name="width_value"
                label={tCreate("width")}
                value={product.width_value}
              />
              <NumberInput
                id="field-height"
                name="height_value"
                label={tCreate("height")}
                value={product.height_value}
              />
              <FormField id="field-dimension-unit" label={tCreate("dimensionUnit")}>
                <Input
                  id="field-dimension-unit"
                  name="dimension_unit"
                  defaultValue={product.dimension_unit ?? ""}
                  placeholder="cm"
                />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <NumberInput
                id="field-weight"
                name="weight_value"
                label={tCreate("weight")}
                value={product.weight_value}
              />
              <FormField id="field-weight-unit" label={tCreate("weightUnit")}>
                <Input
                  id="field-weight-unit"
                  name="weight_unit"
                  defaultValue={product.weight_unit ?? ""}
                  placeholder="kg"
                />
              </FormField>
            </div>
          </FoldCard>

          {canUseCrm ? (
            <FoldCard
              id="suppliers"
              title={tf("sections.suppliers")}
              summary={te("suppliersSummary")}
              aside={savedSection === "suppliers" ? <SavedMark label={te("savedNow")} /> : null}
              {...fold("suppliers")}
            >
              <div data-saves-at-once="">
                <CrmItemSuppliersPanel itemId={product.id} onSaved={() => markSaved("suppliers")} />
              </div>
            </FoldCard>
          ) : null}

          <FoldCard
            id="accounting"
            title={tf("sections.accounting")}
            summary={tf("accountingSummary")}
            {...fold("accounting")}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="field-sales-account" label={tCreate("salesAccount")}>
                <Input
                  id="field-sales-account"
                  name="sales_account_code"
                  defaultValue={product.sales_account_code ?? ""}
                />
              </FormField>
              <FormField id="field-purchase-account" label={tCreate("purchaseAccount")}>
                <Input
                  id="field-purchase-account"
                  name="purchase_account_code"
                  defaultValue={product.purchase_account_code ?? ""}
                />
              </FormField>
            </div>
          </FoldCard>

          <FoldCard
            id="description"
            title={tf("sections.description")}
            summary={tf("descriptionSummary")}
            {...fold("description")}
          >
            <InventoryRichTextFormField
              name="description"
              label={tc("description")}
              defaultValue={product.description}
              className="md:grid-cols-1"
            />
          </FoldCard>

          <div className="rounded-xl border bg-background p-4 shadow-sm lg:hidden">{saveBox}</div>
        </div>
      </div>

      {groups.length > 0 ? (
        <ProductGroupDialog
          open={groupDialogOpen}
          onOpenChange={setGroupDialogOpen}
          groups={groups}
          units={units}
          selectedId={groupId}
          title={te("groupDialogTitle")}
          onChoose={(next) => {
            setGroupId(next);
            setGroupDialogOpen(false);
          }}
        />
      ) : null}
      {leaveGuard.dialog}
    </form>
  );
}

function MoneyField({
  id,
  label,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  label: string;
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
}) {
  return (
    <FormField id={id} label={label}>
      <div className="relative">
        <Input
          id={id}
          value={value}
          inputMode="decimal"
          readOnly={readOnly}
          tabIndex={readOnly ? -1 : undefined}
          className={cn("pr-9 text-right tabular-nums", readOnly && "bg-muted/50")}
          onChange={(event) => onChange?.(event.target.value)}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          zł
        </span>
      </div>
    </FormField>
  );
}

function NumberInput({
  id,
  name,
  label,
  value,
}: {
  id: string;
  name: string;
  label: string;
  value: number | null | undefined;
}) {
  return (
    <FormField id={id} label={label}>
      <Input
        id={id}
        name={name}
        inputMode="decimal"
        defaultValue={n(value)}
        className="text-right tabular-nums"
      />
    </FormField>
  );
}

/**
 * A custom field. Product fields are read from the form when saving (name),
 * variant fields are kept in state (value / onValueChange).
 */
function CustomFieldInput({
  id,
  field,
  required,
  error,
  name,
  defaultValue = "",
  value,
  onValueChange,
  tokens = [],
  onTokensChange,
  onChange,
  compact = false,
}: {
  id?: string;
  field: InventoryCustomFieldDefinition;
  required?: boolean;
  error?: string;
  name?: string;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  tokens?: string[];
  onTokensChange?: (tokens: string[]) => void;
  onChange?: () => void;
  compact?: boolean;
}) {
  const t = useTranslations("warehouseInventory.edit");
  const tc = useTranslations("warehouseInventory.common");
  const tCreate = useTranslations("warehouseInventory.create");
  const controlled = value !== undefined;
  const describedBy = error && id ? `${id}-error` : undefined;

  let control: ReactNode;
  if (field.field_type === "boolean") {
    control = (
      <label className="flex h-10 items-center gap-2 text-sm">
        <input
          id={id}
          name={name}
          type="checkbox"
          className="accent-primary"
          defaultChecked={
            controlled ? undefined : defaultValue === "Yes" || defaultValue === "true"
          }
          checked={controlled ? value === "true" || value === "Yes" : undefined}
          onChange={(event) => {
            onValueChange?.(String(event.target.checked));
            onChange?.();
          }}
          aria-label={compact ? field.name : undefined}
        />
        {compact ? null : tCreate("yes")}
      </label>
    );
  } else if (field.field_type === "multi_select") {
    control = (
      <TokenInput
        value={controlled ? safeParseTokens(value ?? "") : tokens}
        onChange={(next) => {
          if (controlled) onValueChange?.(JSON.stringify(next));
          else onTokensChange?.(next);
          onChange?.();
        }}
        placeholder={field.placeholder ?? t("typeValueEnter")}
        suggestions={field.options}
        removeLabel={(token) => t("removeToken", { name: token })}
      />
    );
  } else if (field.field_type === "select") {
    control = (
      <select
        id={id}
        name={name}
        defaultValue={controlled ? undefined : defaultValue}
        value={controlled ? value : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        aria-label={compact ? field.name : undefined}
        className={cn(selectClass, "w-full", compact && "h-9 min-w-36")}
        onChange={(event) => {
          onValueChange?.(event.target.value);
          onChange?.();
        }}
      >
        <option value="">{tc("select")}</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else {
    control = (
      <Input
        id={id}
        name={name}
        type={field.field_type === "date" ? "date" : "text"}
        inputMode={field.field_type === "number" ? "decimal" : undefined}
        defaultValue={controlled ? undefined : defaultValue}
        value={controlled ? value : undefined}
        placeholder={field.placeholder ?? undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        aria-label={compact ? field.name : undefined}
        className={cn(compact && "h-9 min-w-36")}
        onChange={(event) => {
          onValueChange?.(event.target.value);
          onChange?.();
        }}
      />
    );
  }

  if (compact) return <>{control}</>;
  return (
    <div
      id={id ? `${id}-wrap` : undefined}
      className={cn(field.field_type === "multi_select" && "sm:col-span-2")}
    >
      <FormField
        id={id}
        label={field.name}
        required={required}
        error={error}
        hint={field.help_text ?? undefined}
      >
        {control}
      </FormField>
    </div>
  );
}

function TokenInput({
  value,
  onChange,
  placeholder,
  suggestions = [],
  removeLabel,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  removeLabel: (token: string) => string;
}) {
  const [draft, setDraft] = useState("");
  const normalized = new Set(value.map((item) => item.toLowerCase()));
  const availableSuggestions = suggestions.filter(
    (suggestion) => suggestion.trim() && !normalized.has(suggestion.trim().toLowerCase())
  );
  const addTokens = (rawValue: string) => {
    const nextTokens = rawValue
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (nextTokens.length === 0) return;
    const next = [...value];
    const seen = new Set(next.map((item) => item.toLowerCase()));
    for (const token of nextTokens) {
      const key = token.toLowerCase();
      if (seen.has(key)) continue;
      next.push(token);
      seen.add(key);
    }
    onChange(next);
    setDraft("");
  };

  return (
    <div className="grid gap-2">
      <div className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm focus-within:ring-2 focus-within:ring-ring">
        {value.map((token) => (
          <span
            key={token}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-muted px-2 text-xs"
          >
            {token}
            <button
              type="button"
              className="rounded-sm text-muted-foreground hover:text-destructive"
              onClick={() => onChange(value.filter((item) => item !== token))}
              aria-label={removeLabel(token)}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          placeholder={value.length === 0 ? placeholder : ""}
          className="h-7 min-w-32 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft.trim()) addTokens(draft);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Tab") {
              if (!draft.trim()) return;
              event.preventDefault();
              addTokens(draft);
            }
            if (event.key === "Backspace" && !draft && value.length > 0) {
              onChange(value.slice(0, -1));
            }
          }}
        />
      </div>
      {availableSuggestions.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {availableSuggestions.slice(0, 8).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => addTokens(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** One row of the variants table: a saved variant or one added on this page. */
function VariantEditRow({
  fieldId,
  label,
  draft,
  isNew = false,
  error,
  isService,
  customCells,
  trailingCell,
  onChange,
  onRemove,
  removeLabel,
  countLocked = false,
}: {
  fieldId: string;
  label: string;
  draft: VariantDraft;
  isNew?: boolean;
  /** The variant is counted in an open stock count: SKU and status stay. */
  countLocked?: boolean;
  error?: string;
  isService: boolean;
  customCells: ReactNode;
  trailingCell: boolean;
  onChange: (patch: Partial<VariantDraft>) => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const t = useTranslations("warehouseInventory.edit");
  const tf = useTranslations("warehouseInventory.productForm");
  const te = useTranslations("warehouseInventory.productForm.editForm");
  return (
    <tr
      className={cn("border-t align-top", isNew && "bg-primary/[0.03]")}
      data-testid={isNew ? "product-new-variant-row" : undefined}
    >
      <td className="px-2 py-2">
        <Input
          value={draft.name}
          aria-label={te("variantName", { name: label })}
          placeholder={isNew ? te("newVariantNamePlaceholder") : undefined}
          className="h-9 min-w-40"
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </td>
      <td className="px-2 py-2">
        <Input
          id={`field-${fieldId}`}
          value={draft.sku}
          aria-label={tf("variantSkuLabel", { name: label })}
          aria-invalid={Boolean(error)}
          disabled={countLocked}
          className="h-9 min-w-36 font-mono"
          onChange={(event) => onChange({ sku: event.target.value })}
        />
        {error ? <FieldError>{error}</FieldError> : null}
      </td>
      <td className="px-2 py-2">
        <Input
          value={draft.options_text}
          aria-label={te("variantOptions", { name: label })}
          placeholder={t("attributesPlaceholder")}
          className="h-9 min-w-52"
          onChange={(event) => onChange({ options_text: event.target.value })}
        />
      </td>
      <td className="px-2 py-2">
        <Input
          value={draft.barcode}
          aria-label={te("variantBarcode", { name: label })}
          className="h-9 min-w-32 font-mono"
          onChange={(event) => onChange({ barcode: event.target.value })}
        />
      </td>
      <td className="px-2 py-2">
        <Input
          value={draft.purchase_price}
          inputMode="decimal"
          aria-label={te("variantPurchase", { name: label })}
          className="h-9 min-w-24 text-right tabular-nums"
          onChange={(event) => onChange({ purchase_price: event.target.value })}
        />
      </td>
      <td className="px-2 py-2">
        <Input
          value={draft.sales_price}
          inputMode="decimal"
          aria-label={te("variantSales", { name: label })}
          className="h-9 min-w-24 text-right tabular-nums"
          onChange={(event) => onChange({ sales_price: event.target.value })}
        />
      </td>
      {!isService ? (
        <td className="px-2 py-2">
          <Input
            value={draft.reorder_point}
            inputMode="decimal"
            aria-label={te("variantReorder", { name: label })}
            className="h-9 min-w-20 text-right tabular-nums"
            onChange={(event) => onChange({ reorder_point: event.target.value })}
          />
        </td>
      ) : null}
      <td className="px-2 py-2">
        <select
          value={draft.status}
          aria-label={te("variantStatus", { name: label })}
          disabled={countLocked}
          className={cn(selectClass, "h-9 min-w-32")}
          onChange={(event) => onChange({ status: event.target.value as ProductStatus })}
        >
          <option value="active">{t("active")}</option>
          <option value="discontinued">{t("discontinued")}</option>
          <option value="archived">{t("archived")}</option>
        </select>
      </td>
      {customCells}
      {trailingCell ? (
        <td className="px-2 py-2">
          {onRemove ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label={removeLabel}
              title={removeLabel}
              onClick={onRemove}
            >
              <X className="size-4" aria-hidden />
            </Button>
          ) : null}
        </td>
      ) : null}
    </tr>
  );
}
