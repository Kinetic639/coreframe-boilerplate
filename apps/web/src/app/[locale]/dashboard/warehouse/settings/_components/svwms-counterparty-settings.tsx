"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Loader2 } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { setSvwmsDefaultCounterpartyAction } from "@/app/actions/warehouse/counterparty-settings";

type PartyOption = { id: string; counterparty_number: number; name: string };

const NONE = "__none__";

/**
 * Every PZ names a counterparty from the CRM. A PZ from the SVWMS matcher
 * import takes this one, so it need not be chosen each time.
 */
export function SvwmsCounterpartySettings({
  parties,
  currentPartyId,
  canManage,
}: {
  parties: PartyOption[];
  currentPartyId: string | null;
  canManage: boolean;
}) {
  const t = useTranslations("warehouseInventory.svwmsCounterparty");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [value, setValue] = useState(currentPartyId ?? NONE);
  const dirty = value !== (currentPartyId ?? NONE);

  const save = () =>
    startTransition(async () => {
      const result = await setSvwmsDefaultCounterpartyAction({
        partyId: value === NONE ? null : value,
      });
      if (!result.success) {
        const code = (result as { error: string }).error;
        toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unexpected"));
        return;
      }
      toast.success(t("saved"));
      router.refresh();
    });

  return (
    <section className="rounded-lg border p-4" data-testid="svwms-counterparty-settings">
      <h2 className="text-base font-semibold">{t("title")}</h2>
      <p className="text-muted-foreground mb-3 text-sm">{t("description")}</p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,24rem)_auto] sm:items-center">
        <Select value={value} onValueChange={setValue} disabled={!canManage || isPending}>
          <SelectTrigger className="h-9" aria-label={t("label")}>
            <SelectValue placeholder={t("none")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("none")}</SelectItem>
            {parties.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.counterparty_number} - {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canManage && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isPending || !dirty}
            onClick={save}
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        )}
      </div>
      {parties.length === 0 && (
        <p className="text-muted-foreground mt-2 text-sm">
          {t("noParties")}{" "}
          <Link
            href={"/dashboard/crm/parties" as any}
            className="font-semibold text-primary hover:underline"
          >
            {t("openCrm")}
          </Link>
        </p>
      )}
    </section>
  );
}
