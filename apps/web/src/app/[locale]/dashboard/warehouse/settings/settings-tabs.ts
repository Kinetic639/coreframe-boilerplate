// Shared by the settings page (server) and its client: a "use client" module
// cannot hand plain values to server code.
export const SETTINGS_TABS = [
  "units",
  "tax",
  "tags",
  "groups",
  "locations",
  "fields",
  "general",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function parseSettingsTab(value: string | undefined): SettingsTab {
  return (SETTINGS_TABS as readonly string[]).includes(value ?? "")
    ? (value as SettingsTab)
    : "units";
}
