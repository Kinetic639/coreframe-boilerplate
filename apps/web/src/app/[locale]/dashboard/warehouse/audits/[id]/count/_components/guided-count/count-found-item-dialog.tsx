"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export interface FoundItemCandidate {
  variant_id: string;
  sku: string;
  productName: string;
  unit_id: string;
}

export interface FoundItemSubmit {
  variant_id: string;
  unit_id: string;
  location_id: string;
  counted_quantity: number;
  note: string | null;
}

interface CountFoundItemDialogProps {
  open: boolean;
  candidates: FoundItemCandidate[];
  locations: Array<{ id: string; code: string; name: string }>;
  defaultLocationId: string | null;
  /** The item's line at another location of this count, if it has one. */
  existingLine: { id: string; locationCode: string } | null;
  submitting: boolean;
  onSubmit: (input: FoundItemSubmit) => void;
  onGoToLine: (lineId: string) => void;
  onCancel: () => void;
}

/**
 * An item found on the shelf that is not on this count's list here: add it
 * as found (source "unexpected_found"; the database sets the book quantity,
 * the base unit and who counted it), or jump to its line at another location.
 */
export function CountFoundItemDialog({
  open,
  candidates,
  locations,
  defaultLocationId,
  existingLine,
  submitting,
  onSubmit,
  onGoToLine,
  onCancel,
}: CountFoundItemDialogProps) {
  const t = useTranslations("warehouseInventory.audits.count");
  const [variantId, setVariantId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (open) {
      setVariantId(candidates[0]?.variant_id ?? "");
      setLocationId(defaultLocationId ?? locations[0]?.id ?? "");
      setQuantity("1");
      setNote("");
    }
  }, [open, candidates, defaultLocationId, locations]);

  const candidate = candidates.find((c) => c.variant_id === variantId) ?? candidates[0];
  const parsedQuantity = Number(quantity.replace(",", "."));
  const quantityValid =
    quantity.trim() !== "" && Number.isFinite(parsedQuantity) && parsedQuantity >= 0;
  const canSubmit = !!candidate && !!locationId && quantityValid && !submitting;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("foundItemTitle")}</DialogTitle>
          {candidate && (
            <DialogDescription>
              {t("foundItemDescription", { sku: candidate.sku, name: candidate.productName })}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-3">
          {candidates.length > 1 && (
            <div className="space-y-1.5">
              <Label>{t("foundItemVariant")}</Label>
              <Select value={variantId} onValueChange={setVariantId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((c) => (
                    <SelectItem key={c.variant_id} value={c.variant_id}>
                      {c.sku} · {c.productName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>{t("foundItemLocation")}</Label>
            <Select value={locationId} onValueChange={setLocationId}>
              <SelectTrigger data-testid="found-item-location">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {locations.map((location) => (
                  <SelectItem key={location.id} value={location.id}>
                    {location.code} · {location.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="found-item-quantity">{t("foundItemQuantity")}</Label>
            <Input
              id="found-item-quantity"
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="found-item-note">{t("foundItemNote")}</Label>
            <Textarea
              id="found-item-note"
              value={note}
              maxLength={1000}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          {existingLine && (
            <Button type="button" variant="outline" onClick={() => onGoToLine(existingLine.id)}>
              {t("foundItemGoToLine", { code: existingLine.locationCode })}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t("foundItemCancel")}
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            onClick={() =>
              candidate &&
              onSubmit({
                variant_id: candidate.variant_id,
                unit_id: candidate.unit_id,
                location_id: locationId,
                counted_quantity: parsedQuantity,
                note: note.trim() === "" ? null : note.trim(),
              })
            }
          >
            {submitting && <Loader2 size={14} className="mr-1.5 animate-spin" />}
            {t("foundItemAdd")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
