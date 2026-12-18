import { create } from "zustand";

/**
 * Opens the "What's new" window from anywhere (sidebar, user menu, update toast); the
 * window itself is mounted once by AppVersionHost. `enabled` follows the Admin Panel
 * switch: when it is off, nothing offers "What's new".
 */
export const useWhatsNewStore = create<{
  open: boolean;
  setOpen: (open: boolean) => void;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  enabled: true,
  setEnabled: (enabled) => set(enabled ? { enabled } : { enabled, open: false }),
}));
