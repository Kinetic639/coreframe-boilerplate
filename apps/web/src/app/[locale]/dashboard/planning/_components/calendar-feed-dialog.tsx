"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  createCalendarFeedAction,
  getCalendarFeedStatusAction,
  revokeCalendarFeedAction,
} from "@/app/actions/planning/calendar-feed";
import { calendarFeedUrls } from "@/lib/planning/calendar-feed-url";
import { planningCalendarKeys } from "../_lib/calendar-state";

interface CalendarFeedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const feedStatusKey = [...planningCalendarKeys.all, "feed-status"] as const;

function formatWhen(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}

export function CalendarFeedDialog({ open, onOpenChange }: CalendarFeedDialogProps) {
  const t = useTranslations("modules.planning.calendar.feed");
  const locale = useLocale();
  const queryClient = useQueryClient();
  /** The address of a link made now: shown only until the dialog closes. */
  const [freshPath, setFreshPath] = useState<string | null>(null);

  const status = useQuery({
    queryKey: feedStatusKey,
    queryFn: async () => {
      const result = await getCalendarFeedStatusAction();
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
      return result.data;
    },
    enabled: open,
  });

  const create = useMutation({
    mutationFn: async () => {
      const result = await createCalendarFeedAction();
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
      return result.data.path;
    },
    onSuccess: (path) => {
      setFreshPath(path);
      void queryClient.invalidateQueries({ queryKey: feedStatusKey });
    },
    onError: () => toast.error(t("failed")),
  });

  const revoke = useMutation({
    mutationFn: async () => {
      const result = await revokeCalendarFeedAction();
      if (!result.success) throw new Error("error" in result ? result.error : "Unexpected error");
    },
    onSuccess: () => {
      setFreshPath(null);
      toast.success(t("revoked"));
      void queryClient.invalidateQueries({ queryKey: feedStatusKey });
    },
    onError: () => toast.error(t("failed")),
  });

  const urls =
    freshPath && typeof window !== "undefined"
      ? calendarFeedUrls(window.location.origin, `${freshPath}${locale === "en" ? "?lang=en" : ""}`)
      : null;
  const feed = status.data?.feed ?? null;
  const pending = create.isPending || revoke.isPending;

  const copy = async () => {
    if (!urls) return;
    try {
      await navigator.clipboard.writeText(urls.https);
      toast.success(t("copied"));
    } catch {
      toast.error(t("failed"));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFreshPath(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {status.isLoading ? (
          <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : !status.data?.enabled ? (
          <p className="bg-muted/50 text-muted-foreground rounded-md border p-3 text-sm">
            {t("disabled")}
          </p>
        ) : (
          <div className="space-y-4">
            {urls ? (
              <div className="space-y-2">
                <Label htmlFor="calendar-feed-url">{t("address")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="calendar-feed-url"
                    readOnly
                    value={urls.https}
                    className="font-mono text-xs"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 gap-1.5"
                    onClick={copy}
                  >
                    <Copy className="h-4 w-4" />
                    {t("copy")}
                  </Button>
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-400">{t("showOnce")}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button asChild variant="secondary" size="sm" className="gap-1.5">
                    <a
                      href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(urls.webcal)}`}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t("addGoogle")}
                    </a>
                  </Button>
                  <Button asChild variant="secondary" size="sm" className="gap-1.5">
                    <a href={urls.webcal}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t("openApple")}
                    </a>
                  </Button>
                </div>
              </div>
            ) : feed ? (
              <div className="text-muted-foreground space-y-1 text-sm">
                <p>{t("activeSince", { date: formatWhen(feed.createdAt, locale) })}</p>
                <p>
                  {feed.lastUsedAt
                    ? t("lastUsed", { date: formatWhen(feed.lastUsedAt, locale) })
                    : t("neverUsed")}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" disabled={pending} onClick={() => create.mutate()}>
                {create.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {feed || urls ? t("recreate") : t("create")}
              </Button>
              {(feed || urls) && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={pending}
                  onClick={() => revoke.mutate()}
                >
                  {t("revoke")}
                </Button>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
