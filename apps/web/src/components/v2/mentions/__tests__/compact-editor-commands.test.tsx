import { createRef, forwardRef, useImperativeHandle } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CompactEditor, type CompactEditorHandle } from "@repo/rich-text/compact-editor";
import type {
  SlashCommandItem,
  SlashCommandOptions,
  SuggestionListHandle,
  SuggestionListProps,
} from "@repo/rich-text/command";
import { extractPlainText } from "@repo/rich-text/rich-text-utils";

/** Stand-in for the app's list: "gra" only; Enter picks it */
const TestList = forwardRef<SuggestionListHandle, SuggestionListProps<SlashCommandItem>>(
  function TestList({ query, onSelect, onClose }, ref) {
    const match = "gra".startsWith(query);
    useImperativeHandle(ref, () => ({
      onKeyDown: (event) => {
        if (event.key !== "Enter") return false;
        if (!match) {
          onClose();
          return false;
        }
        onSelect({ id: "gra" });
        return true;
      },
    }));
    return <div data-testid="command-list">query:{query}</div>;
  }
);

beforeAll(() => {
  const rect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  Range.prototype.getBoundingClientRect = rect;
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null }) as unknown as DOMRectList;
  Element.prototype.scrollIntoView = vi.fn();
  document.elementFromPoint = () => null;
});

async function setup() {
  const ref = createRef<CompactEditorHandle>();
  const onSubmit = vi.fn();
  const onRun = vi.fn();
  const commands: SlashCommandOptions = { SuggestionList: TestList, onRun };
  render(<CompactEditor ref={ref} ariaLabel="message" commands={commands} onSubmit={onSubmit} />);
  const box = await screen.findByRole("textbox", { name: "message" });
  const type = (text: string) =>
    act(() => {
      box.focus();
      (
        box as unknown as { editor: { commands: { insertContent: (t: string) => void } } }
      ).editor.commands.insertContent(text);
    });
  const press = (key: string) =>
    act(() => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  return { ref, onSubmit, onRun, type, press };
}

describe("CompactEditor with / commands", () => {
  it("opens the list for / at the start and runs the picked command without sending", async () => {
    const { ref, onSubmit, onRun, type, press } = await setup();
    type("/gr");
    await waitFor(() => expect(screen.getByTestId("command-list").textContent).toBe("query:gr"));
    press("Enter");
    expect(onRun).toHaveBeenCalledWith({ id: "gra" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(extractPlainText(ref.current!.getValue())).toBe("");
  });

  it("does not open for / later in the message", async () => {
    const { type } = await setup();
    type("a /gr");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("command-list")).toBeNull();
  });

  it("sends /text that matches no command", async () => {
    const { onSubmit, onRun, type, press } = await setup();
    type("/zz");
    // The list mounts on the next render; a person sees it before pressing Enter
    await waitFor(() => expect(screen.getByTestId("command-list").textContent).toBe("query:zz"));
    press("Enter");
    expect(onRun).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
