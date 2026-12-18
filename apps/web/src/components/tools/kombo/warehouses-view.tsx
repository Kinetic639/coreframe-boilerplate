"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { AlertTriangle, Building2, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { PartyPicker } from "@/app/[locale]/dashboard/crm/_components/party-picker";
import { BranchBookDialog } from "./branch-book-dialog";
import { plInt, plMoney } from "./format";
import { ListHeader, TD, TH } from "./ui";
import { useUpdateKomboWarehouse, type KomboOverview, type KomboWarehouse } from "./use-kombo";

export function WarehousesView({
  orgId,
  overview,
  canManage,
}: {
  orgId: string;
  overview: KomboOverview;
  canManage: boolean;
}) {
  const t = useTranslations("modules.tools.kombo.warehouses");
  const tb = useTranslations("modules.tools.kombo.branchBook");
  const update = useUpdateKomboWarehouse(orgId);
  const [bookOpen, setBookOpen] = useState(false);
  const rows = [...overview.warehouses].sort(
    (a, b) =>
      Number(b.included) - Number(a.included) ||
      (a.location_name ?? "").localeCompare(b.location_name ?? "", "pl") ||
      a.name.localeCompare(b.name, "pl")
  );
  const locations = new Set(rows.map((w) => w.location_name).filter(Boolean)).size;
  const unassigned = rows.filter((w) => w.included && !w.is_own && !w.party_id).length;

  function change(w: KomboWarehouse, changes: Parameters<typeof update.mutate>[0]["changes"]) {
    update.mutate(
      { warehouseId: w.id, changes },
      {
        onSuccess: () => toast.success(t("saved")),
        onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
      }
    );
  }

  return (
    <section className="dt-list-view flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
      <ListHeader title={t("title")} count={t("count", { warehouses: rows.length, locations })}>
        {canManage && (
          <Button size="sm" variant="outline" onClick={() => setBookOpen(true)}>
            {tb("open")}
          </Button>
        )}
      </ListHeader>
      {canManage && (
        <BranchBookDialog
          orgId={orgId}
          overview={overview}
          open={bookOpen}
          onOpenChange={setBookOpen}
        />
      )}
      {unassigned > 0 && (
        <div className="border-b bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mr-1 inline size-3.5" aria-hidden />
          {t("unassigned", { count: unassigned })}
        </div>
      )}
      <div className="border-b px-4 py-2 text-xs text-muted-foreground">
        {t("ownHint")}
        {!canManage && <> {t("readOnly")}</>}
      </div>
      <div className="overflow-auto bg-[var(--surface)]">
        <table className="w-full min-w-[1000px] table-fixed border-separate border-spacing-0 text-[0.8125rem] leading-5">
          <colgroup>
            <col style={{ width: 250 }} />
            <col style={{ width: 190 }} />
            <col style={{ width: 210 }} />
            <col style={{ width: 70 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 60 }} />
            <col style={{ width: 100 }} />
          </colgroup>
          <thead>
            <tr>
              {(["name", "location", "party", "lots", "value", "own", "included"] as const).map(
                (h) => (
                  <th key={h} scope="col" className={`${TH} ${h === "name" ? "pl-3" : ""}`}>
                    {t(h)}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className={`${TD} text-center text-muted-foreground`}>
                  {t("empty")}
                </td>
              </tr>
            )}
            {rows.map((w) => (
              <tr
                key={w.id}
                className={`hover:bg-[var(--surface-subtle)] ${w.included ? "" : "opacity-60"}`}
              >
                <td className={`${TD} pl-3`} title={w.name}>
                  <span className="font-mono text-xs">{w.name}</span>
                </td>
                <td className={TD} title={w.location_name ?? undefined}>
                  {w.location_name ?? "—"}
                </td>
                <td className={TD}>
                  <PartyCell
                    orgId={orgId}
                    warehouse={w}
                    canManage={canManage}
                    onChange={(partyId) => change(w, { party_id: partyId })}
                  />
                </td>
                <td className={`${TD} tabular-nums`}>{plInt(w.lots)}</td>
                <td className={`${TD} tabular-nums`}>{plMoney(w.value)}</td>
                <td className={TD}>
                  <Switch
                    checked={w.is_own}
                    disabled={!canManage || update.isPending}
                    aria-label={`${t("own")}: ${w.name}`}
                    onCheckedChange={(v) => change(w, { is_own: v })}
                  />
                </td>
                <td className={TD}>
                  <Switch
                    checked={w.included}
                    disabled={!canManage || update.isPending}
                    aria-label={`${t("included")}: ${w.name}`}
                    onCheckedChange={(v) => change(w, { included: v })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PartyCell({
  orgId,
  warehouse,
  canManage,
  onChange,
}: {
  orgId: string;
  warehouse: KomboWarehouse;
  canManage: boolean;
  onChange: (partyId: string | null) => void;
}) {
  const t = useTranslations("modules.tools.kombo.warehouses");
  const [open, setOpen] = useState(false);
  const party = warehouse.party;

  if (!canManage) {
    return party ? (
      <span className="inline-flex max-w-full items-center gap-1.5">
        <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{party.display_name}</span>
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }

  return (
    <span className="flex max-w-full items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {party ? (
            <button
              type="button"
              className="inline-flex min-w-0 items-center gap-1.5 hover:underline"
            >
              <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{party.display_name}</span>
            </button>
          ) : (
            <button
              type="button"
              className={`inline-flex items-center gap-1 text-xs hover:underline ${
                warehouse.is_own || !warehouse.included
                  ? "text-muted-foreground"
                  : "text-[var(--danger)]"
              }`}
            >
              <Plus className="size-3" aria-hidden /> {t("assign")}
            </button>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-2">
          <PartyPicker
            orgId={orgId}
            value={null}
            autoFocus
            onChange={(p) => {
              if (p) onChange(p.id);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {party && (
        <button
          type="button"
          title={t("clear")}
          aria-label={t("clear")}
          onClick={() => onChange(null)}
          className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}
