"use client";

import { setInventoryImageFiles } from "@/lib/media/inventory-image-upload";
import { useMemo, useState, useTransition } from "react";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { useTranslations } from "next-intl";
import { mapWithConcurrency } from "@/lib/utils/concurrency";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ImageIcon, Plus, Save, Star, Trash2, X } from "lucide-react";
import { toast } from "react-toastify";
import { Link, useRouter } from "@/i18n/navigation";
import {
  createInventoryBrandAction,
  createInventoryManufacturerAction,
  updateInventoryVariantAction,
  updateInventoryVariantOptionsAction,
  saveInventoryProductAction,
  updateInventoryProductImagesAction,
  uploadInventoryItemImageAction,
} from "@/app/actions/warehouse/inventory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InventoryRichTextFormField } from "../../../_components/inventory-rich-text";
import { inventoryProductKeys } from "../../../_components/inventory-product-query";
import type {
  InventoryCustomFieldDefinition,
  InventoryMasterDataRow,
  InventoryProductDetail,
  InventoryProductImageRow,
  InventoryProductUnitConversionRow,
  InventoryTaxRateRow,
} from "@/lib/warehouse/inventory-types";
import { cn } from "@/utils";
import { CrmItemSuppliersPanel } from "./crm-item-suppliers-panel";
import type { InventoryProductGroupRow } from "@/lib/warehouse/inventory-types";
import { ProductGroupPicker } from "../../_components/product-group-picker";
import { Segmented } from "../../../new/_components/product-form-parts";
import {
  kindFromProductType,
  productTypeFor,
  trackingFromProductType,
  type ProductKind,
  type ProductTracking,
} from "../../../new/_components/product-form-utils";

type UnitOption = { id: string; code: string; name: string };
type CustomFieldTarget = "product" | "variant";
type VariantDraft = {
  sku: string;
  name: string;
  status: "active" | "archived" | "discontinued";
  barcode: string;
  purchase_price: string;
  sales_price: string;
  price_currency: string;
  reorder_point: string;
  default_supplier_id: string;
  options_text: string;
};

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 pr-9 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const MAX_ITEM_IMAGE_BYTES = 5 * 1024 * 1024;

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

function n(value: number | null) {
  return value == null ? "" : String(value);
}

function textOrNull(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim();
  return text || null;
}

