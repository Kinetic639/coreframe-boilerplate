"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FileText, Loader2, Paperclip, Pencil, Reply, Smile, X } from "lucide-react";
import { toast } from "react-toastify";
import { CompactEditor, type CompactEditorHandle } from "@repo/rich-text/compact-editor";
import { extractPlainText, normalizeRichText } from "@repo/rich-text/rich-text-utils";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { gifToMedia, type GifResult } from "@/lib/messages/gif";
import { useUploadAttachmentsMutation } from "@/hooks/queries/attachments";
import { keepFilesInMemory } from "@/hooks/queries/attachments/direct-upload";
import { useConversation, useMessageChanges, useSendMessage } from "@/hooks/queries/messages";
import { isPlainDocument } from "@/lib/mentions";
import { ENTITY_MENTIONS } from "@/components/v2/mentions/mention-suggestion-list";
import { MentionScopeProvider } from "@/components/v2/mentions/mention-scope";
import type { SlashCommandOptions } from "@repo/rich-text/command";
import { useGamesAvailable } from "@/hooks/queries/games";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { availableCommands, exactCommand, type ChatCommand } from "./commands/chat-commands";
import { useDuelStore } from "@/lib/stores/v2/duel-store";
import { CommandScopeProvider } from "./commands/command-scope";
import { CommandSuggestionList } from "./commands/command-suggestion-list";
import type { PendingChatMessage } from "@/lib/messages/cache";
import { CHAT_MESSAGE_MAX_LENGTH, type ChatErrorCode, type ChatMedia } from "@/lib/messages/types";
import { memberName } from "@/lib/messages/display";
import { useChat } from "./chat-provider";
import { replyExcerpt } from "./chat-message-parts";
import { EmojiPickerPanel } from "./emoji-picker";
import { GifPickerPanel } from "./gif-picker";

const CHAT_TARGET = "chat.conversation";

export interface ChatComposerHandle {
  focus: () => void;
  /** Sends a failed message again (same client id: stored once) */
  retry: (message: PendingChatMessage) => void;
  /** Loads an own message into the box; sending then saves the change */
  edit: (message: PendingChatMessage) => void;
  /** Answers this message: its quote shows above the box until sent or cancelled (Esc) */
  reply: (message: PendingChatMessage) => void;
}

/**
 * Compact message box (one line growing to five): Enter sends, Shift+Enter
 * adds a line, "@" mentions people and objects (the Ctrl+K search), the clip
 * attaches files (uploaded to the conversation first, then sent with the
 * message). Typing pings go to the conversation's channel.
 */
export const ChatComposer = forwardRef<
  ChatComposerHandle,
  {
    conversationId: string;
    onTyping: () => void;
    onStopped: () => void;
    autoFocus?: boolean;
    size?: "compact" | "comfortable";
    /** "/" commands; off in a game's own chat (a lobby is not opened from a lobby) */
    commandsEnabled?: boolean;
  }
