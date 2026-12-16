"use client";

import { useLocale } from "next-intl";

/** Every text the editor shows: buttons, menus, hints. Polish and English ship with the package. */
export interface RichTextLabels {
  undo: string;
  redo: string;
  textStyle: string;
  paragraph: string;
  heading1: string;
  heading2: string;
  heading3: string;
  bold: string;
  italic: string;
  underline: string;
  strikethrough: string;
  code: string;
  color: string;
  textColor: string;
  highlight: string;
  defaultColor: string;
  noHighlight: string;
  colors: Record<RichTextColor, string>;
  bulletList: string;
  orderedList: string;
  taskList: string;
  blockquote: string;
  indent: string;
  outdent: string;
  align: string;
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  link: string;
  linkPlaceholder: string;
  linkApply: string;
  linkRemove: string;
  linkOpen: string;
  insert: string;
  table: string;
  horizontalRule: string;
  codeBlock: string;
  callout: string;
  calloutVariants: Record<CalloutVariant, string>;
  details: string;
  detailsSummary: string;
  image: string;
  imageUrlPlaceholder: string;
  imageUpload: string;
  attachment: string;
  tableOfContents: string;
  tableOfContentsEmpty: string;
  emoji: string;
  more: string;
  back: string;
  searchReplace: string;
  searchPlaceholder: string;
  replacePlaceholder: string;
  replace: string;
  replaceAll: string;
  previousMatch: string;
  nextMatch: string;
  close: string;
  noMatches: string;
  copyMarkdown: string;
  markdownCopied: string;
  clearFormatting: string;
  tableMenu: string;
  addRowBefore: string;
  addRowAfter: string;
  addColumnBefore: string;
  addColumnAfter: string;
  deleteRow: string;
  deleteColumn: string;
  toggleHeaderRow: string;
  mergeOrSplit: string;
  deleteTable: string;
  formatting: string;
  dragBlock: string;
  slashEmpty: string;
  slashHint: string;
  uploading: (count: number) => string;
  /** "{words} words · {characters} characters" */
  wordCount: (words: number, characters: number) => string;
  /** "{current} of {total}" */
  matchPosition: (current: number, total: number) => string;
}

export type RichTextColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export const RICH_TEXT_COLORS: RichTextColor[] = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

export type CalloutVariant = "info" | "tip" | "warning" | "danger";
export const CALLOUT_VARIANTS: CalloutVariant[] = ["info", "tip", "warning", "danger"];

function polishPlural(n: number, one: string, few: string, many: string) {
  if (n === 1) return one;
  const last = n % 10;
  const lastTwo = n % 100;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return few;
  return many;
}

export const LABELS_PL: RichTextLabels = {
  undo: "Cofnij",
  redo: "Ponów",
  textStyle: "Styl tekstu",
  paragraph: "Tekst",
  heading1: "Nagłówek 1",
  heading2: "Nagłówek 2",
  heading3: "Nagłówek 3",
  bold: "Pogrubienie",
  italic: "Kursywa",
  underline: "Podkreślenie",
  strikethrough: "Przekreślenie",
  code: "Kod w tekście",
  color: "Kolor",
  textColor: "Kolor tekstu",
  highlight: "Zakreślenie",
  defaultColor: "Domyślny",
  noHighlight: "Bez zakreślenia",
  colors: {
    gray: "Szary",
    brown: "Brązowy",
    orange: "Pomarańczowy",
    yellow: "Żółty",
    green: "Zielony",
    blue: "Niebieski",
    purple: "Fioletowy",
    pink: "Różowy",
    red: "Czerwony",
  },
  bulletList: "Lista punktowana",
  orderedList: "Lista numerowana",
  taskList: "Checklista",
  blockquote: "Cytat",
  indent: "Zwiększ wcięcie",
  outdent: "Zmniejsz wcięcie",
  align: "Wyrównanie",
  alignLeft: "Do lewej",
  alignCenter: "Do środka",
  alignRight: "Do prawej",
  link: "Link",
  linkPlaceholder: "Wklej lub wpisz adres",
  linkApply: "Zapisz",
  linkRemove: "Usuń link",
  linkOpen: "Otwórz",
  insert: "Wstaw",
  table: "Tabela",
  horizontalRule: "Linia pozioma",
  codeBlock: "Blok kodu",
  callout: "Ramka",
  calloutVariants: {
    info: "Informacja",
    tip: "Wskazówka",
    warning: "Uwaga",
    danger: "Ostrzeżenie",
  },
  details: "Sekcja zwijana",
  detailsSummary: "Tytuł sekcji",
  image: "Obrazek",
  imageUrlPlaceholder: "Adres obrazka (https://…)",
  imageUpload: "Wybierz plik",
  attachment: "Załącznik",
  tableOfContents: "Spis treści",
  tableOfContentsEmpty: "Dodaj nagłówki, a pojawią się tutaj.",
  emoji: "Emoji",
  more: "Więcej",
  back: "Wstecz",
  searchReplace: "Szukaj i zamień",
  searchPlaceholder: "Szukaj",
  replacePlaceholder: "Zamień na",
  replace: "Zamień",
  replaceAll: "Zamień wszystkie",
  previousMatch: "Poprzedni",
  nextMatch: "Następny",
  close: "Zamknij",
  noMatches: "Brak wyników",
  copyMarkdown: "Kopiuj jako Markdown",
  markdownCopied: "Skopiowano",
  clearFormatting: "Wyczyść formatowanie",
  tableMenu: "Tabela",
  addRowBefore: "Wiersz powyżej",
  addRowAfter: "Wiersz poniżej",
  addColumnBefore: "Kolumna z lewej",
  addColumnAfter: "Kolumna z prawej",
  deleteRow: "Usuń wiersz",
  deleteColumn: "Usuń kolumnę",
  toggleHeaderRow: "Wiersz nagłówka",
  mergeOrSplit: "Scal lub podziel komórki",
  deleteTable: "Usuń tabelę",
  formatting: "Formatowanie",
  dragBlock:
    "Przeciągnij, aby przenieść cały blok. Kliknij, aby go zaznaczyć. Alt+Shift+↑/↓ przesuwa pozycję listy lub blok.",
  slashEmpty: "Brak pasujących bloków",
  slashHint: "Wpisz „/”, aby wstawić blok",
  uploading: (count) => (count === 1 ? "Wysyłanie pliku…" : `Wysyłanie plików (${count})…`),
  wordCount: (words, characters) =>
    `${words} ${polishPlural(words, "słowo", "słowa", "słów")} · ${characters} ${polishPlural(
      characters,
      "znak",
      "znaki",
      "znaków"
    )}`,
  matchPosition: (current, total) => `${current} z ${total}`,
};

