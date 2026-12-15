"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import type { RichTextFileUploader } from "@repo/rich-text/rich-text-types";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { createClient } from "@/utils/supabase/client";
import {
  RICH_TEXT_MEDIA_BUCKET,
  RICH_TEXT_MEDIA_MAX_BYTES,
  richTextMediaPath,
  richTextMediaUrl,
} from "./media";

/**
 * Uploads a file pasted, dropped or picked in an editor into the active
 * organization's folder and returns its stable address. Null outside an
 * organization (the editor then takes images by URL only).
 */
export function useRichTextUpload(): RichTextFileUploader | null {
  const orgId = useAppStoreV2((state) => state.activeOrgId);
  const t = useTranslations("components.richText.upload");

  return useMemo(() => {
    if (!orgId) return null;
    return async (file: File) => {
      if (file.size > RICH_TEXT_MEDIA_MAX_BYTES) {
        toast.error(t("tooLarge", { name: file.name }));
        throw new Error("too-large");
      }
      const path = richTextMediaPath(orgId, file.name, crypto.randomUUID());
      const { error } = await createClient()
        .storage.from(RICH_TEXT_MEDIA_BUCKET)
        .upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (error) {
        toast.error(t("failed", { name: file.name }));
        throw error;
      }
      return { url: richTextMediaUrl(path), name: file.name };
    };
  }, [orgId, t]);
}
