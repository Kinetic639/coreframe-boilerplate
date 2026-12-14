"use client";

import { createContext, useContext } from "react";
import type { ChatCommand } from "./chat-commands";

/** Commands the "/" list of this message box offers (empty: the list never opens) */
const CommandScopeContext = createContext<ChatCommand[]>([]);

export const CommandScopeProvider = CommandScopeContext.Provider;

export function useCommandScope(): ChatCommand[] {
  return useContext(CommandScopeContext);
}
