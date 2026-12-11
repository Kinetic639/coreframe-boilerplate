import type { ChatMedia } from "./types";

/**
 * GIFs in chat come from KLIPY (Tenor's API was shut down on 30 June 2026;
 * KLIPY serves the same v2 API). KLIPY's integration requirements
 * (docs.klipy.com/integration-requirements) are followed as written:
 * - API calls and media loads go straight from the user's browser to
 *   api.klipy.com and static*.klipy.com, never through our server or a cache;
 * - media URLs are used exactly as returned (no rewriting, no trimmed params);
 * - Search and Trending results are shown in the order and number returned;
 * - the search field's placeholder is "Search KLIPY".
 * A sent GIF is stored as the link KLIPY returned (chat_messages.media), never
 * copied to storage. Our server only hands the key to signed-in users.
 */

export const KLIPY_API_BASE = "https://api.klipy.com/v2";
/** Required by KLIPY's attribution guidelines, word for word, in every language */
export const KLIPY_SEARCH_PLACEHOLDER = "Search KLIPY";
export const GIF_PAGE_SIZE = 24;
const MEDIA_FILTER = "tinygif,nanogif,mediumgif,gif,tinymp4,mp4,nanomp4";

function klipyLocale(locale: string) {
  const english = locale === "en";
  return { locale: english ? "en_US" : "pl_PL", country: english ? "US" : "PL" };
}

/** KLIPY Search (with a query) or Trending ("featured", without one) URL, called from the browser */
export function gifSearchUrl(
  key: string,
  query: string,
  locale: string,
  pos?: string | null
): string {
  const q = query.trim().slice(0, 100);
  const url = new URL(`${KLIPY_API_BASE}/${q ? "search" : "featured"}`);
  url.searchParams.set("key", key);
  // The query goes as typed, which KLIPY asks for (punctuation included)
  if (q) url.searchParams.set("q", q);
  url.searchParams.set("client_key", "ambra-chat");
  url.searchParams.set("limit", String(GIF_PAGE_SIZE));
  // KLIPY's own rating filter (an API parameter, not filtering on our side)
  url.searchParams.set("contentfilter", "medium");
  url.searchParams.set("media_filter", MEDIA_FILTER);
  const { locale: klipy, country } = klipyLocale(locale);
  url.searchParams.set("locale", klipy);
  url.searchParams.set("country", country);
  if (pos) url.searchParams.set("pos", pos);
  return url.toString();
}

/** KLIPY Register Share URL: tells KLIPY which GIF was sent and for which search */
export function gifShareUrl(key: string, id: string, query: string, locale: string): string {
  const url = new URL(`${KLIPY_API_BASE}/registershare`);
  url.searchParams.set("key", key);
  url.searchParams.set("id", id);
  const q = query.trim().slice(0, 100);
  if (q) url.searchParams.set("q", q);
  const { locale: klipy, country } = klipyLocale(locale);
  url.searchParams.set("locale", klipy);
  url.searchParams.set("country", country);
  return url.toString();
}

/** Hosts a GIF may be shown from (same list as _chat_valid_media in the database) */
const GIF_HOST = /^([a-z0-9-]+\.)*(klipy\.com|klipy\.co|giphy\.com|tenor\.com)$/i;

export function isAllowedGifUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && GIF_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

/** One result of a GIF search, ready to send */
export interface GifResult {
  id: string;
  title: string;
  /** Full GIF, shown in the message */
  url: string;
  /** Small version for the picker grid */
  preview_url: string;
  /** Same animation as a looping video (smaller and decoded off the main thread) */
  mp4_url: string | null;
  width: number;
  height: number;
}

export interface GifSearchPage {
  results: GifResult[];
  /** Position of the next page, null at the end */
  next: string | null;
}

interface TenorMediaFormat {
  url?: string;
  dims?: number[];
}

interface TenorResult {
  id?: string | number;
  title?: string;
  content_description?: string;
  media_formats?: Record<string, TenorMediaFormat | undefined>;
}

function pick(formats: TenorResult["media_formats"], names: string[]): TenorMediaFormat | null {
  for (const name of names) {
    const format = formats?.[name];
    if (format?.url && isAllowedGifUrl(format.url)) return format;
  }
  return null;
}

/**
 * Tenor-v2-shaped response (KLIPY) → results in KLIPY's order. Nothing is
 * sorted, deduplicated or filtered here; an item is left out only when it has
 * no file that can be shown at all (no https URL on a KLIPY host, or no size).
 */
export function parseGifResponse(body: unknown): GifSearchPage {
  const raw = body as { results?: TenorResult[]; next?: string | number | null } | null;
  const results: GifResult[] = [];
  for (const item of raw?.results ?? []) {
    const formats = item.media_formats;
    // A medium-size GIF for the message (a few hundred KB), a tiny one for the grid
    const full = pick(formats, ["mediumgif", "gif", "tinygif", "nanogif"]);
    const preview = pick(formats, ["tinygif", "nanogif", "mediumgif", "gif"]);
    // A video plays smoothly while the chat scrolls; a big animated GIF stutters
    const video = pick(formats, ["tinymp4", "mp4", "nanomp4"]);
    const [width, height] = full?.dims ?? preview?.dims ?? [];
    if (!full || !preview || !width || !height || item.id == null) continue;
    results.push({
      id: String(item.id).slice(0, 200),
      title: (item.title || item.content_description || "").slice(0, 200),
      url: full.url!,
      preview_url: preview.url!,
      mp4_url: video?.url ?? null,
      width: Math.min(Math.max(Math.round(width), 1), 4096),
      height: Math.min(Math.max(Math.round(height), 1), 4096),
    });
  }
  const next = raw?.next != null && String(raw.next) !== "" && String(raw.next) !== "0";
  return { results, next: next ? String(raw!.next) : null };
}

export function gifToMedia(gif: GifResult): ChatMedia {
  return {
    kind: "gif",
    provider: "klipy",
    id: gif.id,
    url: gif.url,
    preview_url: gif.preview_url,
    ...(gif.mp4_url ? { mp4_url: gif.mp4_url } : {}),
    width: gif.width,
    height: gif.height,
    title: gif.title || null,
  };
}

/** Size of a GIF in a message: at most `maxWidth` × `maxHeight`, ratio kept */
export function fitGif(
  media: Pick<ChatMedia, "width" | "height">,
  maxWidth = 240,
  maxHeight = 200
): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / media.width, maxHeight / media.height);
  return {
    width: Math.max(1, Math.round(media.width * scale)),
    height: Math.max(1, Math.round(media.height * scale)),
  };
}
