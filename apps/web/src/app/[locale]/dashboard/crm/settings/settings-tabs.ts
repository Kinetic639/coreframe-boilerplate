// Shared by the settings page (server) and its client.
export const CRM_SETTINGS_TABS = ["general", "visibility", "tags", "roles", "import"] as const;
export type CrmSettingsTab = (typeof CRM_SETTINGS_TABS)[number];

export function parseCrmSettingsTab(value: string | undefined): CrmSettingsTab {
  return (CRM_SETTINGS_TABS as readonly string[]).includes(value ?? "")
    ? (value as CrmSettingsTab)
    : "general";
}
