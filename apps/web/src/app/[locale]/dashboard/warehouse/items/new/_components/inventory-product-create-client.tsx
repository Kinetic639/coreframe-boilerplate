"use client";

import { useInventoryImageUploads } from "@/hooks/queries/warehouse/use-inventory-image-uploads";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { ProductPhotoUploadState } from "./product-photo-upload-state";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ImageIcon,
  Plus,
  Star,
  Tag,
  X,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import {
  archiveInventorySkuTemplateAction,
  assignInventoryVariantGalleryImageAction,
  checkInventorySkuCollisionsAction,
  createEnhancedInventoryProductAction,
  createInventorySkuTemplateAction,
  createInventoryUnitAction,
  updateInventorySkuTemplateAction,
  registerInventoryItemImageAction,
} from "@/app/actions/warehouse/inventory";
import { createCrmPartyAction } from "@/app/actions/crm";
import {
  ContractorLookupDialog,
  type ContractorLookupSelection,
} from "@/components/crm/contractor-lookup-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/utils";
import {
  AddCustomFieldSelect,
  Cell,
  CustomFieldControl,
  HeaderCopyAction,
  QuickCreateCustomField,
  SkuSourceCombobox,
  TokenCell,
  TokenInput,
  VariantImagePicker,
} from "./product-create-controls";
import { selectClass } from "./product-create-styles";
import { ProductGroupDialog } from "./product-group-dialog";
import {
  FieldError,
  FoldCard,
  FormCard,
  FormField,
  SectionNav,
  Segmented,
  type SectionStatus,
} from "./product-form-parts";
import { InventoryRichTextFormField } from "../../_components/inventory-rich-text";
import { invalidateInventoryProducts } from "../../_components/inventory-product-query";
import { useLeaveGuard } from "../../_components/unsaved-changes";
import { mapWithConcurrency } from "@/lib/utils/concurrency";
import { useQueryClient } from "@tanstack/react-query";
import { resolveProductGroup } from "@/lib/warehouse/product-groups";
import type { InventoryProductGroupRow } from "@/lib/warehouse/inventory-types";
import {
  customFieldValue,
  imageFilesFromDataTransfer,
  isSkuRule,
  makeSku,
  moneyOrNull,
  newAttribute,
  newSkuRule,
  product,
  safeParseTokens,
  textOrNull,
  transformSkuPart,
  variantOptionsKey,
  type AttributeDraft,
  type CustomFieldOption,
  type CustomFieldPayload,
  type ProductImageDraft,
  type SkuRule,
  type SkuSourceOption,
  type UploadedImageRecord,
  type VariantDraftRow,
  type ProductCopySource,
} from "./product-create-utils";
import {
  formatMoney,
  kindFromProductType,
  parseMoney,
  priceSummary,
  productTypeFor,
  trackingFromProductType,
  type ProductKind,
  type ProductTracking,
} from "./product-form-utils";

type UnitOption = {
  id: string;
  code: string;
  name: string;
};

type OptionGroupOption = {
  id: string;
  name: string;
  values: Array<{ id: string; value: string }>;
};

type LocationOption = {
  id: string;
  name: string;
  code: string | null;
};

type TagOption = {
  id: string;
  name: string;
  color: string | null;
};

type MasterDataOption = {
  id: string;
  name: string;
};

type SkuTemplateOption = {
  id: string;
  name: string;
  description: string | null;
  rules: unknown[];
  is_default: boolean;
};

type TaxRateOption = {
  id: string;
  name: string;
  code: string;
  rate_percent: number;
  is_default: boolean;
};

type SupplierDraft = {
  partyId: string;
  counterpartyNumber: number;
  displayName: string;
  supplierSku: string;
  purchasePrice: string;
  currencyCode: string;
  leadTimeDays: string;
  minimumOrderQuantity: string;
  isPrimary: boolean;
};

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

/** Sections under "Więcej szczegółów": the short path shows basics, prices, codes and variants. */
const MORE_SECTIONS: SectionId[] = [
  "photos",
  "fields",
  "stock",
  "units",
  "dimensions",
  "suppliers",
  "accounting",
  "description",
];
const MORE_STORAGE_KEY = "ambra.productForm.moreDetails";

const FOLD_SECTIONS: SectionId[] = [
  "units",
  "dimensions",
  "suppliers",
  "accounting",
  "description",
];

type InventoryProductCreateClientProps = {
  units: UnitOption[];
  optionGroups: OptionGroupOption[];
  locations: LocationOption[];
  tags: TagOption[];
  customFields: CustomFieldOption[];
  brands: MasterDataOption[];
  manufacturers: MasterDataOption[];
  skuTemplates: SkuTemplateOption[];
  taxRates: TaxRateOption[];
  groups: InventoryProductGroupRow[];
  initialGroupId: string | null;
  askForGroup: boolean;
  canUseCrm: boolean;
  canCreateCrmParty: boolean;
  /** "Duplikuj": the product the form starts from. */
  copy?: ProductCopySource | null;
};

