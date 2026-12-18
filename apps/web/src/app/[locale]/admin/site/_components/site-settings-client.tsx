"use client";

import { useState, useTransition } from "react";
import { toast } from "react-toastify";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { updateSiteSettingsAction } from "@/app/actions/admin/site-settings";
import type { SiteSettings } from "@/server/services/site-settings.service";

interface Props {
  initialSettings: SiteSettings;
}

interface SettingRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onToggle: (value: boolean) => void;
}

function SettingRow({ id, label, description, checked, disabled, onToggle }: SettingRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border bg-card p-5">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="cursor-pointer text-sm font-medium">
          {label}
        </Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onToggle} />
    </div>
  );
}

export function SiteSettingsClient({ initialSettings }: Props) {
  const [settings, setSettings] = useState(initialSettings);
  const [isPending, startTransition] = useTransition();

  function toggle(key: keyof SiteSettings, value: boolean) {
    const optimistic = { ...settings, [key]: value };
    setSettings(optimistic);

    startTransition(async () => {
      const result = await updateSiteSettingsAction({ [key]: value });
      if (!result.success) {
        setSettings(settings);
        toast.error(`Failed to save: ${"error" in result ? result.error : "Unknown error"}`);
      } else {
        toast.success("Setting saved");
      }
    });
  }

  return (
    <div className="max-w-2xl space-y-3">
      <SettingRow
        id="announcement-banner"
        label="Announcement banner"
        description="Show the promotional ribbon at the top of all public pages."
        checked={settings.announcementBannerEnabled}
        disabled={isPending}
        onToggle={(v) => toggle("announcementBannerEnabled", v)}
      />
      <SettingRow
        id="pricing-page"
        label="Pricing page"
        description="Show the /pricing page and its link in the public navigation. When disabled, the page returns 404."
        checked={settings.pricingPageEnabled}
        disabled={isPending}
        onToggle={(v) => toggle("pricingPageEnabled", v)}
      />
      <SettingRow
        id="registration-enabled"
        label="New account registration"
        description="Allow new users to create accounts. When disabled, the registration page redirects to a notice and all sign-up requests are blocked."
        checked={settings.registrationEnabled}
        disabled={isPending}
        onToggle={(v) => toggle("registrationEnabled", v)}
      />
      <h2 className="pt-4 text-sm font-medium text-muted-foreground">App updates</h2>
      <SettingRow
        id="version-update-prompt"
        label="New version prompt"
        description="When a new version is deployed, ask users with an open tab to reload the page. When disabled, users get the new version the next time they open or reload the app."
        checked={settings.versionUpdatePromptEnabled}
        disabled={isPending}
        onToggle={(v) => toggle("versionUpdatePromptEnabled", v)}
      />
      <SettingRow
        id="version-whats-new"
        label="What's new"
        description="After an update, show users a note with the new version and a link to the list of changes, and keep “What's new” in the user menu and under the sidebar. When disabled, the sidebar shows only the version number."
        checked={settings.versionWhatsNewEnabled}
        disabled={isPending}
        onToggle={(v) => toggle("versionWhatsNewEnabled", v)}
      />
    </div>
  );
}
