"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import {
  Box,
  Check,
  CheckCircle2,
  Loader2,
  MapPin,
  PackagePlus,
  Search,
  Tag,
  TriangleAlert,
  X,
} from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useWarehouseLocationsQuery } from "@/hooks/queries/warehouse";
import {
  SharedCameraProvider,
  type QrScanLookup,
} from "@/components/features/qr/qr-camera-scanner";
import { ScanStrip } from "./scan-strip";
import type { ScanIndex, ScanResolution } from "./scan-index";
import { unlockScanSound } from "./scan-feedback";
import { putawayBatchAction } from "@/app/actions/warehouse/putaway-scan";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";
import type {
  LocationContents,
  LocationRef,
  ScannedContainer,
} from "@/server/services/putaway-scan.service";
import { PartPicker, initialPick, pickedLines, type PickState } from "./part-picker";
import {
  formatQty,
  isContainerPart,
  isLoosePart,
  itemKey,
  locLabel,
  placementWarning,
  type OnlyAssigned,
  type RepairOrderInfo,
} from "./putaway-utils";
import { shortNumber } from "./putaway-rows";
import { relocateContainerAction } from "@/app/actions/warehouse/relocate-container";

type Step =
  | { kind: "scan" }
  | { kind: "container"; container: ScannedContainer }
  | {
      kind: "new";
      qrCodeId: string | null;
      location: LocationRef | null;
      repairOrderId: string | null;
    }
  /** A scanned location: shown at once, what lies there loads in the background. */
  | { kind: "location"; contents: LocationContents; loading?: boolean }
  | { kind: "loose"; location: LocationRef }
  | { kind: "scanLocation"; back: Extract<Step, { kind: "new" }> }
  | { kind: "scanSticker"; back: Extract<Step, { kind: "new" }> }
  /** Putting away one order's part from the list: pick its container. */
  | { kind: "order"; repairOrderId: string; focusKey: string | null }
  /**
   * Opened from an order on the list: where the order lies and its parts
   * (ticked); scanning its container or a shelf puts them there, a blank
   * sticker starts a new place.
   */
  | { kind: "orderScan"; repairOrderId: string };

export type ScanFlowStep = Step;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
  receivingLocationId: string | null;
  items: ReceivingPendingItem[];
  orders: Record<string, RepairOrderInfo>;
  /** Recognises scanned codes on the phone (see scan-index). */
  scanIndex: ScanIndex;
  /** Open straight into a step (e.g. "new container" from the list). */
  initialStep?: Step;
  /** Locations that take only their assigned products (see placementWarning). */
  onlyAssigned?: OnlyAssigned;
  /** Opened on an order: only these of its parts come ticked (itemKey). */
  preselect?: string[] | null;
};

const CONTAINER_TARGET = "inventory.container";
const LOCATION_TARGET = "warehouse.location";

/** Steps that wait for a code: the camera strip arms itself on them. */
const SCAN_STEPS = new Set<Step["kind"]>(["scan", "scanLocation", "scanSticker", "orderScan"]);

/**
 * Whether a step waits for a code: the scan steps, a new container still
 * missing its label or its shelf, a container not on a shelf yet.
 */
function waitsForCode(step: Step) {
  if (SCAN_STEPS.has(step.kind)) return true;
  if (step.kind === "new") return !!step.repairOrderId && (!step.qrCodeId || !step.location);
  if (step.kind === "container") return !step.container.location;
  return false;
}

/** What the user holds, in the list's row style: number /unit/wh and a count. */
function Holding({ title, suffix, count }: { title: string; suffix?: string; count?: string }) {
  return (
    <div
      className="flex items-baseline gap-3 border-b px-3 py-2.5 tabular-nums"
      data-testid="scan-flow-holding"
    >
      <span className="min-w-0 flex-1 truncate">
        <span className="text-xl font-semibold">{title}</span>
        {suffix ? <span className="text-muted-foreground text-sm">{suffix}</span> : null}
      </span>
      {count ? <span className="shrink-0 text-xl font-semibold">{count}</span> : null}
    </div>
  );
}

/** The scanned code and what it means here. */
function Hit({
  tone,
  top,
  bottom,
  testId,
}: {
  tone: "ok" | "bad" | "info";
  top: string;
  bottom?: React.ReactNode;
  testId?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-lg border-2 px-3 py-2.5",
        tone === "ok" && "border-emerald-500 bg-emerald-500/10",
        tone === "bad" && "border-red-500 bg-red-500/10",
        tone === "info" && "border-sky-500 bg-sky-500/10"
      )}
      data-testid={testId}
    >
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full",
          tone === "ok" && "bg-emerald-500 text-black",
          tone === "bad" && "bg-red-500 text-white",
          tone === "info" && "bg-sky-500 text-black"
        )}
      >
        {tone === "bad" ? (
          <X className="h-4 w-4" />
        ) : tone === "ok" ? (
          <Check className="h-4 w-4" />
        ) : (
          <MapPin className="h-4 w-4" />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-mono text-lg font-bold">{top}</span>
        {bottom ? (
          <span className="text-muted-foreground block truncate text-sm">{bottom}</span>
        ) : null}
      </span>
    </div>
  );
}

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-1.5">
    <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{title}</h3>
    {children}
  </section>
);

