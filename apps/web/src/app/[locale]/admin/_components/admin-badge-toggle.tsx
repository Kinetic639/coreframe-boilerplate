"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { AmbraAdminMark } from "@/components/v2/platform-admin/platform-admin-badge";
import { setAdminBadgeVisibleAction } from "@/app/actions/admin/platform-admin-badge";

/**
 * Admin Panel switch: show or hide the Ambra badge on my avatar. Saved at once;
 * the page then reloads its data so every avatar follows.
 */
export function AdminBadgeToggle({ initialVisible }: { initialVisible: boolean }) {
  const [visible, setVisible] = useState(initialVisible);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const change = (next: boolean) => {
    setVisible(next);
    startTransition(async () => {
      const result = await setAdminBadgeVisibleAction(next);
      if (!result.success) {
        setVisible(!next);
        toast.error("Nie udało się zapisać ustawienia odznaki. Spróbuj ponownie.");
        return;
      }
      toast.success(next ? "Odznaka jest widoczna." : "Odznaka jest ukryta.");
      router.refresh();
    });
  };

  return (
    <div className="flex items-center gap-4 rounded-lg border p-4">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground">
        A
        {visible ? (
          <AmbraAdminMark
            size={14}
            className="absolute -bottom-0.5 -left-0.5 ring-2 ring-background"
          />
        ) : null}
      </span>
      <div className="min-w-0 flex-1">
        <Label htmlFor="admin-badge-visible" className="text-sm font-medium">
          Pokazuj odznakę administratora Ambry
        </Label>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Małe logo Ambry w rogu Twojego awatara, widoczne dla wszystkich użytkowników w każdym
          miejscu, gdzie pokazuje się awatar.
        </p>
      </div>
      <Switch
        id="admin-badge-visible"
        checked={visible}
        disabled={pending}
        onCheckedChange={change}
      />
    </div>
  );
}
