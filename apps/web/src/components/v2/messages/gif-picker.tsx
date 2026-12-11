"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock, Loader2, Search, TrendingUp, X } from "lucide-react";
import {
  registerGifShare,
  useGifSearch,
  useHideRecent,
  useKlipyCategories,
  useKlipyTerms,
  type KlipyFeed,
} from "@/hooks/queries/messages";
import { KLIPY_SEARCH_PLACEHOLDER, type GifResult, type KlipyKind } from "@/lib/messages/gif";
import { cn } from "@/lib/utils";

const SEARCH_DELAY_MS = 350;

/** Results in rows, kept in KLIPY's order (left to right, top to bottom) */
export function gifRows(gifs: GifResult[], perRow = 2): GifResult[][] {
  const rows: GifResult[][] = [];
  for (let index = 0; index < gifs.length; index += perRow) {
    rows.push(gifs.slice(index, index + perRow));
  }
  return rows;
}

const TABS: { kind: KlipyKind; label: "tabGif" | "tabSticker" | "tabMeme" }[] = [
  { kind: "gif", label: "tabGif" },
  { kind: "sticker", label: "tabSticker" },
  { kind: "meme", label: "tabMeme" },
];

function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-primary",
        active
          ? "border-primary/50 bg-primary/10 text-foreground"
          : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}

/**
 * KLIPY picker for chat: GIFs, stickers and memes in separate tabs, each with
 * Trending (until something is typed), Search, the user's Recent list and
 * KLIPY's categories; KLIPY's autocomplete while typing and related searches
 * after. Picking an item sends it at once, like Messenger. The browser asks
 * KLIPY directly and shows every Search and Trending result in KLIPY's order;
 * the placeholder is KLIPY's required "Search KLIPY" in every language.
 */
