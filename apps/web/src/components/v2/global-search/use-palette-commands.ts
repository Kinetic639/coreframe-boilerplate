"use client";

import { useMemo } from "react";
import {
  availableCommands,
  type ChatCommand,
} from "@/components/v2/messages/commands/chat-commands";
import { useGamesAvailable } from "@/hooks/queries/games";
import { usePermissions } from "@/hooks/v2/use-permissions";
import { MESSAGES_USE } from "@/lib/constants/permissions";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";

/**
 * Chat commands this person can run from Ctrl+K. The games window lives with
 * the chat, so no chat means no games; a duel needs a conversation, so it
 * stays in the message box.
 */
export function usePaletteCommands(): ChatCommand[] {
  const orgId = useAppStoreV2((s) => s.activeOrgId);
  const { can } = usePermissions();
  const games = useGamesAvailable(orgId) && can(MESSAGES_USE);
  return useMemo(() => availableCommands({ games, duel: false }), [games]);
}
