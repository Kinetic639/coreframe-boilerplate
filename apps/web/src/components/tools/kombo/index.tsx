"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FolderSync, Loader2 } from "lucide-react";
import "@/components/data-table/ambra-list.css";
import { usePermissions } from "@/hooks/v2/use-permissions";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { daysSince, plDate, plInt } from "./format";
import { ImportsView } from "./imports-view";
import { RulesView } from "./rules-view";
import { SegmentTabs } from "./ui";
import { useKomboOverview, type KomboOverview } from "./use-kombo";
import { WarehousesView } from "./warehouses-view";

type StockTab = "imports" | "warehouses" | "rules";

/** Kombo: the group's stock from the NDC file, and later order checks. */
export function KomboTool() {
  const t = useTranslations("modules.tools.kombo");
  const { can } = usePermissions();
  const orgId = useAppStoreV2((s) => s.activeOrgId);
  const canRead = can("kombo.read");
  const { data, isLoading, isError } = useKomboOverview(canRead ? orgId : null);
  const [tab, setTab] = useState<StockTab>("imports");

  if (!canRead) {
    return (
      <div className="dt-tokens rounded-lg border bg-background p-6 text-sm text-muted-foreground">
        {t("noAccess")}
      </div>
    );
  }

  return (
    <div className="dt-tokens flex flex-col gap-3">
      <SegmentTabs
        label="Kombo"
        items={[{ id: "groupStock", label: t("tabs.groupStock") }]}
        active="groupStock"
        onChange={() => undefined}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentTabs<StockTab>
          label={t("tabs.groupStock")}
          items={[
            { id: "imports", label: t("stockTabs.imports") },
            { id: "warehouses", label: t("stockTabs.warehouses") },
            { id: "rules", label: t("stockTabs.rules") },
          ]}
          active={tab}
          onChange={setTab}
        />
        {data && <Freshness overview={data} compact={tab !== "imports"} />}
      </div>
      {isLoading || !orgId ? (
        <div className="flex items-center justify-center rounded-lg border bg-background p-10 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-hidden />
        </div>
      ) : isError || !data ? (
        <div className="rounded-lg border bg-background p-6 text-sm text-[var(--danger)]">
          {t("loadError")}
        </div>
      ) : tab === "imports" ? (
        <ImportsView orgId={orgId} overview={data} canImport={can("kombo.import")} />
      ) : tab === "warehouses" ? (
        <WarehousesView orgId={orgId} overview={data} canManage={can("kombo.manage")} />
      ) : (
        <RulesView
          key={JSON.stringify(data.settings)}
          orgId={orgId}
          overview={data}
          canManage={can("kombo.manage")}
        />
      )}
    </div>
  );
}

function Freshness({ overview, compact }: { overview: KomboOverview; compact: boolean }) {
  const t = useTranslations("modules.tools.kombo.freshness");
  const latest = overview.imports.find((i) => i.status === "done");
  if (!latest) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="size-2 rounded-full bg-muted-foreground/40" aria-hidden />
        {t("none")}
      </span>
    );
  }
  const age = daysSince(latest.data_date) ?? 0;
  const stale = age > overview.settings.stale_after_days;
  const locations = new Set(
    overview.warehouses.filter((w) => w.included).map((w) => w.location_name)
  ).size;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span
          className={`size-2 rounded-full ${stale ? "bg-amber-500" : "bg-emerald-500"}`}
          aria-hidden
        />
        {t("from")} <b className="font-medium text-foreground">{plDate(latest.data_date)}</b>
        {stale && (
          <span className="text-amber-700 dark:text-amber-300">({t("stale", { days: age })})</span>
        )}
      </span>
      {!compact && (
        <>
          <span>
            {t("stats", {
              lots: plInt(latest.lots_count),
              locations,
              warehouses: latest.warehouses_count ?? 0,
            })}
          </span>
          {latest.created_by_name && (
            <span className="inline-flex items-center gap-1">
              <FolderSync className="size-3.5" aria-hidden /> {latest.created_by_name}
            </span>
          )}
        </>
      )}
    </div>
  );
}
