import type { ChatMedia, ChatMediaKind } from "./types";

/**
 * GIFs, stickers and memes in chat come from KLIPY's API
 * (docs.klipy.com). KLIPY's integration requirements
 * (docs.klipy.com/integration-requirements) are followed as written:
 * - API calls and media loads go straight from the user's browser to
 *   api.klipy.com and static*.klipy.com, never through our server or a cache;
 * - media URLs are used exactly as returned (no rewriting, no trimmed params);
 * - Search and Trending results are shown in the order and number returned;
 * - each content type has its own tab and grid; nothing from other providers;
 * - the search field's placeholder is "Search KLIPY".
 * A sent item is stored as the links KLIPY returned (chat_messages.media),
 * never copied to storage. Our server only hands the key to signed-in users,
 * with an anonymous per-user customer_id (personalisation and "Recent").
 */

const KLIPY_API = "https://api.klipy.com/api/v1";
/** Required by KLIPY's attribution guidelines, word for word, in every language */
export const KLIPY_SEARCH_PLACEHOLDER = "Search KLIPY";
export const GIF_PAGE_SIZE = 24;
/** KLIPY's own rating filter (an API parameter, not filtering on our side) */
const CONTENT_FILTER = "medium";

export const KLIPY_KINDS = ["gif", "sticker", "meme"] as const satisfies readonly ChatMediaKind[];
export type KlipyKind = (typeof KLIPY_KINDS)[number];

/** API path segment and the formats we ask for, per content type */
const KIND_API: Record<KlipyKind, { segment: string; formats: string }> = {
  gif: { segment: "gifs", formats: "gif,webp,mp4,jpg" },
  sticker: { segment: "stickers", formats: "gif,webp,png" },
  meme: { segment: "static-memes", formats: "webp,png" },
};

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

/** Connection details the picker gets from our server */
export interface KlipyAccess {
  key: string;
  /** Anonymous, stable per user (a hash, never the user id itself) */
  customerId: string;
}

/** One result of a KLIPY search, ready to send */
export interface GifResult {
  /** KLIPY slug: identifies the item for Share, Recent and Items */
  id: string;
  kind: KlipyKind;
  title: string;
  /** Shown in the message: an animated WebP/GIF, a transparent sticker or a still meme */
  url: string;
  /** Small version for the picker grid */
  preview_url: string;
  /** GIFs only: the same animation as a looping video (smaller, smoother) */
  mp4_url: string | null;
  width: number;
  height: number;
}

export interface GifSearchPage {
  results: GifResult[];
  /** Next page number, null at the end */
  next: string | null;
}

export interface KlipyCategory {
  name: string;
  query: string;
}

function base(access: KlipyAccess, kind: KlipyKind) {
  return `${KLIPY_API}/${encodeURIComponent(access.key)}/${KIND_API[kind].segment}`;
}

function klipyLocale(locale: string) {
  return locale === "en" ? "us" : "pl";
}

/** KLIPY Search (with a query) or Trending (without one) URL, called from the browser */
export function gifSearchUrl(
  access: KlipyAccess,
  kind: KlipyKind,
  query: string,
  locale: string,
  page?: string | null
): string {
  const q = query.trim().slice(0, 100);
  const url = new URL(`${base(access, kind)}/${q ? "search" : "trending"}`);
  // The query goes as typed, which KLIPY asks for (punctuation included)
  if (q) url.searchParams.set("q", q);
  url.searchParams.set("page", page || "1");
  url.searchParams.set("per_page", String(GIF_PAGE_SIZE));
  url.searchParams.set("customer_id", access.customerId);
  url.searchParams.set("locale", klipyLocale(locale));
  url.searchParams.set("content_filter", CONTENT_FILTER);
  url.searchParams.set("format_filter", KIND_API[kind].formats);
  return url.toString();
}

/** The user's recently sent items of this type, kept by KLIPY */
export function recentUrl(access: KlipyAccess, kind: KlipyKind, page?: string | null): string {
  const url = new URL(`${base(access, kind)}/recent/${encodeURIComponent(access.customerId)}`);
  url.searchParams.set("page", page || "1");
  url.searchParams.set("per_page", String(GIF_PAGE_SIZE));
  return url.toString();
}

/** Removes one item from the user's Recent list (DELETE) */
export function hideRecentUrl(access: KlipyAccess, kind: KlipyKind, slug: string): string {
  const url = new URL(`${base(access, kind)}/recent/${encodeURIComponent(access.customerId)}`);
  url.searchParams.set("slug", slug);
  return url.toString();
}

/** Items by slug, fresh from KLIPY (used to show the locally kept Recent list) */
export function itemsUrl(access: KlipyAccess, kind: KlipyKind, slugs: string[]): string {
  const url = new URL(`${base(access, kind)}/items`);
  url.searchParams.set("slugs", slugs.join(","));
  return url.toString();
}

/** Share Trigger (POST, body { customer_id, q }): tells KLIPY an item was sent */
export function shareUrl(access: KlipyAccess, kind: KlipyKind, slug: string): string {
  return `${base(access, kind)}/share/${encodeURIComponent(slug)}`;
}

export function categoriesUrl(access: KlipyAccess, kind: KlipyKind, locale: string): string {
  const url = new URL(`${base(access, kind)}/categories`);
  url.searchParams.set("locale", klipyLocale(locale));
  return url.toString();
}

