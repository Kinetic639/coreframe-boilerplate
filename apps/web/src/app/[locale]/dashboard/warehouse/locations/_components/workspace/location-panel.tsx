"use client";

import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import {
  Archive,
  Ban,
  ChevronRight,
  MoreVertical,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Tag,
  TriangleAlert,
  X,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ListSidePanel } from "@/components/data-table/list-pane";
import {
  deleteLocationAction,
  listLocationMovementsAction,
  setLocationBlockAction,
} from "@/app/actions/warehouse/locations";
import { unassignQrFromLocationAction } from "@/app/actions/qr/assign-location";
import {
  assignFixedGroupsAction,
  assignFixedProductsAction,
  listFixedAssignmentsAction,
  searchProductsForFixedAction,
  unassignFixedProductAction,
} from "@/app/actions/warehouse/location-fixed";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import { LOCATION_ARCHIVE_ERRORS } from "@/lib/warehouse/location-errors";
import {
  childrenIndex,
  descendantIds,
  locationPath,
  type StockSummary,
} from "@/lib/warehouse/location-tree-view";
import { formatDateTime } from "@/lib/date-time/format";
import { LocationIcon, locationLook } from "@/components/warehouse/locations/location-icon";
import type { FixedAssignment } from "@/server/services/location-fixed-assignments.service";
import { cn } from "@/lib/utils";
import type { AmbraLocationInventorySnapshot, LocationMovementLine } from "../../_ambra/types";
import { AssignQrLocationDialog } from "../assign-qr-location-dialog";
import { PrintLocationLabelDialog } from "../print-location-label-dialog";
import { formatQuantity } from "./locations-columns";

export type QrAssignmentInfo = {
  assignmentId: string;
  qrCodeId: string;
  token: string;
  label: string | null;
  status: string;
};

type Tab = "assigned" | "stock" | "inside" | "history" | "details";
type Group = { id: string; name: string; parent_id: string | null };

const TH =
  "h-8 border-b px-3 text-left text-[10px] font-medium uppercase tracking-wide text-muted-foreground";
const TD = "h-[34px] border-b px-3 align-middle";

