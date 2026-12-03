"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Download } from "lucide-react";
import { getAuditFeedAction } from "@/app/actions/audit/get-audit-feed";
import { exportAuditCsvAction } from "@/app/actions/audit/export-audit-csv";
import type { AuditFeedFilters } from "@/app/actions/audit/_query";
import { EventFeedClient } from "@/app/[locale]/dashboard/activity/_components/event-feed-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ProjectedEvent } from "@/server/audit/types";

interface AuditFeedWrapperProps {
  initialEvents: ProjectedEvent[];
  initialTotal: number;
  limit: number;
  /** Module slugs of the event registry, offered in the module filter. */
  modules: string[];
}

const ALL = "all";

function download(csv: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function AuditFeedWrapper({
  initialEvents,
  initialTotal,
  limit,
  modules,
}: AuditFeedWrapperProps) {
  const t = useTranslations("activityFeed");
  const tf = useTranslations("activityFeed.filters");
  const [events, setEvents] = useState(initialEvents);
  const [total, setTotal] = useState(initialTotal);
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState<AuditFeedFilters>({});
  const [isPending, startTransition] = useTransition();
  const [isExporting, startExport] = useTransition();

  function load(newOffset: number, nextFilters: AuditFeedFilters) {
    startTransition(async () => {
      const result = await getAuditFeedAction(limit, newOffset, undefined, nextFilters);
      if (result.success) {
        setEvents(result.data.events);
        setTotal(result.data.total);
        setOffset(newOffset);
      }
    });
  }

  function updateFilters(patch: AuditFeedFilters) {
    const next = { ...filters, ...patch };
    for (const key of Object.keys(next) as (keyof AuditFeedFilters)[]) {
      if (!next[key]) delete next[key];
    }
    setFilters(next);
    load(0, next);
  }

  function exportCsv() {
    startExport(async () => {
      const result = await exportAuditCsvAction(filters);
      if (!result.success) {
        toast.error(tf("exportFailed"));
        return;
      }
      download(result.data.csv, result.data.fileName);
      if (result.data.limited) {
        toast.info(tf("exportLimited", { count: result.data.rowCount }));
      }
    });
  }

  const hasFilters = Object.keys(filters).length > 0;

  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("auditTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("auditDescription")}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="audit-filter-module">{tf("module")}</Label>
          <Select
            value={filters.module ?? ALL}
            onValueChange={(value) => updateFilters({ module: value === ALL ? undefined : value })}
          >
            <SelectTrigger id="audit-filter-module" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{tf("allModules")}</SelectItem>
              {modules.map((slug) => (
                <SelectItem key={slug} value={slug}>
                  {tf.has(`modules.${slug}`) ? tf(`modules.${slug}`) : slug}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-filter-from">{tf("from")}</Label>
          <Input
            id="audit-filter-from"
            type="date"
            className="w-40"
            value={filters.from ?? ""}
            max={filters.to}
            onChange={(e) => updateFilters({ from: e.target.value || undefined })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-filter-to">{tf("to")}</Label>
          <Input
            id="audit-filter-to"
            type="date"
            className="w-40"
            value={filters.to ?? ""}
            min={filters.from}
            onChange={(e) => updateFilters({ to: e.target.value || undefined })}
          />
        </div>
        {hasFilters && (
          <Button
            variant="ghost"
            onClick={() => {
              setFilters({});
              load(0, {});
            }}
          >
            {tf("clear")}
          </Button>
        )}
        <Button variant="outline" className="ml-auto" onClick={exportCsv} disabled={isExporting}>
          <Download className="size-4" aria-hidden />
          {isExporting ? tf("exporting") : tf("export")}
        </Button>
      </div>

      {isPending ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          {t("loading")}
        </div>
      ) : (
        <EventFeedClient
          events={events}
          total={total}
          limit={limit}
          offset={offset}
          scope="audit"
          onPageChange={(newOffset) => load(newOffset, filters)}
        />
      )}
    </div>
  );
}