/** Completions of a partly typed search */
export function autocompleteUrl(access: KlipyAccess, partial: string): string {
  const url = new URL(
    `${KLIPY_API}/${encodeURIComponent(access.key)}/autocomplete/${encodeURIComponent(partial.trim().slice(0, 100))}`
  );
  url.searchParams.set("limit", "6");
  return url.toString();
}

/** Related searches for a finished search */
export function suggestionsUrl(access: KlipyAccess, query: string): string {
  const url = new URL(
    `${KLIPY_API}/${encodeURIComponent(access.key)}/search-suggestions/${encodeURIComponent(query.trim().slice(0, 100))}`
  );
  url.searchParams.set("limit", "6");
  return url.toString();
}

interface KlipyFile {
  url?: string;
  width?: number;
  height?: number;
}

type KlipySizes = Record<string, Record<string, KlipyFile | undefined> | undefined>;

interface KlipyItem {
  slug?: string;
  title?: string;
  type?: string;
  file?: KlipySizes;
}

/** The first usable file among size/format pairs, in order of preference */
function pick(file: KlipySizes | undefined, choices: [string, string][]): KlipyFile | null {
  for (const [size, format] of choices) {
    const candidate = file?.[size]?.[format];
    if (candidate?.url && isAllowedGifUrl(candidate.url) && candidate.width && candidate.height) {
      return candidate;
    }
  }
  return null;
}

const FULL: Record<KlipyKind, [string, string][]> = {
  // An animated WebP is about a third of the same GIF; GIF stays as the fallback
  gif: [
    ["md", "webp"],
    ["md", "gif"],
    ["sm", "webp"],
    ["sm", "gif"],
    ["hd", "gif"],
  ],
  // Transparent: animated WebP or GIF, PNG for still stickers
  sticker: [
    ["md", "webp"],
    ["md", "gif"],
    ["md", "png"],
    ["sm", "webp"],
    ["sm", "png"],
  ],
  meme: [
    ["md", "webp"],
    ["md", "png"],
    ["hd", "webp"],
    ["hd", "png"],
    ["sm", "webp"],
  ],
};

const PREVIEW: Record<KlipyKind, [string, string][]> = {
  gif: [
    ["sm", "webp"],
    ["sm", "gif"],
    ["xs", "webp"],
    ["xs", "gif"],
    ["md", "webp"],
  ],
  sticker: [
    ["sm", "webp"],
    ["sm", "gif"],
    ["sm", "png"],
    ["xs", "webp"],
    ["md", "webp"],
  ],
  meme: [
    ["sm", "webp"],
    ["sm", "png"],
    ["xs", "webp"],
    ["md", "webp"],
  ],
};

/** One KLIPY item → a result, or null when it has no file that can be shown */
export function parseKlipyItem(item: KlipyItem, kind: KlipyKind): GifResult | null {
  if (!item?.slug) return null;
  const full = pick(item.file, FULL[kind]);
  const preview = pick(item.file, PREVIEW[kind]) ?? full;
  if (!full || !preview) return null;
  const video =
    kind === "gif"
      ? pick(item.file, [
          ["md", "mp4"],
          ["sm", "mp4"],
          ["hd", "mp4"],
        ])
      : null;
  return {
    id: item.slug.slice(0, 200),
    kind,
    title: (item.title ?? "").slice(0, 200),
    url: full.url!,
    preview_url: preview.url!,
    mp4_url: video?.url ?? null,
    width: Math.min(Math.max(Math.round(full.width!), 1), 4096),
    height: Math.min(Math.max(Math.round(full.height!), 1), 4096),
  };
}

/**
 * A KLIPY list answer (Search, Trending, Recent, Items) → results in KLIPY's
 * order. Nothing is sorted, deduplicated or filtered here; an item is left out
 * only when it has no file that can be shown at all (no https URL on a KLIPY
 * host, no size) or is not content (an ad slot; ads are off for our key).
 */
export function parseGifResponse(body: unknown, kind: KlipyKind = "gif"): GifSearchPage {
  const raw = body as {
    data?: { data?: KlipyItem[]; has_next?: boolean; current_page?: number };
  } | null;
  const results: GifResult[] = [];
  for (const item of raw?.data?.data ?? []) {
    if (item?.type === "ad") continue;
    const result = parseKlipyItem(item, kind);
    if (result) results.push(result);
  }
  const page = Number(raw?.data?.current_page ?? 1);
  const next = raw?.data?.has_next && Number.isFinite(page) ? String(page + 1) : null;
  return { results, next };
}

export function parseCategories(body: unknown): KlipyCategory[] {
  const raw = body as {
    data?: { categories?: { category?: string; query?: string }[] };
  } | null;
  return (raw?.data?.categories ?? [])
    .filter((c) => typeof c?.query === "string" && c.query.trim())
    .map((c) => ({ name: (c.category || c.query)!.slice(0, 60), query: c.query!.slice(0, 100) }));
}

export function parseTerms(body: unknown): string[] {
  const raw = body as { data?: unknown } | null;
  return Array.isArray(raw?.data)
    ? raw!.data.filter((term): term is string => typeof term === "string" && !!term.trim())
    : [];
}

export function gifToMedia(gif: GifResult): ChatMedia {
  return {
    kind: gif.kind,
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

/** Largest size a sent item takes in the chat, per type */
export const MEDIA_BOX: Record<ChatMediaKind, { width: number; height: number }> = {
  gif: { width: 240, height: 200 },
  sticker: { width: 140, height: 140 },
  meme: { width: 240, height: 260 },
};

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
