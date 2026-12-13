"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Check, Minus, Plus, TriangleAlert, X } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatQty, placementWarning, type OnlyAssigned } from "./putaway-utils";
import { useWarehouseLocationsQuery } from "@/hooks/queries/warehouse";
import { putawayFromReceivingAction } from "@/app/actions/warehouse/receiving";
import {
  SharedCameraProvider,
  resolveScannedQr,
  type QrScanLookup,
} from "@/components/features/qr/qr-camera-scanner";
import { ScanStrip } from "./scan-strip";
import type { ScanResolution } from "./scan-index";
import type { ReceivingPendingItem } from "@/server/services/inventory-receiving.service";

type Props = {
  item: ReceivingPendingItem;
  branchId: string;
  receivingLocationId: string | null;
  onClose: () => void;
  /** Recognises a scanned code on the phone (the putaway screen's code index). */
  resolve?: (text: string) => Promise<ScanResolution>;
  /**
   * Walking a list one item after another ("Rozłóż po kolei"): where this
   * item is in it. The dialog then opens on the scanner, offers "skip",
   * and after a putaway calls onDone (next item) instead of closing.
   */
  sequence?: { index: number; total: number; onDone: () => void; onSkip: () => void };
  /** Locations that take only their assigned products (see placementWarning). */
  onlyAssigned?: OnlyAssigned;
};

function locationLabel(loc: { code: string | null; name: string | null }) {
  if (loc.code && loc.name) return `${loc.code} · ${loc.name}`;
  return loc.code ?? loc.name ?? "—";
}

/** Where the scanner/suggestion should point first, if anywhere. */
function suggestedLocationId(item: ReceivingPendingItem): string | null {
  if (item.handlingMode === "bulk") return item.defaultLocation?.id ?? null;
  if (item.repairOrderLineId) return item.container?.locationId ?? null;
  return item.defaultLocation?.id ?? null;
}

/**
 * Zone 5 putaway of one receiving-zone item: scan the location sticker (or
 * take the suggestion, or pick from the list), adjust the quantity if only
 * part is put away, confirm. The server decides the outcome: RO part into
 * the RO's container there (or a new one), bulk material reserved at its
 * bin, free stock loose.
 */
