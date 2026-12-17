"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { FileText, Loader2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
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
import { setDocumentInvoiceAction } from "@/app/actions/warehouse/jpk";
import { isValidKsefNumber } from "@/lib/warehouse/jpk-mag-xml";

type Props = {
  movementId: string;
  documentNumber: string | null;
  invoiceReference: string | null;
  ksefReference: string | null;
  invoiceDate: string | null;
  canEdit: boolean;
};

/**
 * Invoice number, KSeF number and invoice date of a posted PZ / WZ / RW-type
 * document. Each is filled once; a filled value is shown read-only.
 */
export function DocumentInvoiceSection({
  movementId,
  documentNumber,
  invoiceReference,
  ksefReference,
  invoiceDate,
  canEdit,
}: Props) {
  const t = useTranslations("warehouseInventory.movementDetail.invoice");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [invoice, setInvoice] = useState("");
  const [ksef, setKsef] = useState("");
  const [date, setDate] = useState("");
  const [ksefTouched, setKsefTouched] = useState(false);
  const [isPending, startTransition] = useTransition();

  const complete = Boolean(invoiceReference && ksefReference && invoiceDate);
  const ksefInvalid = ksefTouched && ksef.trim() !== "" && !isValidKsefNumber(ksef);

  const submit = () => {
    startTransition(async () => {
      const result = await setDocumentInvoiceAction({
        movementId,
        invoiceReference: invoiceReference ? null : invoice,
        ksefReference: ksefReference ? null : ksef,
        invoiceDate: invoiceDate ? null : date || null,
      });
      if ("error" in result) {
        const key = `errors.${result.error}`;
        toast.error(t.has(key) ? t(key) : t("errors.unexpected"));
        return;
      }
      toast.success(t("saved"));
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <section className="rounded-md border p-4" data-testid="document-invoice">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">{t("heading")}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("invoiceNumber")}</dt>
            <dd>{invoiceReference ?? "—"}</dd>
            <dt className="text-muted-foreground">{t("ksefNumber")}</dt>
            <dd className="break-all font-mono text-xs leading-5">{ksefReference ?? "—"}</dd>
            <dt className="text-muted-foreground">{t("invoiceDate")}</dt>
            <dd>{invoiceDate ?? "—"}</dd>
          </dl>
        </div>
        {canEdit && !complete ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
            data-testid="document-invoice-open"
          >
            <FileText className="mr-1.5 h-3.5 w-3.5" />
            {t("open")}
          </Button>
        ) : null}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(520px,calc(100vw-2rem))]" style={{ maxWidth: "none" }}>
          <DialogHeader>
            <DialogTitle>{t("title", { number: documentNumber ?? "—" })}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="invoice-number">{t("invoiceNumber")}</Label>
              <Input
                id="invoice-number"
                value={invoiceReference ?? invoice}
                disabled={Boolean(invoiceReference)}
                onChange={(e) => setInvoice(e.target.value)}
                maxLength={256}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-ksef">{t("ksefNumber")}</Label>
              <Input
                id="invoice-ksef"
                value={ksefReference ?? ksef}
                disabled={Boolean(ksefReference)}
                placeholder={t("ksefHint")}
                aria-invalid={ksefInvalid}
                className={ksefInvalid ? "border-destructive font-mono" : "font-mono"}
                onChange={(e) => setKsef(e.target.value)}
                onBlur={() => setKsefTouched(true)}
              />
              {ksefInvalid ? (
                <p className="text-xs text-destructive">{t("errors.invalid_ksef")}</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-date">{t("invoiceDate")}</Label>
              <Input
                id="invoice-date"
                type="date"
                value={invoiceDate ?? date}
                disabled={Boolean(invoiceDate)}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t("onceNote")}</p>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={isPending || ksefInvalid}>
                {isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                {t("confirm")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
