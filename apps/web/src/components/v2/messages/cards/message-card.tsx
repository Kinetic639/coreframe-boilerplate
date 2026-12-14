"use client";

import type { ComponentType } from "react";
import type { ChatCardRef, ChatMessage } from "@/lib/messages/types";
import { GameInviteCard } from "./game-invite-card";

export interface MessageCardProps {
  message: ChatMessage;
  cardRef: ChatCardRef;
  /** Display name of the author ("Ty" for me) */
  authorName: string;
  mine: boolean;
}

/**
 * Cards a feature can post into a conversation (chat_messages.kind = 'card'),
 * by card_ref.type. A card is static: it says what happened and opens the
 * feature, which shows the current state. Unknown types fall back to the
 * message's text, so an older app still shows something sensible.
 */
const MESSAGE_CARDS: Record<string, ComponentType<MessageCardProps>> = {
  game: GameInviteCard,
};

export function MessageCard({ message, ...rest }: Omit<MessageCardProps, "cardRef">) {
  const cardRef = message.card_ref;
  const Card = cardRef ? MESSAGE_CARDS[cardRef.type] : undefined;
  if (!cardRef || !Card) {
    return (
      <span className="rounded-md border bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
        {message.body_plain}
      </span>
    );
  }
  return <Card message={message} cardRef={cardRef} {...rest} />;
}