>(function ChatComposer(
  { conversationId, onTyping, onStopped, autoFocus, size = "compact", commandsEnabled = true },
  ref
) {
  const t = useTranslations("chat");
  const { meId, orgId } = useChat();
  const send = useSendMessage(meId);
  const { editMessage } = useMessageChanges(orgId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<PendingChatMessage | null>(null);
  // Another conversation in the same box: the answered message is not there
  useEffect(() => setReplyTo(null), [conversationId]);
  const upload = useUploadAttachmentsMutation(CHAT_TARGET, conversationId);
  // Plain text of the draft: enables "Send" and drives the typing pings
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const editorRef = useRef<CompactEditorHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [formattingOpen, setFormattingOpen] = useState(false);
  const addFiles = (picked: File[]) => setFiles((all) => [...all, ...picked].slice(0, 10));
  const [gifOpen, setGifOpen] = useState(false);

  // People of this conversation come first in the "@" list
  const members = useConversation(conversationId).data?.members;
  const mentionScope = useMemo(
    () => ({
      priorityUserIds: new Set(
        (members ?? []).filter((member) => !member.left_at).map((member) => member.user_id)
      ),
    }),
    [members]
  );

  // "/" commands (games); a command clears the box and is never sent
  const gamesAvailable = useGamesAvailable(orgId);
  // A duel needs a conversation of exactly two people
  const duelAvailable = (members ?? []).filter((member) => !member.left_at).length === 2;
  const commands = useMemo(
    () =>
      commandsEnabled ? availableCommands({ games: gamesAvailable, duel: duelAvailable }) : [],
    [commandsEnabled, duelAvailable, gamesAvailable]
  );
  const openGames = useGamesWindowStore((s) => s.open);
  const openDuelSetup = useDuelStore((s) => s.openSetup);
  const runCommand = (command: ChatCommand) => {
    setDraft("");
    onStopped();
    command.run({ conversationId, openGames, openDuel: () => openDuelSetup(conversationId) });
  };
  const runCommandRef = useRef(runCommand);
  const commandsRef = useRef(commands);
  useEffect(() => {
    runCommandRef.current = runCommand;
    commandsRef.current = commands;
  });
  const commandOptions = useMemo<SlashCommandOptions>(
    () => ({
      SuggestionList: CommandSuggestionList,
      onRun: (item) => {
        const command = commandsRef.current.find((c) => c.name === item.id);
        if (command) runCommandRef.current(command);
      },
    }),
    []
  );

  const sendNow = async (
    bodyPlain: string,
    bodyRich: unknown | null,
    attachmentIds: string[],
    clientId: string,
    media: ChatMedia | null = null,
    replyToId: string | null = null
  ) => {
    try {
      await send.mutateAsync({
        conversationId,
        bodyPlain,
        bodyRich,
        attachmentIds,
        clientId,
        media,
        replyToId,
      });
    } catch (error) {
      const code = (error instanceof Error ? error.message : "failed") as ChatErrorCode;
      toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed"));
    }
  };

  const submit = async () => {
    const value = editorRef.current?.getValue() ?? null;
    const body = extractPlainText(value);
    if ((!body && files.length === 0) || upload.isPending) return;
    // "/gra" with the list closed (Esc, or typed fast): still a command, not a message
    const command = !editingId && files.length === 0 ? exactCommand(commands, body) : null;
    if (command) {
      editorRef.current?.clear();
      runCommand(command);
      return;
    }
    // Text only: the plain body is enough; mentions and formatting travel as a document
    const bodyRich = body && value && !isPlainDocument(value) ? value : null;
    if (editingId) {
      if (!body || editMessage.isPending) return;
      try {
        await editMessage.mutateAsync({ messageId: editingId, bodyPlain: body, bodyRich });
        cancelEdit();
      } catch (error) {
        const code = (error instanceof Error ? error.message : "failed") as ChatErrorCode;
        // "invalid" here is the closed edit window (15 minutes)
        toast.error(
          code === "invalid"
            ? t("window.editClosed")
            : t.has(`errors.${code}`)
              ? t(`errors.${code}`)
              : t("errors.failed")
        );
      }
      return;
    }
    let attachmentIds: string[] = [];
    if (files.length > 0) {
      try {
        const uploaded = await upload.mutateAsync(files);
        attachmentIds = uploaded.map((attachment) => attachment.id);
      } catch {
        return; // the upload hook already showed the error; the draft stays
      }
    }
    const replyToId = replyTo?.id ?? null;
    editorRef.current?.clear();
    setDraft("");
    setFiles([]);
    setReplyTo(null);
    onStopped();
    await sendNow(body, bodyRich, attachmentIds, crypto.randomUUID(), null, replyToId);
  };

  /** A picked GIF goes out at once as its own message; the typed draft stays */
  const sendGif = (gif: GifResult) => {
    setGifOpen(false);
    const replyToId = replyTo?.id ?? null;
    setReplyTo(null);
    void sendNow("", null, [], crypto.randomUUID(), gifToMedia(gif), replyToId);
    editorRef.current?.focus();
  };

  const cancelEdit = () => {
    setEditingId(null);
    editorRef.current?.clear();
    setDraft("");
    onStopped();
  };

  useImperativeHandle(ref, () => ({
    focus: () => editorRef.current?.focus(),
    reply: (message) => {
      // Answering replaces an edit in progress (the box holds one or the other)
      if (editingId) cancelEdit();
      setReplyTo(message);
      editorRef.current?.focus();
    },
    edit: (message) => {
      setReplyTo(null);
      setEditingId(message.id);
      setFiles([]);
      editorRef.current?.setValue(
        normalizeRichText(message.body_rich) ?? {
          type: "doc",
          content: [
            {
              type: "paragraph",
              // Lines of a plain message become line breaks of one paragraph
              content: message.body_plain
                .split("\n")
                .flatMap((line, index) => [
                  ...(index > 0 ? [{ type: "hardBreak" }] : []),
                  ...(line ? [{ type: "text", text: line }] : []),
                ]),
            },
          ],
        }
      );
    },
    retry: (message) =>
      void sendNow(
        message.body_plain,
        message.body_rich,
        message.attachment_ids,
        message.client_id ?? crypto.randomUUID(),
        message.media ?? null,
        message.reply_to_id ?? null
      ),
  }));

  const comfortable = size === "comfortable";
  const busy = upload.isPending;
  const replyAuthor = replyTo
    ? replyTo.author_id === meId
      ? t("window.you")
      : (() => {
          const member = members?.find((m) => m.user_id === replyTo.author_id);
          return member ? memberName(member) : t("system.someone");
        })()
    : "";
  const replyText = replyTo ? replyExcerpt(replyTo, t) : null;

  return (
    <div
      className={cn("border-t border-t-primary/20", comfortable ? "p-3" : "p-1.5")}
      onKeyDown={(event) => {
        // Esc drops the answer (an open "@" list or picker closes first)
        if (event.key === "Escape" && replyTo && !event.defaultPrevented) {
          event.preventDefault();
          setReplyTo(null);
        }
      }}
    >
      {replyTo && replyText ? (
        <div
          className="mb-1 flex items-start gap-1.5 rounded border-l-2 border-primary bg-primary/10 py-1 pl-1.5 pr-1 text-[11px]"
          data-testid="composer-reply"
        >
          <Reply className="mt-px size-3 shrink-0 text-primary" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-primary">
              {t("window.replyingTo", { name: replyAuthor })}
            </span>
            <span className="truncate text-muted-foreground">{replyText.text}</span>
          </span>
          <button
            type="button"
            aria-label={t("window.cancelReply")}
            title={t("window.cancelReply")}
            onClick={() => {
              setReplyTo(null);
              editorRef.current?.focus();
            }}
            className="flex size-4 shrink-0 items-center justify-center text-primary hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}
      {editingId ? (
        <div className="mb-1 flex items-center gap-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
          <Pencil className="size-3 shrink-0" />
          <span className="flex-1 truncate">{t("window.editing")}</span>
          <button
            type="button"
            aria-label={t("window.cancelEdit")}
            title={t("window.cancelEdit")}
            onClick={cancelEdit}
            className="hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className="mb-1 flex flex-wrap gap-1">
          {files.map((file, index) => (
            <PickedFile
              key={`${file.name}-${file.size}-${index}`}
              file={file}
              removeLabel={t("window.removeFile")}
              onRemove={() => setFiles((all) => all.filter((_, i) => i !== index))}
            />
          ))}
        </div>
      ) : null}
      <div
        onPaste={(event) => {
          // A screenshot or a copied image pasted into the box is attached
          const pasted = Array.from(event.clipboardData.files);
          if (pasted.length === 0 || editingId) return;
          event.preventDefault();
          addFiles(pasted);
        }}
        onDragOver={(event) => {
          if (!editingId && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          const dropped = Array.from(event.dataTransfer.files);
          if (dropped.length === 0 || editingId) return;
          event.preventDefault();
          addFiles(dropped);
        }}
        className="flex items-end gap-0.5 rounded-md border bg-background px-2 py-[3px] pr-[3px] focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/50"
      >
        <MentionScopeProvider value={mentionScope}>
          <CommandScopeProvider value={commands}>
            <CompactEditor
              ref={editorRef}
              autoFocus={autoFocus}
              maxLength={CHAT_MESSAGE_MAX_LENGTH}
              ariaLabel={t("window.placeholder")}
              placeholder={t("window.placeholder")}
              mention={ENTITY_MENTIONS}
              commands={commandOptions}
              toolbarOpen={formattingOpen}
              onSubmit={() => void submit()}
              onTextChange={(text) => {
                setDraft(text);
                if (text) onTyping();
                else onStopped();
              }}
              className={cn(
                "min-h-6 py-[3px] text-xs leading-[17px]",
                comfortable ? "max-h-[101px] text-[13px] leading-[19px]" : "max-h-[91px]"
              )}
            />
          </CommandScopeProvider>
        </MentionScopeProvider>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void keepFilesInMemory(event.target.files).then(addFiles);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          aria-label={t("window.formatting")}
          title={t("window.formatting")}
          aria-pressed={formattingOpen}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setFormattingOpen((open) => !open)}
          className={cn(
            "flex h-6 shrink-0 items-center justify-center rounded px-1 text-[11px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground",
            formattingOpen && "bg-muted text-foreground"
          )}
        >
          Aa
        </button>
        <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("window.emoji")}
              title={t("window.emoji")}
              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Smile className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="w-auto p-0"
            side="top"
            align="end"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <EmojiPickerPanel
              onSelect={(emoji) => {
                setEmojiOpen(false);
                // Typed at the caret, the box gets the focus back
                editorRef.current?.insertText(emoji);
              }}
            />
          </PopoverContent>
        </Popover>
        <Popover open={gifOpen} onOpenChange={setGifOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              hidden={!!editingId}
              aria-label={t("window.gif")}
              title={t("window.gif")}
              className="flex h-6 shrink-0 items-center justify-center rounded px-1 text-[10px] font-bold tracking-tight text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              GIF
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="w-auto p-0"
            side="top"
            align="end"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <GifPickerPanel onSelect={sendGif} />
          </PopoverContent>
        </Popover>
        <button
          type="button"
          hidden={!!editingId}
          aria-label={t("window.attach")}
          title={t("window.attach")}
          onClick={() => fileRef.current?.click()}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Paperclip className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || (!draft.trim() && files.length === 0)}
          className="flex h-6 shrink-0 items-center gap-1 rounded bg-primary px-2 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : null}
          {busy ? t("window.uploading") : editingId ? t("window.save") : t("window.send")}
        </button>
      </div>
      {comfortable ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          {replyTo ? t("window.hintReply") : t("window.hint")}
        </p>
      ) : null}
    </div>
  );
});

/** A file waiting to be sent: a small preview for images, the name otherwise */
function PickedFile({
  file,
  removeLabel,
  onRemove,
}: {
  file: File;
  removeLabel: string;
  onRemove: () => void;
}) {
  const image = file.type.startsWith("image/");
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file, image]);

  return (
    <span
      className={cn(
        "relative flex max-w-full items-center rounded border bg-muted/50 text-[11px]",
        image ? "size-12 overflow-hidden" : "gap-1 px-1.5 py-0.5"
      )}
      title={file.name}
    >
      {image ? (
        src ? (
          <img src={src} alt={file.name} className="size-full object-cover" />
        ) : null
      ) : (
        <>
          <FileText className="size-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{file.name}</span>
        </>
      )}
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        className={cn(
          "text-muted-foreground hover:text-foreground",
          image &&
            "absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-background/90 shadow-sm"
        )}
      >
        <X className="size-3" />
      </button>
    </span>
  );
}
