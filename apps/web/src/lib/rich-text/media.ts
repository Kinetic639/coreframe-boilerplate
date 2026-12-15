export const RICH_TEXT_MEDIA_BUCKET = "rich-text-media";
/** Largest file the bucket takes (15 MB). */
export const RICH_TEXT_MEDIA_MAX_BYTES = 15 * 1024 * 1024;

/** A file name safe in a storage path and a URL: "Zdjęcie 1 (kopia).PNG" -> "zdjecie-1-kopia.png". */
export function safeMediaFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  const clean = (value: string) =>
    value
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ł/g, "l")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const safeBase = clean(base).slice(0, 60) || "plik";
  const safeExt = clean(ext).slice(0, 8);
  return safeExt ? `${safeBase}.${safeExt}` : safeBase;
}

/** Storage path of a new file: <organization>/<yyyy-mm>/<uuid>-<name>. */
export function richTextMediaPath(orgId: string, fileName: string, id: string, now = new Date()) {
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return `${orgId}/${month}/${id}-${safeMediaFileName(fileName)}`;
}

/** The address the editor stores for a file (served by /api/rich-text-media). */
export function richTextMediaUrl(path: string) {
  return `/api/rich-text-media/${path}`;
}
