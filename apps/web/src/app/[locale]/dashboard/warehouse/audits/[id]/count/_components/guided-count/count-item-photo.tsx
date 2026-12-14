"use client";

import { useRef } from "react";
import { Camera, Loader2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { registerInventoryItemImageAction } from "@/app/actions/warehouse/inventory";
import { InventoryImage } from "@/components/warehouse/inventory-image";
import { useInventoryImageUploads } from "@/hooks/queries/warehouse/use-inventory-image-uploads";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { cn } from "@/utils";
import type { EnrichedCountLine } from "./types";

interface CountItemPhotoProps {
  line: EnrichedCountLine;
  /** The user may change products (warehouse.products.manage). */
  canAddPhoto: boolean;
  size: "large" | "small";
  /** Called with the new photo's URL once it is recorded on the product. */
  onPhotoAdded: (productId: string, publicUrl: string) => void;
}

/**
 * The item's main photo on the count screen. A counter who may change
 * products takes a photo with the phone camera (or picks a file); it goes to
 * storage at once and is recorded on the product, like on the product form.
 * Photos can be added while the item is being counted: they do not change
 * what is counted.
 */
export function CountItemPhoto({ line, canAddPhoto, size, onPhotoAdded }: CountItemPhotoProps) {
  const t = useTranslations("warehouseInventory.audits.count");
  const inputRef = useRef<HTMLInputElement>(null);
  const activeOrgId = useAppStoreV2((state) => state.activeOrgId);
  const productId = line.productId ?? null;
  const hasPhoto = !!line.imageUrl;

  const uploads = useInventoryImageUploads(activeOrgId, (upload) => {
    void (async () => {
      if (!productId || !upload.payload) return;
      const result = await registerInventoryItemImageAction({
        product_id: productId,
        variant_id: null,
        storage_path: upload.payload.storagePath,
        file_name: upload.payload.fileName,
        is_primary: !hasPhoto,
      });
      uploads.remove(upload.id);
      if (!result.success || !("data" in result)) {
        toast.error(("error" in result && result.error) || t("photoUploadFailed"));
        return;
      }
      const url = (result.data as { public_url?: string | null }).public_url;
      toast.success(t("photoAdded"));
      if (url) onPhotoAdded(productId, url);
    })();
  });

  const uploading = uploads.items.some((item) => item.status === "uploading");
  const preview = uploads.items[0]?.preview ?? null;
  const enabled = canAddPhoto && !!productId && !!activeOrgId;
  const dimensions = size === "large" ? { width: 112, height: 144 } : { width: 64, height: 80 };

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border border-border bg-muted",
        size === "large" ? "mx-auto h-36 w-28" : "h-20 w-16 shrink-0"
      )}
    >
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
        <img src={preview} alt="" className="h-full w-full object-cover opacity-70" />
      ) : line.imageUrl ? (
        <InventoryImage
          src={line.imageUrl}
          variant="card"
          alt={line.productName}
          width={dimensions.width}
          height={dimensions.height}
          className="h-full w-full object-cover"
          eager
        />
      ) : null}

      {uploading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
          <Loader2 size={18} className="animate-spin text-white" />
        </div>
      )}

      {!uploading && (
        <button
          type="button"
          disabled={!enabled}
          onClick={() => inputRef.current?.click()}
          title={enabled ? t("addPhoto") : t("addPhotoUnavailable")}
          aria-label={t("addPhoto")}
          data-testid="count-add-photo"
          className={cn(
            "flex flex-col items-center justify-center gap-1 text-muted-foreground transition-colors",
            line.imageUrl || preview
              ? "absolute bottom-1 right-1 rounded-full border border-border bg-card/90 p-1.5 shadow"
              : "h-full w-full",
            enabled ? "cursor-pointer hover:text-primary" : "cursor-not-allowed opacity-70"
          )}
        >
          {line.imageUrl || preview ? (
            <Camera size={14} />
          ) : (
            <>
              <div className="rounded-full border border-border bg-card p-2">
                <Plus size={size === "large" ? 18 : 14} />
              </div>
              {size === "large" && (
                <span className="px-2 text-center text-[9px] font-bold uppercase tracking-wider">
                  {t("addPhoto")}
                </span>
              )}
            </>
          )}
        </button>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        data-testid="count-photo-input"
        onChange={(event) => {
          const files = event.target.files;
          if (files && files.length > 0) uploads.add(Array.from(files).slice(0, 1), { limit: 1 });
          event.target.value = "";
        }}
      />
    </div>
  );
}
