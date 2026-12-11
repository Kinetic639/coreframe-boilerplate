import { describe, expect, it } from "vitest";
import { applyReaction, setMessageReactions, type MessagesInfiniteData } from "../cache";
import {
  KLIPY_SEARCH_PLACEHOLDER,
  autocompleteUrl,
  categoriesUrl,
  fitGif,
  gifSearchUrl,
  gifToMedia,
  hideRecentUrl,
  isAllowedGifUrl,
  itemsUrl,
  parseCategories,
  parseGifResponse,
  parseKlipyItem,
  parseTerms,
  recentUrl,
  shareUrl,
  suggestionsUrl,
  type GifResult,
} from "../gif";
import { gifRows } from "@/components/v2/messages/gif-picker";
import { isEmojiOnly } from "@/components/v2/messages/chat-message-parts";
import type { ChatMessage } from "../types";

describe("applyReaction", () => {
  it("adds a user to an emoji and keeps the order", () => {
    expect(applyReaction({ "👍": ["a"] }, "👍", "b", true)).toEqual({ "👍": ["a", "b"] });
    expect(applyReaction(null, "❤️", "a", true)).toEqual({ "❤️": ["a"] });
  });

  it("is idempotent and drops an emoji nobody uses any more", () => {
    const same = { "👍": ["a"] };
    expect(applyReaction(same, "👍", "a", true)).toBe(same);
    expect(applyReaction(same, "👍", "b", false)).toBe(same);
    expect(applyReaction({ "👍": ["a"], "😂": ["b"] }, "👍", "a", false)).toEqual({ "😂": ["b"] });
  });
});

describe("setMessageReactions", () => {
  const msg = { id: "m1", reactions: {} } as unknown as ChatMessage;
  const data: MessagesInfiniteData = {
    pages: [{ messages: [msg], nextCursor: null }],
    pageParams: [null],
  };

  it("changes only the loaded message", () => {
    const next = setMessageReactions(data, "m1", (r) => applyReaction(r, "🙏", "u", true));
    expect(next?.pages[0].messages[0].reactions).toEqual({ "🙏": ["u"] });
    expect(setMessageReactions(data, "other", (r) => r)).toBe(data);
  });
});

describe("GIFs", () => {
  it("accepts https links to the GIF hosts only", () => {
    expect(isAllowedGifUrl("https://static.klipy.com/ii/abc/x.gif")).toBe(true);
    expect(isAllowedGifUrl("https://media.klipy.co/x.gif")).toBe(true);
    expect(isAllowedGifUrl("http://static.klipy.com/x.gif")).toBe(false);
    expect(isAllowedGifUrl("https://klipy.com.evil.test/x.gif")).toBe(false);
    expect(isAllowedGifUrl("javascript:alert(1)")).toBe(false);
  });

  const f = (url: string, width = 300, height = 200) => ({ url, width, height });

  it("reads KLIPY's answer, picks light files and skips items without a usable file", () => {
    const page = parseGifResponse(
      {
        result: true,
        data: {
          current_page: 1,
          has_next: true,
          data: [
            {
              slug: "kot--k1",
              title: "Kot",
              type: "gif",
              file: {
                md: {
                  webp: f("https://static.klipy.com/m.webp"),
                  gif: f("https://static.klipy.com/m.gif"),
                  mp4: f("https://static.klipy.com/m.mp4"),
                },
                sm: { webp: f("https://static.klipy.com/s.webp", 150, 100) },
              },
            },
            {
              slug: "pies--k2",
              type: "gif",
              file: {
                hd: { gif: f("https://static.klipy.com/h.gif", 200, 200) },
                md: { mp4: f("https://evil.test/v.mp4") },
              },
            },
            { slug: "zly--k3", file: { md: { gif: f("https://evil.test/x.gif") } } },
            { slug: "ad--k4", type: "ad", file: {} },
          ],
        },
      },
      "gif"
    );
    expect(page.next).toBe("2");
    expect(page.results).toEqual([
      {
        id: "kot--k1",
        kind: "gif",
        title: "Kot",
        url: "https://static.klipy.com/m.webp",
        preview_url: "https://static.klipy.com/s.webp",
        mp4_url: "https://static.klipy.com/m.mp4",
        width: 300,
        height: 200,
      },
      {
        id: "pies--k2",
        kind: "gif",
        title: "",
        url: "https://static.klipy.com/h.gif",
        preview_url: "https://static.klipy.com/h.gif",
        mp4_url: null,
        width: 200,
        height: 200,
      },
    ]);
    expect(gifToMedia(page.results[0])).toMatchObject({
      kind: "gif",
      provider: "klipy",
      mp4_url: "https://static.klipy.com/m.mp4",
    });
    expect(gifToMedia(page.results[1])).not.toHaveProperty("mp4_url");
    expect(parseGifResponse({ data: { data: [], has_next: false } }).next).toBeNull();
  });

  it("reads stickers and memes as their own kinds, never with a video", () => {
    const item = {
      slug: "s--k",
      file: {
        md: {
          webp: f("https://static.klipy.com/a.webp"),
          png: f("https://static.klipy.com/a.png"),
        },
        sm: { png: f("https://static.klipy.com/b.png", 100, 100) },
      },
    };
    const sticker = parseKlipyItem(item, "sticker");
    expect(sticker).toMatchObject({
      kind: "sticker",
      url: "https://static.klipy.com/a.webp",
      preview_url: "https://static.klipy.com/b.png",
      mp4_url: null,
    });
    expect(gifToMedia(sticker!).kind).toBe("sticker");
    expect(parseKlipyItem(item, "meme")).toMatchObject({ kind: "meme", mp4_url: null });
  });

  it("reads categories and search terms", () => {
    expect(
      parseCategories({
        data: { categories: [{ category: "hello", query: "hello" }, { category: "x" }] },
      })
    ).toEqual([{ name: "hello", query: "hello" }]);
    expect(parseTerms({ data: ["kot", "", 3, "kotek"] })).toEqual(["kot", "kotek"]);
    expect(parseTerms({ data: null })).toEqual([]);
  });

  it("fits a GIF in the message box keeping its ratio", () => {
    expect(fitGif({ width: 480, height: 270 })).toEqual({ width: 240, height: 135 });
    expect(fitGif({ width: 100, height: 400 })).toEqual({ width: 50, height: 200 });
    expect(fitGif({ width: 120, height: 80 })).toEqual({ width: 120, height: 80 });
  });
});

