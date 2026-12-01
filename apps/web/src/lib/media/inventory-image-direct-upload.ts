"use client";

import { putObject } from "@/hooks/queries/attachments/direct-upload";
import {
  IMMUTABLE_CACHE_SECONDS,
  prepareImage,
  variantStoragePath,
} from "@/lib/media/image-compress";
import { createClient } from "@/utils/supabase/client";

export const INVENTORY_IMAGES_BUCKET = "inventory-item-images";

/** A product photo already in storage, waiting to be recorded on a product. */
export interface UploadedInventoryImage {
  storagePath: string;
  fileName: string;
}

/**
 * One product photo straight from the browser to storage, with progress, the
 * way task attachments are sent: shrunk to 2048 px WebP with its 160 px and
 * 640 px versions next to it, under "<org>/uploads/<user>/". It is recorded
 * on a product afterwards (registerInventoryItemImageAction), so a form can
 * send photos while it is still being filled in.
 */
export async function uploadInventoryImage({
  orgId,
  file,
  onProgress,
}: {
  orgId: string;
  file: File;
  onProgress?: (fraction: number) => void;
}): Promise<UploadedInventoryImage> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("Unauthorized");

  const prepared = await prepareImage(file).catch(() => null);
  const upload = prepared?.file ?? file;
  const extension = upload.type === "image/webp" ? "webp" : (upload.type.split("/")[1] ?? "jpg");
  const storagePath = `${orgId}/uploads/${session.user.id}/${crypto.randomUUID()}.${extension === "jpeg" ? "jpg" : extension}`;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.trim().replace(/\/$/, "");
  const headers = (contentType: string) => ({
    authorization: `Bearer ${session.access_token}`,
    apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    "content-type": contentType,
    "x-upsert": "false",
    "cache-control": `max-age=${IMMUTABLE_CACHE_SECONDS}`,
  });
  const objectUrl = (path: string) =>
    `${base}/storage/v1/object/${INVENTORY_IMAGES_BUCKET}/${path}`;

  await putObject(objectUrl(storagePath), headers(upload.type), upload, onProgress);

  // The small versions are a few KB each; one that fails is left out and the
  // full file is shown in its place.
  if (prepared) {
    await Promise.all(
      prepared.variants.map(async (variant) => {
        const path = variantStoragePath(storagePath, variant.name, variant.blob.type);
        const body = new File([variant.blob], path.split("/").pop() ?? variant.name, {
          type: variant.blob.type,
        });
        await putObject(objectUrl(path), headers(variant.blob.type), body).catch(() => undefined);
      })
    );
  }
  return { storagePath, fileName: file.name };
}
