"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { useChatPeople } from "@/hooks/queries/messages";
import { useChat } from "@/components/v2/messages/chat-provider";

/** Names of players: "Ty" for me, the full or first name of others */
export function useGamePeople() {
  const t = useTranslations("games");
  const { orgId, meId } = useChat();
  const people = useChatPeople(orgId).data;

  const fullName = useCallback(
    (userId: string) => {
      if (userId === meId) return t("game.you");
      const person = people?.find((p) => p.userId === userId);
      if (!person) return t("game.someone");
      return [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email || "";
    },
    [meId, people, t]
  );

  const shortName = useCallback(
    (userId: string) => {
      if (userId === meId) return t("game.you");
      const person = people?.find((p) => p.userId === userId);
      return person?.firstName?.trim() || fullName(userId);
    },
    [fullName, meId, people, t]
  );

  return { meId, fullName, shortName };
}
