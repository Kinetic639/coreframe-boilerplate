"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { getGamesSettingsForAdminAction, setGamesSettingsAction } from "@/app/actions/games";
import { gamesKeys } from "@/lib/games/query-keys";
import type { GameSettings } from "@/lib/games/types";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";

/**
 * Organizacja › Profil: the organization's switch for the hidden games
 * (commands, card buttons and new lobbies) and for the ranking. Turning games
 * off does not delete anything; running games can still be finished.
 */
export function GamesSettingsCard() {
  const t = useTranslations("games.settings");
  const orgId = useAppStoreV2((s) => s.activeOrgId) ?? "";
  const queryClient = useQueryClient();
  const enabledId = useId();
  const rankingId = useId();
  const key = [...gamesKeys.settings(orgId), "admin"] as const;

  const settings = useQuery({
    queryKey: key,
    queryFn: async (): Promise<GameSettings> => {
      const result = await getGamesSettingsForAdminAction();
      if (result.success === false) throw new Error(result.error);
      return result.data;
    },
    enabled: !!orgId,
  });

  const save = useMutation({
    mutationFn: async (next: GameSettings) => {
      const result = await setGamesSettingsAction(next);
      if (result.success === false) throw new Error(result.error);
      return result.data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      void queryClient.invalidateQueries({ queryKey: gamesKeys.all });
      toast.success(t("saved"));
    },
    onError: () => toast.error(t("failed")),
  });

  const current = settings.data;
  const busy = !current || save.isPending;

  return (
    <Card data-testid="games-settings">
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <Label htmlFor={enabledId}>{t("enabled")}</Label>
            <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
          </div>
          <Switch
            id={enabledId}
            checked={current?.enabled ?? true}
            disabled={busy}
            onCheckedChange={(enabled) => current && save.mutate({ ...current, enabled })}
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <Label htmlFor={rankingId}>{t("ranking")}</Label>
            <p className="text-xs text-muted-foreground">{t("rankingHint")}</p>
          </div>
          <Switch
            id={rankingId}
            checked={current?.rankingEnabled ?? false}
            disabled={busy || !current?.enabled}
            onCheckedChange={(rankingEnabled) =>
              current && save.mutate({ ...current, rankingEnabled })
            }
          />
        </div>
      </CardContent>
    </Card>
  );
}