function numberOrNull(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function formatVariantOptions(
  options: InventoryProductDetail["variants"][number]["option_values"]
) {
  return options.map((option) => `${option.option_group_name}: ${option.value}`).join(" | ");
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

export function InventoryProductEditClient({
  product,
  units,
  brands,
  manufacturers,
  taxRates,
  customFields,
  groups,
  canUseCrm,
}: {
  product: InventoryProductDetail;
  units: UnitOption[];
  brands: InventoryMasterDataRow[];
  manufacturers: InventoryMasterDataRow[];
  taxRates: InventoryTaxRateRow[];
  customFields: InventoryCustomFieldDefinition[];
  groups: InventoryProductGroupRow[];
  canUseCrm: boolean;
}) {
  const t = useTranslations("warehouseInventory.edit");
  const tf = useTranslations("warehouseInventory.productForm");
  const tc = useTranslations("warehouseInventory.common");
  const tCreate = useTranslations("warehouseInventory.create");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [tags, setTags] = useState(product.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [images, setImages] = useState(product.images.filter((image) => !image.variant_id));
  const [variantImages, setVariantImages] = useState(
    product.images.filter((image) => image.variant_id)
  );
  const [unitConversions, setUnitConversions] = useState<
    Array<InventoryProductUnitConversionRow & { draftId: string; factorText: string }>
  >(
    product.unit_conversions.map((conversion) => ({
      ...conversion,
      draftId: conversion.id,
      factorText: String(conversion.factor),
    }))
  );
  const [brandOptions, setBrandOptions] = useState(brands);
  const [manufacturerOptions, setManufacturerOptions] = useState(manufacturers);
  const [brandDraft, setBrandDraft] = useState("");
  const [manufacturerDraft, setManufacturerDraft] = useState("");
  const [variantDrafts, setVariantDrafts] = useState<Record<string, VariantDraft>>(() =>
    Object.fromEntries(
      product.variants.map((variant) => [
        variant.id,
        {
          sku: variant.sku,
          name: variant.name,
          status: variant.status as VariantDraft["status"],
          barcode: variant.barcode ?? "",
          purchase_price: n(variant.purchase_price),
          sales_price: n(variant.sales_price),
          price_currency: variant.price_currency ?? "PLN",
          reorder_point: n(variant.reorder_point),
          default_supplier_id: variant.default_supplier_id ?? "",
          options_text: formatVariantOptions(variant.option_values),
        },
      ])
    )
  );
  const hasVisibleVariants = product.variant_count > 1;
  const defaultVariant =
    product.variants.find((variant) => variant.id === product.default_variant_id) ??
    product.variants.find((variant) => variant.is_default) ??
    product.variants[0] ??
    null;
  const defaultVariantDraft = defaultVariant ? variantDrafts[defaultVariant.id] : null;
  const productCustomFields = customFields.filter((field) => field.entity_type === "product");
  const variantCustomFields = customFields.filter((field) => field.entity_type === "variant");
  const selectedTaxPresetId =
    taxRates.find(
      (tax) =>
        tax.code === product.tax_code &&
        Number(tax.rate_percent) === Number(product.tax_rate_percent)
    )?.id ?? "";
  const [taxRateId, setTaxRateId] = useState(selectedTaxPresetId);
  const taxRate = taxRates.find((tax) => tax.id === taxRateId) ?? null;
  // Rates outside the list (typed by hand earlier) are kept until another rate is picked.
  const [taxTouched, setTaxTouched] = useState(false);
  const [kind, setKind] = useState<ProductKind>(kindFromProductType(product.product_type));
  const [tracking, setTracking] = useState<ProductTracking>(
    trackingFromProductType(product.product_type)
  );
  // A type the form cannot show (e.g. a bundle) is kept until Typ or Śledzenie is changed.
  const [typeTouched, setTypeTouched] = useState(false);
  const [productCustomTokens, setProductCustomTokens] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      productCustomFields
        .filter((field) => field.field_type === "multi_select")
        .map((field) => [field.id, safeParseTokens(product.custom_field_values[field.id] ?? "")])
    )
  );
  const [variantCustomValues, setVariantCustomValues] = useState<
    Record<string, Record<string, string>>
  >(() =>
    Object.fromEntries(
      product.variants.map((variant) => [variant.id, { ...variant.custom_field_values }])
    )
  );
  const [variantCustomTokens, setVariantCustomTokens] = useState<
    Record<string, Record<string, string[]>>
  >(() =>
    Object.fromEntries(
      product.variants.map((variant) => [
        variant.id,
        Object.fromEntries(
          variantCustomFields
            .filter((field) => field.field_type === "multi_select")
            .map((field) => [
              field.id,
              safeParseTokens(variant.custom_field_values[field.id] ?? ""),
            ])
        ),
      ])
    )
  );

  const primaryImageId = useMemo(
    () => images.find((image) => image.is_primary)?.id ?? images[0]?.id ?? null,
    [images]
  );

  const save = (formData: FormData) => {
    setMessage(null);
    startTransition(async () => {
      // Custom field values go with the product in one call.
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
          variantCustomFields.map((field) =>
            customFieldPayload(
              field,
              field.field_type === "multi_select"
                ? (variantCustomTokens[variant.id]?.[field.id] ?? [])
                : field.field_type === "boolean"
                  ? variantCustomValues[variant.id]?.[field.id] === "true"
                  : (variantCustomValues[variant.id]?.[field.id] ?? ""),
              { variant_id: variant.id }
            )
          )
        ),
      ];
      const result = await saveInventoryProductAction({
        id: product.id,
        name: String(formData.get("name") ?? ""),
        description: textOrNull(formData.get("description")),
        status: String(formData.get("status") ?? "active"),
        product_type: typeTouched ? productTypeFor(kind, tracking) : product.product_type,
        base_unit_id: String(formData.get("base_unit_id") ?? product.base_unit_id),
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
        // Suppliers come from CRM (the panel below), the old single supplier is left untouched.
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
            factor: Number(conversion.factorText),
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
      setMessage(null);
      toast.success(t("productSaved"));

      await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
      router.refresh();
    });
  };

  const updateVariantDraft = (variantId: string, patch: Partial<VariantDraft>) => {
    setVariantDrafts((drafts) => ({
      ...drafts,
      [variantId]: { ...drafts[variantId], ...patch },
    }));
  };

  const saveVariant = (variantId: string) => {
    const draft = variantDrafts[variantId];
    if (!draft) return;
    setMessage(null);
    startTransition(async () => {
      const result = await updateInventoryVariantAction({
        variant_id: variantId,
        sku: draft.sku,
        name: draft.name,
        status: draft.status,
        barcode: draft.barcode.trim() || null,
        purchase_price: numberOrNull(draft.purchase_price),
        sales_price: numberOrNull(draft.sales_price),
        price_currency: draft.price_currency.trim().toUpperCase() || "PLN",
        reorder_point: numberOrNull(draft.reorder_point),
        preferred_supplier_id: null,
        default_supplier_id: draft.default_supplier_id || null,
      });
      setMessage(
        result.success
          ? t("variantSaved")
          : "error" in result
            ? result.error
            : t("variantSaveFailed")
      );
      if (!result.success) return;

      const original = product.variants.find((variant) => variant.id === variantId);
      if (original && draft.options_text.trim() !== formatVariantOptions(original.option_values)) {
        const optionsResult = await updateInventoryVariantOptionsAction({
          variant_id: variantId,
          options: parseVariantOptions(draft.options_text),
        });
        if (!optionsResult.success) {
          setMessage(
            "error" in optionsResult ? optionsResult.error : t("variantAttributesSaveFailed")
          );
          return;
        }
      }
      await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
      router.refresh();
    });
  };

  const uploadImages = (files: FileList | File[] | null) => {
    if (!files) return;
    const fileList = Array.from(files);
    const imageFiles = fileList.filter(
      (file) => file.type.startsWith("image/") && file.size <= MAX_ITEM_IMAGE_BYTES
    );
    if (
      fileList.some((file) => !file.type.startsWith("image/") || file.size > MAX_ITEM_IMAGE_BYTES)
    ) {
      setMessage(t("imageSkipped"));
    }
    const startCount = images.length;
    startTransition(async () => {
      // Up to three uploads at once; the first image of an empty product is primary.
      const results = await mapWithConcurrency(
        imageFiles.slice(0, 15 - startCount),
        3,
        async (file, index) => {
          const formData = new FormData();
          formData.set("product_id", product.id);
          formData.set("is_primary", String(startCount === 0 && index === 0));
          await setInventoryImageFiles(formData, file);
          return uploadInventoryItemImageAction(formData);
        }
      );
      const uploaded = results.flatMap((result) =>
        result.success && "data" in result ? [result.data] : []
      );
      if (uploaded.length > 0) {
        setImages((current) => [
          ...current,
          ...uploaded.map(
            (data, index) =>
              ({
                product_id: product.id,
                variant_id: null,
                sort_order: current.length + index,
                is_primary: current.length === 0 && index === 0,
                ...data,
              }) as InventoryProductImageRow
          ),
        ]);
        await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
      }
      const failed = results.find((result) => !result.success || !("data" in result));
      if (failed) setMessage("error" in failed ? failed.error : t("imageUploadFailed"));
    });
  };

  const handleImageDrop = async (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    uploadImages(await imageFilesFromDataTransfer(event.dataTransfer));
  };

  const syncImages = (nextImages: InventoryProductImageRow[]) => {
    setImages(nextImages);
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction({
        product_id: product.id,
        images: nextImages.map((image, index) => ({
          id: image.id,
          sort_order: index,
          is_primary: image.id === primaryImageId,
        })),
      });
      if (!result.success) setMessage("error" in result ? result.error : t("imageUpdateFailed"));
      else await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
    });
  };

  const setPrimaryImage = (imageId: string) => {
    const nextImages = images.map((image) => ({ ...image, is_primary: image.id === imageId }));
    setImages(nextImages);
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction({
        product_id: product.id,
        images: [{ id: imageId, is_primary: true }],
      });
      if (!result.success) setMessage("error" in result ? result.error : t("imageUpdateFailed"));
      else await queryClient.invalidateQueries({ queryKey: inventoryProductKeys.all });
    });
  };

  const removeImage = (imageId: string) => {
    setImages((current) => current.filter((image) => image.id !== imageId));
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction({
        product_id: product.id,
        images: [{ id: imageId, deleted: true }],
      });
      if (!result.success) setMessage("error" in result ? result.error : t("imageUpdateFailed"));
    });
  };

  const uploadVariantImages = (variantId: string, files: FileList | File[] | null) => {
    if (!files) return;
    const fileList = Array.from(files);
    const imageFiles = fileList.filter(
      (file) => file.type.startsWith("image/") && file.size <= MAX_ITEM_IMAGE_BYTES
    );
    if (
      fileList.some((file) => !file.type.startsWith("image/") || file.size > MAX_ITEM_IMAGE_BYTES)
    ) {
      setMessage(t("imageSkipped"));
    }
    const currentImages = variantImages.filter((image) => image.variant_id === variantId);
    startTransition(async () => {
      const results = await mapWithConcurrency(
        imageFiles.slice(0, 15 - currentImages.length),
        3,
        async (file, index) => {
          const formData = new FormData();
          formData.set("product_id", product.id);
          formData.set("variant_id", variantId);
          formData.set("is_primary", String(currentImages.length === 0 && index === 0));
          await setInventoryImageFiles(formData, file);
          return uploadInventoryItemImageAction(formData);
        }
      );
      const uploaded = results.flatMap((result) =>
        result.success && "data" in result ? [result.data] : []
      );
      if (uploaded.length > 0) {
        setVariantImages((current) => {
          const already = current.filter((image) => image.variant_id === variantId).length;
          return [
            ...current,
            ...uploaded.map(
              (data, index) =>
                ({
                  product_id: product.id,
                  variant_id: variantId,
                  sort_order: already + index,
                  is_primary: already === 0 && index === 0,
                  ...data,
                }) as InventoryProductImageRow
            ),
          ];
        });
      }
      const failed = results.find((result) => !result.success || !("data" in result));
      if (failed) setMessage("error" in failed ? failed.error : t("variantImageUploadFailed"));
    });
  };

  const setPrimaryVariantImage = (variantId: string, imageId: string) => {
    setVariantImages((current) =>
      current.map((image) =>
        image.variant_id === variantId ? { ...image, is_primary: image.id === imageId } : image
      )
    );
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction({
        product_id: product.id,
        variant_id: variantId,
        images: [{ id: imageId, is_primary: true }],
      });
      if (!result.success)
        setMessage("error" in result ? result.error : t("variantImageUpdateFailed"));
    });
  };

  const removeVariantImage = (variantId: string, imageId: string) => {
    setVariantImages((current) => current.filter((image) => image.id !== imageId));
    startTransition(async () => {
      const result = await updateInventoryProductImagesAction({
        product_id: product.id,
        variant_id: variantId,
        images: [{ id: imageId, deleted: true }],
      });
      if (!result.success)
        setMessage("error" in result ? result.error : t("variantImageUpdateFailed"));
    });
  };

  const createBrand = () => {
    const name = brandDraft.trim();
    if (!name) return;
    startTransition(async () => {
      const result = await createInventoryBrandAction({ name });
      if (result.success && "data" in result) {
        setBrandOptions((current) =>
          [...current, result.data].sort((a, b) => a.name.localeCompare(b.name))
        );
        setBrandDraft("");
      } else {
        setMessage("error" in result ? result.error : t("brandCreateFailed"));
      }
    });
  };

  const createManufacturer = () => {
    const name = manufacturerDraft.trim();
    if (!name) return;
    startTransition(async () => {
      const result = await createInventoryManufacturerAction({ name });
      if (result.success && "data" in result) {
        setManufacturerOptions((current) =>
          [...current, result.data].sort((a, b) => a.name.localeCompare(b.name))
        );
        setManufacturerDraft("");
      } else {
        setMessage("error" in result ? result.error : t("manufacturerCreateFailed"));
      }
    });
  };

  return (
    <form
      action={save}
      className="flex min-h-[calc(100vh-4rem)] flex-col bg-muted/30 text-foreground"
    >
      <nav
        aria-label={tf("breadcrumb")}
        className="flex h-12 items-center gap-1.5 border-b bg-background px-4 text-sm sm:px-6"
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
          href={{
            pathname: "/dashboard/warehouse/items/[productId]",
            params: { productId: product.id },
          }}
          className="truncate font-mono text-muted-foreground hover:text-foreground"
        >
          {product.sku}
        </Link>
        <span className="text-muted-foreground" aria-hidden>
          /
        </span>
        <span className="font-medium">{t("title")}</span>
      </nav>
      <div className="mx-auto grid w-full max-w-5xl gap-4 px-4 py-6 sm:px-6">
        <header className="grid gap-1">
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{product.name}</p>
        </header>

        {message ? (
          <p
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
          >
            {message}
          </p>
        ) : null}

        <section
          id="section-basics"
          className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm lg:grid-cols-[1fr_320px]"
        >
          <div className="grid gap-4">
            <FormField label={tc("name")} name="name" defaultValue={product.name} required />
            <FormField label={tc("sku")} value={product.sku} disabled />
            <div className="grid items-start gap-3 md:grid-cols-[170px_1fr]">
              <span className="pt-1.5 text-sm">{tf("kindLabel")}</span>
              <div className="grid gap-1">
                <Segmented
                  label={tf("kindLabel")}
                  value={kind}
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
                <p className="text-xs text-muted-foreground">{tf(`kindHint.${kind}`)}</p>
              </div>
            </div>
            {kind === "stocked" ? (
              <div className="grid items-start gap-3 md:grid-cols-[170px_1fr]">
                <span className="pt-1.5 text-sm">{tf("trackingLabel")}</span>
                <div className="grid gap-1">
                  <Segmented
                    label={tf("trackingLabel")}
                    value={tracking}
                    options={(["none", "serial", "batch"] as const).map((value) => ({
                      value,
                      label: tf(`tracking.${value}`),
                    }))}
                    onChange={(value) => {
                      setTracking(value);
                      setTypeTouched(true);
                    }}
                  />
                  <p className="text-xs text-muted-foreground">{tf(`trackingHint.${tracking}`)}</p>
                </div>
              </div>
            ) : null}
            {groups.length > 0 ? (
              <div className="grid items-center gap-3 md:grid-cols-[170px_1fr]">
                <span className="text-sm">{tf("group.label")}</span>
                <ProductGroupPicker
                  productId={product.id}
                  groupId={product.group_id ?? null}
                  groups={groups}
                  canManage
                />
              </div>
            ) : null}
            <div className="grid items-center gap-3 md:grid-cols-[170px_1fr]">
              <label className="text-sm">{t("baseUnit")}</label>
              <select
                name="base_unit_id"
                defaultValue={product.base_unit_id}
                className={selectClass}
              >
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.code} - {unit.name}
                  </option>
                ))}
              </select>
            </div>
            <InventoryRichTextFormField
              name="description"
              label={tc("description")}
              defaultValue={product.description}
            />
            <div className="grid items-start gap-3 md:grid-cols-[170px_1fr]">
              <label className="pt-2 text-sm">{tc("tags")}</label>
              <TagsInput
                tags={tags}
                draft={tagDraft}
                onDraftChange={setTagDraft}
                onChange={setTags}
                placeholder={t("tagPlaceholder")}
                removeLabel={(name) => t("removeToken", { name })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm md:ml-[170px]">
              <input type="checkbox" name="returnable" defaultChecked={product.returnable} />
              {tCreate("returnableItem")}
            </label>
          </div>

          <div className="grid gap-3">
            <label
              className="flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-border bg-muted/30 p-4 text-center text-sm text-muted-foreground transition-colors hover:bg-muted/50"
              onDragEnter={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onDragOver={(event) => {
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = "copy";
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onDrop={handleImageDrop}
            >
              <ImageIcon className="mb-2 h-8 w-8" />
              {t("browseImages")}
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => uploadImages(event.target.files)}
              />
            </label>
            {images.length > 0 ? (
              <div className="grid grid-cols-5 gap-2">
                {images.map((image, index) => {
                  const url = image.public_url ?? image.storage_path;
                  return (
                    <div key={image.id} className="relative h-14 w-14">
                      {url ? (
                        <InventoryImage
                          src={url}
                          variant="thumb"
                          width={56}
                          height={56}
                          className="h-14 w-14 rounded-md object-cover"
                        />
                      ) : null}
                      <button
                        type="button"
                        className="absolute -left-1 -top-1 grid h-5 w-5 place-items-center rounded-full border bg-background"
                        onClick={() => setPrimaryImage(image.id)}
                        aria-label={t("setPrimaryImage")}
                      >
                        <Star className={cn("h-3 w-3", image.is_primary && "text-primary")} />
                      </button>
                      <button
                        type="button"
                        className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full border bg-background text-destructive"
                        onClick={() => removeImage(image.id)}
                        aria-label={t("removeImage")}
                      >
                        <X className="h-3 w-3" />
                      </button>
                      <div className="absolute bottom-0 left-0 right-0 flex justify-center gap-1 bg-background/80">
                        <button
                          type="button"
                          disabled={index === 0}
                          className="text-[10px] disabled:opacity-30"
                          onClick={() => {
                            const next = [...images];
                            [next[index - 1], next[index]] = [next[index], next[index - 1]];
                            syncImages(next);
                          }}
                        >
                          {t("imageUp")}
                        </button>
                        <button
                          type="button"
                          disabled={index === images.length - 1}
                          className="text-[10px] disabled:opacity-30"
                          onClick={() => {
                            const next = [...images];
                            [next[index], next[index + 1]] = [next[index + 1], next[index]];
                            syncImages(next);
                          }}
                        >
                          {t("imageDown")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
            {hasVisibleVariants ? (
              <div className="grid gap-3 rounded-md border border-border p-3">
                <h3 className="text-sm font-medium">{t("variantGalleries")}</h3>
                {product.variants.map((variant) => {
                  const rows = variantImages.filter((image) => image.variant_id === variant.id);
                  return (
                    <div
                      key={variant.id}
                      className="grid gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{variant.name}</p>
                          <p className="truncate text-xs text-muted-foreground">{variant.sku}</p>
                        </div>
                        <label
                          className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border px-2 text-xs hover:bg-muted"
                          onDragEnter={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            event.dataTransfer.dropEffect = "copy";
                          }}
                          onDrop={async (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            uploadVariantImages(
                              variant.id,
                              await imageFilesFromDataTransfer(event.dataTransfer)
                            );
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {tc("add")}
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={(event) =>
                              uploadVariantImages(variant.id, event.target.files)
                            }
                          />
                        </label>
                      </div>
                      {rows.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {rows.map((image) => {
                            const url = image.public_url ?? image.storage_path;
                            return (
                              <div key={image.id} className="relative h-12 w-12">
                                {url ? (
                                  <InventoryImage
                                    src={url}
                                    variant="thumb"
                                    width={48}
                                    height={48}
                                    className="h-12 w-12 rounded-md object-cover"
                                  />
                                ) : null}
                                <button
                                  type="button"
                                  className="absolute -left-1 -top-1 grid h-5 w-5 place-items-center rounded-full border bg-background"
                                  onClick={() => setPrimaryVariantImage(variant.id, image.id)}
                                  aria-label={t("setPrimaryVariantImage")}
                                >
                                  <Star
                                    className={cn("h-3 w-3", image.is_primary && "text-primary")}
                                  />
                                </button>
                                <button
                                  type="button"
                                  className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full border bg-background text-destructive"
                                  onClick={() => removeVariantImage(variant.id, image.id)}
                                  aria-label={t("removeVariantImage")}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {t("variantGalleryFallback")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        </section>

        {!hasVisibleVariants && defaultVariant && defaultVariantDraft ? (
          <section className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm">
            <div>
              <h2 className="text-lg font-medium">{t("simpleItemDetails")}</h2>
              <p className="text-sm text-muted-foreground">{t("simpleItemDetailsHelp")}</p>
            </div>
            <div className="grid gap-4 rounded-md border border-border p-4 lg:grid-cols-3">
              <div className="grid gap-2">
                <label className="text-sm">{tc("sku")}</label>
                <Input
                  value={defaultVariantDraft.sku}
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { sku: event.target.value })
                  }
                />
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{tc("barcode")}</label>
                <Input
                  value={defaultVariantDraft.barcode}
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { barcode: event.target.value })
                  }
                />
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{tc("status")}</label>
                <select
                  value={defaultVariantDraft.status}
                  className={cn(selectClass, "pr-9")}
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, {
                      status: event.target.value as VariantDraft["status"],
                    })
                  }
                >
                  <option value="active">{t("active")}</option>
                  <option value="discontinued">{t("discontinued")}</option>
                  <option value="archived">{t("archived")}</option>
                </select>
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{tCreate("purchaseInformation")}</label>
                <Input
                  value={defaultVariantDraft.purchase_price}
                  type="number"
                  min="0"
                  step="0.01"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { purchase_price: event.target.value })
                  }
                />
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{tCreate("salesInformation")}</label>
                <Input
                  value={defaultVariantDraft.sales_price}
                  type="number"
                  min="0"
                  step="0.01"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { sales_price: event.target.value })
                  }
                />
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{t("currency")}</label>
                <Input
                  value={defaultVariantDraft.price_currency}
                  maxLength={3}
                  className="uppercase"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, {
                      price_currency: event.target.value.toUpperCase(),
                    })
                  }
                />
              </div>
              <div className="grid gap-2">
                <label className="text-sm">{t("reorder")}</label>
                <Input
                  value={defaultVariantDraft.reorder_point}
                  type="number"
                  min="0"
                  step="1"
                  onChange={(event) =>
                    updateVariantDraft(defaultVariant.id, { reorder_point: event.target.value })
                  }
                />
              </div>
              <div className="flex items-end lg:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => saveVariant(defaultVariant.id)}
                  disabled={isPending}
                >
                  <Save className="mr-2 h-4 w-4" />
                  {tc("save")}
                </Button>
              </div>
            </div>
          </section>
        ) : null}

        {hasVisibleVariants ? (
          <section className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm">
            <div>
              <h2 className="text-lg font-medium">{tc("variants")}</h2>
              <p className="text-sm text-muted-foreground">{t("variantsHelp")}</p>
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="min-w-[1380px] text-sm">
                <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">{tc("name")}</th>
                    <th className="px-3 py-2 text-left">{tc("sku")}</th>
                    <th className="px-3 py-2 text-left">{tc("attributes")}</th>
                    <th className="px-3 py-2 text-left">{tc("status")}</th>
                    <th className="px-3 py-2 text-left">{tc("barcode")}</th>
                    <th className="px-3 py-2 text-left">{tCreate("purchaseInformation")}</th>
                    <th className="px-3 py-2 text-left">{tCreate("salesInformation")}</th>
                    <th className="px-3 py-2 text-left">{t("currency")}</th>
                    <th className="px-3 py-2 text-left">{t("reorder")}</th>
                    <th className="px-3 py-2 text-right">{t("action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {product.variants.map((variant) => {
                    const draft = variantDrafts[variant.id];
                    if (!draft) return null;
                    return (
                      <tr key={variant.id} className="border-t border-border">
                        <td className="px-3 py-2">
                          <Input
                            value={draft.name}
                            className="h-9 min-w-48"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, { name: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.sku}
                            className="h-9 min-w-40"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, { sku: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.options_text}
                            className="h-9 min-w-60"
                            placeholder={t("attributesPlaceholder")}
                            onChange={(event) =>
                              updateVariantDraft(variant.id, {
                                options_text: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={draft.status}
                            className={cn(selectClass, "min-w-36 pr-9")}
                            onChange={(event) =>
                              updateVariantDraft(variant.id, {
                                status: event.target.value as VariantDraft["status"],
                              })
                            }
                          >
                            <option value="active">{t("active")}</option>
                            <option value="discontinued">{t("discontinued")}</option>
                            <option value="archived">{t("archived")}</option>
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.barcode}
                            className="h-9 min-w-36"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, { barcode: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.purchase_price}
                            type="number"
                            min="0"
                            step="0.01"
                            className="h-9 min-w-28"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, {
                                purchase_price: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.sales_price}
                            type="number"
                            min="0"
                            step="0.01"
                            className="h-9 min-w-28"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, { sales_price: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.price_currency}
                            className="h-9 min-w-24 uppercase"
                            maxLength={3}
                            onChange={(event) =>
                              updateVariantDraft(variant.id, {
                                price_currency: event.target.value.toUpperCase(),
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            value={draft.reorder_point}
                            type="number"
                            min="0"
                            step="1"
                            className="h-9 min-w-28"
                            onChange={(event) =>
                              updateVariantDraft(variant.id, { reorder_point: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => saveVariant(variant.id)}
                            disabled={isPending}
                          >
                            <Save className="mr-2 h-4 w-4" />
                            {tc("save")}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {productCustomFields.length > 0 || variantCustomFields.length > 0 ? (
          <section className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm">
            <div>
              <h2 className="text-lg font-medium">{tc("customFields")}</h2>
              <p className="text-sm text-muted-foreground">{t("customFieldsHelp")}</p>
            </div>

            {productCustomFields.length > 0 ? (
              <div className="grid gap-4 rounded-md border border-border p-4 lg:grid-cols-2">
                {productCustomFields.map((field) => (
                  <CustomFieldControl
                    key={field.id}
                    field={field}
                    target="product"
                    defaultValue={product.custom_field_values[field.id] ?? ""}
                    tokens={productCustomTokens[field.id] ?? []}
                    onTokensChange={(tokens) =>
                      setProductCustomTokens((current) => ({ ...current, [field.id]: tokens }))
                    }
                  />
                ))}
              </div>
            ) : null}

            {hasVisibleVariants && variantCustomFields.length > 0 ? (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="min-w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left">{t("variant")}</th>
                      <th className="whitespace-nowrap px-3 py-2 text-left">{tc("sku")}</th>
                      {variantCustomFields.map((field) => (
                        <th key={field.id} className="min-w-48 px-3 py-2 text-left">
                          {field.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {product.variants.map((variant) => (
                      <tr key={variant.id} className="border-t border-border">
                        <td className="whitespace-nowrap px-3 py-2 font-medium">{variant.name}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                          {variant.sku}
                        </td>
                        {variantCustomFields.map((field) => (
                          <td key={field.id} className="px-3 py-2 align-top">
                            <CustomFieldControl
                              field={field}
                              target="variant"
                              compact
                              defaultValue={variant.custom_field_values[field.id] ?? ""}
                              value={variantCustomValues[variant.id]?.[field.id] ?? ""}
                              tokens={variantCustomTokens[variant.id]?.[field.id] ?? []}
                              onValueChange={(value) =>
                                setVariantCustomValues((current) => ({
                                  ...current,
                                  [variant.id]: {
                                    ...(current[variant.id] ?? {}),
                                    [field.id]: value,
                                  },
                                }))
                              }
                              onTokensChange={(tokens) =>
                                setVariantCustomTokens((current) => ({
                                  ...current,
                                  [variant.id]: {
                                    ...(current[variant.id] ?? {}),
                                    [field.id]: tokens,
                                  },
                                }))
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}

        <section
          id="section-prices"
          className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm"
        >
          <h2 className="text-lg font-medium">{tf("vat")}</h2>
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
                  {t("taxRatePercent")}: {product.tax_rate_percent}%
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{tf("noTaxRates")}</p>
          )}
        </section>

        <section
          id="section-accounting"
          className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm lg:grid-cols-2"
        >
          <h2 className="text-lg font-medium lg:col-span-2">{tf("sections.accounting")}</h2>
          <FormField
            label={tCreate("salesAccount")}
            name="sales_account_code"
            defaultValue={product.sales_account_code ?? ""}
          />
          <FormField
            label={tCreate("purchaseAccount")}
            name="purchase_account_code"
            defaultValue={product.purchase_account_code ?? ""}
          />
        </section>

        {canUseCrm ? (
          <section
            id="section-suppliers"
            className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm"
          >
            <CrmItemSuppliersPanel itemId={product.id} />
          </section>
        ) : null}

        <section className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm lg:grid-cols-2">
          <h2 className="text-lg font-medium lg:col-span-2">{tf("sections.dimensions")}</h2>
          <FormField
            label={tCreate("length")}
            name="length_value"
            defaultValue={n(product.length_value)}
            type="number"
          />
          <FormField
            label={tCreate("width")}
            name="width_value"
            defaultValue={n(product.width_value)}
            type="number"
          />
          <FormField
            label={tCreate("height")}
            name="height_value"
            defaultValue={n(product.height_value)}
            type="number"
          />
          <FormField
            label={tCreate("dimensionUnit")}
            name="dimension_unit"
            defaultValue={product.dimension_unit ?? ""}
          />
          <FormField
            label={tCreate("weight")}
            name="weight_value"
            defaultValue={n(product.weight_value)}
            type="number"
          />
          <FormField
            label={tCreate("weightUnit")}
            name="weight_unit"
            defaultValue={product.weight_unit ?? ""}
          />
          <MasterField
            label={tCreate("brand")}
            name="brand_name"
            options={brandOptions}
            defaultValue={product.brand_name ?? ""}
            draft={brandDraft}
            onDraftChange={setBrandDraft}
            onCreate={createBrand}
          />
          <MasterField
            label={tCreate("manufacturer")}
            name="manufacturer_name"
            options={manufacturerOptions}
            defaultValue={product.manufacturer_name ?? ""}
            draft={manufacturerDraft}
            onDraftChange={setManufacturerDraft}
            onCreate={createManufacturer}
          />
        </section>

        <section className="grid scroll-mt-6 gap-4 rounded-xl border bg-background p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium">{tCreate("unitConversions")}</h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setUnitConversions((current) => [
                  ...current,
                  {
                    id: crypto.randomUUID(),
                    draftId: crypto.randomUUID(),
                    product_id: product.id,
                    from_unit_id: product.base_unit_id,
                    to_unit_id: "",
                    factor: 0,
                    factorText: "",
                    rounding_mode: "half_up",
                  },
                ])
              }
            >
              <Plus className="mr-2 h-4 w-4" />
              {tCreate("addConversion")}
            </Button>
          </div>
          {unitConversions.map((conversion) => (
            <div
              key={conversion.draftId}
              className="grid grid-cols-[1fr_1fr_160px_160px_44px] gap-3"
            >
              <UnitSelect
                units={units}
                value={conversion.from_unit_id}
                onChange={(value) =>
                  setUnitConversions((rows) =>
                    rows.map((row) =>
                      row.draftId === conversion.draftId ? { ...row, from_unit_id: value } : row
                    )
                  )
                }
              />
              <UnitSelect
                units={units}
                value={conversion.to_unit_id}
                onChange={(value) =>
                  setUnitConversions((rows) =>
                    rows.map((row) =>
                      row.draftId === conversion.draftId ? { ...row, to_unit_id: value } : row
                    )
                  )
                }
              />
              <Input
                value={conversion.factorText}
                type="number"
                className="h-9"
                onChange={(event) =>
                  setUnitConversions((rows) =>
                    rows.map((row) =>
                      row.draftId === conversion.draftId
                        ? { ...row, factorText: event.target.value }
                        : row
                    )
                  )
                }
              />
              <select
                className={selectClass}
                value={conversion.rounding_mode}
                onChange={(event) =>
                  setUnitConversions((rows) =>
                    rows.map((row) =>
                      row.draftId === conversion.draftId
                        ? { ...row, rounding_mode: event.target.value as "half_up" | "up" | "down" }
                        : row
                    )
                  )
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
                onClick={() =>
                  setUnitConversions((rows) =>
                    rows.filter((row) => row.draftId !== conversion.draftId)
                  )
                }
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))}
        </section>
      </div>

      <div className="sticky bottom-0 border-t bg-background/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-5xl gap-3">
          <Button type="submit" disabled={isPending}>
            <Save className="mr-2 h-4 w-4" />
            {tc("save")}
          </Button>
          <Button asChild type="button" variant="outline">
            <Link
              href={{
                pathname: "/dashboard/warehouse/items/[productId]",
                params: { productId: product.id },
              }}
            >
              {tc("cancel")}
            </Link>
          </Button>
        </div>
      </div>
    </form>
  );
}

function FormField({
  label,
  name,
  defaultValue,
  value,
  type = "text",
  required,
  disabled,
}: {
  label: string;
  name?: string;
  defaultValue?: string;
  value?: string;
  type?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="grid items-center gap-3 md:grid-cols-[170px_1fr]">
      <label className="text-sm">{label}</label>
      <Input
        name={name}
        defaultValue={defaultValue}
        value={value}
        type={type}
        required={required}
        disabled={disabled}
        // Number fields here are dimensions and weights: any decimal, never below 0.
        step={type === "number" ? "any" : undefined}
        min={type === "number" ? "0" : undefined}
        inputMode={type === "number" ? "decimal" : undefined}
        className="h-9"
      />
    </div>
  );
}

function UnitSelect({
  units,
  value,
  onChange,
}: {
  units: UnitOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const tCreate = useTranslations("warehouseInventory.create");

  return (
    <select
      className={selectClass}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{tCreate("selectUnit")}</option>
      {units.map((unit) => (
        <option key={unit.id} value={unit.id}>
          {unit.code}
        </option>
      ))}
    </select>
  );
}

function CustomFieldControl({
  field,
  target,
  defaultValue = "",
  value,
  tokens = [],
  onValueChange,
  onTokensChange,
  compact = false,
}: {
  field: InventoryCustomFieldDefinition;
  target: CustomFieldTarget;
  defaultValue?: string;
  value?: string;
  tokens?: string[];
  onValueChange?: (value: string) => void;
  onTokensChange?: (tokens: string[]) => void;
  compact?: boolean;
}) {
  const t = useTranslations("warehouseInventory.edit");
  const tc = useTranslations("warehouseInventory.common");
  const name = target === "product" ? `custom_field_${field.id}` : undefined;
  const label = field.is_required ? `${field.name}*` : field.name;
  const inputValue = value ?? defaultValue;

  if (field.field_type === "boolean") {
    const checked =
      target === "variant" ? inputValue === "true" || inputValue === "Yes" : undefined;
    return (
      <label className={cn("flex items-center gap-2 text-sm", !compact && "md:col-span-1")}>
        <input
          name={name}
          type="checkbox"
          defaultChecked={
            target === "product" ? defaultValue === "Yes" || defaultValue === "true" : undefined
          }
          checked={target === "variant" ? checked : undefined}
          onChange={(event) => onValueChange?.(String(event.target.checked))}
        />
        {label}
      </label>
    );
  }

  if (field.field_type === "multi_select") {
    return (
      <FieldShell label={label} compact={compact}>
        <TokenInput
          value={tokens}
          onChange={onTokensChange ?? (() => undefined)}
          placeholder={field.placeholder ?? t("typeValueEnter")}
          suggestions={field.options}
          compact={compact}
        />
      </FieldShell>
    );
  }

  if (field.field_type === "select") {
    return (
      <FieldShell label={label} compact={compact}>
        <select
          name={name}
          defaultValue={target === "product" ? defaultValue : undefined}
          value={target === "variant" ? inputValue : undefined}
          required={field.is_required}
          className={cn(selectClass, "w-full pr-9")}
          onChange={(event) => onValueChange?.(event.target.value)}
        >
          <option value="">{tc("select")}</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </FieldShell>
    );
  }

  return (
    <FieldShell label={label} compact={compact}>
      <Input
        name={name}
        type={
          field.field_type === "number" ? "number" : field.field_type === "date" ? "date" : "text"
        }
        defaultValue={target === "product" ? defaultValue : undefined}
        value={target === "variant" ? inputValue : undefined}
        required={field.is_required}
        placeholder={field.placeholder ?? undefined}
        className="h-9"
        onChange={(event) => onValueChange?.(event.target.value)}
      />
    </FieldShell>
  );
}

function FieldShell({
  label,
  compact,
  children,
}: {
  label: string;
  compact?: boolean;
  children: React.ReactNode;
}) {
  if (compact) return <div className="grid min-w-48 gap-1">{children}</div>;
  return (
    <div className="grid items-center gap-3 md:grid-cols-[170px_1fr]">
      <label className="text-sm">{label}</label>
      {children}
    </div>
  );
}

function TokenInput({
  value,
  onChange,
  placeholder,
  suggestions = [],
  compact = false,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  compact?: boolean;
}) {
  const t = useTranslations("warehouseInventory.edit");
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
    <div className="space-y-2">
      <div
        className={cn(
          "flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm focus-within:ring-2 focus-within:ring-ring",
          compact ? "min-w-48" : "w-full"
        )}
      >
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
              aria-label={t("removeToken", { name: token })}
            >
              <X className="h-3 w-3" />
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
      {availableSuggestions.length > 0 && !compact ? (
        <div className="flex flex-wrap gap-1">
          {availableSuggestions.slice(0, 8).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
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

function TagsInput({
  tags,
  draft,
  onDraftChange,
  onChange,
  placeholder,
  removeLabel,
}: {
  tags: string[];
  draft: string;
  onDraftChange: (value: string) => void;
  onChange: (value: string[]) => void;
  placeholder: string;
  removeLabel: (name: string) => string;
}) {
  const addDraft = () => {
    const nextTags = draft
      .split(/[,\n]/)
      .map((tag) => tag.trim())
      .filter(Boolean);
    if (nextTags.length === 0) return;

    const next = [...tags];
    const seen = new Set(next.map((tag) => tag.toLowerCase()));
    for (const tag of nextTags) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      next.push(tag);
      seen.add(key);
    }
    onChange(next);
    onDraftChange("");
  };

  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm focus-within:ring-2 focus-within:ring-ring">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-muted px-2 text-xs"
        >
          {tag}
          <button
            type="button"
            className="rounded-sm text-muted-foreground hover:text-destructive"
            onClick={() => onChange(tags.filter((item) => item !== tag))}
            aria-label={removeLabel(tag)}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        placeholder={tags.length === 0 ? placeholder : ""}
        className="h-7 min-w-40 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
        onChange={(event) => onDraftChange(event.target.value)}
        onBlur={addDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            addDraft();
          }
          if (event.key === "Backspace" && !draft && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
      />
    </div>
  );
}

function MasterField({
  label,
  name,
  options,
  defaultValue,
  draft,
  onDraftChange,
  onCreate,
}: {
  label: string;
  name: string;
  options: InventoryMasterDataRow[];
  defaultValue: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onCreate: () => void;
}) {
  return (
    <div className="grid items-start gap-3 md:grid-cols-[170px_1fr]">
      <label className="pt-2 text-sm">{label}</label>
      <div className="grid gap-2">
        <Input
          name={name}
          list={`${name}-edit-options`}
          defaultValue={defaultValue}
          className="h-9"
        />
        <datalist id={`${name}-edit-options`}>
          {options.map((option) => (
            <option key={option.id} value={option.name} />
          ))}
        </datalist>
        <div className="flex gap-2">
          <Input
            value={draft}
            placeholder={`New ${label.toLowerCase()}`}
            className="h-9"
            onChange={(event) => onDraftChange(event.target.value)}
          />
          <Button type="button" variant="outline" onClick={onCreate}>
            Add
          </Button>
        </div>
      </div>
    </div>
  );
}
