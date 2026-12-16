import { Extension, type Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Uploads a file the user pasted, dropped or picked and returns the address it
 * is served from (an app route or a public URL). The app decides where files
 * live and who can read them; it shows its own error message and throws.
 */
export type RichTextFileUploader = (file: File) => Promise<{ url: string; name?: string }>;

/** Images: shown at the text's width at most, with their name as the alternative text. */
export const RichTextImage = Image.configure({
  inline: false,
  allowBase64: false,
  HTMLAttributes: { class: "rt-image", loading: "lazy" },
});

function isImage(file: File) {
  return file.type.startsWith("image/");
}

/**
 * Uploads the files one by one and puts each at `at` (or the cursor): an
 * image as a picture, any other file as a link with its name.
 */
/** Files being uploaded right now (the editor shows "Uploading…" while it is above 0). */
export function uploadingCount(editor: Editor): number {
  const storage = (editor.storage as unknown as Record<string, { uploading?: number } | undefined>)
    .fileDrop;
  return storage?.uploading ?? 0;
}

function setUploading(editor: Editor, delta: number) {
  if (editor.isDestroyed) return;
  const storage = (editor.storage as unknown as Record<string, { uploading?: number } | undefined>)
    .fileDrop;
  if (!storage) return;
  storage.uploading = Math.max(0, (storage.uploading ?? 0) + delta);
  // An empty transaction so that useEditorState readers see the new count
  editor.view.dispatch(editor.state.tr.setMeta("rtUploading", storage.uploading));
}

export async function uploadFilesInto(
  editor: Editor,
  files: File[],
  upload: RichTextFileUploader,
  at?: number
) {
  let pos = at;
  for (const file of files) {
    let result: { url: string; name?: string };
    setUploading(editor, 1);
    try {
      result = await upload(file);
    } catch {
      continue;
    } finally {
      setUploading(editor, -1);
    }
    if (editor.isDestroyed) return;
    const name = result.name ?? file.name;
    const content = isImage(file)
      ? { type: "image", attrs: { src: result.url, alt: name, title: name } }
      : {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: `📎 ${name}`,
              marks: [{ type: "link", attrs: { href: result.url } }],
            },
          ],
        };
    const chain = editor.chain().focus();
    if (pos !== undefined && pos <= editor.state.doc.content.size) {
      chain.insertContentAt(pos, content);
    } else {
      chain.insertContent(content);
    }
    chain.run();
    pos = undefined;
  }
}

/** Opens the system file picker and uploads what was chosen. */
export function pickAndUploadFiles(editor: Editor, upload: RichTextFileUploader, accept?: string) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  if (accept) input.accept = accept;
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    if (files.length) void uploadFilesInto(editor, files, upload);
  });
  input.click();
}

interface FileDropOptions {
  upload: RichTextFileUploader | null;
}

/** Pasting or dropping files (screenshots, photos, PDFs) uploads them. */
export const FileDrop = Extension.create<FileDropOptions>({
  name: "fileDrop",

  addOptions() {
    return { upload: null };
  },

  addStorage() {
    return { uploading: 0 };
  },

  addProseMirrorPlugins() {
    const upload = this.options.upload;
    const editor = this.editor;
    if (!upload) return [];
    return [
      new Plugin({
        key: new PluginKey("fileDrop"),
        props: {
          handlePaste: (_view, event) => {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (!files.length) return false;
            event.preventDefault();
            void uploadFilesInto(editor, files, upload);
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            if (moved) return false;
            const files = Array.from(event.dataTransfer?.files ?? []);
            if (!files.length) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void uploadFilesInto(editor, files, upload, at);
            return true;
          },
        },
      }),
    ];
  },
});
