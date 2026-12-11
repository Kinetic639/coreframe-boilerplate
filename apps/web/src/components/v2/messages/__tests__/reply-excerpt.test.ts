import { describe, expect, it } from "vitest";
import { replyExcerpt } from "../chat-message-parts";

const t = ((key: string) => key) as unknown as Parameters<typeof replyExcerpt>[1];
const base = { body_plain: "", media: null, attachment_ids: [] as string[], deleted_at: null };

describe("replyExcerpt (quote of the answered message)", () => {
  it("shows the text on one line", () => {
    expect(replyExcerpt({ ...base, body_plain: "Dostawa\n  o 11:00 " }, t)).toEqual({
      text: "Dostawa o 11:00",
      kind: "text",
    });
  });

  it("names a GIF, files and a deleted message", () => {
    const gif = {
      kind: "gif" as const,
      provider: "giphy" as const,
      id: "1",
      url: "https://media.giphy.com/a.gif",
      width: 10,
      height: 10,
    };
    expect(replyExcerpt({ ...base, media: gif }, t)).toEqual({
      text: "window.quoteGif",
      kind: "gif",
    });
    expect(replyExcerpt({ ...base, media: { ...gif, kind: "sticker" as const } }, t).text).toBe(
      "window.quoteSticker"
    );
    expect(replyExcerpt({ ...base, media: { ...gif, kind: "meme" as const } }, t).text).toBe(
      "window.quoteMeme"
    );
    expect(replyExcerpt({ ...base, attachment_ids: ["a"] }, t)).toEqual({
      text: "window.quoteFile",
      kind: "file",
    });
    expect(
      replyExcerpt({ ...base, body_plain: "x", deleted_at: "2026-12-10T10:00:00Z" }, t)
    ).toEqual({ text: "window.quoteDeleted", kind: "deleted" });
  });
});
