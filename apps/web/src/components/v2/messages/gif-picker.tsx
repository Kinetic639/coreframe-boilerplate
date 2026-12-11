"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Search } from "lucide-react";
import { registerGifShare, useGifSearch } from "@/hooks/queries/messages";
import { KLIPY_SEARCH_PLACEHOLDER, type GifResult } from "@/lib/messages/gif";

const SEARCH_DELAY_MS = 350;

/** Results in rows of two, kept in KLIPY's order (left to right, top to bottom) */
export function gifRows(gifs: GifResult[]): GifResult[][] {
  const rows: GifResult[][] = [];
  for (let index = 0; index < gifs.length; index += 2) rows.push(gifs.slice(index, index + 2));
  return rows;
}

/**
 * GIF search (Trending until something is typed) in rows of two small
 * previews; picking one sends it at once, like Messenger. The browser asks
 * KLIPY directly and shows every result in the order KLIPY returned it; the
 * placeholder is KLIPY's required "Search KLIPY" in every language.
 */
export function GifPickerPanel({ onSelect }: { onSelect: (gif: GifResult) => void }) {
  const t = useTranslations("chat.gif");
  const locale = useLocale();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const gifLocale = locale === "en" ? "en" : "pl";
  const { search, keyError, key } = useGifSearch(query, gifLocale, true);
  const gifs = search.data?.pages.flatMap((page) => page.results) ?? [];
  const error = keyError ?? search.error?.message;
  const pick = (gif: GifResult) => {
    registerGifShare(key, gif.id, query, gifLocale);
    onSelect(gif);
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

  const rows = gifRows(gifs);

  return (
    <div className="flex h-[360px] w-[296px] flex-col" data-testid="gif-picker">
      <div className="relative mx-2 mt-2">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
        <input
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={KLIPY_SEARCH_PLACEHOLDER}
          aria-label={t("search")}
          className="h-7 w-full rounded-md border bg-background pl-6 pr-2 text-xs outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/50"
        />
      </div>
      {/* KLIPY's official "Powered by KLIPY" mark, beside the search, while the picker is open */}
      <div className="mx-2 mb-1 mt-1 flex justify-end" data-testid="gif-powered-by-klipy">
        <img
          src="/brand/klipy/powered-by-klipy-gray.svg"
          alt={t("poweredBy")}
          className="h-2.5 w-auto dark:hidden"
        />
        <img
          src="/brand/klipy/powered-by-klipy-white.svg"
          alt={t("poweredBy")}
          className="hidden h-2.5 w-auto opacity-80 dark:block"
        />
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
        ) : search.isLoading || !key ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : gifs.length === 0 ? (
          <p className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-1.5" data-testid="gif-results">
              {rows.map((row, rowIndex) => (
                <div key={rowIndex} className="flex gap-1.5">
                  {row.map((gif, index) => (
                    <button
                      key={`${rowIndex}-${index}`}
                      type="button"
                      title={gif.title || undefined}
                      onClick={() => pick(gif)}
                      className="min-w-0 overflow-hidden rounded-md bg-muted outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      // Widths follow each GIF's ratio, so a row has one height and nothing is cropped
                      style={{
                        flex: `${gif.width / gif.height} 1 0%`,
                        aspectRatio: `${gif.width} / ${gif.height}`,
                      }}
                    >
                      <img
                        src={gif.preview_url}
                        alt={gif.title}
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    </button>
                  ))}
                  {/* A lone last GIF keeps the size of half a row */}
                  {row.length === 1 ? <div aria-hidden style={{ flex: "1 1 0%" }} /> : null}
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
