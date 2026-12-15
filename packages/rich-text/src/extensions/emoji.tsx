"use client";

import { forwardRef, useMemo } from "react";
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import {
  suggestionPopup,
  type SuggestionListHandle,
  type SuggestionListProps,
} from "../suggestion-popup";
import { MenuList } from "./menu-list";

/** Emoji with English and Polish search words (":smile", ":uśmiech"). */
export const EMOJI: [string, string][] = [
  ["😀", "smile grin uśmiech radość"],
  ["😂", "joy laugh śmiech łzy"],
  ["🙂", "slight smile uśmiech"],
  ["😉", "wink oczko"],
  ["😍", "love heart eyes zakochany"],
  ["😎", "cool sunglasses okulary"],
  ["🤔", "thinking hmm myśli zastanawia"],
  ["😅", "sweat smile ulga pot"],
  ["😢", "cry sad smutny płacz"],
  ["😡", "angry zły wściekły"],
  ["😱", "scream shock szok"],
  ["😴", "sleep sen śpi"],
  ["🤯", "mind blown wow"],
  ["🥳", "party celebrate impreza świętowanie"],
  ["🙏", "pray thanks dzięki proszę"],
  ["👍", "thumbs up ok tak like"],
  ["👎", "thumbs down nie dislike"],
  ["👏", "clap brawo oklaski"],
  ["🙌", "raised hands hurra"],
  ["👋", "wave hello cześć hej"],
  ["💪", "muscle strong siła"],
  ["👀", "eyes look patrzę oczy"],
  ["🤝", "handshake deal umowa uścisk"],
  ["✌️", "victory peace pokój"],
  ["👉", "point right wskazuje"],
  ["❤️", "heart love serce"],
  ["💔", "broken heart złamane serce"],
  ["🔥", "fire hot ogień pilne"],
  ["⭐", "star gwiazda"],
  ["✨", "sparkles nowe błysk"],
  ["⚡", "lightning zap szybko prąd"],
  ["💡", "idea bulb pomysł żarówka"],
  ["✅", "check done ok zrobione gotowe"],
  ["☑️", "checkbox zaznaczone"],
  ["❌", "cross no x błąd nie"],
  ["⚠️", "warning uwaga ostrzeżenie"],
  ["❗", "exclamation important ważne"],
  ["❓", "question pytanie"],
  ["⛔", "no entry stop zakaz"],
  ["🚫", "prohibited zakazane"],
  ["🟢", "green circle zielony"],
  ["🟡", "yellow circle żółty"],
  ["🔴", "red circle czerwony"],
  ["🔵", "blue circle niebieski"],
  ["📌", "pin pinezka przypięte"],
  ["📍", "location pin lokalizacja"],
  ["📎", "paperclip spinacz załącznik"],
  ["📝", "memo note notatka"],
  ["📄", "page document dokument"],
  ["📁", "folder katalog"],
  ["📊", "chart bar wykres"],
  ["📈", "chart up wzrost"],
  ["📉", "chart down spadek"],
  ["📅", "calendar date kalendarz data"],
  ["⏰", "alarm clock budzik"],
  ["⏳", "hourglass waiting czekam klepsydra"],
  ["🕒", "clock time zegar godzina"],
  ["📦", "package box paczka karton"],
  ["🚚", "truck delivery dostawa ciężarówka"],
  ["🏭", "factory fabryka zakład"],
  ["🏬", "store sklep"],
  ["🏷️", "label tag etykieta"],
  ["🔖", "bookmark zakładka"],
  ["🛒", "cart koszyk zakupy"],
  ["💰", "money pieniądze kasa"],
  ["💳", "card karta płatność"],
  ["🧾", "receipt paragon faktura"],
  ["🔧", "wrench tool klucz narzędzie"],
  ["🔨", "hammer młotek"],
  ["🛠️", "tools narzędzia naprawa"],
  ["⚙️", "gear settings ustawienia"],
  ["🔒", "lock locked zamknięte kłódka"],
  ["🔓", "unlock otwarte"],
  ["🔑", "key klucz"],
  ["🔍", "search lupa szukaj"],
  ["🔗", "link łącze"],
  ["📞", "phone telefon"],
  ["📧", "email mail poczta"],
  ["💬", "speech comment komentarz rozmowa"],
  ["🗨️", "chat czat"],
  ["📣", "megaphone ogłoszenie"],
  ["🔔", "bell notification powiadomienie dzwonek"],
  ["🎯", "target cel"],
  ["🏆", "trophy puchar wygrana"],
  ["🎉", "tada party gratulacje"],
  ["🎁", "gift prezent"],
  ["🚀", "rocket start launch rakieta"],
  ["🧠", "brain mózg"],
  ["👤", "person user osoba"],
  ["👥", "people team zespół ludzie"],
  ["🧑‍💻", "developer programista komputer"],
  ["💻", "laptop komputer"],
  ["📱", "mobile phone smartfon"],
  ["🖨️", "printer drukarka"],
  ["🧹", "broom cleanup sprzątanie"],
  ["♻️", "recycle recykling"],
  ["🌱", "seedling growth roślina"],
  ["☕", "coffee kawa"],
  ["🍕", "pizza"],
  ["🌞", "sun słońce"],
  ["🌧️", "rain deszcz"],
  ["❄️", "snow śnieg zimno"],
  ["➡️", "arrow right strzałka prawo"],
  ["⬅️", "arrow left strzałka lewo"],
  ["⬆️", "arrow up strzałka góra"],
  ["⬇️", "arrow down strzałka dół"],
  ["🔁", "repeat powtórz"],
  ["➕", "plus dodaj"],
  ["➖", "minus odejmij"],
  ["💯", "hundred sto perfect"],
];