export function InventoryProductCreateClient({
  units,
  optionGroups,
  locations,
  tags,
  customFields,
  brands,
  manufacturers,
  skuTemplates,
  taxRates,
  groups,
  initialGroupId,
  askForGroup,
  canUseCrm,
  canCreateCrmParty,
  copy = null,
}: InventoryProductCreateClientProps) {
  const t = useTranslations("warehouseInventory.create");
  const tc = useTranslations("warehouseInventory.common");
  const tf = useTranslations("warehouseInventory.productForm");
  const router = useRouter();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<FormIssue[]>([]);
  const [isPending, startTransition] = useTransition();
  const [productName, setProductName] = useState(copy?.name ?? "");
  const [productSku, setProductSku] = useState("");
  const [skuCheck, setSkuCheck] = useState<
    | { state: "idle" }
    | { state: "free"; sku: string }
    | { state: "taken"; sku: string; productId: string; productName: string }
  >({ state: "idle" });
  const [mode, setMode] = useState<"simple" | "variants">(
    copy && copy.attributes.length > 0 ? "variants" : "simple"
  );
  const [kind, setKind] = useState<ProductKind>(
    copy ? kindFromProductType(copy.productType) : "stocked"
  );
  const [tracking, setTracking] = useState<ProductTracking>(
    copy ? trackingFromProductType(copy.productType) : "none"
  );
  const [groupId, setGroupId] = useState<string | null>(initialGroupId);
  const [groupDialogOpen, setGroupDialogOpen] = useState(
    askForGroup && !initialGroupId && groups.length > 0
  );
  const [showSkuModal, setShowSkuModal] = useState(false);
  const [skuTarget, setSkuTarget] = useState<"simple" | "variants">("variants");
  const [skuRules, setSkuRules] = useState<SkuRule[]>([
    newSkuRule({ source: "product_name", mode: "first", length: "3", separator: "-" }),
    newSkuRule({ source: "attribute", mode: "first", length: "3", separator: "-" }),
    newSkuRule({ source: "sequence", mode: "full", length: "", separator: "" }),
  ]);
  const [attributes, setAttributes] = useState<AttributeDraft[]>(() =>
    copy && copy.attributes.length > 0
      ? copy.attributes.map((attribute) => newAttribute(attribute.name, attribute.values))
      : [newAttribute()]
  );
  const [variants, setVariants] = useState<VariantDraftRow[]>([]);
  const [unitOptions, setUnitOptions] = useState<UnitOption[]>(units);
  const [selectedUnitId, setSelectedUnitId] = useState(
    copy && units.some((unit) => unit.id === copy.unitId) ? copy.unitId : ""
  );
  const activeOrgId = useAppStoreV2((state) => state.activeOrgId);
  // Photos upload the moment they are picked, each with its own progress bar;
  // the product records them once it exists.
  const photoUploads = useInventoryImageUploads(activeOrgId);
  const productImages: ProductImageDraft[] = photoUploads.items;
  const [unitDraft, setUnitDraft] = useState({ code: "", name: "", kind: "count" });
  const [showQuickAddUnit, setShowQuickAddUnit] = useState(false);
  const [tagTokens, setTagTokens] = useState<string[]>(copy?.tags ?? []);
  const [skuTemplateOptions, setSkuTemplateOptions] = useState<SkuTemplateOption[]>(skuTemplates);
  const [selectedSkuTemplateId, setSelectedSkuTemplateId] = useState(
    skuTemplates.find((template) => template.is_default)?.id ?? ""
  );
  const [skuTemplateName, setSkuTemplateName] = useState("");
  const [skuCollisionMessage, setSkuCollisionMessage] = useState<string | null>(null);
  const [customFieldOptions, setCustomFieldOptions] = useState<CustomFieldOption[]>(customFields);
  const [unitConversions, setUnitConversions] = useState<
    Array<{
      id: string;
      from_unit_id: string;
      to_unit_id: string;
      factor: string;
      rounding_mode: "half_up" | "up" | "down";
    }>
  >([]);
  const [productCustomTokens, setProductCustomTokens] = useState<Record<string, string[]>>({});
  const [selectedProductCustomFieldIds, setSelectedProductCustomFieldIds] = useState<string[]>([]);
  const [selectedVariantCustomFieldIds, setSelectedVariantCustomFieldIds] = useState<string[]>([]);
  const defaultTaxRate = useMemo(() => taxRates.find((tax) => tax.is_default) ?? null, [taxRates]);
  const [taxRateId, setTaxRateId] = useState(
    (copy?.taxRatePercent != null
      ? taxRates.find((tax) => Number(tax.rate_percent) === Number(copy.taxRatePercent))?.id
      : undefined) ??
      defaultTaxRate?.id ??
      ""
  );
  const moneyText = (value: number | null | undefined) =>
    value == null ? "" : String(value).replace(".", ",");
  const [purchasePrice, setPurchasePrice] = useState(moneyText(copy?.purchasePrice));
  const [salesPrice, setSalesPrice] = useState(moneyText(copy?.salesPrice));
  const [barcode, setBarcode] = useState("");
  const [otherCodes, setOtherCodes] = useState<string[]>([]);
  const [openingQuantity, setOpeningQuantity] = useState("");
  const [openingLocationId, setOpeningLocationId] = useState("");
  const [suppliers, setSuppliers] = useState<SupplierDraft[]>([]);
  const [partyDraft, setPartyDraft] = useState<{ name: string; taxId: string } | null>(null);
  const [addAnother, setAddAnother] = useState(false);
  const [openFolds, setOpenFolds] = useState<Set<SectionId>>(new Set());
  // The short path: rarely needed sections wait under "Więcej szczegółów".
  // A copy opens them (it brings their data along); otherwise the last choice.
  const [showMore, setShowMoreState] = useState(Boolean(copy));
  useEffect(() => {
    if (copy) return;
    try {
      if (window.localStorage.getItem(MORE_STORAGE_KEY) === "1") setShowMoreState(true);
    } catch {
      // storage unavailable: start folded
    }
  }, [copy]);
  const setShowMore = useCallback((open: boolean) => {
    setShowMoreState(open);
    try {
      window.localStorage.setItem(MORE_STORAGE_KEY, open ? "1" : "0");
    } catch {
      // storage unavailable: the choice lasts for this form only
    }
  }, []);

  const allProductCustomFields = useMemo(
    () => customFieldOptions.filter((field) => field.entity_type === "product"),
    [customFieldOptions]
  );
  const allVariantCustomFields = useMemo(
    () => customFieldOptions.filter((field) => field.entity_type === "variant"),
    [customFieldOptions]
  );
  const productCustomFields = useMemo(
    () =>
      allProductCustomFields.filter((field) => selectedProductCustomFieldIds.includes(field.id)),
    [allProductCustomFields, selectedProductCustomFieldIds]
  );
  const variantCustomFields = useMemo(
    () =>
      allVariantCustomFields.filter((field) => selectedVariantCustomFieldIds.includes(field.id)),
    [allVariantCustomFields, selectedVariantCustomFieldIds]
  );
  const selectedSkuTemplate = useMemo(
    () => skuTemplateOptions.find((template) => template.id === selectedSkuTemplateId) ?? null,
    [selectedSkuTemplateId, skuTemplateOptions]
  );

  useEffect(() => {
    setUnitOptions(units);
  }, [units]);

  useEffect(() => {
    setCustomFieldOptions(customFields);
  }, [customFields]);

  const activeAttributes = useMemo(
    () =>
      attributes
        .map((attribute) => ({
          ...attribute,
          name: attribute.name.trim(),
          values: attribute.values.map((value) => value.trim()).filter(Boolean),
        }))
        .filter((attribute) => attribute.name && attribute.values.length > 0),
    [attributes]
  );

  const duplicateAttributeNames = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Map<string, string>();

    for (const attribute of activeAttributes) {
      const key = attribute.name.toLowerCase();
      if (seen.has(key)) {
        duplicates.set(key, attribute.name);
      } else {
        seen.add(key);
      }
    }

    return Array.from(duplicates.values());
  }, [activeAttributes]);

  const skuSourceOptions = useMemo(() => {
    const options: SkuSourceOption[] = [{ value: "product_name", label: t("itemGroupName") }];
    if (skuTarget === "variants") {
      options.push(
        ...activeAttributes.map((attribute) => ({
          value: `attribute:${attribute.name}`,
          label: attribute.name,
        }))
      );
    }
    options.push({ value: "custom", label: t("customText") });
    return options;
  }, [activeAttributes, skuTarget, t]);

  const openSkuGenerator = useCallback(
    (target: "simple" | "variants" = "variants") => {
      setSkuTarget(target);
      setSkuCollisionMessage(null);
      setSkuRules((rules) => {
        if (target === "simple") {
          const simpleRules = rules.filter((rule) => rule.source !== "attribute");
          return simpleRules.length > 0
            ? simpleRules
            : [
                newSkuRule({ source: "product_name", mode: "first", length: "3", separator: "-" }),
                newSkuRule({ source: "sequence", mode: "full", length: "", separator: "" }),
              ];
        }

        const hasUnresolvedAttribute = rules.some(
          (rule) =>
            rule.source === "attribute" &&
            !activeAttributes.some((attribute) => attribute.name === rule.attributeName)
        );

        if (!hasUnresolvedAttribute) return rules;

        return [
          newSkuRule({ source: "product_name", mode: "first", length: "3", separator: "-" }),
          ...activeAttributes.map((attribute) =>
            newSkuRule({
              source: "attribute",
              attributeName: attribute.name,
              mode: "first",
              length: "3",
              separator: "-",
            })
          ),
        ];
      });
      setShowSkuModal(true);
    },
    [activeAttributes]
  );

  const buildSkuFromOptions = useCallback(
    (options: Record<string, string>, index: number) => {
      const parts = skuRules
        .map((rule) => {
          const rawValue =
            rule.source === "product_name"
              ? productName
              : rule.source === "attribute"
                ? (options[rule.attributeName || activeAttributes[0]?.name] ?? "")
                : rule.source === "sequence"
                  ? String(index + 1)
                  : rule.customText;
          const value = transformSkuPart(rawValue, rule);
          return value ? { value, separator: rule.separator } : null;
        })
        .filter((part): part is { value: string; separator: string } => part !== null);

      return parts
        .map((part, index) => `${part.value}${index < parts.length - 1 ? part.separator : ""}`)
        .join("");
    },
    [activeAttributes, productName, skuRules]
  );

  const buildSkuForRow = useCallback(
    (row: VariantDraftRow, index: number) => buildSkuFromOptions(row.options, index),
    [buildSkuFromOptions]
  );

  const skuPreview = useMemo(
    () =>
      skuTarget === "simple"
        ? buildSkuFromOptions({}, 0)
        : variants[0]
          ? buildSkuForRow(variants[0], 0)
          : makeSku([productName, "1"]),
    [buildSkuForRow, buildSkuFromOptions, productName, skuTarget, variants]
  );

  useEffect(() => {
    if (mode === "variants") setProductSku("");
  }, [mode]);

  useEffect(() => {
    if (!selectedSkuTemplateId) return;
    const template = skuTemplateOptions.find((item) => item.id === selectedSkuTemplateId);
    if (!template || !Array.isArray(template.rules)) return;
    const nextRules = template.rules.filter(isSkuRule);
    if (nextRules.length > 0) setSkuRules(nextRules);
  }, [selectedSkuTemplateId, skuTemplateOptions]);

  const updateVariant = useCallback((id: string, patch: Partial<VariantDraftRow>) => {
    setVariants((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }, []);

  useEffect(() => {
    if (mode !== "variants") return;
    if (activeAttributes.length === 0) {
      setVariants([]);
      return;
    }
    if (duplicateAttributeNames.length > 0) {
      setVariants([]);
      return;
    }

    const productNameForRows = productName.trim();
    const attributeCombos = product(activeAttributes.map((attribute) => attribute.values));
    setVariants((currentRows) => {
      const currentByOptions = new Map(
        currentRows.map((row) => [variantOptionsKey(row.options), row])
      );
      return attributeCombos.map((combo) => {
        const options = Object.fromEntries(
          activeAttributes.map((attribute, index) => [attribute.name, combo[index]])
        );
        const key = variantOptionsKey(options);
        const existing = currentByOptions.get(key);
        const generatedName = [productNameForRows, ...combo].filter(Boolean).join(" - ");
        const generatedSku = makeSku([productNameForRows, ...combo]);
        return {
          id: existing?.id ?? crypto.randomUUID(),
          name: existing?.name || generatedName,
          sku: existing?.sku || generatedSku,
          options,
          barcode: existing?.barcode ?? "",
          upc: existing?.upc ?? "",
          ean: existing?.ean ?? "",
          isbn: existing?.isbn ?? "",
          mpn: existing?.mpn ?? "",
          purchase_price: existing?.purchase_price ?? "",
          sales_price: existing?.sales_price ?? "",
          reorder_point: existing?.reorder_point ?? "",
          default_supplier_id: existing?.default_supplier_id ?? "",
          opening_quantity: existing?.opening_quantity ?? "",
          opening_unit_cost: existing?.opening_unit_cost ?? "",
          customFields: existing?.customFields ?? {},
          imagePreviews: existing?.imagePreviews ?? [],
        };
      });
    });
  }, [activeAttributes, duplicateAttributeNames, mode, productName]);

  const fillDown = useCallback(
    (key: keyof Pick<VariantDraftRow, "purchase_price" | "sales_price" | "reorder_point">) => {
      setVariants((rows) => {
        const first = rows.find((row) => row[key].trim())?.[key] ?? "";
        return rows.map((row) => ({ ...row, [key]: row[key].trim() ? row[key] : first }));
      });
    },
    []
  );

  const applySkuGenerator = useCallback(() => {
    if (skuTarget === "simple") {
      setProductSku(buildSkuFromOptions({}, 0));
      setShowSkuModal(false);
      return;
    }

    setVariants((rows) =>
      rows.map((row, index) => ({
        ...row,
        sku: buildSkuForRow(row, index),
      }))
    );
    setShowSkuModal(false);
  }, [buildSkuForRow, buildSkuFromOptions, skuTarget]);

  const checkSkuCollisions = useCallback(async () => {
    setSkuCollisionMessage(null);
    const skus =
      skuTarget === "simple"
        ? [buildSkuFromOptions({}, 0)].filter(Boolean)
        : variants.map((row, index) => buildSkuForRow(row, index)).filter(Boolean);
    if (skus.length === 0) return;
    const result = await checkInventorySkuCollisionsAction({ skus });
    if (!result.success || !("data" in result)) {
      setSkuCollisionMessage("error" in result ? result.error : t("skuCollisionFailed"));
      return;
    }
    setSkuCollisionMessage(
      result.data.length
        ? `Existing SKUs: ${result.data.map((collision) => collision.sku).join(", ")}`
        : t("noSkuCollisions")
    );
  }, [buildSkuForRow, buildSkuFromOptions, skuTarget, variants]);

  const saveSkuTemplate = async () => {
    const name = skuTemplateName.trim();
    if (!name) {
      setSkuCollisionMessage(t("templateNameRequired"));
      return;
    }
    const result = await createInventorySkuTemplateAction({
      name,
      rules: skuRules,
      is_default: skuTemplateOptions.length === 0,
    });
    if (!result.success || !("data" in result)) {
      setSkuCollisionMessage("error" in result ? result.error : t("templateSaveFailed"));
      return;
    }
    setSkuTemplateOptions((templates) => [
      ...templates.filter((template) => template.id !== result.data.id),
      result.data,
    ]);
    setSelectedSkuTemplateId(result.data.id);
    setSkuTemplateName("");
    setSkuCollisionMessage(t("templateSaved"));
  };

  const updateSkuTemplate = async (makeDefault = false) => {
    if (!selectedSkuTemplate) {
      setSkuCollisionMessage(t("templateSelectUpdate"));
      return;
    }
    const name = skuTemplateName.trim() || selectedSkuTemplate.name;
    const result = await updateInventorySkuTemplateAction({
      id: selectedSkuTemplate.id,
      name,
      description: selectedSkuTemplate.description,
      rules: skuRules,
      is_default: makeDefault || selectedSkuTemplate.is_default,
    });
    if (!result.success || !("data" in result)) {
      setSkuCollisionMessage("error" in result ? result.error : t("templateUpdateFailed"));
      return;
    }
    setSkuTemplateOptions((templates) =>
      templates.map((template) =>
        template.id === selectedSkuTemplate.id
          ? {
              ...template,
              name,
              rules: skuRules,
              is_default: makeDefault || selectedSkuTemplate.is_default,
            }
          : makeDefault
            ? { ...template, is_default: false }
            : template
      )
    );
    setSkuTemplateName("");
    setSkuCollisionMessage(makeDefault ? t("templateUpdatedDefault") : t("templateUpdated"));
  };

  const archiveSkuTemplate = async () => {
    if (!selectedSkuTemplate) {
      setSkuCollisionMessage(t("templateSelectArchive"));
      return;
    }
    const result = await archiveInventorySkuTemplateAction({ id: selectedSkuTemplate.id });
    if (!result.success) {
      setSkuCollisionMessage("error" in result ? result.error : t("templateArchiveFailed"));
      return;
    }
    setSkuTemplateOptions((templates) =>
      templates.filter((template) => template.id !== selectedSkuTemplate.id)
    );
    setSelectedSkuTemplateId("");
    setSkuTemplateName("");
    setSkuCollisionMessage(t("templateArchived"));
  };

  const addProductImages = (files: FileList | File[] | null) => {
    if (!files) return [];
    const { added, skipped } = photoUploads.add(files, {
      limit: 15 - photoUploads.items.length,
    });
    if (skipped > 0) setMessage(t("imageSkipped"));
    return added;
  };

  const onProductImages = (files: FileList | null) => {
    addProductImages(files);
  };

  const handleProductImageDrop = async (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    addProductImages(await imageFilesFromDataTransfer(event.dataTransfer));
  };

  const removeProductImage = (preview: string) => {
    const image = photoUploads.items.find((item) => item.preview === preview);
    if (image) photoUploads.remove(image.id);
    setVariants((rows) =>
      rows.map((row) => ({
        ...row,
        imagePreviews: row.imagePreviews.filter((imagePreview) => imagePreview !== preview),
      }))
    );
  };

  const makePrimaryProductImage = (preview: string) => {
    const image = photoUploads.items.find((item) => item.preview === preview);
    if (image) photoUploads.makeFirst(image.id);
  };

  const uploadImages = async (productId: string, variantIds: string[]) => {
    const uploadedByPreview = new Map<string, UploadedImageRecord>();

    // The photos are already in storage (or still on their way): each one is
    // recorded on the new product, the first one as primary.
    const settled = await photoUploads.settled();
    const sent = settled.filter((image) => image.status === "done" && image.payload);
    const uploads = await mapWithConcurrency(sent, 3, async (image, index) => ({
      image,
      result: await registerInventoryItemImageAction({
        product_id: productId,
        storage_path: image.payload!.storagePath,
        file_name: image.payload!.fileName,
        is_primary: index === 0,
      }),
    }));
    for (const { image, result } of uploads) {
      if (result.success && "data" in result) {
        uploadedByPreview.set(image.preview, result.data as UploadedImageRecord);
      }
    }
    if (settled.some((image) => image.status === "failed")) {
      throw new Error(t("imageUploadFailed"));
    }
    const failedUpload = uploads.find(({ result }) => !result.success);
    if (failedUpload)
      throw new Error(
        "error" in failedUpload.result ? failedUpload.result.error : t("imageUploadFailed")
      );

    const assignments = variants.flatMap((variant, index) => {
      const variantId = variantIds[index];
      if (!variantId) return [];
      return variant.imagePreviews.flatMap((preview, imageIndex) => {
        const image = uploadedByPreview.get(preview);
        return image
          ? [
              {
                product_id: productId,
                variant_id: variantId,
                image_id: image.id,
                sort_order: imageIndex,
                is_primary: imageIndex === 0,
              },
            ]
          : [];
      });
    });
    const assigned = await mapWithConcurrency(assignments, 4, (assignment) =>
      assignInventoryVariantGalleryImageAction(assignment)
    );
    const failedAssignment = assigned.find((result) => !result.success);
    if (failedAssignment)
      throw new Error(
        "error" in failedAssignment ? failedAssignment.error : t("variantImageAssignFailed")
      );
  };

  // ---- Group: defaults (type, unit), its fields and whether a supplier is required ----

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
  const requiredGroupFieldIds = useMemo(
    () =>
      new Set((group?.fields ?? []).filter((field) => field.is_required).map((f) => f.field_id)),
    [group]
  );
  const groupFieldIds = useMemo(
    () => new Set((group?.fields ?? []).map((field) => field.field_id)),
    [group]
  );
  const supplierRequired = Boolean(group?.settings.require_supplier);
  const isService = kind === "service";

  const openFold = useCallback((section: SectionId) => {
    setOpenFolds((current) => new Set(current).add(section));
  }, []);

  const applyGroup = (nextGroupId: string | null) => {
    setGroupId(nextGroupId);
    setGroupDialogOpen(false);
    const effective = resolveProductGroup(groups, nextGroupId);
    if (!effective) return;
    const type = effective.settings.default_product_type;
    if (type) {
      setKind(type);
      if (type !== "stocked") setTracking("none");
    }
    const unitId = effective.settings.default_unit_id;
    if (unitId && unitOptions.some((unit) => unit.id === unitId)) setSelectedUnitId(unitId);
    const productFieldIds = new Set(
      customFieldOptions.filter((field) => field.entity_type === "product").map((f) => f.id)
    );
    const fieldIds = [...effective.fields]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((field) => field.field_id)
      .filter((id) => productFieldIds.has(id));
    setSelectedProductCustomFieldIds((current) => [
      ...fieldIds,
      ...current.filter((id) => !fieldIds.includes(id)),
    ]);
    if (effective.settings.require_supplier) openFold("suppliers");
  };

  // A group given in the address (e.g. after "save and add another") is applied once.
  const appliedInitialGroup = useRef(false);
  useEffect(() => {
    if (appliedInitialGroup.current || !initialGroupId) return;
    appliedInitialGroup.current = true;
    applyGroup(initialGroupId);
    if (copy) {
      // A copy keeps its own type and unit over the group's defaults.
      setKind(kindFromProductType(copy.productType));
      setTracking(trackingFromProductType(copy.productType));
      if (units.some((unit) => unit.id === copy.unitId)) setSelectedUnitId(copy.unitId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialGroupId]);

  // ---- Suppliers: CRM counterparties only, exactly one primary ----

  const addSupplier = (party: {
    id: string;
    counterparty_number: number;
    display_name: string;
  }) => {
    setSuppliers((current) => {
      if (current.some((item) => item.partyId === party.id)) return current;
      return [
        ...current,
        {
          partyId: party.id,
          counterpartyNumber: party.counterparty_number,
          displayName: party.display_name,
          supplierSku: "",
          purchasePrice: "",
          currencyCode: "PLN",
          leadTimeDays: "",
          minimumOrderQuantity: "",
          isPrimary: current.length === 0,
        },
      ];
    });
    setIssues((current) => current.filter((issue) => issue.field !== "suppliers"));
  };

  const updateSupplier = (partyId: string, patch: Partial<SupplierDraft>) => {
    setSuppliers((current) =>
      current.map((item) =>
        item.partyId === partyId
          ? { ...item, ...patch }
          : patch.isPrimary
            ? { ...item, isPrimary: false }
            : item
      )
    );
  };

  const removeSupplier = (partyId: string) => {
    setSuppliers((current) => {
      const next = current.filter((item) => item.partyId !== partyId);
      if (next.length > 0 && !next.some((item) => item.isPrimary)) next[0].isPrimary = true;
      return next;
    });
  };

  const createSupplierParty = () => {
    const name = partyDraft?.name.trim() ?? "";
    if (!name) {
      setMessage(tf("suppliers.nameRequired"));
      return;
    }
    startTransition(async () => {
      const result = await createCrmPartyAction({
        party_kind: "organization",
        display_name: name,
        tax_id: partyDraft?.taxId.trim() || undefined,
        status: "active",
        roles: ["supplier"],
      });
      if (!result.success || !("data" in result)) {
        toast.error("error" in result ? result.error : tf("suppliers.createFailed"));
        return;
      }
      addSupplier(result.data);
      setPartyDraft(null);
      toast.success(
        tf("suppliers.created", {
          number: result.data.counterparty_number,
          name: result.data.display_name,
        })
      );
    });
  };

  // ---- Prices ----

  const taxRate = taxRates.find((tax) => tax.id === taxRateId) ?? null;
  const prices = priceSummary(
    parseMoney(purchasePrice),
    parseMoney(salesPrice),
    taxRate?.rate_percent ?? null
  );

  // ---- SKU: checked against other products when the field is left ----

  const checkSku = async (value: string) => {
    const sku = value.trim();
    if (!sku) {
      setSkuCheck({ state: "idle" });
      return;
    }
    const result = await checkInventorySkuCollisionsAction({ skus: [sku] });
    if (!result.success || !("data" in result)) return;
    const hit = result.data[0];
    setSkuCheck(
      hit
        ? { state: "taken", sku: hit.sku, productId: hit.product_id, productName: hit.product_name }
        : { state: "free", sku }
    );
  };

  // ---- Validation and saving ----

  const isFieldRequired = (field: CustomFieldOption) =>
    field.is_required || requiredGroupFieldIds.has(field.id);

  const validate = (formData: FormData, rows: VariantDraftRow[]): FormIssue[] => {
    const found: FormIssue[] = [];
    if (!productName.trim()) {
      found.push({ section: "basics", field: "name", message: tf("errors.name") });
    }
    if (mode === "simple" && !productSku.trim()) {
      found.push({ section: "basics", field: "sku", message: tf("errors.sku") });
    } else if (
      mode === "simple" &&
      skuCheck.state === "taken" &&
      skuCheck.sku === productSku.trim()
    ) {
      found.push({
        section: "basics",
        field: "sku",
        message: tf("errors.skuTaken", { name: skuCheck.productName }),
      });
    }
    if (!selectedUnitId) {
      found.push({ section: "basics", field: "unit", message: tf("errors.unit") });
    }
    if (mode === "variants") {
      if (duplicateAttributeNames.length > 0) {
        found.push({
          section: "variants",
          message: t("attributeNamesUnique", { names: duplicateAttributeNames.join(", ") }),
        });
      }
      if (rows.length === 0) {
        found.push({ section: "variants", message: t("variantAttributeRequired") });
      }
      const seen = new Map<string, VariantDraftRow>();
      for (const row of rows) {
        const key = row.sku.trim().toLowerCase();
        if (!key) {
          found.push({
            section: "variants",
            field: `variant-${row.id}`,
            message: tf("errors.variantSku", { name: row.name || "?" }),
          });
          continue;
        }
        const twin = seen.get(key);
        if (twin) {
          found.push({
            section: "variants",
            field: `variant-${row.id}`,
            message: tf("errors.variantSkuTwin", { name: row.name, other: twin.name }),
          });
        } else seen.set(key, row);
        if (!row.name.trim()) {
          found.push({ section: "variants", message: t("variantNameRequired") });
        }
      }
    }
    const opening =
      mode === "variants"
        ? rows.some((row) => (parseMoney(row.opening_quantity) ?? 0) > 0)
        : (parseMoney(openingQuantity) ?? 0) > 0;
    if (!isService && opening && !openingLocationId) {
      found.push({ section: "stock", field: "location", message: tf("errors.location") });
    }
    for (const conversion of unitConversions) {
      const factor = Number(conversion.factor);
      const touched = conversion.from_unit_id || conversion.to_unit_id || conversion.factor.trim();
      if (
        touched &&
        (!conversion.from_unit_id ||
          !conversion.to_unit_id ||
          conversion.from_unit_id === conversion.to_unit_id ||
          !Number.isFinite(factor) ||
          factor <= 0)
      ) {
        found.push({ section: "units", message: t("unitConversionInvalid") });
        break;
      }
    }
    for (const field of productCustomFields) {
      if (!isFieldRequired(field)) continue;
      const value =
        field.field_type === "multi_select"
          ? productCustomTokens[field.id]?.length
          : field.field_type === "boolean"
            ? formData.get(`custom_field_${field.id}`) === "on"
            : String(formData.get(`custom_field_${field.id}`) ?? "").trim();
      if (!value) {
        found.push({
          section: "fields",
          field: `custom-${field.id}`,
          message: tf("errors.customField", { name: field.name }),
        });
      }
    }
    if (mode === "variants") {
      for (const field of variantCustomFields) {
        if (!field.is_required) continue;
        const missing = rows.some((row) => {
          const raw = row.customFields[field.id] ?? "";
          return field.field_type === "multi_select"
            ? safeParseTokens(raw).length === 0
            : !raw.trim();
        });
        if (missing) {
          found.push({
            section: "variants",
            message: tf("errors.variantCustomField", { name: field.name }),
          });
        }
      }
    }
    if (supplierRequired && suppliers.length === 0) {
      found.push({
        section: "suppliers",
        field: "suppliers",
        message: tf("errors.supplier", { group: groupLabel ?? "" }),
      });
    }
    return found;
  };

  const focusIssue = (issue: FormIssue) => {
    if (FOLD_SECTIONS.includes(issue.section)) openFold(issue.section);
    if (MORE_SECTIONS.includes(issue.section)) setShowMore(true);
    window.requestAnimationFrame(() => {
      const target =
        (issue.field && document.getElementById(`field-${issue.field}`)) ||
        document.getElementById(`section-${issue.section}`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (target instanceof HTMLElement && "focus" in target) target.focus({ preventScroll: true });
    });
  };

  const fieldError = (field: string) => issues.find((issue) => issue.field === field)?.message;

  const clearFieldError = (field: string) => {
    if (issues.some((issue) => issue.field === field)) {
      setIssues((current) => current.filter((issue) => issue.field !== field));
    }
  };

  // ---- Unsaved changes ----

  const [touched, setTouched] = useState(false);
  const stateSignature = JSON.stringify([
    productName,
    productSku,
    mode,
    kind,
    tracking,
    groupId,
    attributes,
    variants.length,
    selectedUnitId,
    tagTokens,
    unitConversions,
    productCustomTokens,
    taxRateId,
    purchasePrice,
    salesPrice,
    barcode,
    otherCodes,
    openingQuantity,
    openingLocationId,
    suppliers,
    productImages.length,
  ]);
  const baseline = useRef<string | null>(null);
  if (baseline.current === null) baseline.current = stateSignature;
  const leaveGuard = useLeaveGuard(touched || stateSignature !== baseline.current);

  const createProduct = (formData: FormData) => {
    setMessage(null);
    const itemName = productName.trim();
    const baseSku = productSku.trim();
    const simpleVariant: VariantDraftRow = {
      id: crypto.randomUUID(),
      name: itemName || tc("default"),
      sku: baseSku,
      options: {},
      barcode: barcode.trim(),
      upc: String(formData.get("upc") ?? ""),
      ean: barcode.trim(),
      isbn: String(formData.get("isbn") ?? ""),
      mpn: String(formData.get("mpn") ?? ""),
      purchase_price: purchasePrice,
      sales_price: salesPrice,
      reorder_point: String(formData.get("reorder_point") ?? ""),
      default_supplier_id: "",
      opening_quantity: openingQuantity,
      opening_unit_cost: String(formData.get("opening_unit_cost") ?? ""),
      customFields: {},
      imagePreviews: [],
    };
    const rows = mode === "variants" ? variants : [simpleVariant];
    const found = validate(formData, rows);
    setIssues(found);
    if (found.length > 0) {
      focusIssue(found[0]);
      return;
    }

    startTransition(async () => {
      const skus = rows.map((row) => row.sku.trim()).filter(Boolean);
      const collisions = await checkInventorySkuCollisionsAction({ skus });
      if (collisions.success && "data" in collisions && collisions.data.length > 0) {
        const taken = collisions.data;
        const next: FormIssue[] = taken.map((hit) => {
          const row = rows.find((item) => item.sku.trim().toLowerCase() === hit.sku.toLowerCase());
          return mode === "variants" && row
            ? {
                section: "variants" as const,
                field: `variant-${row.id}`,
                message: tf("errors.variantSkuTaken", {
                  name: row.name,
                  product: hit.product_name,
                }),
              }
            : {
                section: "basics" as const,
                field: "sku",
                message: tf("errors.skuTaken", { name: hit.product_name }),
              };
        });
        if (mode === "simple") {
          setSkuCheck({
            state: "taken",
            sku: taken[0].sku,
            productId: taken[0].product_id,
            productName: taken[0].product_name,
          });
        }
        setIssues(next);
        focusIssue(next[0]);
        return;
      }

      const productCustomFieldValues: CustomFieldPayload[] = [];
      for (const field of productCustomFields) {
        const rawValue =
          field.field_type === "multi_select"
            ? JSON.stringify(productCustomTokens[field.id] ?? [])
            : field.field_type === "boolean"
              ? formData.get(`custom_field_${field.id}`) === "on"
              : String(formData.get(`custom_field_${field.id}`) ?? "");
        const value = customFieldValue(field, rawValue);
        if (value) productCustomFieldValues.push({ ...value, entity_type: "product" });
      }
      const variantCustomFieldValues: CustomFieldPayload[] = [];
      if (mode === "variants") {
        for (const row of rows) {
          for (const field of variantCustomFields) {
            const value = customFieldValue(field, row.customFields[field.id] ?? "");
            if (value) {
              variantCustomFieldValues.push({
                ...value,
                entity_type: "variant",
                variant_sku: row.sku,
              });
            }
          }
        }
      }
      const withOpening = !isService && Boolean(openingLocationId);

      const result = await createEnhancedInventoryProductAction({
        name: itemName,
        sku: mode === "variants" ? null : baseSku,
        product_type: productTypeFor(kind, tracking),
        base_unit_id: selectedUnitId,
        description: textOrNull(formData.get("description")),
        returnable: formData.get("returnable") === "on",
        brand_name: textOrNull(formData.get("brand_name")),
        manufacturer_name: textOrNull(formData.get("manufacturer_name")),
        length_value: moneyOrNull(String(formData.get("length_value") ?? "")),
        width_value: moneyOrNull(String(formData.get("width_value") ?? "")),
        height_value: moneyOrNull(String(formData.get("height_value") ?? "")),
        dimension_unit: textOrNull(formData.get("dimension_unit")),
        weight_value: moneyOrNull(String(formData.get("weight_value") ?? "")),
        weight_unit: textOrNull(formData.get("weight_unit")),
        sales_account_code: textOrNull(formData.get("sales_account_code")),
        purchase_account_code: textOrNull(formData.get("purchase_account_code")),
        tax_code: taxRate?.code ?? null,
        tax_rate_percent: taxRate?.rate_percent ?? null,
        track_inventory: !isService,
        opening_location_id: withOpening ? openingLocationId : null,
        tags: tagTokens,
        group_id: groupId,
        suppliers: suppliers.map((supplier) => ({
          party_id: supplier.partyId,
          is_primary: supplier.isPrimary,
          supplier_sku: supplier.supplierSku.trim() || null,
          purchase_price: parseMoney(supplier.purchasePrice),
          currency_code: supplier.currencyCode.trim().toUpperCase() || null,
          lead_time_days: parseMoney(supplier.leadTimeDays),
          minimum_order_quantity: parseMoney(supplier.minimumOrderQuantity),
        })),
        other_codes: mode === "simple" ? otherCodes : [],
        unit_conversions: unitConversions
          .map((conversion) => ({
            from_unit_id: conversion.from_unit_id,
            to_unit_id: conversion.to_unit_id,
            factor: Number(conversion.factor),
            rounding_mode: conversion.rounding_mode,
          }))
          .filter(
            (conversion) =>
              conversion.from_unit_id &&
              conversion.to_unit_id &&
              conversion.from_unit_id !== conversion.to_unit_id &&
              Number.isFinite(conversion.factor) &&
              conversion.factor > 0
          ),
        custom_fields: [...productCustomFieldValues, ...variantCustomFieldValues],
        attributes:
          mode === "variants" ? activeAttributes.map(({ name, values }) => ({ name, values })) : [],
        variants: rows.map((row) => ({
          sku: row.sku,
          name: row.name,
          options: row.options,
          barcode: row.barcode || null,
          upc: row.upc || null,
          ean: row.ean || null,
          isbn: row.isbn || null,
          mpn: row.mpn || null,
          purchase_price: moneyOrNull(row.purchase_price),
          sales_price: moneyOrNull(row.sales_price),
          price_currency: "PLN",
          reorder_point: moneyOrNull(row.reorder_point),
          default_supplier_id: null,
          opening_quantity: withOpening ? moneyOrNull(row.opening_quantity) : null,
          opening_unit_cost: withOpening ? moneyOrNull(row.opening_unit_cost) : null,
        })),
      });

      if (!result.success || !("data" in result)) {
        setMessage("error" in result ? result.error : t("createFailed"));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const created = result.data as {
        product_id: string;
        variant_ids: string[];
        warnings?: string[];
      };

      try {
        await uploadImages(created.product_id, created.variant_ids);
      } catch (error) {
        toast.warning(error instanceof Error ? error.message : t("imageSaveFailed"));
      }
      for (const warning of created.warnings ?? []) toast.warning(warning);
      toast.success(tf("saved", { name: itemName }));
      void invalidateInventoryProducts(queryClient);

      leaveGuard.allowLeave();
      if (addAnother) {
        router.replace({
          pathname: "/dashboard/warehouse/items/new",
          query: groupId
            ? { next: String(Date.now()), group: groupId }
            : { next: String(Date.now()) },
        });
      } else {
        router.push({
          pathname: "/dashboard/warehouse/items/[productId]",
          params: { productId: created.product_id },
        });
      }
    });
  };

  const createUnit = () => {
    startTransition(async () => {
      const result = await createInventoryUnitAction({
        code: unitDraft.code,
        name: unitDraft.name,
        unit_kind: unitDraft.kind,
      });
      if (!result.success || !("data" in result)) {
        toast.error("error" in result ? result.error : tc("unexpectedError"));
        return;
      }
      setUnitOptions((current) =>
        [...current.filter((unit) => unit.id !== result.data.id), result.data].sort((a, b) =>
          a.code.localeCompare(b.code)
        )
      );
      setSelectedUnitId(result.data.id);
      setUnitDraft({ code: "", name: "", kind: "count" });
      setShowQuickAddUnit(false);
      toast.success(t("unitCreated"));
    });
  };

  // ---- What the side list shows ----

  const sectionIssues = (section: SectionId) => issues.filter((issue) => issue.section === section);
  const statusOf = (section: SectionId, filled: boolean): SectionStatus =>
    sectionIssues(section).length > 0 ? "error" : filled ? "done" : "empty";
  const requiredDone = [
    Boolean(productName.trim()),
    mode === "variants" ? variants.length > 0 : Boolean(productSku.trim()),
    Boolean(selectedUnitId),
  ].filter(Boolean).length;
  const navSections: Array<{
    id: SectionId;
    label: string;
    status: SectionStatus;
    optional?: boolean;
  }> = [
    { id: "basics", label: tf("sections.basics"), status: statusOf("basics", requiredDone === 3) },
    {
      id: "prices",
      label: tf("sections.prices"),
      status: statusOf("prices", Boolean(salesPrice || purchasePrice || mode === "variants")),
    },
    ...(mode === "simple"
      ? [
          {
            id: "codes" as const,
            label: tf("sections.codes"),
            status: statusOf("codes", Boolean(barcode || otherCodes.length)),
          },
        ]
      : []),
    {
      id: "variants",
      label: tf("sections.variants"),
      status: statusOf("variants", mode === "variants" && variants.length > 0),
      optional: true,
    },
    {
      id: "photos",
      label: tf("sections.photos"),
      status: statusOf("photos", productImages.length > 0),
    },
    ...(productCustomFields.length > 0
      ? [
          {
            id: "fields" as const,
            label: groupRow ? tf("sections.groupFields") : tf("sections.fields"),
            status: statusOf("fields", false),
          },
        ]
      : []),
    ...(!isService
      ? [
          {
            id: "stock" as const,
            label: tf("sections.stock"),
            status: statusOf("stock", Boolean(openingQuantity || openingLocationId)),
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
      status: statusOf("dimensions", false),
      optional: true,
    },
    ...(canUseCrm
      ? [
          {
            id: "suppliers" as const,
            label: supplierRequired ? `${tf("sections.suppliers")} *` : tf("sections.suppliers"),
            status: statusOf("suppliers", suppliers.length > 0),
            optional: !supplierRequired,
          },
        ]
      : []),
    {
      id: "accounting",
      label: tf("sections.accounting"),
      status: statusOf("accounting", false),
      optional: true,
    },
    {
      id: "description",
      label: tf("sections.description"),
      status: statusOf("description", false),
      optional: true,
    },
  ];

  const goToSection = (section: SectionId) => focusIssue({ section, message: "" });
  const unitCode = unitOptions.find((unit) => unit.id === selectedUnitId)?.code ?? "";
  const kindLabel = (value: ProductKind) => tf(`kind.${value}`);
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

  const saveBox = (
    <div className="grid gap-2">
      {issues.length > 0 ? (
        <p className="text-xs font-medium text-destructive">
          {tf("issuesCount", { count: issues.length })}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {tf("requiredCount", { done: requiredDone, total: 3 })}
        </p>
      )}
      <Button type="submit" disabled={isPending} className="w-full">
        {isPending ? tf("saving") : tf("save")}
      </Button>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={addAnother}
          onChange={(event) => setAddAnother(event.target.checked)}
          className="size-3.5 accent-primary"
        />
        {tf("addAnother")}
      </label>
      <Button asChild type="button" variant="ghost" size="sm" className="w-full">
        <Link href="/dashboard/warehouse/items">{tc("cancel")}</Link>
      </Button>
      <p className="text-[11px] text-muted-foreground">
        <kbd className="rounded border px-1">Ctrl</kbd> +{" "}
        <kbd className="rounded border px-1">Enter</kbd> {tf("shortcut")}
      </p>
    </div>
  );

  const fieldsNeedAttention = productCustomFields.some((field) => isFieldRequired(field));
  const fieldsCard = (
    <FormCard
      id="fields"
      title={groupRow ? tf("sections.groupFields") : tf("sections.fields")}
      hint={groupLabel ?? undefined}
    >
      {productCustomFields.length > 0 ? (
        <div className="grid gap-4">
          {productCustomFields.map((field) => (
            <div
              key={field.id}
              id={`field-custom-${field.id}`}
              tabIndex={-1}
              className="grid gap-1"
            >
              <CustomFieldControl
                field={{ ...field, is_required: isFieldRequired(field) }}
                tokens={productCustomTokens[field.id] ?? []}
                onTokensChange={(tokens) =>
                  setProductCustomTokens((current) => ({ ...current, [field.id]: tokens }))
                }
              />
              {fieldError(`custom-${field.id}`) ? (
                <FieldError id={`field-custom-${field.id}-error`}>
                  {fieldError(`custom-${field.id}`)}
                </FieldError>
              ) : null}
              {groupFieldIds.has(field.id) ? null : (
                <button
                  type="button"
                  className="justify-self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  onClick={() =>
                    setSelectedProductCustomFieldIds((current) =>
                      current.filter((id) => id !== field.id)
                    )
                  }
                >
                  {tf("removeField", { name: field.name })}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noCustomFieldsSelected")}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <AddCustomFieldSelect
          label={t("addProductField")}
          fields={allProductCustomFields.filter(
            (field) => !selectedProductCustomFieldIds.includes(field.id)
          )}
          onAdd={(fieldId) => setSelectedProductCustomFieldIds((current) => [...current, fieldId])}
        />
        <QuickCreateCustomField
          entityType="product"
          existingFields={allProductCustomFields}
          onCreated={(field) => {
            setCustomFieldOptions((current) => [...current, field]);
            setSelectedProductCustomFieldIds((current) => [...current, field.id]);
          }}
        />
      </div>
    </FormCard>
  );
  const suppliersCard = canUseCrm ? (
    <FoldCard
      id="suppliers"
      title={supplierRequired ? `${tf("sections.suppliers")} *` : tf("sections.suppliers")}
      summary={
        suppliers.length > 0
          ? tf("suppliers.count", { count: suppliers.length })
          : supplierRequired
            ? tf("suppliers.requiredSummary")
            : tf("suppliers.summary")
      }
      tone={fieldError("suppliers") ? "error" : undefined}
      {...fold("suppliers")}
    >
      {supplierRequired ? (
        <p className="text-sm text-muted-foreground">
          {tf("suppliers.requiredHint", { group: groupLabel ?? "" })}
        </p>
      ) : null}
      {suppliers.length > 0 ? (
        <div className="-mx-5 overflow-x-auto border-y">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{tf("suppliers.party")}</th>
                <th className="px-2 py-2 text-left font-medium">{tf("suppliers.sku")}</th>
                <th className="px-2 py-2 text-right font-medium">{tf("suppliers.price")}</th>
                <th className="px-2 py-2 text-left font-medium">{tf("suppliers.currency")}</th>
                <th className="px-2 py-2 text-right font-medium">{tf("suppliers.days")}</th>
                <th className="px-2 py-2 text-right font-medium">{tf("suppliers.minimum")}</th>
                <th className="px-2 py-2 text-center font-medium">{tf("suppliers.primary")}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr key={supplier.partyId} className="border-t">
                  <td className="px-3 py-2">
                    <span className="text-muted-foreground tabular-nums">
                      {supplier.counterpartyNumber}
                    </span>{" "}
                    {supplier.displayName}
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      aria-label={tf("suppliers.skuFor", { name: supplier.displayName })}
                      value={supplier.supplierSku}
                      className="h-9 font-mono"
                      onChange={(event) =>
                        updateSupplier(supplier.partyId, {
                          supplierSku: event.target.value,
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      aria-label={tf("suppliers.priceFor", { name: supplier.displayName })}
                      value={supplier.purchasePrice}
                      inputMode="decimal"
                      className="h-9 w-24 text-right tabular-nums"
                      onChange={(event) =>
                        updateSupplier(supplier.partyId, {
                          purchasePrice: event.target.value,
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      aria-label={tf("suppliers.currencyFor", {
                        name: supplier.displayName,
                      })}
                      value={supplier.currencyCode}
                      maxLength={3}
                      className="h-9 w-16 uppercase"
                      onChange={(event) =>
                        updateSupplier(supplier.partyId, {
                          currencyCode: event.target.value.toUpperCase(),
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      aria-label={tf("suppliers.daysFor", { name: supplier.displayName })}
                      value={supplier.leadTimeDays}
                      inputMode="numeric"
                      className="h-9 w-16 text-right tabular-nums"
                      onChange={(event) =>
                        updateSupplier(supplier.partyId, {
                          leadTimeDays: event.target.value.replace(/[^\d]/g, ""),
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      aria-label={tf("suppliers.minimumFor", {
                        name: supplier.displayName,
                      })}
                      value={supplier.minimumOrderQuantity}
                      inputMode="decimal"
                      className="h-9 w-16 text-right tabular-nums"
                      onChange={(event) =>
                        updateSupplier(supplier.partyId, {
                          minimumOrderQuantity: event.target.value,
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input
                      type="radio"
                      name="primary-supplier"
                      checked={supplier.isPrimary}
                      aria-label={tf("suppliers.primaryFor", {
                        name: supplier.displayName,
                      })}
                      className="size-4 accent-primary"
                      onChange={() => updateSupplier(supplier.partyId, { isPrimary: true })}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={tf("suppliers.remove", { name: supplier.displayName })}
                      onClick={() => removeSupplier(supplier.partyId)}
                    >
                      <X className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div id="field-suppliers" tabIndex={-1} className="flex flex-wrap items-center gap-2">
        <ContractorLookupDialog
          role="supplier"
          triggerLabel={tf("suppliers.find")}
          excludeIds={suppliers.map((supplier) => supplier.partyId)}
          onSelect={(party: ContractorLookupSelection) => addSupplier(party)}
          disabled={isPending}
        />
        {canCreateCrmParty && !partyDraft ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setPartyDraft({ name: "", taxId: "" })}
          >
            <Plus className="mr-1.5 size-4" aria-hidden />
            {tf("suppliers.new")}
          </Button>
        ) : null}
      </div>
      {fieldError("suppliers") ? (
        <FieldError id="field-suppliers-error">{fieldError("suppliers")}</FieldError>
      ) : null}
      {partyDraft ? (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <p className="text-sm font-medium">{tf("suppliers.newTitle")}</p>
          <div className="grid gap-3 sm:grid-cols-[1.5fr_1fr]">
            <FormField id="field-party-name" label={tf("suppliers.newName")} required>
              <Input
                id="field-party-name"
                value={partyDraft.name}
                autoFocus
                maxLength={300}
                onChange={(event) =>
                  setPartyDraft((draft) => draft && { ...draft, name: event.target.value })
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    createSupplierParty();
                  }
                }}
              />
            </FormField>
            <FormField id="field-party-tax" label={tf("suppliers.newTaxId")}>
              <Input
                id="field-party-tax"
                value={partyDraft.taxId}
                inputMode="numeric"
                maxLength={20}
                onChange={(event) =>
                  setPartyDraft((draft) => draft && { ...draft, taxId: event.target.value })
                }
              />
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">{tf("suppliers.newHint")}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={isPending} onClick={createSupplierParty}>
              {tf("suppliers.newSave")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPartyDraft(null)}>
              {tc("cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </FoldCard>
  ) : null;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        createProduct(new FormData(event.currentTarget));
      }}
      onChange={() => setTouched(true)}
      onInput={() => setTouched(true)}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          formRef.current?.requestSubmit();
        }
      }}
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
        <span className="font-medium">{t("title")}</span>
      </nav>

      <div className="mx-auto grid w-full max-w-[1280px] flex-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_280px]">
        <aside className="hidden lg:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <SectionNav
              title={t("title")}
              optionalLabel={tf("optional")}
              sections={navSections}
              statusLabels={{
                done: tf("status.done"),
                error: tf("status.error"),
                empty: tf("status.empty"),
              }}
              onSelect={(id) => goToSection(id as SectionId)}
            />
            <div className="rounded-xl border bg-background p-3 shadow-sm">{saveBox}</div>
          </div>
        </aside>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          <header className="grid gap-1">
            <h1 className="text-2xl font-semibold">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">{tf("intro")}</p>
          </header>

          {copy ? (
            <p className="rounded-xl border bg-background px-4 py-3 text-sm">
              {tf("copyNotice", { name: copy.sourceName })}
            </p>
          ) : null}

          {message || issues.length > 0 ? (
            <div
              role="alert"
              className="flex gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <div className="grid gap-1">
                <p className="font-medium">
                  {issues.length > 0
                    ? tf("notSaved", { count: issues.length })
                    : tf("notSavedServer")}
                </p>
                {message ? <p>{message}</p> : null}
                {issues.length > 0 ? (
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
                ) : null}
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
                {group ? (
                  <p className="text-xs text-muted-foreground">
                    {[
                      group.settings.default_product_type
                        ? kindLabel(group.settings.default_product_type)
                        : null,
                      group.settings.default_unit_id
                        ? unitOptions.find((unit) => unit.id === group.settings.default_unit_id)
                            ?.code
                        : null,
                      group.fields.length
                        ? tf("group.fields", { count: group.fields.length })
                        : null,
                      group.settings.require_supplier ? tf("group.requiresSupplier") : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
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
                name="name"
                value={productName}
                maxLength={200}
                aria-required
                aria-invalid={Boolean(fieldError("name"))}
                aria-describedby={fieldError("name") ? "field-name-error" : undefined}
                onChange={(event) => {
                  setProductName(event.target.value);
                  clearFieldError("name");
                }}
              />
            </FormField>

            <div className="grid gap-4 sm:grid-cols-2">
              {mode === "simple" ? (
                <FormField
                  id="field-sku"
                  label={tc("sku")}
                  required
                  error={fieldError("sku")}
                  hint={
                    fieldError("sku") ? undefined : (
                      <span className="flex flex-wrap items-center gap-x-2">
                        {tf("skuHint")}
                        <button
                          type="button"
                          className="font-medium text-primary underline underline-offset-2 hover:no-underline"
                          onClick={() => openSkuGenerator("simple")}
                        >
                          {tf("skuGenerate")}
                        </button>
                      </span>
                    )
                  }
                  errorExtra={
                    skuCheck.state === "taken" && fieldError("sku") ? (
                      <Link
                        href={{
                          pathname: "/dashboard/warehouse/items/[productId]",
                          params: { productId: skuCheck.productId },
                        }}
                        className="underline underline-offset-2"
                      >
                        {tf("openProduct")}
                      </Link>
                    ) : null
                  }
                >
                  <div className="relative">
                    <Input
                      id="field-sku"
                      name="sku"
                      value={productSku}
                      maxLength={100}
                      className="pr-20 font-mono"
                      aria-required
                      aria-invalid={Boolean(fieldError("sku"))}
                      aria-describedby={fieldError("sku") ? "field-sku-error" : "field-sku-hint"}
                      onChange={(event) => {
                        setProductSku(event.target.value);
                        setSkuCheck({ state: "idle" });
                        clearFieldError("sku");
                      }}
                      onBlur={(event) => void checkSku(event.target.value)}
                    />
                    {skuCheck.state === "free" && skuCheck.sku === productSku.trim() ? (
                      <span className="pointer-events-none absolute right-3 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                        <Check className="size-3.5" aria-hidden />
                        {tf("skuFree")}
                      </span>
                    ) : null}
                  </div>
                </FormField>
              ) : (
                <FormField id="field-sku" label={tc("sku")} hint={t("variantRowsUseSku")}>
                  <Input id="field-sku" disabled placeholder={t("variantSkuHint")} />
                </FormField>
              )}

              <FormField id="field-unit" label={tf("unit")} required error={fieldError("unit")}>
                <div className="flex gap-2">
                  <select
                    id="field-unit"
                    value={selectedUnitId}
                    aria-required
                    aria-invalid={Boolean(fieldError("unit"))}
                    aria-describedby={fieldError("unit") ? "field-unit-error" : undefined}
                    onChange={(event) => {
                      setSelectedUnitId(event.target.value);
                      clearFieldError("unit");
                    }}
                    className={cn(selectClass, "h-10 min-w-0 flex-1")}
                  >
                    <option value="">{t("selectUnit")}</option>
                    {unitOptions.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name} ({unit.code})
                      </option>
                    ))}
                  </select>
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-10 shrink-0"
                          aria-label={t("addUnit")}
                          aria-expanded={showQuickAddUnit}
                          onClick={() => setShowQuickAddUnit((open) => !open)}
                        >
                          <Plus className="size-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("addUnit")}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
              </FormField>
            </div>

            {showQuickAddUnit ? (
              <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[1fr_1.5fr_auto]">
                <Input
                  aria-label={t("unitCode")}
                  placeholder={t("unitCode")}
                  value={unitDraft.code}
                  onChange={(event) =>
                    setUnitDraft((draft) => ({ ...draft, code: event.target.value }))
                  }
                />
                <Input
                  aria-label={t("unitName")}
                  placeholder={t("unitName")}
                  value={unitDraft.name}
                  onChange={(event) =>
                    setUnitDraft((draft) => ({ ...draft, name: event.target.value }))
                  }
                />
                <Button type="button" variant="outline" disabled={isPending} onClick={createUnit}>
                  {tf("addUnit")}
                </Button>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={tf("kindLabel")} hint={tf(`kindHint.${kind}`)}>
                <Segmented
                  label={tf("kindLabel")}
                  value={kind}
                  options={(["stocked", "consumable", "service"] as const).map((value) => ({
                    value,
                    label: kindLabel(value),
                  }))}
                  onChange={(value) => {
                    setKind(value);
                    if (value !== "stocked") setTracking("none");
                  }}
                />
              </FormField>
              {kind === "stocked" ? (
                <FormField label={tf("trackingLabel")} hint={tf(`trackingHint.${tracking}`)}>
                  <Segmented
                    label={tf("trackingLabel")}
                    value={tracking}
                    options={(["none", "serial", "batch"] as const).map((value) => ({
                      value,
                      label: tf(`tracking.${value}`),
                    }))}
                    onChange={(value) => setTracking(value)}
                  />
                </FormField>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="field-brand" label={t("brand")}>
                <Input
                  id="field-brand"
                  name="brand_name"
                  list="brand-options"
                  maxLength={160}
                  defaultValue={copy?.brandName ?? undefined}
                />
              </FormField>
              <FormField id="field-manufacturer" label={t("manufacturer")}>
                <Input
                  id="field-manufacturer"
                  name="manufacturer_name"
                  list="manufacturer-options"
                  maxLength={160}
                  defaultValue={copy?.manufacturerName ?? undefined}
                />
              </FormField>
            </div>
            <FormField label={tc("tags")}>
              <TokenInput
                value={tagTokens}
                onChange={setTagTokens}
                placeholder={t("typeTagEnter")}
                suggestions={tags.map((tag) => tag.name)}
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="returnable"
                defaultChecked={copy?.returnable ?? true}
                className="accent-primary"
              />
              {t("returnableItem")}
            </label>
          </FormCard>

          <FormCard id="prices" title={tf("sections.prices")}>
            {mode === "simple" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <MoneyField
                  id="field-purchase-price"
                  label={tf("purchaseNet")}
                  value={purchasePrice}
                  onChange={setPurchasePrice}
                />
                <MoneyField
                  id="field-sales-price"
                  label={tf("salesNet")}
                  value={salesPrice}
                  onChange={setSalesPrice}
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
                  onChange={setTaxRateId}
                />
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
            {mode === "simple" && prices.profit != null ? (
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

          {mode === "simple" ? (
            <FormCard id="codes" title={tf("sections.codes")} hint={tf("codesHint")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="field-barcode" label={tf("barcode")}>
                  <Input
                    id="field-barcode"
                    value={barcode}
                    maxLength={120}
                    inputMode="numeric"
                    className="font-mono"
                    onChange={(event) => setBarcode(event.target.value)}
                  />
                </FormField>
                <FormField id="field-mpn" label={tf("mpn")}>
                  <Input id="field-mpn" name="mpn" maxLength={120} className="font-mono" />
                </FormField>
              </div>
              <FormField label={tf("otherCodes")} hint={tf("otherCodesHint")}>
                <TokenInput
                  value={otherCodes}
                  onChange={setOtherCodes}
                  placeholder={tf("otherCodesPlaceholder")}
                />
              </FormField>
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  {tf("moreCodes")}
                </summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <FormField id="field-upc" label="UPC">
                    <Input id="field-upc" name="upc" maxLength={120} className="font-mono" />
                  </FormField>
                  <FormField id="field-isbn" label="ISBN">
                    <Input id="field-isbn" name="isbn" maxLength={120} className="font-mono" />
                  </FormField>
                </div>
              </details>
            </FormCard>
          ) : null}

          <section
            id="section-variants"
            tabIndex={-1}
            aria-labelledby="section-variants-title"
            className="grid min-w-0 scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-4 rounded-xl border bg-background p-5 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <Switch
                id="variants-switch"
                checked={mode === "variants"}
                onCheckedChange={(checked) => setMode(checked ? "variants" : "simple")}
                aria-describedby="variants-switch-hint"
              />
              <div className="grid gap-0.5">
                <label
                  id="section-variants-title"
                  htmlFor="variants-switch"
                  className="font-semibold"
                >
                  {tf("sections.variants")}
                </label>
                <p id="variants-switch-hint" className="text-sm text-muted-foreground">
                  {tf("variantsHint")}
                </p>
              </div>
            </div>

            {mode === "variants" ? (
              <>
                <div className="grid gap-3">
                  {attributes.map((attribute) => (
                    <div
                      key={attribute.id}
                      className="grid items-center gap-2 sm:grid-cols-[180px_1fr_auto]"
                    >
                      <Input
                        list="attribute-options"
                        aria-label={tf("attributeName")}
                        placeholder={tf("attributePlaceholder")}
                        value={attribute.name}
                        onChange={(event) =>
                          setAttributes((rows) =>
                            rows.map((row) =>
                              row.id === attribute.id ? { ...row, name: event.target.value } : row
                            )
                          )
                        }
                      />
                      <TokenInput
                        value={attribute.values}
                        onChange={(values) =>
                          setAttributes((rows) =>
                            rows.map((row) => (row.id === attribute.id ? { ...row, values } : row))
                          )
                        }
                        placeholder={t("typeValueEnter")}
                        suggestions={
                          optionGroups
                            .find(
                              (option) =>
                                option.name.toLowerCase() === attribute.name.trim().toLowerCase()
                            )
                            ?.values.map((value) => value.value) ?? []
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={tf("removeAttribute", { name: attribute.name || "" })}
                        onClick={() =>
                          setAttributes((rows) => rows.filter((row) => row.id !== attribute.id))
                        }
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                    onClick={() => setAttributes((rows) => [...rows, newAttribute()])}
                  >
                    <Plus className="size-4" aria-hidden />
                    {tf("addAttribute")}
                  </button>
                </div>

                {variants.length > 0 ? (
                  <div className="-mx-5 overflow-x-auto border-y">
                    <table className="w-full min-w-[900px] border-collapse text-sm">
                      <thead className="bg-muted/40 text-xs text-muted-foreground">
                        <tr>
                          <th className="w-14 px-2 py-2 text-left font-medium">
                            <span className="sr-only">{tc("image")}</span>
                          </th>
                          <th className="px-2 py-2 text-left font-medium">{tf("variant")}</th>
                          <th className="px-2 py-2 text-left font-medium">
                            SKU
                            <button
                              type="button"
                              className="ml-2 font-normal text-primary underline underline-offset-2"
                              onClick={() => openSkuGenerator("variants")}
                            >
                              {tf("skuGenerate")}
                            </button>
                          </th>
                          <th className="px-2 py-2 text-left font-medium">EAN</th>
                          <th className="px-2 py-2 text-left font-medium">
                            <HeaderCopyAction
                              label={tf("purchaseNet")}
                              onCopy={() => fillDown("purchase_price")}
                            />
                          </th>
                          <th className="px-2 py-2 text-left font-medium">
                            <HeaderCopyAction
                              label={tf("salesNet")}
                              onCopy={() => fillDown("sales_price")}
                            />
                          </th>
                          {variantCustomFields.map((field) => (
                            <th key={field.id} className="px-2 py-2 text-left font-medium">
                              {field.name}
                            </th>
                          ))}
                          {!isService ? (
                            <>
                              <th className="px-2 py-2 text-left font-medium">
                                <HeaderCopyAction
                                  label={t("reorderPoint")}
                                  onCopy={() => fillDown("reorder_point")}
                                />
                              </th>
                              <th className="px-2 py-2 text-left font-medium">
                                {tf("openingQuantity")}
                              </th>
                            </>
                          ) : null}
                          <th className="w-10" />
                        </tr>
                      </thead>
                      <tbody>
                        {variants.map((row) => {
                          const rowError = fieldError(`variant-${row.id}`);
                          return (
                            <tr key={row.id} className="border-t align-top">
                              <td className="px-2 py-2">
                                <VariantImagePicker
                                  gallery={productImages}
                                  selectedPreviews={row.imagePreviews}
                                  onChange={(imagePreviews) =>
                                    updateVariant(row.id, { imagePreviews })
                                  }
                                  onClear={() => updateVariant(row.id, { imagePreviews: [] })}
                                  onUpload={(files) => {
                                    const [image] = addProductImages(files);
                                    if (image)
                                      updateVariant(row.id, {
                                        imagePreviews: [...row.imagePreviews, image.preview],
                                      });
                                  }}
                                />
                              </td>
                              <Cell
                                value={row.name}
                                onChange={(value) => updateVariant(row.id, { name: value })}
                              />
                              <td className="px-2 py-2">
                                <Input
                                  id={`field-variant-${row.id}`}
                                  value={row.sku}
                                  aria-label={tf("variantSkuLabel", { name: row.name })}
                                  aria-invalid={Boolean(rowError)}
                                  className="h-9 font-mono"
                                  onChange={(event) => {
                                    updateVariant(row.id, { sku: event.target.value });
                                    clearFieldError(`variant-${row.id}`);
                                  }}
                                />
                                {rowError ? <FieldError>{rowError}</FieldError> : null}
                              </td>
                              <Cell
                                value={row.barcode}
                                onChange={(value) =>
                                  updateVariant(row.id, { barcode: value, ean: value })
                                }
                              />
                              <Cell
                                value={row.purchase_price}
                                type="number"
                                onChange={(value) =>
                                  updateVariant(row.id, { purchase_price: value })
                                }
                              />
                              <Cell
                                value={row.sales_price}
                                type="number"
                                onChange={(value) => updateVariant(row.id, { sales_price: value })}
                              />
                              {variantCustomFields.map((field) =>
                                field.field_type === "multi_select" ? (
                                  <TokenCell
                                    key={field.id}
                                    value={safeParseTokens(row.customFields[field.id] ?? "")}
                                    onChange={(tokens) =>
                                      updateVariant(row.id, {
                                        customFields: {
                                          ...row.customFields,
                                          [field.id]: JSON.stringify(tokens),
                                        },
                                      })
                                    }
                                  />
                                ) : (
                                  <Cell
                                    key={field.id}
                                    value={row.customFields[field.id] ?? ""}
                                    type={
                                      field.field_type === "number"
                                        ? "number"
                                        : field.field_type === "date"
                                          ? "date"
                                          : "text"
                                    }
                                    onChange={(value) =>
                                      updateVariant(row.id, {
                                        customFields: { ...row.customFields, [field.id]: value },
                                      })
                                    }
                                  />
                                )
                              )}
                              {!isService ? (
                                <>
                                  <Cell
                                    value={row.reorder_point}
                                    type="number"
                                    onChange={(value) =>
                                      updateVariant(row.id, { reorder_point: value })
                                    }
                                  />
                                  <Cell
                                    value={row.opening_quantity}
                                    type="number"
                                    onChange={(value) =>
                                      updateVariant(row.id, { opening_quantity: value })
                                    }
                                  />
                                </>
                              ) : null}
                              <td className="px-2 py-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={tf("removeVariant", { name: row.name })}
                                  onClick={() =>
                                    setVariants((rows) => rows.filter((item) => item.id !== row.id))
                                  }
                                >
                                  <X className="size-4" />
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">{tf("variantsEmpty")}</p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <AddCustomFieldSelect
                    label={t("addVariantColumn")}
                    fields={allVariantCustomFields.filter(
                      (field) => !selectedVariantCustomFieldIds.includes(field.id)
                    )}
                    onAdd={(fieldId) =>
                      setSelectedVariantCustomFieldIds((current) => [...current, fieldId])
                    }
                  />
                  <QuickCreateCustomField
                    entityType="variant"
                    existingFields={allVariantCustomFields}
                    onCreated={(field) => {
                      setCustomFieldOptions((current) => [...current, field]);
                      setSelectedVariantCustomFieldIds((current) => [...current, field.id]);
                    }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">{tf("variantsFootnote")}</p>
              </>
            ) : null}
          </section>

          {fieldsNeedAttention ? fieldsCard : null}
          {supplierRequired ? suppliersCard : null}

          <button
            type="button"
            aria-expanded={showMore}
            aria-controls="product-more-details"
            onClick={() => setShowMore(!showMore)}
            className="flex items-center gap-3 rounded-xl border border-dashed bg-background px-5 py-3.5 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="shrink-0 font-medium">
              {showMore ? tf("moreDetails.hide") : tf("moreDetails.show")}
            </span>
            <span className="min-w-0 truncate text-muted-foreground">
              {tf("moreDetails.summary")}
            </span>
            <ChevronDown
              className={cn(
                "ml-auto size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                showMore && "rotate-180"
              )}
              aria-hidden
            />
          </button>

          <div id="product-more-details" className={cn("grid gap-4", !showMore && "hidden")}>
            <FormCard id="photos" title={tf("sections.photos")} hint={tf("photosHint")}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {productImages.map((image, index) => (
                  <div
                    key={image.preview}
                    className={cn(
                      "group relative aspect-square overflow-hidden rounded-lg border bg-muted/30",
                      index === 0 && "ring-2 ring-primary"
                    )}
                  >
                    <Image
                      src={image.preview}
                      alt={tf("photoAlt", { number: index + 1 })}
                      fill
                      unoptimized
                      className="object-cover"
                    />
                    {index === 0 ? (
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground">
                        <Star className="size-3" aria-hidden />
                        {tc("primaryImage")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => makePrimaryProductImage(image.preview)}
                        className="absolute left-2 top-2 rounded-md bg-background/90 px-1.5 py-0.5 text-[11px] opacity-0 shadow-sm focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        {tc("setPrimaryImage")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeProductImage(image.preview)}
                      aria-label={tf("removePhoto", { number: index + 1 })}
                      className="absolute right-2 top-2 grid size-7 place-items-center rounded-md bg-background/90 text-muted-foreground opacity-0 shadow-sm hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <X className="size-3.5" />
                    </button>
                    <ProductPhotoUploadState
                      image={photoUploads.items[index]}
                      onRetry={() => photoUploads.retry(photoUploads.items[index].id)}
                    />
                  </div>
                ))}
                <label
                  className="relative flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-background p-3 text-center text-xs text-muted-foreground transition-colors hover:bg-muted/50 focus-within:ring-2 focus-within:ring-ring"
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={handleProductImageDrop}
                >
                  <ImageIcon className="mb-1 size-5" aria-hidden />
                  <span className="font-medium text-foreground">{tf("photosDrop")}</span>
                  <span>{t("imageLimit")}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(event) => {
                      onProductImages(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </label>
              </div>
            </FormCard>

            {fieldsNeedAttention ? null : fieldsCard}
            {!isService ? (
              <FormCard id="stock" title={tf("sections.stock")}>
                <div className="grid gap-4 sm:grid-cols-3">
                  {mode === "simple" ? (
                    <>
                      <FormField id="field-opening" label={tf("openingQuantity")}>
                        <Input
                          id="field-opening"
                          inputMode="decimal"
                          value={openingQuantity}
                          className="text-right tabular-nums"
                          onChange={(event) => setOpeningQuantity(event.target.value)}
                        />
                      </FormField>
                      <FormField id="field-opening-cost" label={tf("openingCost")}>
                        <Input
                          id="field-opening-cost"
                          name="opening_unit_cost"
                          inputMode="decimal"
                          className="text-right tabular-nums"
                        />
                      </FormField>
                      <FormField
                        id="field-reorder"
                        label={t("reorderPoint")}
                        hint={tf("reorderHint")}
                      >
                        <Input
                          id="field-reorder"
                          name="reorder_point"
                          inputMode="decimal"
                          className="text-right tabular-nums"
                        />
                      </FormField>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground sm:col-span-3">
                      {tf("stockInVariants")}
                    </p>
                  )}
                </div>
                <FormField
                  id="field-location"
                  label={tf("openingLocation")}
                  error={fieldError("location")}
                  hint={tf("openingLocationHint")}
                >
                  <select
                    id="field-location"
                    value={openingLocationId}
                    aria-invalid={Boolean(fieldError("location"))}
                    aria-describedby={
                      fieldError("location") ? "field-location-error" : "field-location-hint"
                    }
                    onChange={(event) => {
                      setOpeningLocationId(event.target.value);
                      clearFieldError("location");
                    }}
                    className={cn(selectClass, "h-10 w-full sm:max-w-sm")}
                  >
                    <option value="">{t("selectLocation")}</option>
                    {locations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.code ? `${location.code} · ${location.name}` : location.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              </FormCard>
            ) : null}

            <FoldCard
              id="units"
              title={tf("sections.units")}
              summary={tf("unitsSummary")}
              {...fold("units")}
            >
              {unitConversions.map((conversion) => (
                <div
                  key={conversion.id}
                  className="grid items-center gap-2 sm:grid-cols-[1fr_auto_1fr_1fr_auto]"
                >
                  <select
                    aria-label={t("fromUnit")}
                    className={cn(selectClass, "h-10")}
                    value={conversion.from_unit_id}
                    onChange={(event) =>
                      setUnitConversions((rows) =>
                        rows.map((row) =>
                          row.id === conversion.id
                            ? { ...row, from_unit_id: event.target.value }
                            : row
                        )
                      )
                    }
                  >
                    <option value="">{t("fromUnit")}</option>
                    {unitOptions.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        1 {unit.code}
                      </option>
                    ))}
                  </select>
                  <span className="text-center text-muted-foreground" aria-hidden>
                    =
                  </span>
                  <Input
                    aria-label={t("factor")}
                    value={conversion.factor}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    onChange={(event) =>
                      setUnitConversions((rows) =>
                        rows.map((row) =>
                          row.id === conversion.id ? { ...row, factor: event.target.value } : row
                        )
                      )
                    }
                  />
                  <select
                    aria-label={t("toUnit")}
                    className={cn(selectClass, "h-10")}
                    value={conversion.to_unit_id}
                    onChange={(event) =>
                      setUnitConversions((rows) =>
                        rows.map((row) =>
                          row.id === conversion.id
                            ? { ...row, to_unit_id: event.target.value }
                            : row
                        )
                      )
                    }
                  >
                    <option value="">{t("toUnit")}</option>
                    {unitOptions.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.code}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("removeUnitConversion")}
                    onClick={() =>
                      setUnitConversions((rows) => rows.filter((row) => row.id !== conversion.id))
                    }
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
              <button
                type="button"
                className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                onClick={() =>
                  setUnitConversions((rows) => [
                    ...rows,
                    {
                      id: crypto.randomUUID(),
                      from_unit_id: "",
                      to_unit_id: selectedUnitId,
                      factor: "",
                      rounding_mode: "half_up",
                    },
                  ])
                }
              >
                <Plus className="size-4" aria-hidden />
                {t("addConversion")}
              </button>
            </FoldCard>

            <FoldCard
              id="dimensions"
              title={tf("sections.dimensions")}
              summary={tf("dimensionsSummary")}
              {...fold("dimensions")}
            >
              <div className="grid gap-4 sm:grid-cols-4">
                <FormField id="field-length" label={t("length")}>
                  <Input
                    id="field-length"
                    name="length_value"
                    defaultValue={moneyText(copy?.lengthValue)}
                    inputMode="decimal"
                    className="text-right"
                  />
                </FormField>
                <FormField id="field-width" label={t("width")}>
                  <Input
                    id="field-width"
                    name="width_value"
                    defaultValue={moneyText(copy?.widthValue)}
                    inputMode="decimal"
                    className="text-right"
                  />
                </FormField>
                <FormField id="field-height" label={t("height")}>
                  <Input
                    id="field-height"
                    name="height_value"
                    defaultValue={moneyText(copy?.heightValue)}
                    inputMode="decimal"
                    className="text-right"
                  />
                </FormField>
                <FormField id="field-dimension-unit" label={t("dimensionUnit")}>
                  <Input
                    id="field-dimension-unit"
                    name="dimension_unit"
                    defaultValue={copy?.dimensionUnit ?? "cm"}
                    maxLength={20}
                  />
                </FormField>
                <FormField id="field-weight" label={t("weight")}>
                  <Input
                    id="field-weight"
                    name="weight_value"
                    defaultValue={moneyText(copy?.weightValue)}
                    inputMode="decimal"
                    className="text-right"
                  />
                </FormField>
                <FormField id="field-weight-unit" label={t("weightUnit")}>
                  <Input
                    id="field-weight-unit"
                    name="weight_unit"
                    defaultValue={copy?.weightUnit ?? "kg"}
                    maxLength={20}
                  />
                </FormField>
              </div>
            </FoldCard>

            {supplierRequired ? null : suppliersCard}
            <FoldCard
              id="accounting"
              title={tf("sections.accounting")}
              summary={tf("accountingSummary")}
              {...fold("accounting")}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="field-sales-account" label={t("salesAccount")}>
                  <Input
                    id="field-sales-account"
                    name="sales_account_code"
                    maxLength={80}
                    defaultValue={copy?.salesAccount ?? undefined}
                  />
                </FormField>
                <FormField id="field-purchase-account" label={t("purchaseAccount")}>
                  <Input
                    id="field-purchase-account"
                    name="purchase_account_code"
                    maxLength={80}
                    defaultValue={copy?.purchaseAccount ?? undefined}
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
                defaultValue={copy?.description}
              />
            </FoldCard>
          </div>

          <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={isPending} className="flex-1">
                {isPending ? tf("saving") : tf("save")}
              </Button>
              <Button asChild type="button" variant="ghost">
                <Link href="/dashboard/warehouse/items">{tc("cancel")}</Link>
              </Button>
            </div>
          </div>
        </div>

        <aside className="hidden min-w-0 xl:block">
          <div className="sticky top-6 grid grid-cols-[minmax(0,1fr)] gap-4">
            <div className="rounded-xl border bg-background p-3 shadow-sm">
              <p className="mb-2 text-xs text-muted-foreground">{tf("preview.title")}</p>
              <div className="flex items-center gap-3">
                <div className="relative size-10 shrink-0 overflow-hidden rounded-md border bg-muted/40">
                  {productImages[0] ? (
                    <Image
                      src={productImages[0].preview}
                      alt=""
                      fill
                      unoptimized
                      className="object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {productName.trim() || tf("preview.noName")}
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {mode === "variants"
                      ? tf("preview.variants", { count: variants.length })
                      : productSku || "—"}
                  </p>
                </div>
                {mode === "simple" && parseMoney(salesPrice) != null ? (
                  <span className="text-sm font-medium tabular-nums">
                    {formatMoney(parseMoney(salesPrice)!)} zł
                  </span>
                ) : null}
              </div>
            </div>
            <div className="rounded-xl border bg-background p-3 text-sm shadow-sm">
              <p className="font-medium">
                {groupLabel
                  ? tf("preview.fromGroup", { group: groupLabel })
                  : tf("preview.summary")}
              </p>
              <dl className="mt-2 grid gap-1.5">
                <SummaryRow label={tf("unit")} value={unitCode || "—"} />
                <SummaryRow label={tf("kindLabel")} value={kindLabel(kind)} />
                {kind === "stocked" ? (
                  <SummaryRow label={tf("trackingLabel")} value={tf(`tracking.${tracking}`)} />
                ) : null}
                <SummaryRow
                  label={tf("vat")}
                  value={taxRate ? `${taxRate.rate_percent}%` : tf("noVat")}
                />
                <SummaryRow
                  label={tf("sections.suppliers")}
                  value={
                    suppliers.find((supplier) => supplier.isPrimary)?.displayName ??
                    (supplierRequired ? tf("preview.supplierMissing") : "—")
                  }
                />
              </dl>
            </div>
          </div>
        </aside>
      </div>

      <datalist id="attribute-options">
        {optionGroups.map((option) => (
          <option key={option.id} value={option.name} />
        ))}
      </datalist>
      <datalist id="brand-options">
        {brands.map((brand) => (
          <option key={brand.id} value={brand.name} />
        ))}
      </datalist>
      <datalist id="manufacturer-options">
        {manufacturers.map((manufacturer) => (
          <option key={manufacturer.id} value={manufacturer.name} />
        ))}
      </datalist>

      <ProductGroupDialog
        open={groupDialogOpen}
        onOpenChange={setGroupDialogOpen}
        groups={groups}
        units={unitOptions}
        selectedId={groupId}
        onChoose={applyGroup}
      />

      {showSkuModal ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-6 py-10">
          <div className="max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b border-border px-6">
              <h2 className="text-xl font-medium">
                {skuTarget === "simple"
                  ? t("generateSkuTitleSimple")
                  : t("generateSkuTitleVariants")}
              </h2>
              <button
                type="button"
                className="grid h-9 w-9 place-items-center rounded-md text-foreground hover:bg-muted"
                onClick={() => setShowSkuModal(false)}
                aria-label={t("closeSkuGenerator")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[calc(90vh-56px)] overflow-y-auto">
              <div className="grid gap-7 px-6 py-8">
                <p className="flex items-center gap-1 text-sm text-muted-foreground">
                  {t("selectSkuFields")}
                  <span className="grid h-4 w-4 place-items-center rounded-full border border-muted-foreground text-[10px] text-muted-foreground">
                    ?
                  </span>
                </p>

                <div className="grid gap-3 rounded-md border border-border bg-muted/20 p-3 md:grid-cols-[minmax(220px,1fr)_minmax(220px,1fr)_auto_auto] md:items-end">
                  <label className="grid gap-1 text-sm">
                    {t("template")}
                    <select
                      value={selectedSkuTemplateId}
                      className={cn(selectClass, "pr-9")}
                      onChange={(event) => setSelectedSkuTemplateId(event.target.value)}
                    >
                      <option value="">{t("manualRules")}</option>
                      {skuTemplateOptions.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name}
                          {template.is_default ? t("templateDefaultSuffix") : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm">
                    {t("saveCurrentRules")}
                    <Input
                      value={skuTemplateName}
                      placeholder={t("templateName")}
                      onChange={(event) => setSkuTemplateName(event.target.value)}
                    />
                  </label>
                  <Button type="button" variant="outline" onClick={saveSkuTemplate}>
                    {t("saveTemplate")}
                  </Button>
                  <Button type="button" variant="outline" onClick={checkSkuCollisions}>
                    {t("checkSkus")}
                  </Button>
                  {selectedSkuTemplate ? (
                    <div className="flex flex-wrap gap-2 md:col-span-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateSkuTemplate()}
                      >
                        {t("updateSelectedTemplate")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateSkuTemplate(true)}
                      >
                        {t("setAsDefault")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={archiveSkuTemplate}
                      >
                        {t("archiveTemplate")}
                      </Button>
                    </div>
                  ) : null}
                  {skuCollisionMessage ? (
                    <p className="text-sm text-muted-foreground md:col-span-4">
                      {skuCollisionMessage}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-0">
                  <div className="grid grid-cols-[minmax(180px,1.1fr)_205px_180px_150px_28px] gap-x-3 bg-muted/40 text-xs font-semibold uppercase text-muted-foreground">
                    <div className="px-3 py-3">{t("selectAttribute")}</div>
                    <div className="px-3 py-3">{t("show")}</div>
                    <div className="px-3 py-3">{t("letterCase")}</div>
                    <div className="px-3 py-3">{t("separator")}</div>
                    <div />
                  </div>

                  <div className="grid gap-4 py-5">
                    {skuRules.map((rule) => {
                      const sourceValue =
                        rule.source === "attribute"
                          ? `attribute:${rule.attributeName}`
                          : rule.source;

                      return (
                        <div
                          key={rule.id}
                          className="grid grid-cols-[minmax(180px,1.1fr)_205px_180px_150px_28px] items-center gap-x-3"
                        >
                          <SkuSourceCombobox
                            value={sourceValue}
                            options={skuSourceOptions}
                            onChange={(nextValue) => {
                              setSkuRules((rules) =>
                                rules.map((item) =>
                                  item.id === rule.id
                                    ? nextValue.startsWith("attribute:")
                                      ? {
                                          ...item,
                                          source: "attribute",
                                          attributeName: nextValue.replace("attribute:", ""),
                                          separator: item.separator || "-",
                                        }
                                      : {
                                          ...item,
                                          source: nextValue as SkuRule["source"],
                                          attributeName: "",
                                          separator:
                                            nextValue === "custom" ? "" : item.separator || "-",
                                        }
                                    : item
                                )
                              );
                            }}
                          />

                          {rule.source === "custom" ? (
                            <Input
                              value={rule.customText}
                              placeholder={t("customText")}
                              className="h-9"
                              onChange={(event) =>
                                setSkuRules((rules) =>
                                  rules.map((item) =>
                                    item.id === rule.id
                                      ? { ...item, customText: event.target.value }
                                      : item
                                  )
                                )
                              }
                            />
                          ) : (
                            <div className="flex h-9 overflow-hidden rounded-md border border-input bg-background shadow-sm">
                              <div className="relative w-28 border-r border-input">
                                <select
                                  value={rule.mode}
                                  className="h-full w-full appearance-none border-0 bg-muted/30 pl-3 pr-8 text-sm text-foreground outline-none"
                                  onChange={(event) =>
                                    setSkuRules((rules) =>
                                      rules.map((item) =>
                                        item.id === rule.id
                                          ? { ...item, mode: event.target.value as SkuRule["mode"] }
                                          : item
                                      )
                                    )
                                  }
                                >
                                  <option value="first">{t("first")}</option>
                                  <option value="last">{t("last")}</option>
                                  <option value="full">{t("full")}</option>
                                </select>
                                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              </div>
                              <Input
                                value={rule.length}
                                type="number"
                                min="1"
                                className="h-full rounded-none border-0 text-right shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                                disabled={rule.mode === "full"}
                                onChange={(event) =>
                                  setSkuRules((rules) =>
                                    rules.map((item) =>
                                      item.id === rule.id
                                        ? { ...item, length: event.target.value }
                                        : item
                                    )
                                  )
                                }
                              />
                            </div>
                          )}

                          <div className="flex h-9 overflow-hidden rounded-md border border-input bg-background shadow-sm">
                            <div className="relative min-w-0 flex-1">
                              <select
                                value={rule.letterCase}
                                className="h-full w-full appearance-none border-0 bg-background pl-3 pr-8 text-sm text-foreground outline-none"
                                onChange={(event) =>
                                  setSkuRules((rules) =>
                                    rules.map((item) =>
                                      item.id === rule.id
                                        ? {
                                            ...item,
                                            letterCase: event.target.value as SkuRule["letterCase"],
                                          }
                                        : item
                                    )
                                  )
                                }
                              >
                                <option value="upper">{t("upperCase")}</option>
                                <option value="lower">{t("lowerCase")}</option>
                                <option value="title">{t("titleCase")}</option>
                                <option value="keep">{t("keepCase")}</option>
                              </select>
                              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            </div>
                            <button
                              type="button"
                              className="grid w-9 place-items-center border-l border-input text-destructive hover:bg-muted"
                              onClick={() =>
                                setSkuRules((rules) =>
                                  rules.map((item) =>
                                    item.id === rule.id ? { ...item, letterCase: "keep" } : item
                                  )
                                )
                              }
                              aria-label={t("clearLetterCase")}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>

                          {rule.source === "custom" ? (
                            <div />
                          ) : (
                            <div className="flex h-9 overflow-hidden rounded-md border border-input bg-background shadow-sm">
                              <Input
                                value={rule.separator}
                                className="h-full rounded-none border-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                                onChange={(event) =>
                                  setSkuRules((rules) =>
                                    rules.map((item) =>
                                      item.id === rule.id
                                        ? { ...item, separator: event.target.value }
                                        : item
                                    )
                                  )
                                }
                              />
                              <button
                                type="button"
                                className="grid w-9 place-items-center border-l border-input text-destructive hover:bg-muted"
                                onClick={() =>
                                  setSkuRules((rules) =>
                                    rules.map((item) =>
                                      item.id === rule.id ? { ...item, separator: "" } : item
                                    )
                                  )
                                }
                                aria-label={t("clearSeparator")}
                              >
                                <X className="h-4 w-4" />
                              </button>
                              <div className="relative w-9 border-l border-input">
                                <select
                                  value={rule.separator || "none"}
                                  className="h-full w-full appearance-none border-0 bg-background text-transparent outline-none"
                                  onChange={(event) =>
                                    setSkuRules((rules) =>
                                      rules.map((item) =>
                                        item.id === rule.id
                                          ? {
                                              ...item,
                                              separator:
                                                event.target.value === "none"
                                                  ? ""
                                                  : event.target.value,
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  aria-label={t("separatorPreset")}
                                >
                                  <option value="-">-</option>
                                  <option value="_">_</option>
                                  <option value="/">/</option>
                                  <option value="none">{tc("none")}</option>
                                </select>
                                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              </div>
                            </div>
                          )}

                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() =>
                              setSkuRules((rules) => rules.filter((item) => item.id !== rule.id))
                            }
                            aria-label={t("removeSkuRule")}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  className="inline-flex w-fit items-center gap-2 text-sm font-medium text-primary hover:underline"
                  onClick={() =>
                    setSkuRules((rules) => [
                      ...rules,
                      skuTarget === "simple"
                        ? newSkuRule({ source: "custom", customText: "", separator: "-" })
                        : newSkuRule({
                            source: "attribute",
                            attributeName:
                              activeAttributes.find(
                                (attribute) =>
                                  !rules.some(
                                    (rule) =>
                                      rule.source === "attribute" &&
                                      rule.attributeName === attribute.name
                                  )
                              )?.name ??
                              activeAttributes[0]?.name ??
                              "",
                          }),
                    ])
                  }
                >
                  <Plus className="h-4 w-4" />
                  {t("addRule")}
                </button>

                <div className="grid gap-3">
                  <h3 className="text-base font-medium">{t("skuPreview")}</h3>
                  <div className="grid min-h-28 place-items-center rounded-md border border-dashed border-amber-500/80 bg-amber-50/70 px-6 py-8 text-center text-2xl font-semibold text-foreground dark:bg-amber-950/20">
                    {skuPreview || "BRA-001"}
                  </div>
                </div>
              </div>

              <div className="flex gap-3 border-t border-border px-6 py-5">
                <Button type="button" onClick={applySkuGenerator}>
                  {t("generateSkuAction")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setShowSkuModal(false)}>
                  {tc("cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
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

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate text-right">{value}</dd>
    </div>
  );
}