/** A location's panel beside the list: its stock, what is inside, history and settings. */
export function LocationPanel({
  location,
  locations,
  kinds,
  groups,
  snapshot,
  summaries,
  initialQr,
  canManage,
  onOpen,
  onClose,
}: {
  location: WarehouseLocation;
  locations: WarehouseLocation[];
  kinds: WarehouseLocationKind[];
  groups: Group[];
  snapshot: AmbraLocationInventorySnapshot;
  summaries: Map<string, StockSummary>;
  /** undefined: not known (the page's QR read failed). */
  initialQr: QrAssignmentInfo | null | undefined;
  canManage: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("warehouseLocations.panel");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isFixed = location.purpose === "fixed";
  const isReceiving = location.purpose === "receiving";
  const [tab, setTab] = useState<Tab>(isFixed ? "assigned" : "stock");
  const [qr, setQr] = useState<QrAssignmentInfo | null>(initialQr ?? null);
  const [qrAssignOpen, setQrAssignOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [archiveAsk, setArchiveAsk] = useState(false);
  const [archiveRefused, setArchiveRefused] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);

  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const kindsById = useMemo(() => new Map(kinds.map((k) => [k.id, k])), [kinds]);
  const children = useMemo(() => childrenIndex(locations), [locations]);
  const inside = children.get(location.id) ?? [];
  const path = locationPath(byId, location.id).slice(0, -1);
  const summary = summaries.get(location.id);
  const kind = location.kind_id ? kindsById.get(location.kind_id) : undefined;
  const scope = useMemo(
    () => new Set([location.id, ...descendantIds(children, location.id)]),
    [children, location.id]
  );
  const containers = snapshot.containers.filter((c) => scope.has(c.currentLocationId));
  const inBlocked = location.can_receive === false;
  const outBlocked = location.can_pick === false;

  const refresh = () => router.refresh();

  const setBlock = (inbound: boolean, outbound: boolean, reason?: string | null) =>
    startTransition(async () => {
      const result = await setLocationBlockAction({
        id: location.id,
        inbound,
        outbound,
        reason: reason ?? location.block_reason ?? null,
      });
      if (!result.success) {
        toast.error(t("errors.save"));
        return;
      }
      toast.success(inbound || outbound ? t("blockedToast") : t("unblockedToast"));
      setBlockOpen(false);
      refresh();
    });

  const archive = () =>
    startTransition(async () => {
      const result = await deleteLocationAction({ id: location.id });
      setArchiveAsk(false);
      if (!result.success) {
        const error = (result as { error?: string }).error ?? "";
        const reason = Object.entries(LOCATION_ARCHIVE_ERRORS).find(([, text]) => text === error);
        setArchiveRefused(reason ? reason[0] : "OTHER");
        return;
      }
      toast.success(t("archived"));
      onClose();
      refresh();
    });

  const unlinkQr = () =>
    startTransition(async () => {
      if (!qr) return;
      const result = await unassignQrFromLocationAction(qr.assignmentId);
      if (!result.success) {
        toast.error(t("errors.save"));
        return;
      }
      setQr(null);
      toast.success(t("qrRemoved"));
    });

  const tabs: { id: Tab; label: string }[] = [
    ...(isFixed ? [{ id: "assigned" as const, label: t("tabs.assigned") }] : []),
    { id: "stock", label: `${t("tabs.stock")} (${summary?.totalSkus ?? 0})` },
    { id: "inside", label: `${t("tabs.inside")} (${inside.length})` },
    { id: "history", label: t("tabs.history") },
    { id: "details", label: t("tabs.details") },
  ];

  const statusChip =
    inBlocked || outBlocked ? (
      <Chip tone="bad" icon={<Ban className="size-3" />}>
        {inBlocked && outBlocked ? t("blockedAll") : inBlocked ? t("blockedIn") : t("blockedOut")}
      </Chip>
    ) : (
      <Chip tone="ok">{t("active")}</Chip>
    );

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => (qr ? setPrintOpen(true) : canManage && setQrAssignOpen(true))}
        className="inline-grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label={qr ? t("printLabel") : t("assignQr")}
        title={qr ? t("printLabel") : t("assignQr")}
      >
        <QrCode className="size-4" />
      </button>
      {canManage ? (
        <Link
          href={{
            pathname: "/dashboard/warehouse/locations/[locationId]/edit",
            params: { locationId: location.id },
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
        >
          <Pencil className="size-3.5" />
          {t("edit")}
        </Link>
      ) : null}
      {canManage ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            className="inline-grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("more")}
          >
            <MoreVertical className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuItem asChild>
              <Link
                href={{
                  pathname: "/dashboard/warehouse/locations/new",
                  query: { parent: location.id },
                }}
              >
                <Plus className="mr-2 size-4" />
                {t("addInside")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPrintOpen(true)}>
              <Printer className="mr-2 size-4" />
              {t("printLabel")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                inBlocked || outBlocked ? setBlock(false, false, null) : setBlockOpen(true)
              }
            >
              <Ban className="mr-2 size-4" />
              {inBlocked || outBlocked ? t("unblock") : t("block")}
            </DropdownMenuItem>
            {!isReceiving ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setArchiveAsk(true)}
                >
                  <Archive className="mr-2 size-4" />
                  {t("archive")}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );

  return (
    <ListSidePanel
      titleId="location-panel-title"
      title={t("preview")}
      backLabel={t("back")}
      closeLabel={t("close")}
      onClose={onClose}
      actions={headerActions}
    >
      <div className="flex items-start gap-4 px-5 py-5">
        <LocationIcon {...locationLook(location, kindsById)} size={56} className="rounded-lg" />
        <div className="min-w-0 pt-0.5">
          {path.length ? (
            <nav className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {path.map((step, index) => (
                <span key={step.id} className="inline-flex items-center gap-1">
                  {index ? <ChevronRight className="size-3" aria-hidden="true" /> : null}
                  <button
                    type="button"
                    onClick={() => onOpen(step.id)}
                    className="hover:text-foreground hover:underline"
                  >
                    {step.name}
                  </button>
                </span>
              ))}
            </nav>
          ) : null}
          <h2 id="location-panel-heading" className="text-xl font-semibold tracking-tight">
            {location.name}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {location.code ? <span className="font-mono">{location.code}</span> : null}
            {kind ? <span>{kind.name}</span> : null}
            <span>·</span>
            <span>
              {isReceiving
                ? t("behaviour.receiving")
                : isFixed
                  ? t("behaviour.fixed")
                  : t("behaviour.standard")}
            </span>
            {statusChip}
            {isFixed && location.only_assigned_items ? (
              <Chip tone="muted">{t("onlyAssigned")}</Chip>
            ) : null}
          </div>
        </div>
      </div>

      {inBlocked || outBlocked ? (
        <div className="mx-5 mb-4 flex flex-wrap items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <Ban className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <b>
              {inBlocked && outBlocked
                ? t("blockedAll")
                : inBlocked
                  ? t("blockedIn")
                  : t("blockedOut")}
            </b>
            {location.blocked_at
              ? ` · ${t("since", { date: formatDateTime(location.blocked_at, locale, { dateStyle: "medium" }) })}`
              : ""}
            {location.block_reason ? ` · ${location.block_reason}` : ""}. {t("correctionsPass")}
          </span>
          {canManage ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-background text-foreground"
              disabled={pending}
              onClick={() => setBlock(false, false, null)}
            >
              {t("unblock")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {isReceiving && (summary?.directSkus ?? 0) > 0 ? (
        <div className="mx-5 mb-4 flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-xs">
          <span className="flex-1">
            {t("receivingWaiting", { count: summary?.directSkus ?? 0 })}
          </span>
          <Button asChild size="sm" className="h-7">
            <Link href="/dashboard/warehouse/putaway">{t("putAway")}</Link>
          </Button>
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-px border-y bg-border sm:grid-cols-4">
        <Stat label={t("stats.skus")} value={summary?.totalSkus ?? 0} />
        <Stat label={t("stats.quantity")} value={formatQuantity(summary?.totalQuantity ?? 0)} />
        <Stat label={t("stats.inside")} value={inside.length} />
        <Stat label={t("stats.containers")} value={containers.length} />
      </dl>

      <nav className="flex gap-6 overflow-x-auto border-b px-5" aria-label={t("sections")}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "shrink-0 border-b-2 px-0 py-3 text-sm",
              tab === item.id
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="p-5">
        {tab === "assigned" ? (
          <AssignedTab
            location={location}
            groups={groups}
            snapshot={snapshot}
            canManage={canManage}
          />
        ) : null}
        {tab === "stock" ? (
          <StockTab
            location={location}
            scope={scope}
            byId={byId}
            snapshot={snapshot}
            hasInside={inside.length > 0}
          />
        ) : null}
        {tab === "inside" ? (
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("tabs.inside")}
              </h3>
              {canManage ? (
                <Link
                  href={{
                    pathname: "/dashboard/warehouse/locations/new",
                    query: { parent: location.id },
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="size-3.5" />
                  {t("addInside")}
                </Link>
              ) : null}
            </div>
            {inside.length ? (
              <ul className="overflow-hidden rounded-md border">
                {inside.map((child) => {
                  const sub = summaries.get(child.id);
                  return (
                    <li key={child.id} className="border-b last:border-b-0">
                      <button
                        type="button"
                        onClick={() => onOpen(child.id)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] hover:bg-muted/50"
                      >
                        <LocationIcon {...locationLook(child, kindsById)} size={24} />
                        <span className="min-w-0 flex-1 truncate font-medium">{child.name}</span>
                        {child.code ? (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {child.code}
                          </span>
                        ) : null}
                        <span className="w-24 text-right text-xs tabular-nums text-muted-foreground">
                          {sub?.totalSkus ?? 0} SKU · {formatQuantity(sub?.totalQuantity ?? 0)}
                        </span>
                        <ChevronRight className="size-4 text-muted-foreground" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                {t("nothingInside")}
              </p>
            )}
          </section>
        ) : null}
        {tab === "history" ? <HistoryTab scope={scope} /> : null}
        {tab === "details" ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("tabs.details")}
              </h3>
              <dl>
                <Detail label={t("fields.code")}>
                  <span className="font-mono">{location.code ?? "—"}</span>
                </Detail>
                <Detail label={t("fields.kind")}>{kind?.name ?? "—"}</Detail>
                <Detail label={t("fields.behaviour")}>
                  {isReceiving
                    ? t("behaviour.receiving")
                    : isFixed
                      ? t("behaviour.fixed")
                      : t("behaviour.standard")}
                  {" · "}
                  {location.can_store_inventory ? t("holdsStock") : t("noStock")}
                </Detail>
                <Detail label={t("fields.parent")}>
                  {path.length ? path[path.length - 1].name : t("topLevel")}
                </Detail>
                <Detail label={t("fields.dimensions")}>
                  {location.physical_width_m ||
                  location.physical_depth_m ||
                  location.physical_height_m ? (
                    `${[
                      location.physical_width_m,
                      location.physical_depth_m,
                      location.physical_height_m,
                    ]
                      .map((v) => (v ? Math.round(v * 100) : "–"))
                      .join(" × ")} cm`
                  ) : (
                    <span className="font-normal text-muted-foreground">{t("notSet")}</span>
                  )}
                </Detail>
                <Detail label={t("fields.capacity")}>
                  {location.weight_capacity_kg ? (
                    `${location.weight_capacity_kg} kg`
                  ) : (
                    <span className="font-normal text-muted-foreground">{t("notSet")}</span>
                  )}
                </Detail>
                {location.description ? (
                  <Detail label={t("fields.description")}>{location.description}</Detail>
                ) : null}
              </dl>
            </section>
            <div className="grid content-start gap-6">
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("inOut")}
                </h3>
                <Toggle
                  label={t("inbound")}
                  on={!inBlocked}
                  disabled={!canManage || pending}
                  onChange={(on) => setBlock(!on, outBlocked)}
                  onText={t("allowed")}
                  offText={t("blocked")}
                />
                <Toggle
                  label={t("outbound")}
                  on={!outBlocked}
                  disabled={!canManage || pending}
                  onChange={(on) => setBlock(inBlocked, !on)}
                  onText={t("allowed")}
                  offText={t("blocked")}
                />
                <p className="mt-2 text-xs text-muted-foreground">{t("blockHint")}</p>
              </section>
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("label")}
                </h3>
                {qr ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{qr.label ?? qr.token.slice(0, 12)}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5"
                      onClick={() => setPrintOpen(true)}
                    >
                      <Printer className="size-3.5" />
                      {t("print")}
                    </Button>
                    {canManage ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        disabled={pending}
                        onClick={unlinkQr}
                      >
                        {t("removeQr")}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    {t("noQr")}
                    {canManage ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5"
                        onClick={() => setQrAssignOpen(true)}
                      >
                        <QrCode className="size-3.5" />
                        {t("assignQr")}
                      </Button>
                    ) : null}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : null}
      </div>

      <AssignQrLocationDialog
        open={qrAssignOpen}
        onOpenChange={setQrAssignOpen}
        locationId={location.id}
        locationName={location.name}
        onAssigned={(assignment) => {
          setQr(assignment as QrAssignmentInfo);
          setQrAssignOpen(false);
        }}
      />
      <PrintLocationLabelDialog
        open={printOpen}
        onOpenChange={setPrintOpen}
        locationId={location.id}
        locationName={location.name}
        locationCode={location.code}
      />
      <BlockDialog
        open={blockOpen}
        onOpenChange={setBlockOpen}
        pending={pending}
        onSubmit={(inbound, outbound, reason) => setBlock(inbound, outbound, reason)}
      />
      <AlertDialog open={archiveAsk} onOpenChange={setArchiveAsk}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("archiveTitle", { name: location.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("archiveDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                archive();
              }}
              disabled={pending}
            >
              {t("archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={archiveRefused !== null}
        onOpenChange={(open) => !open && setArchiveRefused(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("archiveRefusedTitle", { name: location.code ?? location.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {archiveRefused === "LOCATION_HAS_STOCK"
                ? t("refused.stock", {
                    skus: summary?.totalSkus ?? 0,
                    quantity: formatQuantity(summary?.totalQuantity ?? 0),
                  })
                : archiveRefused === "LOCATION_HAS_CONTAINERS"
                  ? t("refused.containers", { count: containers.length })
                  : archiveRefused === "LOCATION_HAS_CHILDREN"
                    ? t("refused.children", { count: inside.length })
                    : archiveRefused === "LOCATION_IS_RECEIVING"
                      ? t("refused.receiving")
                      : t("refused.other")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("close")}</AlertDialogCancel>
            {archiveRefused === "LOCATION_HAS_STOCK" ||
            archiveRefused === "LOCATION_HAS_CONTAINERS" ? (
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault();
                  setArchiveRefused(null);
                  setBlock(inBlocked, true, location.block_reason);
                }}
              >
                <Ban className="mr-2 size-4" />
                {t("blockOutbound")}
              </AlertDialogAction>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ListSidePanel>
  );
}

function Chip({
  tone,
  icon,
  children,
}: {
  tone: "ok" | "bad" | "muted" | "warn";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px]",
        tone === "ok" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        tone === "bad" && "bg-destructive/10 text-destructive",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "warn" && "bg-primary/10 text-primary"
      )}
    >
      {icon ?? <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 bg-background px-4 py-3.5">
      <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(8rem,0.8fr)_minmax(0,1.2fr)] gap-4 border-b py-2.5 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium">{children}</dd>
    </div>
  );
}

function Toggle({
  label,
  on,
  disabled,
  onChange,
  onText,
  offText,
}: {
  label: string;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  onText: string;
  offText: string;
}) {
  return (
    <label className="flex items-center justify-between border-b py-2.5 text-sm last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="inline-flex items-center gap-2">
        <span className={cn("text-xs", on ? "text-muted-foreground" : "text-destructive")}>
          {on ? onText : offText}
        </span>
        <Switch checked={on} disabled={disabled} onCheckedChange={onChange} />
      </span>
    </label>
  );
}

function StockTab({
  location,
  scope,
  byId,
  snapshot,
  hasInside,
}: {
  location: WarehouseLocation;
  scope: Set<string>;
  byId: Map<string, WarehouseLocation>;
  snapshot: AmbraLocationInventorySnapshot;
  hasInside: boolean;
}) {
  const t = useTranslations("warehouseLocations.panel");
  const [withInside, setWithInside] = useState(hasInside);
  const [all, setAll] = useState(false);
  const lines = snapshot.balances
    .filter((line) => (withInside ? scope.has(line.locationId) : line.locationId === location.id))
    .sort((a, b) => b.onHandQuantity - a.onHandQuantity);
  const shown = all ? lines : lines.slice(0, 30);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {withInside ? t("stockWithInside") : t("stockHere")}
        </h3>
        {hasInside ? (
          <span className="inline-flex gap-0.5 rounded-md border p-0.5 text-xs">
            {[true, false].map((value) => (
              <button
                key={String(value)}
                type="button"
                onClick={() => setWithInside(value)}
                className={cn(
                  "h-6 rounded px-2",
                  withInside === value ? "bg-muted font-medium" : "text-muted-foreground"
                )}
              >
                {value ? t("withInside") : t("onlyHere")}
              </button>
            ))}
          </span>
        ) : null}
      </div>
      {lines.length ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[520px] border-separate border-spacing-0 text-[13px]">
            <thead>
              <tr>
                <th className={TH}>{t("cols.product")}</th>
                <th className={cn(TH, "w-28")}>{t("cols.place")}</th>
                <th className={cn(TH, "w-24 text-right")}>{t("cols.onHand")}</th>
                <th className={cn(TH, "w-24 text-right")}>{t("cols.available")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((line) => (
                <tr key={line.id} className="hover:bg-muted/40">
                  <td className={TD}>
                    <span className="block truncate font-medium">
                      {line.productName || line.sku}
                    </span>
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {line.sku}
                    </span>
                  </td>
                  <td className={cn(TD, "font-mono text-xs text-muted-foreground")}>
                    {byId.get(line.locationId)?.code ?? byId.get(line.locationId)?.name ?? "—"}
                  </td>
                  <td className={cn(TD, "text-right tabular-nums")}>
                    {formatQuantity(line.onHandQuantity)}{" "}
                    <small className="text-muted-foreground">{line.unitCode}</small>
                  </td>
                  <td
                    className={cn(
                      TD,
                      "text-right tabular-nums",
                      line.availableQuantity <= 0 && "text-destructive"
                    )}
                  >
                    {formatQuantity(line.availableQuantity)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t("stockEmpty")}
        </p>
      )}
      {lines.length > shown.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2 text-xs text-muted-foreground hover:text-foreground"
        >
          {t("showAll", { count: lines.length })} →
        </button>
      ) : null}
    </section>
  );
}

function HistoryTab({ scope }: { scope: Set<string> }) {
  const t = useTranslations("warehouseLocations.panel");
  const locale = useLocale();
  const ids = useMemo(() => [...scope].sort(), [scope]);
  const query = useInfiniteQuery({
    queryKey: ["warehouse", "location-movements", ids],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const result = await listLocationMovementsAction({ locationIds: ids, before: pageParam });
      if (!result.success || !("data" in result)) throw new Error("load");
      return result.data as { lines: LocationMovementLine[]; hasMore: boolean };
    },
    getNextPageParam: (last) =>
      last.hasMore ? (last.lines[last.lines.length - 1]?.createdAt ?? null) : null,
    staleTime: 60_000,
  });
  const lines = query.data?.pages.flatMap((page) => page.lines) ?? [];
  if (query.isLoading)
    return <p className="py-6 text-center text-sm text-muted-foreground">{t("loading")}</p>;
  if (query.isError)
    return <p className="py-6 text-center text-sm text-destructive">{t("errors.load")}</p>;
  if (!lines.length)
    return (
      <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
        {t("noHistory")}
      </p>
    );
  return (
    <section>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th className={cn(TH, "w-40")}>{t("cols.document")}</th>
              <th className={cn(TH, "w-32")}>{t("cols.when")}</th>
              <th className={TH}>{t("cols.product")}</th>
              <th className={cn(TH, "w-20 text-right")}>{t("cols.quantity")}</th>
              <th className={cn(TH, "w-32")}>{t("cols.who")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const inbound = line.destinationLocationId && scope.has(line.destinationLocationId);
              const outbound = line.sourceLocationId && scope.has(line.sourceLocationId);
              const sign = inbound && !outbound ? "+" : outbound && !inbound ? "−" : "";
              return (
                <tr key={line.id}>
                  <td className={cn(TD, "font-mono text-xs")}>{line.movementNumber}</td>
                  <td className={cn(TD, "text-xs text-muted-foreground")}>
                    {formatDateTime(line.postedAt ?? line.createdAt, locale, {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </td>
                  <td className={TD}>
                    <span className="block truncate">{line.productName || line.sku}</span>
                  </td>
                  <td
                    className={cn(
                      TD,
                      "text-right tabular-nums",
                      sign === "+" && "text-emerald-600",
                      sign === "−" && "text-destructive"
                    )}
                  >
                    {sign}
                    {formatQuantity(line.quantity)}
                  </td>
                  <td className={cn(TD, "truncate text-xs text-muted-foreground")}>
                    {line.actorName ?? "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {query.hasNextPage ? (
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
          className="mt-2 text-xs text-muted-foreground hover:text-foreground"
        >
          {t("older")} →
        </button>
      ) : null}
    </section>
  );
}

function BlockDialog({
  open,
  onOpenChange,
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (inbound: boolean, outbound: boolean, reason: string | null) => void;
}) {
  const t = useTranslations("warehouseLocations.panel");
  const [inbound, setInbound] = useState(false);
  const [outbound, setOutbound] = useState(true);
  const [reason, setReason] = useState("");
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("blockTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("blockHint")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1">
          <Toggle
            label={t("blockInbound")}
            on={inbound}
            disabled={pending}
            onChange={setInbound}
            onText={t("yes")}
            offText={t("no")}
          />
          <Toggle
            label={t("blockOutboundShort")}
            on={outbound}
            disabled={pending}
            onChange={setOutbound}
            onText={t("yes")}
            offText={t("no")}
          />
          <label className="mt-2 grid gap-1.5 text-sm">
            <span className="text-muted-foreground">{t("reason")}</span>
            <Input
              value={reason}
              maxLength={200}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t("reasonPlaceholder")}
            />
          </label>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending || (!inbound && !outbound)}
            onClick={(event) => {
              event.preventDefault();
              onSubmit(inbound, outbound, reason.trim() || null);
            }}
          >
            <Ban className="mr-2 size-4" />
            {t("block")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AssignedTab({
  location,
  groups,
  snapshot,
  canManage,
}: {
  location: WarehouseLocation;
  groups: Group[];
  snapshot: AmbraLocationInventorySnapshot;
  canManage: boolean;
}) {
  const t = useTranslations("warehouseLocations.panel");
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const queryKey = ["warehouse", "location-fixed", location.id];

  // The page loads every fixed assignment of the branch up front, so opening
  // this tab sends no request. A change returns the location's new list, which
  // replaces the cached one; the cache is kept for the whole visit so a later
  // visit to this tab never falls back to the page's older list.
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const result = await listFixedAssignmentsAction({ locationId: location.id });
      if (!result.success) throw new Error("load");
      return result.data;
    },
    initialData: () => snapshot.fixed.filter((item) => item.locationId === location.id),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const error = query.isError;
  const items: FixedAssignment[] | undefined = query.data;

  const apply = (result: { success: true; data: FixedAssignment[] } | { success: false }) => {
    if (result.success) queryClient.setQueryData(queryKey, result.data);
    else {
      toast.error(t("errors.save"));
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  const remove = (id: string) =>
    startTransition(async () => {
      apply(await unassignFixedProductAction({ ruleId: id, locationId: location.id }));
    });
  const addProducts = (ids: string[]) =>
    startTransition(async () => {
      apply(await assignFixedProductsAction({ locationId: location.id, productIds: ids }));
    });
  const addGroups = (ids: string[]) =>
    startTransition(async () => {
      apply(await assignFixedGroupsAction({ locationId: location.id, groupIds: ids }));
    });

  // Stock of each assigned product on this location.
  const onHandByProduct = useMemo(() => {
    const out = new Map<string, number>();
    for (const line of snapshot.balances) {
      if (line.locationId !== location.id) continue;
      const productId = line.productId;
      if (productId) out.set(productId, (out.get(productId) ?? 0) + line.onHandQuantity);
    }
    return out;
  }, [location.id, snapshot.balances]);

  if (error)
    return <p className="py-6 text-center text-sm text-destructive">{t("errors.assigned")}</p>;
  if (!items)
    return <p className="py-6 text-center text-sm text-muted-foreground">{t("loading")}</p>;
  const groupRules = items.filter((item) => item.target === "group");
  const productRules = items.filter((item) => item.target === "product");
  const groupName = (id: string | null) => groups.find((g) => g.id === id)?.name ?? "—";

  return (
    <div className="grid gap-6">
      <p className="flex gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        {t("assignedHint")}
      </p>
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("groups")}
          </h3>
          {canManage ? (
            <GroupAdder
              groups={groups}
              taken={new Set(groupRules.map((g) => g.groupId ?? ""))}
              disabled={pending}
              onAdd={addGroups}
            />
          ) : null}
        </div>
        {groupRules.length ? (
          <div className="flex flex-wrap gap-2">
            {groupRules.map((rule) => {
              const group = groups.find((g) => g.id === rule.groupId);
              const subgroups = groups.filter((g) => g.parent_id === rule.groupId).length;
              return (
                <span
                  key={rule.id}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs"
                >
                  <Tag className="size-3.5 text-muted-foreground" />
                  {rule.groupName ?? groupName(rule.groupId)}
                  {group && subgroups ? (
                    <span className="text-muted-foreground">· {t("withSubgroups")}</span>
                  ) : null}
                  {canManage ? (
                    <button
                      type="button"
                      aria-label={t("unassign")}
                      disabled={pending}
                      onClick={() => remove(rule.id)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </span>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noGroups")}</p>
        )}
      </section>
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("products")}
          </h3>
          {canManage ? <ProductAdder disabled={pending} onAdd={addProducts} /> : null}
        </div>
        {productRules.length ? (
          <ul className="overflow-hidden rounded-md border">
            {productRules.map((rule) => (
              <li
                key={rule.id}
                className="flex items-center gap-3 border-b px-3 py-2 text-[13px] last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {rule.productName ?? "—"}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t("onHandHere", {
                    quantity: formatQuantity(onHandByProduct.get(rule.productId ?? "") ?? 0),
                  })}
                </span>
                {canManage ? (
                  <button
                    type="button"
                    aria-label={t("unassign")}
                    disabled={pending}
                    onClick={() => remove(rule.id)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noProducts")}</p>
        )}
      </section>
    </div>
  );
}

function GroupAdder({
  groups,
  taken,
  disabled,
  onAdd,
}: {
  groups: Group[];
  taken: Set<string>;
  disabled: boolean;
  onAdd: (ids: string[]) => void;
}) {
  const t = useTranslations("warehouseLocations.panel");
  const [open, setOpen] = useState(false);
  const mains = groups.filter((g) => !g.parent_id);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          disabled={disabled || !groups.length}
        >
          <Plus className="size-3.5" />
          {t("assignGroup")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-80 w-72 overflow-y-auto p-1">
        {mains.map((main) => (
          <div key={main.id}>
            {[main, ...groups.filter((g) => g.parent_id === main.id)].map((group) => (
              <button
                key={group.id}
                type="button"
                disabled={taken.has(group.id)}
                onClick={() => {
                  setOpen(false);
                  onAdd([group.id]);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-40",
                  group.parent_id && "pl-6"
                )}
              >
                <Tag className="size-3.5 text-muted-foreground" />
                {group.name}
              </button>
            ))}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function ProductAdder({ disabled, onAdd }: { disabled: boolean; onAdd: (ids: string[]) => void }) {
  const t = useTranslations("warehouseLocations.panel");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; sku: string | null }[]>([]);
  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void searchProductsForFixedAction({ query }).then((result) => {
        if (live && result.success) setResults(result.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={disabled}>
          <Plus className="size-3.5" />
          {t("assignProduct")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchProduct")}
          className="rounded-none border-0 border-b focus-visible:ring-0"
        />
        <div className="max-h-72 overflow-y-auto p-1">
          {results.map((product) => (
            <button
              key={product.id}
              type="button"
              onClick={() => {
                setOpen(false);
                setQuery("");
                onAdd([product.id]);
              }}
              className="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-muted"
            >
              <span className="truncate text-sm">{product.name}</span>
              {product.sku ? (
                <span className="font-mono text-[11px] text-muted-foreground">{product.sku}</span>
              ) : null}
            </button>
          ))}
          {query.trim().length >= 2 && !results.length ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {t("noProductsFound")}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