/** Places as big tiles: the location code large, what lies there below. */
function Tiles({
  items,
  testId,
}: {
  items: Array<{ key: string; top: string; sub: string; onClick?: () => void }>;
  testId?: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((x) =>
        x.onClick ? (
          <button
            type="button"
            key={x.key}
            onClick={x.onClick}
            className="hover:bg-muted rounded-lg border px-3 py-2 text-left"
            data-testid={testId}
          >
            <span className="block font-mono text-xl font-bold">{x.top}</span>
            <span className="text-muted-foreground block truncate font-mono text-xs">{x.sub}</span>
          </button>
        ) : (
          <div key={x.key} className="rounded-lg border px-3 py-2" data-testid={testId}>
            <span className="block font-mono text-xl font-bold">{x.top}</span>
            <span className="text-muted-foreground block truncate font-mono text-xs">{x.sub}</span>
          </div>
        )
      )}
    </div>
  );
}

/**
 * The scan-driven putaway, in a bottom sheet sized for a phone. One scan
 * decides the path: a repair-order container (add its order's parts), a
 * fresh sticker (new container: order -> parts -> location, location any
 * time) or a location (what lies there; add to a container, new container
 * here, or put loose items away). After each putaway the scanner reopens.
 */
export function ScanFlow({
  open,
  onOpenChange,
  branchId,
  receivingLocationId,
  items,
  orders,
  initialStep,
  scanIndex,
  onlyAssigned,
  preselect = null,
}: Props) {
  const t = useTranslations("modules.warehouse.putaway.scan");
  const tErr = useTranslations("modules.warehouse.putaway.scan.errors");
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep ?? { kind: "scan" });
  const [pick, setPick] = useState<PickState>(() => {
    // Opened from an order on the list: all of that order's waiting parts
    // come ticked (untick what is not physically in hand).
    const orderId =
      initialStep?.kind === "container"
        ? initialStep.container.repairOrderId
        : initialStep?.kind === "new"
          ? initialStep.repairOrderId
          : initialStep?.kind === "scanSticker"
            ? initialStep.back.repairOrderId
            : initialStep?.kind === "orderScan"
              ? initialStep.repairOrderId
              : null;
    if (orderId) {
      const parts = items.filter((i) => i.repairOrderId === orderId && isContainerPart(i));
      const pick = initialPick(parts, true);
      if (preselect) {
        for (const key of Object.keys(pick)) pick[key].checked = preselect.includes(key);
      }
      return pick;
    }
    if (initialStep?.kind !== "order" || !initialStep.focusKey) return {};
    const focused = items.find((i) => itemKey(i) === initialStep.focusKey);
    return focused ? { [initialStep.focusKey]: { checked: true, quantity: focused.quantity } } : {};
  });
  const [busy, setBusy] = useState(false);
  // Opened on an order: after each putaway the sheet comes back to it.
  const [homeOrder] = useState(
    initialStep?.kind === "orderScan" ? initialStep.repairOrderId : null
  );
  const [lastDone, setLastDone] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const tScan = useTranslations("qrScanner");
  // Armed: the next code read is taken. Re-armed whenever a step waits for
  // a code (start, "scan location", "scan sticker" -- also right after a
  // putaway), paused by any read and by touching the form below.
  const [armed, setArmed] = useState(waitsForCode(initialStep ?? { kind: "scan" }));
  useEffect(() => {
    if (waitsForCode(step)) setArmed(true);
  }, [step]);
  const locationsQuery = useWarehouseLocationsQuery(open ? branchId : null);
  const locations = useMemo(
    () =>
      (locationsQuery.data ?? []).filter(
        (l) => l.can_store_inventory !== false && l.id !== receivingLocationId
      ),
    [locationsQuery.data, receivingLocationId]
  );

  const containerPartsByOrder = useMemo(() => {
    const map = new Map<string, ReceivingPendingItem[]>();
    for (const item of items) {
      if (!item.repairOrderId || !isContainerPart(item)) continue;
      const list = map.get(item.repairOrderId) ?? [];
      list.push(item);
      map.set(item.repairOrderId, list);
    }
    return map;
  }, [items]);
  const looseParts = useMemo(() => items.filter(isLoosePart), [items]);

  const goScan = () => {
    setPick({});
    setQuery("");
    setStep(homeOrder ? { kind: "orderScan", repairOrderId: homeOrder } : { kind: "scan" });
  };

  // Back on the order after a putaway: what still waits comes ticked again
  // once the refreshed list arrives (nothing is ticked until then, so the
  // parts just put away cannot be sent twice).
  const homeParts = homeOrder ? containerPartsByOrder.get(homeOrder) : undefined;
  const [staleParts, setStaleParts] = useState<ReceivingPendingItem[] | undefined | null>(null);
  useEffect(() => {
    if (staleParts === null || homeParts === staleParts) return;
    setStaleParts(null);
    setPick(initialPick(homeParts ?? [], true));
  }, [homeParts, staleParts]);

  const startNew = (patch: Partial<Extract<Step, { kind: "new" }>> = {}) => {
    const orderIds = [...containerPartsByOrder.keys()];
    const only = orderIds.length === 1 ? orderIds[0] : null;
    const next = {
      kind: "new" as const,
      qrCodeId: null,
      location: null,
      repairOrderId: only,
      ...patch,
    };
    setPick({});
    setQuery("");
    setStep(next);
  };

  const openContainer = (container: ScannedContainer) => {
    setPick(initialPick(containerPartsByOrder.get(container.repairOrderId) ?? [], true));
    setStep({ kind: "container", container });
  };

  const openLoose = (location: LocationRef) => {
    // Bulk material whose fixed bin is this location comes preselected.
    setPick(
      Object.fromEntries(
        looseParts.map((i) => [
          itemKey(i),
          { checked: i.defaultLocation?.id === location.id, quantity: i.quantity },
        ])
      )
    );
    setStep({ kind: "loose", location });
  };

  /**
   * A scanned location opens at once with what the phone already knows (the
   * location, containers of the listed orders there); what lies there loose
   * loads in the background.
   */
  /** Refusal of a location scan: where the label really belongs, when known. */
  const notHere = (otherBranch: string | null | undefined) =>
    otherBranch ? t("locationInBranch", { branch: otherBranch }) : t("locationNotHere");

  /**
   * A location missing from the phone's list is never refused on the phone's
   * word alone: the server confirms (and says which branch it belongs to).
   */
  async function confirmLocation(locationId: string) {
    try {
      return await scanIndex.locationContents(locationId);
    } catch {
      return null;
    }
  }

  async function openLocation(
    locationId: string,
    known: LocationContents | null | undefined,
    knownBranch: string | null | undefined,
    fromServer: boolean
  ): Promise<string | null> {
    if (known) {
      setStep({ kind: "location", contents: known });
      return null;
    }
    // The server already looked and did not find it in this branch.
    if (fromServer) return notHere(knownBranch);
    const loc = locations.find((l) => l.id === locationId);
    if (!loc) {
      const checked = await confirmLocation(locationId);
      if (!checked) return t("offline");
      if (!checked.contents) return notHere(checked.otherBranch);
      setStep({ kind: "location", contents: checked.contents });
      return null;
    }
    const ref = { id: locationId, code: loc.code ?? null, name: loc.name ?? null };
    setStep({
      kind: "location",
      loading: true,
      contents: {
        location: ref,
        isReceiving: false,
        containers: [...scanIndex.containers.values()]
          .filter((c) => c.location?.id === locationId && c.status === "active")
          .map((c) => ({ ...c, itemCount: -1 })),
        loose: [],
      },
    });
    scanIndex
      .locationContents(locationId)
      .then(({ contents }) =>
        setStep((current) =>
          current.kind === "location" && current.contents.location.id === locationId
            ? contents
              ? { kind: "location", contents }
              : { ...current, loading: false }
            : current
        )
      )
      .catch(() =>
        setStep((current) =>
          current.kind === "location" && current.contents.location.id === locationId
            ? { ...current, loading: false }
            : current
        )
      );
    return null;
  }

  async function handleStartScan(
    resolution: Extract<ScanResolution, { ok: true }>
  ): Promise<string | null> {
    const target = resolution.lookup.assignment;
    if (!target) {
      startNew({ qrCodeId: resolution.lookup.id });
      return null;
    }
    if (target.target_type === CONTAINER_TARGET) {
      const container = resolution.container ?? scanIndex.containers.get(target.target_id) ?? null;
      if (!container) return t("containerNotHere");
      openContainer(container);
      return null;
    }
    if (target.target_type === LOCATION_TARGET) {
      if (target.target_id === receivingLocationId) return t("scanIsReceiving");
      return openLocation(
        target.target_id,
        resolution.location,
        resolution.locationBranch,
        !resolution.local
      );
    }
    return t("unknownCode");
  }

  async function handleLocationScan(
    back: Extract<Step, { kind: "new" }>,
    lookup: QrScanLookup
  ): Promise<string | null> {
    if (lookup.assignment?.target_type !== LOCATION_TARGET) return t("scanNotLocation");
    if (lookup.assignment.target_id === receivingLocationId) return t("scanIsReceiving");
    const match = locations.find((l) => l.id === lookup.assignment?.target_id);
    if (match) {
      setStep({ ...back, location: { id: match.id, code: match.code ?? null, name: match.name } });
      return null;
    }
    // Not on the phone's list: the server decides (and names the other branch).
    const checked = await confirmLocation(lookup.assignment.target_id);
    if (!checked) return t("offline");
    if (!checked.contents) return notHere(checked.otherBranch);
    setStep({ ...back, location: checked.contents.location });
    return null;
  }

  /** A new container still waiting: a blank label names it, a shelf places it. */
  async function handleNewScan(
    current: Extract<Step, { kind: "new" }>,
    lookup: QrScanLookup
  ): Promise<string | null> {
    if (!lookup.assignment) {
      if (current.qrCodeId) return t("scanNotLocation");
      setStep({ ...current, qrCodeId: lookup.id });
      return null;
    }
    if (lookup.assignment.target_type === LOCATION_TARGET) {
      return handleLocationScan(current, lookup);
    }
    return current.qrCodeId ? t("scanNotLocation") : t("stickerTaken");
  }

  /** A container not on a shelf yet: the scanned shelf takes it, whole. */
  async function handleRelocate(
    container: ScannedContainer,
    lookup: QrScanLookup
  ): Promise<string | null> {
    if (container.location) return t("unknownCode");
    if (lookup.assignment?.target_type !== LOCATION_TARGET) return t("scanNotLocation");
    const locationId = lookup.assignment.target_id;
    if (locationId === receivingLocationId) return t("scanIsReceiving");
    const match = locations.find((l) => l.id === locationId);
    const result = await relocateContainerAction({
      containerId: container.id,
      destinationLocationId: locationId,
    });
    if (!result.success) {
      const code = (result as { error: string }).error;
      return tErr.has(code) ? tErr(code) : tErr("unexpected");
    }
    const location = { id: locationId, code: match?.code ?? null, name: match?.name ?? null };
    toast.success(
      t("relocated", { code: container.code, location: locLabel(location.code, location.name) })
    );
    router.refresh();
    setStep({ kind: "container", container: { ...container, location } });
    return null;
  }

  async function handleStickerScan(
    back: Extract<Step, { kind: "new" }>,
    lookup: QrScanLookup
  ): Promise<string | null> {
    if (lookup.assignment) return t("stickerTaken");
    setStep({ ...back, qrCodeId: lookup.id });
    return null;
  }

  /**
   * A scan on an order: its container (add to it), a shelf (its container
   * there, or a new place there) or a blank sticker (a new place). The ticked
   * parts stay ticked.
   */
  async function handleOrderScan(
    repairOrderId: string,
    resolution: Extract<ScanResolution, { ok: true }>
  ): Promise<string | null> {
    const target = resolution.lookup.assignment;
    const info = orders[repairOrderId];
    const newPlace = {
      kind: "new" as const,
      qrCodeId: null,
      location: null,
      repairOrderId,
    };
    if (!target) {
      setStep({ ...newPlace, qrCodeId: resolution.lookup.id });
      return null;
    }
    if (target.target_type === CONTAINER_TARGET) {
      const container = resolution.container ?? scanIndex.containers.get(target.target_id) ?? null;
      if (!container) return t("containerNotHere");
      if (container.repairOrderId !== repairOrderId) {
        return t("otherOrderContainer", { order: container.zlNumber ?? "—" });
      }
      setStep({ kind: "container", container });
      return null;
    }
    if (target.target_type === LOCATION_TARGET) {
      if (target.target_id === receivingLocationId) return t("scanIsReceiving");
      const here = (info?.containers ?? []).find(
        (c) => c.status === "active" && c.location?.id === target.target_id
      );
      if (here) {
        setStep({
          kind: "container",
          container: {
            id: here.id,
            code: here.code,
            status: here.status,
            location: here.location,
            repairOrderId,
            zlNumber: info?.zlNumber ?? null,
            clientName: info?.clientName ?? null,
            vehicleBrand: info?.vehicleBrand ?? null,
          },
        });
        return null;
      }
      const match = locations.find((l) => l.id === target.target_id);
      if (match) {
        setStep({
          ...newPlace,
          location: { id: match.id, code: match.code ?? null, name: match.name },
        });
        return null;
      }
      const checked = await confirmLocation(target.target_id);
      if (!checked) return t("offline");
      if (!checked.contents) return notHere(checked.otherBranch);
      setStep({ ...newPlace, location: checked.contents.location });
      return null;
    }
    return t("unknownCode");
  }

  async function handleCode(text: string): Promise<string | null> {
    // Known codes are answered on the phone; only unknown ones ask the server.
    const resolved = await scanIndex.resolve(text);
    if (!resolved.ok) {
      const reason = (resolved as Extract<ScanResolution, { ok: false }>).reason;
      return reason === "offline" ? t("offline") : tScan(reason);
    }
    const ok = resolved as Extract<ScanResolution, { ok: true }>;
    const error =
      step.kind === "scanLocation"
        ? await handleLocationScan(step.back, ok.lookup)
        : step.kind === "new"
          ? await handleNewScan(step, ok.lookup)
          : step.kind === "container"
            ? await handleRelocate(step.container, ok.lookup)
            : step.kind === "scanSticker"
              ? await handleStickerScan(step.back, ok.lookup)
              : step.kind === "orderScan"
                ? await handleOrderScan(step.repairOrderId, ok)
                : await handleStartScan(ok);
    // One scan, one action: pause after a taken code.
    if (!error) setArmed(false);
    return error;
  }

  async function submit(input: {
    locationId: string | null;
    containerId: string | null;
    newContainerRepairOrderId: string | null;
    qrCodeId?: string | null;
    sourceItems: ReceivingPendingItem[];
  }) {
    const lines = pickedLines(input.sourceItems, pick);
    if (lines.length === 0) return;
    setBusy(true);
    try {
      const { sourceItems: _items, ...target } = input;
      void _items;
      const result = await putawayBatchAction({ ...target, lines });
      if (!result.success) {
        const code = (result as { error: string }).error;
        toast.error(tErr.has(code) ? tErr(code) : tErr("unexpected"));
        return;
      }
      const data = result.data;
      // The whole batch is one MM: name it so the user can find it.
      const doc = data.documentNumber ? ` · ${data.documentNumber}` : "";
      if (data.containerCreated) {
        toast.success(
          t("doneNew", { code: data.containerCode ?? "", count: data.lineCount }) + doc
        );
        if (data.qrAssigned === false) toast.warning(t("stickerNotBound"));
        // The sticker now names this container: its next scan is known at once.
        if (data.qrAssigned !== false && input.qrCodeId && data.containerId) {
          scanIndex.bindSticker(input.qrCodeId, data.containerId);
        }
      } else if (data.containerCode) {
        toast.success(
          t("doneContainer", { code: data.containerCode, count: data.lineCount }) + doc
        );
      } else {
        toast.success(t("doneLoose", { count: data.lineCount }) + doc);
      }
      router.refresh();
      if (homeOrder) {
        setLastDone(
          data.containerCode
            ? t("doneContainer", { code: data.containerCode, count: data.lineCount }) + doc
            : t("doneLoose", { count: data.lineCount }) + doc
        );
        // Nothing ticked until the refreshed list says what still waits.
        setStaleParts(homeParts);
        setPick({});
        setQuery("");
        setStep({ kind: "orderScan", repairOrderId: homeOrder });
      } else {
        goScan();
      }
    } catch {
      toast.error(tErr("unexpected"));
    } finally {
      setBusy(false);
    }
  }

  const footer = (label: string, disabled: boolean, onClick: () => void, testId: string) => (
    <div className="bg-background border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <Button
        type="button"
        className="h-14 w-full text-base"
        disabled={disabled || busy}
        onClick={onClick}
        data-testid={testId}
      >
        {busy && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
        {label}
      </Button>
    </div>
  );

  let holding: React.ReactNode = null;
  let body: React.ReactNode = null;
  let foot: React.ReactNode = null;

  /** The order in hand: its short number with jednostka/magazyn and the ticked count. */
  const orderHolding = (orderId: string, count: number) => {
    const info = orders[orderId];
    const number = info?.zlNumber ?? containerPartsByOrder.get(orderId)?.[0]?.zlNumber ?? null;
    const unit = info?.unitCode
      ? `/${info.unitCode}${info.warehouseCodes?.length ? `/${info.warehouseCodes.join(",")}` : ""}`
      : undefined;
    return <Holding title={shortNumber(number)} suffix={unit} count={t("partsShort", { count })} />;
  };

  /** Where the order already lies, as tiles; a container tile opens it. */
  const orderTiles = (orderId: string) => {
    const info = orders[orderId];
    const containers = (info?.containers ?? []).filter(
      (c) => c.status === "active" && !!c.location
    );
    const items = [
      ...containers.map((c) => ({
        key: c.id,
        top: c.location!.code ?? c.location!.name ?? "—",
        sub: c.code,
        onClick: () =>
          setStep({
            kind: "container",
            container: {
              id: c.id,
              code: c.code,
              status: c.status,
              location: c.location,
              repairOrderId: orderId,
              zlNumber: info?.zlNumber ?? null,
              clientName: info?.clientName ?? null,
              vehicleBrand: info?.vehicleBrand ?? null,
            },
          }),
      })),
      ...(info?.looseLocations ?? []).map((l) => ({
        key: `loose-${l.id}`,
        top: l.code ?? l.name ?? "—",
        sub: t("loosePlace"),
      })),
    ];
    return items.length ? (
      <Sec title={t("orderPlaces")}>
        <Tiles items={items} testId="scan-flow-order-place" />
      </Sec>
    ) : null;
  };

  if (step.kind === "orderScan") {
    const s = step;
    const parts = containerPartsByOrder.get(s.repairOrderId) ?? [];
    const lines = pickedLines(parts, pick);
    const newPlace = {
      kind: "new" as const,
      qrCodeId: null,
      location: null,
      repairOrderId: s.repairOrderId,
    };
    holding = orderHolding(s.repairOrderId, lines.length);
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid="scan-flow-order-scan">
        {lastDone ? <Hit tone="ok" top={lastDone} testId="scan-flow-order-done" /> : null}
        {orderTiles(s.repairOrderId)}
        {parts.length > 0 ? (
          <Sec title={lastDone ? t("left") : t("parts")}>
            <PartPicker items={parts} pick={pick} onChange={setPick} />
          </Sec>
        ) : null}
      </div>
    );
    foot =
      parts.length === 0 ? (
        footer(t("done"), false, () => onOpenChange(false), "scan-flow-order-close")
      ) : (
        <div className="bg-background border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            variant="outline"
            className="h-14 w-full text-base"
            disabled={lines.length === 0 || busy}
            onClick={() => setStep({ kind: "scanSticker", back: newPlace })}
            data-testid="scan-flow-order-new-place"
          >
            <PackagePlus className="mr-2 h-5 w-5" />
            {t("newContainer")}
          </Button>
        </div>
      );
  } else if (step.kind === "scan") {
    body = <div data-testid="scan-flow-idle" />;
  } else if (step.kind === "scanLocation" || step.kind === "scanSticker") {
    const back = step.back;
    const parts = back.repairOrderId ? (containerPartsByOrder.get(back.repairOrderId) ?? []) : [];
    if (back.repairOrderId) {
      holding = orderHolding(back.repairOrderId, pickedLines(parts, pick).length);
    }
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid={`scan-flow-${step.kind}`}>
        {step.kind === "scanSticker" && parts.length ? (
          <Sec title={t("newContainer")}>
            <PartPicker items={parts} pick={pick} onChange={setPick} />
          </Sec>
        ) : null}
        {step.kind === "scanLocation" && back.repairOrderId ? orderTiles(back.repairOrderId) : null}
      </div>
    );
  } else if (step.kind === "order") {
    const s = step;
    const info = orders[s.repairOrderId];
    const containers = (info?.containers ?? []).filter((c) => !!c.location);
    const newStep = {
      kind: "new" as const,
      qrCodeId: null,
      location: null,
      repairOrderId: s.repairOrderId,
    };
    body = (
      <div className="flex flex-col gap-4 p-4" data-testid="scan-flow-order-step">
        <p className="text-muted-foreground text-sm">
          {[info?.clientName, info?.vehicleBrand].filter(Boolean).join(" · ")}
        </p>
        <p className="text-sm">{t("orderNeedsContainer")}</p>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {t("orderContainers", { count: containers.length })}
          </h3>
          {containers.length === 0 && (
            <p className="text-muted-foreground text-sm">{t("orderNoContainers")}</p>
          )}
          {containers.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <p className="font-mono text-sm font-semibold">{c.code}</p>
                <p className="text-muted-foreground flex items-center gap-1 truncate text-xs">
                  <MapPin className="h-3 w-3 shrink-0" />
                  {locLabel(c.location!.code, c.location!.name)}
                </p>
              </div>
              <Button
                type="button"
                className="h-11 shrink-0"
                onClick={() =>
                  openContainer({
                    id: c.id,
                    code: c.code,
                    status: c.status,
                    location: c.location,
                    repairOrderId: s.repairOrderId,
                    zlNumber: info?.zlNumber ?? null,
                    clientName: info?.clientName ?? null,
                    vehicleBrand: info?.vehicleBrand ?? null,
                  })
                }
                data-testid="scan-flow-order-add-to"
              >
                {t("addTo")}
              </Button>
            </div>
          ))}
        </section>

        <section className="flex flex-col gap-2">
          <Button
            type="button"
            className="h-12"
            onClick={() => setStep({ kind: "scanSticker", back: newStep })}
            data-testid="scan-flow-order-new-sticker"
          >
            <Tag className="mr-2 h-4 w-4" />
            {t("newWithSticker")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-12"
            onClick={() => setStep(newStep)}
            data-testid="scan-flow-order-new-oversize"
          >
            <PackagePlus className="mr-2 h-4 w-4" />
            {t("newOversize")}
          </Button>
        </section>
      </div>
    );
  } else if (step.kind === "container") {
    const c = step.container;
    const parts = containerPartsByOrder.get(c.repairOrderId) ?? [];
    const lines = pickedLines(parts, pick);
    holding = orderHolding(c.repairOrderId, lines.length);
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid="scan-flow-container">
        <Hit
          tone="ok"
          top={c.location ? `${c.code} · ${c.location.code ?? c.location.name ?? ""}` : c.code}
          bottom={
            c.location ? (
              t("containerOfOrder")
            ) : (
              <span className="font-semibold text-red-500" data-testid="scan-flow-unplaced">
                {t("noLocation")}
              </span>
            )
          }
        />
        {parts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-sm">
            <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            {t("orderDone")}
          </div>
        ) : (
          <PartPicker items={parts} pick={pick} onChange={setPick} />
        )}
      </div>
    );
    foot =
      parts.length === 0
        ? footer(homeOrder ? t("done") : t("scanNext"), false, goScan, "scan-flow-next")
        : footer(
            t("putIntoContainer", { count: lines.length }),
            lines.length === 0 || !c.location,
            () =>
              submit({
                locationId: null,
                containerId: c.id,
                newContainerRepairOrderId: null,
                sourceItems: parts,
              }),
            "scan-flow-confirm"
          );
  } else if (step.kind === "new") {
    const s = step;
    const parts = s.repairOrderId ? (containerPartsByOrder.get(s.repairOrderId) ?? []) : [];
    const q = query.trim().toLowerCase();
    const candidates = [...containerPartsByOrder.entries()]
      .map(([id, list]) => ({ id, list, info: orders[id] }))
      .filter(({ info, list }) => {
        if (!q) return true;
        const zl = (info?.zlNumber ?? list[0]?.zlNumber ?? "").toLowerCase();
        const digits = zl.replace(/\D/g, "");
        return (
          zl.includes(q) ||
          (/^\d+$/.test(q) && digits.includes(q.replace(/^0+/, ""))) ||
          (info?.clientName ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.list.length - a.list.length);
    const lines = pickedLines(parts, pick);
    if (s.repairOrderId) holding = orderHolding(s.repairOrderId, lines.length);
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid="scan-flow-new">
        {s.qrCodeId ? <Hit tone="ok" top={t("stickerOk")} testId="scan-flow-new-sticker" /> : null}
        {s.location ? (
          <button
            type="button"
            className="text-left"
            onClick={() => setStep({ ...s, location: null })}
            aria-label={t("change")}
          >
            <Hit
              tone="ok"
              top={s.location.code ?? s.location.name ?? "—"}
              bottom={t("locationHit")}
              testId="scan-flow-new-location"
            />
          </button>
        ) : null}
        {!s.repairOrderId ? (
          <>
            <div className="relative">
              <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("orderSearch")}
                className="h-12 pl-9 text-base"
                data-testid="scan-flow-order-search"
              />
            </div>
            <div className="divide-y overflow-hidden rounded-lg border">
              {candidates.map(({ id, list, info }) => (
                <button
                  type="button"
                  key={id}
                  className="hover:bg-muted flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left"
                  onClick={() => {
                    setPick(initialPick(list, true));
                    setStep({ ...s, repairOrderId: id });
                  }}
                  data-testid="scan-flow-order"
                >
                  <span className="min-w-0 flex-1 truncate tabular-nums">
                    <span className="text-lg font-semibold">
                      {shortNumber(info?.zlNumber ?? list[0]?.zlNumber ?? null)}
                    </span>
                    {info?.unitCode ? (
                      <span className="text-muted-foreground text-sm">/{info.unitCode}</span>
                    ) : null}
                  </span>
                  <span className="text-lg font-semibold">{list.length}</span>
                </button>
              ))}
              {candidates.length === 0 && (
                <p className="text-muted-foreground py-4 text-center text-sm">{t("noOrders")}</p>
              )}
            </div>
          </>
        ) : (
          <>
            {!s.location ? (
              <>
                {orderTiles(s.repairOrderId)}
                <select
                  className="bg-background h-12 rounded-md border px-3 text-base"
                  value=""
                  onChange={(e) => {
                    const l = locations.find((x) => x.id === e.target.value);
                    if (l)
                      setStep({ ...s, location: { id: l.id, code: l.code ?? null, name: l.name } });
                  }}
                  aria-label={t("pickLocation")}
                  data-testid="scan-flow-pick-location"
                >
                  <option value="">{t("pickLocation")}</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {locLabel(l.code, l.name)}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <Sec title={t("parts")}>
              <PartPicker items={parts} pick={pick} onChange={setPick} />
            </Sec>
          </>
        )}
      </div>
    );
    foot = s.repairOrderId
      ? footer(
          t("createContainer", { count: lines.length }),
          lines.length === 0 || !s.location,
          () =>
            submit({
              locationId: s.location!.id,
              containerId: null,
              newContainerRepairOrderId: s.repairOrderId,
              qrCodeId: s.qrCodeId,
              sourceItems: parts,
            }),
          "scan-flow-confirm"
        )
      : null;
  } else if (step.kind === "location") {
    const { contents } = step;
    const loc = contents.location;
    const hasLoosePending = looseParts.length > 0;
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid="scan-flow-location">
        <Hit tone="info" top={loc.code ?? loc.name ?? "—"} bottom={t("locationHit")} />
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            className="h-14 flex-col gap-0.5 text-sm"
            onClick={() => startNew({ location: loc })}
            disabled={containerPartsByOrder.size === 0}
            data-testid="scan-flow-new-here"
          >
            <PackagePlus className="h-5 w-5" />
            {t("newHere")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-14 flex-col gap-0.5 text-sm"
            onClick={() => openLoose(loc)}
            disabled={!hasLoosePending}
            data-testid="scan-flow-loose"
          >
            <Box className="h-5 w-5" />
            {t("putLoose")}
          </Button>
        </div>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {t("containersHere", { count: contents.containers.length })}
          </h3>
          {contents.containers.length === 0 && (
            <p className="text-muted-foreground text-sm">{t("noContainersHere")}</p>
          )}
          {contents.containers.map((c) => {
            const pending = containerPartsByOrder.get(c.repairOrderId)?.length ?? 0;
            return (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold">{c.code}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    ZL {c.zlNumber ?? "—"}
                    {c.clientName ? ` · ${c.clientName}` : ""}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {c.itemCount >= 0 ? t("inside", { count: c.itemCount }) : null}
                    {pending > 0
                      ? `${c.itemCount >= 0 ? " · " : ""}${t("waiting", { count: pending })}`
                      : ""}
                  </p>
                </div>
                {pending > 0 && (
                  <Button
                    type="button"
                    className="h-11 shrink-0"
                    onClick={() =>
                      openContainer({
                        id: c.id,
                        code: c.code,
                        status: c.status,
                        location: loc,
                        repairOrderId: c.repairOrderId,
                        zlNumber: c.zlNumber,
                        clientName: c.clientName,
                        vehicleBrand: orders[c.repairOrderId]?.vehicleBrand ?? null,
                      })
                    }
                    data-testid="scan-flow-add-to"
                  >
                    {t("addTo")}
                  </Button>
                )}
              </div>
            );
          })}
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {step.loading ? t("looseLoading") : t("looseHere", { count: contents.loose.length })}
          </h3>
          {step.loading ? (
            <p
              className="text-muted-foreground flex items-center gap-2 text-sm"
              data-testid="scan-flow-location-loading"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("looseLoadingHint")}
            </p>
          ) : null}
          {!step.loading && contents.loose.length === 0 && (
            <p className="text-muted-foreground text-sm">{t("nothingLoose")}</p>
          )}
          {contents.loose.map((l) => (
            <div
              key={l.variantId}
              className="flex items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <p className="font-mono text-sm font-semibold">{l.sku ?? "—"}</p>
                <p className="text-muted-foreground truncate text-xs">{l.productName ?? ""}</p>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm">{formatQty(l.quantity)}</p>
                {l.reserved > 0 && (
                  <p className="text-muted-foreground text-[11px]">
                    {t("reservedQty", { qty: formatQty(l.reserved) })}
                  </p>
                )}
              </div>
            </div>
          ))}
        </section>
      </div>
    );
  } else if (step.kind === "loose") {
    const loc = step.location;
    const lines = pickedLines(looseParts, pick);
    // Picked parts whose place is not here: a fixed location elsewhere, or a
    // location that takes only its assigned products.
    const warned = looseParts.filter(
      (i) => pick[itemKey(i)]?.checked && placementWarning(i, loc.id, onlyAssigned)
    );
    body = (
      <div className="flex flex-col gap-3 p-3" data-testid="scan-flow-loose-step">
        <Hit tone="info" top={loc.code ?? loc.name ?? "—"} bottom={t("locationHit")} />
        <PartPicker
          items={[...looseParts].sort(
            (a, b) =>
              Number(b.defaultLocation?.id === loc.id) - Number(a.defaultLocation?.id === loc.id)
          )}
          pick={pick}
          onChange={setPick}
          hint={(item) => {
            if (item.defaultLocation?.id === loc.id) return t("fixedHere");
            const warning = placementWarning(item, loc.id, onlyAssigned);
            if (warning?.kind === "notAssigned") return t("notAssignedHere");
            if (item.defaultLocation)
              return t("fixedElsewhere", {
                location: locLabel(item.defaultLocation.code, item.defaultLocation.name),
              });
            return item.zlNumber ? `ZL ${item.zlNumber}` : null;
          }}
        />
        {warned.length > 0 ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300"
            data-testid="scan-flow-off-fixed"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {t("offFixedPicked", { count: warned.length })}
          </p>
        ) : null}
      </div>
    );
    foot = footer(
      warned.length > 0
        ? t("putLooseAnyway", { count: lines.length })
        : t("putLooseConfirm", { count: lines.length }),
      lines.length === 0,
      () =>
        submit({
          locationId: loc.id,
          containerId: null,
          newContainerRepairOrderId: null,
          sourceItems: looseParts,
        }),
      "scan-flow-confirm"
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) goScan();
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        className="flex h-[92dvh] flex-col gap-0 rounded-t-2xl p-0 sm:mx-auto sm:max-w-lg"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="px-4 py-3 text-left">
          <SheetTitle className="truncate pr-8 text-base">{t("title")}</SheetTitle>
          <SheetDescription className="sr-only">{t("description")}</SheetDescription>
        </SheetHeader>
        {/* One camera session for the whole sheet: scanning again (next
            container, a location, a sticker) reuses it instead of asking the
            browser for the camera -- and showing its notice -- every time. */}
        <SharedCameraProvider>
          <ScanStrip
            armed={armed}
            onArm={() => setArmed(true)}
            onCode={handleCode}
            hint={
              step.kind === "scanLocation" ||
              (step.kind === "new" && !!step.qrCodeId) ||
              step.kind === "container"
                ? t("scanLocationHint")
                : step.kind === "scanSticker" || step.kind === "new"
                  ? t("scanStickerHint")
                  : t("scanHint")
            }
          />
          {holding}
          {/* Working on the form pauses scanning, so nothing in the
              background is picked up by accident. */}
          <div
            className="flex-1 overflow-y-auto overscroll-contain"
            onPointerDownCapture={() => {
              unlockScanSound();
              setArmed(false);
            }}
            onFocusCapture={() => setArmed(false)}
          >
            {body}
          </div>
          {foot}
        </SharedCameraProvider>
      </SheetContent>
    </Sheet>
  );
}
