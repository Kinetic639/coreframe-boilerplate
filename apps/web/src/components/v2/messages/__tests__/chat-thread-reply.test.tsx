import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatConversationDetail, ChatMessage } from "@/lib/messages/types";
import { ChatThread } from "../chat-thread";

vi.mock("next-intl", () => ({
  useLocale: () => "pl",
  useTranslations: () =>
    Object.assign(
      (key: string, values?: Record<string, unknown>) =>
        values && "name" in values ? `${key}:${values.name}` : key,
      { has: () => true }
    ),
}));
vi.mock("../chat-provider", () => ({ useChat: () => ({ meId: "me", orgId: "org" }) }));
vi.mock("@/hooks/queries/attachments", () => ({
  useAttachmentsQuery: () => ({ data: [], isFetching: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/queries/mentions", () => ({ useMentionAccess: () => () => null }));
vi.mock("@/components/v2/mentions/mention-chip", () => ({ MentionChip: () => null }));

const message = (over: Partial<ChatMessage>): ChatMessage => ({
  id: "x",
  conversation_id: "c1",
  author_id: "anna",
  kind: "text",
  body_plain: "",
  body_rich: null,
  mentions: [],
  attachment_ids: [],
  system_event: null,
  client_id: null,
  created_at: "2026-12-10T09:31:00.000Z",
  edited_at: null,
  deleted_at: null,
  reactions: {},
  media: null,
  ...over,
});

let messages: ChatMessage[] = [
  message({ id: "m1", body_plain: "Dostawa o 11:00" }),
  message({
    id: "m2",
    author_id: "me",
    body_plain: "Przyjmę",
    created_at: "2026-12-10T09:38:00.000Z",
    reply_to_id: "m1",
  }),
];

vi.mock("@/hooks/queries/messages", () => ({
  useMessages: () => ({ messages: messages, isLoading: false, isError: false, hasNextPage: false }),
  useMessageChanges: () => ({ deleteMessage: { mutate: vi.fn() } }),
  useReactToMessage: () => ({ mutate: vi.fn() }),
  useReplyPreview: (_id: string, loaded: unknown) => ({ preview: loaded ?? null, missing: false }),
}));

const conversation = {
  id: "c1",
  organization_id: "org",
  kind: "group",
  name: "Magazyn",
  created_by: "me",
  created_at: "",
  members: [
    {
      user_id: "me",
      first_name: "Ja",
      last_name: null,
      email: null,
      avatar_url: null,
      role: "owner",
      last_read_at: "",
    },
    {
      user_id: "anna",
      first_name: "Anna",
      last_name: "Kowalska",
      email: null,
      avatar_url: null,
      role: "member",
      last_read_at: "",
    },
  ],
} as ChatConversationDetail;

describe("ChatThread replies", () => {
  it("quotes the answered message and answers from the hover bar", () => {
    const onReply = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <ChatThread
        conversationId="c1"
        conversation={conversation}
        typing={[]}
        onRetry={vi.fn()}
        onReply={onReply}
      />
    );
    const quote = screen.getByTestId("reply-quote");
    expect(quote.textContent).toContain("Anna Kowalska");
    expect(quote.textContent).toContain("Dostawa o 11:00");

    fireEvent.click(quote);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    const replyButtons = screen.getAllByRole("button", { name: "window.reply" });
    expect(replyButtons).toHaveLength(2);
    fireEvent.click(replyButtons[0]);
    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }));
  });
});

describe("ChatThread scrolling", () => {
  // jsdom has no scrollTo
  Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
    if (typeof options === "object" && options.top !== undefined) this.scrollTop = options.top;
  } as Element["scrollTo"];
  const renderThread = () =>
    render(
      <ChatThread conversationId="c1" conversation={conversation} typing={[]} onRetry={vi.fn()} />
    );
  const scrollBox = () => screen.getByTestId("chat-thread");
  /** jsdom has no layout: give the box a height and put the reader somewhere */
  const layout = (el: HTMLElement, scrollTop: number) => {
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 300 });
    el.scrollTop = scrollTop;
    fireEvent.scroll(el);
  };

  it("scrolled up: a new message offers a button instead of jumping", () => {
    const { rerender } = renderThread();
    const el = scrollBox();
    layout(el, 100);
    messages = [
      ...messages,
      message({ id: "m3", body_plain: "Nowa", created_at: "2026-12-10T09:40:00.000Z" }),
    ];
    rerender(
      <ChatThread conversationId="c1" conversation={conversation} typing={[]} onRetry={vi.fn()} />
    );
    expect(el.scrollTop).toBe(100);
    const button = screen.getByTestId("chat-scroll-bottom");
    expect(button.textContent).toContain("window.newMessages");
    fireEvent.click(button);
    expect(el.scrollTop).toBe(1000);
  });

  it("my own message brings me to the bottom even when scrolled up", () => {
    const { rerender } = renderThread();
    const el = scrollBox();
    layout(el, 100);
    messages = [
      ...messages,
      message({
        id: "m4",
        author_id: "me",
        body_plain: "Moja",
        created_at: "2026-12-10T09:41:00.000Z",
      }),
    ];
    rerender(
      <ChatThread conversationId="c1" conversation={conversation} typing={[]} onRetry={vi.fn()} />
    );
    expect(el.scrollTop).toBe(1000);
  });
});