describe("isEmojiOnly", () => {
  it("is true for up to three emoji", () => {
    expect(isEmojiOnly("👍")).toBe(true);
    expect(isEmojiOnly("❤️ 😂")).toBe(true);
    expect(isEmojiOnly("👨‍👩‍👧")).toBe(true);
  });

  it("is false for text, numbers and longer runs", () => {
    expect(isEmojiOnly("ok 👍")).toBe(false);
    expect(isEmojiOnly("12")).toBe(false);
    expect(isEmojiOnly("😂😂😂😂")).toBe(false);
    expect(isEmojiOnly("")).toBe(false);
  });
});

describe("KLIPY requirements", () => {
  const access = { key: "k", customerId: "c1" };
  const f = (url: string, width = 300, height = 200) => ({ url, width, height });

  it("calls KLIPY directly for Trending and Search, with the query as typed", () => {
    const trending = new URL(gifSearchUrl(access, "gif", "  ", "pl"));
    expect(trending.origin + trending.pathname).toBe(
      "https://api.klipy.com/api/v1/k/gifs/trending"
    );
    expect(trending.searchParams.get("q")).toBeNull();
    expect(trending.searchParams.get("customer_id")).toBe("c1");
    expect(trending.searchParams.get("locale")).toBe("pl");

    const search = new URL(gifSearchUrl(access, "meme", "kot!?", "en", "2"));
    expect(search.origin + search.pathname).toBe(
      "https://api.klipy.com/api/v1/k/static-memes/search"
    );
    expect(search.searchParams.get("q")).toBe("kot!?");
    expect(search.searchParams.get("page")).toBe("2");
    expect(new URL(gifSearchUrl(access, "sticker", "", "pl")).pathname).toBe(
      "/api/v1/k/stickers/trending"
    );
  });

  it("builds Share, Recent, Items, categories and search-help URLs", () => {
    expect(shareUrl(access, "sticker", "a--b")).toBe(
      "https://api.klipy.com/api/v1/k/stickers/share/a--b"
    );
    expect(new URL(recentUrl(access, "gif")).pathname).toBe("/api/v1/k/gifs/recent/c1");
    expect(new URL(hideRecentUrl(access, "gif", "x")).searchParams.get("slug")).toBe("x");
    expect(new URL(itemsUrl(access, "meme", ["a", "b"])).searchParams.get("slugs")).toBe("a,b");
    expect(new URL(categoriesUrl(access, "gif", "pl")).pathname).toBe("/api/v1/k/gifs/categories");
    expect(new URL(autocompleteUrl(access, "ko t")).pathname).toBe("/api/v1/k/autocomplete/ko%20t");
    expect(new URL(suggestionsUrl(access, "kot")).pathname).toBe(
      "/api/v1/k/search-suggestions/kot"
    );
  });

  it("keeps media URLs with all their parameters, and KLIPY's order", () => {
    const tracked = "https://static.klipy.com/ii/a/b.webp?cid=x&rid=y&ct=g";
    const item = (n: number) => ({
      slug: `s${n}`,
      file: { md: { webp: f(`${tracked}&n=${n}`, 10 + n, 10) } },
    });
    const page = parseGifResponse({ data: { data: [item(3), item(1), item(2), item(1)] } });
    expect(page.results.map((gif) => gif.id)).toEqual(["s3", "s1", "s2", "s1"]);
    expect(page.results[0].url).toBe(`${tracked}&n=3`);
    expect(page.results[0].preview_url).toBe(`${tracked}&n=3`);
    expect(gifToMedia(page.results[0]).url).toBe(`${tracked}&n=3`);
  });

  it("lays the picker out row by row in the same order", () => {
    const gifs = ["a", "b", "c", "d"].map((id) => ({ id }) as GifResult);
    expect(
      gifRows(gifs)
        .flat()
        .map((gif) => gif.id)
    ).toEqual(["a", "b", "c", "d"]);
    expect(gifRows(gifs, 3).map((row) => row.length)).toEqual([3, 1]);
  });

  it("uses KLIPY's required placeholder word for word", () => {
    expect(KLIPY_SEARCH_PLACEHOLDER).toBe("Search KLIPY");
  });
});