function normalize(text: string) {
  return text.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
}

export function searchEmoji(query: string, limit = 8): { emoji: string; name: string }[] {
  const q = normalize(query);
  if (!q) return [];
  const out: { emoji: string; name: string }[] = [];
  for (const [emoji, words] of EMOJI) {
    const list = words.split(" ");
    const hit = list.find((word) => normalize(word).startsWith(q));
    if (hit) out.push({ emoji, name: hit });
    if (out.length >= limit) break;
  }
  return out;
}

interface EmojiItem {
  emoji: string;
}

const STORAGE = "emojiSuggest";

interface EmojiStorage {
  open: boolean;
  /** The list has rows (Enter picks one); an empty list lets Enter through. */
  hasItems: boolean;
}

/** ":" after a space starts an emoji search (":ok", ":uwaga"). */
export const EmojiSuggest = Extension.create<Record<string, never>, EmojiStorage>({
  name: STORAGE,
  priority: 101,

  addStorage() {
    return { open: false, hasItems: false };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    const List = forwardRef<SuggestionListHandle, SuggestionListProps<EmojiItem>>(
      function EmojiList({ query, onSelect }, ref) {
        const matches = useMemo(() => searchEmoji(query), [query]);
        storage.hasItems = matches.length > 0;
        return (
          <MenuList
            ref={ref}
            dense
            items={matches.map((m) => ({ id: m.emoji, title: `:${m.name}`, icon: m.emoji }))}
            onPick={(item) => onSelect({ emoji: item.id })}
          />
        );
      }
    );
    return [
      Suggestion<EmojiItem, EmojiItem>({
        editor: this.editor,
        pluginKey: new PluginKey(STORAGE),
        char: ":",
        allow: ({ editor }) => !editor.isActive("codeBlock") && !editor.isActive("code"),
        items: () => [],
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: EmojiItem }) => {
          editor.chain().focus().deleteRange(range).insertContent(`${props.emoji} `).run();
        },
        render: suggestionPopup<EmojiItem>(List, STORAGE, "data-emoji-popup"),
      }),
    ];
  },
});

export function isEmojiListOpen(editor: Editor): boolean {
  const storage = (editor.storage as unknown as Record<string, EmojiStorage | undefined>)[STORAGE];
  return Boolean(storage?.open && storage.hasItems);
}