export const LABELS_EN: RichTextLabels = {
  undo: "Undo",
  redo: "Redo",
  textStyle: "Text style",
  paragraph: "Text",
  heading1: "Heading 1",
  heading2: "Heading 2",
  heading3: "Heading 3",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strikethrough: "Strikethrough",
  code: "Inline code",
  color: "Color",
  textColor: "Text color",
  highlight: "Highlight",
  defaultColor: "Default",
  noHighlight: "No highlight",
  colors: {
    gray: "Gray",
    brown: "Brown",
    orange: "Orange",
    yellow: "Yellow",
    green: "Green",
    blue: "Blue",
    purple: "Purple",
    pink: "Pink",
    red: "Red",
  },
  bulletList: "Bullet list",
  orderedList: "Numbered list",
  taskList: "Checklist",
  blockquote: "Quote",
  indent: "Increase indent",
  outdent: "Decrease indent",
  align: "Alignment",
  alignLeft: "Left",
  alignCenter: "Center",
  alignRight: "Right",
  link: "Link",
  linkPlaceholder: "Paste or type a URL",
  linkApply: "Save",
  linkRemove: "Remove link",
  linkOpen: "Open",
  insert: "Insert",
  table: "Table",
  horizontalRule: "Divider",
  codeBlock: "Code block",
  callout: "Callout",
  calloutVariants: { info: "Info", tip: "Tip", warning: "Caution", danger: "Warning" },
  details: "Toggle section",
  detailsSummary: "Section title",
  image: "Image",
  imageUrlPlaceholder: "Image URL (https://…)",
  imageUpload: "Choose a file",
  attachment: "Attachment",
  tableOfContents: "Table of contents",
  tableOfContentsEmpty: "Add headings and they will show up here.",
  emoji: "Emoji",
  more: "More",
  back: "Back",
  searchReplace: "Find and replace",
  searchPlaceholder: "Find",
  replacePlaceholder: "Replace with",
  replace: "Replace",
  replaceAll: "Replace all",
  previousMatch: "Previous",
  nextMatch: "Next",
  close: "Close",
  noMatches: "No results",
  copyMarkdown: "Copy as Markdown",
  markdownCopied: "Copied",
  clearFormatting: "Clear formatting",
  tableMenu: "Table",
  addRowBefore: "Row above",
  addRowAfter: "Row below",
  addColumnBefore: "Column left",
  addColumnAfter: "Column right",
  deleteRow: "Delete row",
  deleteColumn: "Delete column",
  toggleHeaderRow: "Header row",
  mergeOrSplit: "Merge or split cells",
  deleteTable: "Delete table",
  formatting: "Formatting",
  dragBlock:
    "Drag to move the whole block. Click to select it. Alt+Shift+↑/↓ moves a list item or block.",
  slashEmpty: "No matching blocks",
  slashHint: "Type “/” for blocks",
  uploading: (count) => (count === 1 ? "Uploading file…" : `Uploading ${count} files…`),
  wordCount: (words, characters) =>
    `${words} ${words === 1 ? "word" : "words"} · ${characters} ${
      characters === 1 ? "character" : "characters"
    }`,
  matchPosition: (current, total) => `${current} of ${total}`,
};

/** The app's locale; Polish outside a next-intl provider (tests, stories). */
function useSafeLocale(): string {
  try {
    // Always called, so the hook order never changes; it throws only without a provider.
    return useLocale();
  } catch {
    return "pl";
  }
}

export function useRichTextLabels(overrides?: Partial<RichTextLabels>): RichTextLabels {
  const locale = useSafeLocale();
  const base = locale.startsWith("pl") ? LABELS_PL : LABELS_EN;
  return overrides ? { ...base, ...overrides } : base;
}