export function PutawayDialog({
  item,
  branchId,
  receivingLocationId,
  onClose,
  resolve,
  sequence,
  onlyAssigned,
}: Props) {
  const t = useTranslations("modules.warehouse.putaway.dialog");
  const tErr = useTranslations("modules.warehouse.putaway.errors");
  const router = useRouter();
  const tFlow = useTranslations("modules.warehouse.putaway.scan");
  const tScan = useTranslations("qrScanner");
  const [destinationId, setDestinationId] = useState(suggestedLocationId(item) ?? "");
  // Waiting for a shelf while none is chosen; a suggestion still takes a scan.
  const [armed, setArmed] = useState(true);
  const [quantity, setQuantity] = useState(String(item.quantity));
  const [submitting, setSubmitting] = useState(false);

  const locationsQuery = useWarehouseLocationsQuery(branchId);
  const destinations = useMemo(
    () =>
      (locationsQuery.data ?? []).filter(
        (loc) => loc.can_store_inventory !== false && loc.id !== receivingLocationId
      ),
    [locationsQuery.data, receivingLocationId]
  );
  const destination = destinations.find((loc) => loc.id === destinationId) ?? null;
  // Free stock with a fixed location put somewhere else, or a location that
  // takes only its assigned products: say so, then let the user confirm.
  const warning = destination ? placementWarning(item, destination.id, onlyAssigned) : null;
  const parsedQty = Number(quantity.replace(",", "."));
  const qtyValid = Number.isFinite(parsedQty) && parsedQty > 0 && parsedQty <= item.quantity;

  function outcome(): string {
    if (!destination) return t("outcome.pickFirst");
    if (item.handlingMode === "bulk") {
      return item.repairOrderLineId ? t("outcome.bulkReserved") : t("outcome.loose");
    }
    if (!item.repairOrderLineId) return t("outcome.loose");
    if (item.container && item.container.locationId === destination.id) {
      return t("outcome.intoContainer", { code: item.container.code });
    }
    return t("outcome.newContainer");
  }

  async function handleScanned(lookup: QrScanLookup): Promise<string | null> {
    if (lookup.assignment?.target_type !== "warehouse.location") return t("scanNotLocation");
    const match = destinations.find((loc) => loc.id === lookup.assignment?.target_id);
    if (!match) {
      return lookup.assignment.target_id === receivingLocationId
        ? t("scanIsReceiving")
        : t("scanNotAvailable");
    }
    setDestinationId(match.id);
    return null;
  }

  async function handleConfirm() {
    if (!destination || !qtyValid) return;
    setSubmitting(true);
    try {
      const result = await putawayFromReceivingAction({
        variantId: item.variantId,
        quantity: parsedQty,
        destinationLocationId: destination.id,
        repairOrderLineId: item.repairOrderLineId,
      });
      if (!result.success) {
        const code = (result as { success: false; error: string }).error;
        toast.error(tErr.has(code) ? tErr(code) : tErr("unexpected"));
        return;
      }
      const data = result.data;
      const where = locationLabel(destination);
      toast.success(
        data.mode === "container" && data.containerCode
          ? t(data.containerCreated ? "doneNewContainer" : "doneContainer", {
              code: data.containerCode,
              location: where,
            })
          : t("doneLocation", { location: where })
      );
      if (sequence) sequence.onDone();
      else onClose();
      router.refresh();
    } catch {
      toast.error(tErr("unexpected"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCode(text: string): Promise<string | null> {
    const resolved = resolve
      ? await resolve(text)
      : await resolveScannedQr(text).then((r) => ({ ...r, local: false }) as ScanResolution);
    if (!resolved.ok) return tScan((resolved as { reason: string }).reason);
    const error = await handleScanned((resolved as Extract<ScanResolution, { ok: true }>).lookup);
    if (!error) setArmed(false);
    return error;
  }

  const fixed = item.defaultLocation;
  const step = (delta: number) => {
    const next = Math.min(Math.max((qtyValid ? parsedQty : 0) + delta, 1), item.quantity);
    setQuantity(String(next));
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="flex max-h-[94dvh] flex-col gap-0 rounded-t-2xl p-0 sm:mx-auto sm:max-w-lg [&>button]:hidden"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="flex items-center gap-2 px-4 py-3">
          <SheetTitle className="min-w-0 flex-1 truncate text-base">
            {tFlow("title")}
            {sequence ? (
              <span
                className="text-muted-foreground ml-2 text-sm font-normal"
                data-testid="putaway-sequence"
              >
                {t("position", { index: sequence.index + 1, total: sequence.total })}
              </span>
            ) : null}
          </SheetTitle>
          <SheetDescription className="sr-only">{item.productName ?? ""}</SheetDescription>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0"
            onClick={onClose}
            aria-label={t("cancel")}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
        <SharedCameraProvider>
          <ScanStrip
            armed={armed}
            onArm={() => setArmed(true)}
            onCode={handleCode}
            hint={tFlow("scanLocationHint")}
          />
          <div
            className="flex items-baseline gap-3 border-b px-3 py-2.5 tabular-nums"
            data-testid="putaway-holding"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-mono text-xl font-semibold">{item.sku ?? "—"}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {item.productName ?? ""}
              </span>
            </span>
            <span className="shrink-0 text-xl font-semibold">
              {formatQty(item.quantity)} {item.unitCode ?? ""}
            </span>
          </div>
          <div
            className="flex flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3"
            data-testid="putaway-dialog"
            onPointerDownCapture={() => setArmed(false)}
          >
            {destination ? (
              <button
                type="button"
                className="text-left"
                onClick={() => {
                  setDestinationId("");
                  setArmed(true);
                }}
              >
                <div
                  className="flex items-center gap-3 rounded-lg border-2 border-emerald-500 bg-emerald-500/10 px-3 py-2.5"
                  data-testid="putaway-outcome"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-black">
                    <Check className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-lg font-bold">
                      {destination.code ?? destination.name}
                    </span>
                    <span className="text-muted-foreground block truncate text-sm">
                      {outcome()}
                    </span>
                  </span>
                </div>
              </button>
            ) : (
              <>
                {fixed ? (
                  <button
                    type="button"
                    className="hover:bg-muted rounded-lg border px-3 py-2 text-left"
                    onClick={() => setDestinationId(fixed.id)}
                    data-testid="putaway-fixed-tile"
                  >
                    <span className="block font-mono text-xl font-bold">
                      {fixed.code ?? fixed.name}
                    </span>
                    <span className="text-muted-foreground block text-xs">{t("fixedPlace")}</span>
                  </button>
                ) : null}
                <Select value={destinationId} onValueChange={setDestinationId}>
                  <SelectTrigger className="h-12" data-testid="putaway-destination">
                    <SelectValue
                      placeholder={locationsQuery.isLoading ? t("loading") : t("orPick")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {destinations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {locationLabel(loc)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )}

            {item.quantity > 1 ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 shrink-0"
                  onClick={() => step(-1)}
                  aria-label={tFlow("less")}
                >
                  <Minus className="h-5 w-5" />
                </Button>
                <Input
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="h-12 text-center font-mono text-2xl font-bold"
                  aria-label={t("quantity", { max: item.quantity, unit: item.unitCode ?? "" })}
                  data-testid="putaway-qty"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-12 w-12 shrink-0"
                  onClick={() => step(1)}
                  aria-label={tFlow("more")}
                >
                  <Plus className="h-5 w-5" />
                </Button>
              </div>
            ) : null}

            {warning ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300"
                data-testid="putaway-off-fixed"
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {warning.kind === "offFixed"
                    ? t("offFixed", {
                        fixed: locationLabel(warning.fixed),
                        chosen: destination ? locationLabel(destination) : "",
                      })
                    : t("notAssigned", { chosen: destination ? locationLabel(destination) : "" })}
                </p>
              </div>
            ) : null}
          </div>
          <div className="bg-background flex gap-2 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {sequence ? (
              <Button
                type="button"
                variant="outline"
                className="h-14 flex-1 text-base"
                onClick={sequence.onSkip}
                data-testid="putaway-skip"
              >
                {t("skip")}
              </Button>
            ) : null}
            <Button
              type="button"
              className="h-14 flex-1 text-base"
              onClick={handleConfirm}
              disabled={!destination || !qtyValid || submitting}
              data-testid="putaway-confirm"
            >
              {submitting
                ? t("confirming")
                : warning
                  ? t("confirmAnyway")
                  : sequence && sequence.index + 1 < sequence.total
                    ? t("confirmNext")
                    : t("putQty", { qty: qtyValid ? formatQty(parsedQty) : "—" })}
            </Button>
          </div>
        </SharedCameraProvider>
      </SheetContent>
    </Sheet>
  );
}