export function GifPickerPanel({ onSelect }: { onSelect: (gif: GifResult) => void }) {
  const t = useTranslations("chat.gif");
  const locale = useLocale();
  const pickerLocale = locale === "en" ? "en" : "pl";
  const [kind, setKind] = useState<KlipyKind>("gif");
  const [feed, setFeed] = useState<KlipyFeed>("browse");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const { search, accessError, access } = useGifSearch(kind, query, pickerLocale, feed, true);
  const categories = useKlipyCategories(access, kind, pickerLocale);
  const typing = text.trim() !== query;
  const autocomplete = useKlipyTerms(access, "autocomplete", typing ? text : "");
  const suggestions = useKlipyTerms(access, "suggestions", feed === "browse" ? query : "");
  const hideRecent = useHideRecent(access, kind, pickerLocale);

  const gifs = search.data?.pages.flatMap((page) => page.results) ?? [];
  const error = accessError ?? search.error?.message;

  const pick = (gif: GifResult) => {
    registerGifShare(access, gif, feed === "browse" ? query : "");
    onSelect(gif);
  };
  const runSearch = (value: string) => {
    setFeed("browse");
    setText(value);
    setQuery(value.trim());
    inputRef.current?.focus();
  };

  // The next page loads when the end of the list comes into view
  const endRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = search;
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const sticker = kind === "sticker";
  const rows = gifRows(gifs, sticker ? 3 : 2);

  // One row of chips under the search: completions while typing, related
  // searches after a search, otherwise Recent / Trending / categories
  const terms = typing ? (autocomplete.data ?? []) : query ? (suggestions.data ?? []) : [];

  return (
    <div className="flex h-[400px] w-[320px] flex-col" data-testid="gif-picker">
      <div className="relative mx-2 mt-2">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          autoFocus
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value.trim()) setFeed("browse");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              setQuery(text.trim());
            }
          }}
          placeholder={KLIPY_SEARCH_PLACEHOLDER}
          aria-label={t("search")}
          className="h-7 w-full rounded-md border bg-background pl-6 pr-6 text-xs outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/50"
        />
        {text ? (
          <button
            type="button"
            onClick={() => runSearch("")}
            aria-label={t("clear")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        ) : null}
      </div>

      <div className="mx-2 mt-1.5 flex items-center justify-between gap-2">
        <div role="tablist" aria-label={t("tabs")} className="flex rounded-md bg-muted p-0.5">
          {TABS.map((tab) => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              aria-selected={kind === tab.kind}
              data-testid={`klipy-tab-${tab.kind}`}
              onClick={() => setKind(tab.kind)}
              className={cn(
                "h-5 rounded px-2 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary",
                kind === tab.kind
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
        {/* KLIPY's official "Powered by KLIPY" mark, beside the search, while the picker is open */}
        <div className="flex shrink-0" data-testid="gif-powered-by-klipy">
          {/* eslint-disable-next-line @next/next/no-img-element -- our own static SVG */}
          <img
            src="/brand/klipy/powered-by-klipy-gray.svg"
            alt={t("poweredBy")}
            className="h-2.5 w-auto dark:hidden"
          />
          {/* eslint-disable-next-line @next/next/no-img-element -- our own static SVG */}
          <img
            src="/brand/klipy/powered-by-klipy-white.svg"
            alt={t("poweredBy")}
            className="hidden h-2.5 w-auto opacity-80 dark:block"
          />
        </div>
      </div>

      <div
        className="mx-2 mt-1.5 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none]"
        aria-label={text ? t("suggestions") : t("categories")}
        data-testid="klipy-chips"
      >
        {text ? (
          <>
            {!typing && query && terms.length > 0 ? (
              <span className="flex h-6 shrink-0 items-center text-[11px] text-muted-foreground">
                {t("related")}:
              </span>
            ) : null}
            {terms.map((term) => (
              <Chip key={term} onClick={() => runSearch(term)}>
                {term}
              </Chip>
            ))}
          </>
        ) : (
          <>
            <Chip
              active={feed === "recent"}
              onClick={() => setFeed("recent")}
              testId="klipy-recent"
            >
              <Clock className="size-3" />
              {t("recent")}
            </Chip>
            <Chip
              active={feed === "browse" && !query}
              onClick={() => runSearch("")}
              testId="klipy-trending"
            >
              <TrendingUp className="size-3" />
              {t("trending")}
            </Chip>
            {(categories.data ?? []).map((category) => (
              <Chip key={category.query} onClick={() => runSearch(category.query)}>
                {category.name}
              </Chip>
            ))}
          </>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {error === "not_configured" ? (
          <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
            {t("notConfigured")}
          </p>
        ) : error ? (
          <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
            {error === "rate_limited" ? t("rateLimited") : t("failed")}
          </p>
        ) : search.isLoading || !access ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : gifs.length === 0 ? (
          <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
            {feed === "recent" ? t("recentEmpty") : t("empty")}
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-1.5" data-testid="gif-results">
              {rows.map((row, rowIndex) => (
                <div key={rowIndex} className="flex gap-1.5">
                  {row.map((gif, index) => (
                    <div
                      key={`${rowIndex}-${index}`}
                      className="group relative min-w-0"
                      // Widths follow each item's ratio, so a row has one height and nothing is
                      // cropped; stickers sit in equal square cells
                      style={
                        sticker
                          ? { flex: "1 1 0%", aspectRatio: "1 / 1" }
                          : {
                              flex: `${gif.width / gif.height} 1 0%`,
                              aspectRatio: `${gif.width} / ${gif.height}`,
                            }
                      }
                    >
                      <button
                        type="button"
                        title={gif.title || undefined}
                        onClick={() => pick(gif)}
                        data-testid="klipy-item"
                        className={cn(
                          "size-full overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary",
                          sticker ? "p-1 hover:bg-muted" : "bg-muted"
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- KLIPY media must load straight from its CDN */}
                        <img
                          src={gif.preview_url}
                          alt={gif.title}
                          loading="lazy"
                          decoding="async"
                          className={cn("size-full", sticker ? "object-contain" : "object-cover")}
                        />
                      </button>
                      {feed === "recent" ? (
                        <button
                          type="button"
                          onClick={() => hideRecent(gif.id)}
                          aria-label={t("removeRecent")}
                          title={t("removeRecent")}
                          className="absolute right-1 top-1 hidden rounded-full bg-background/90 p-0.5 text-muted-foreground shadow-sm hover:text-foreground focus-visible:flex group-hover:flex"
                        >
                          <X className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {/* A short last row keeps the size of a full one */}
                  {Array.from({ length: (sticker ? 3 : 2) - row.length }, (_, index) => (
                    <div key={`pad-${index}`} aria-hidden style={{ flex: "1 1 0%" }} />
                  ))}
                </div>
              ))}
            </div>
            <div ref={endRef} className="flex h-6 items-center justify-center">
              {isFetchingNextPage ? (
                <Loader2 className="size-3 animate-spin text-muted-foreground" />
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
