"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useQueryState } from "nuqs";
import { useTranslations } from "next-intl";
import { ChevronLeft } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import type { CrmFormOptions } from "../../_components/crm-ui";
import { PartyCard, type PartyCardPermissions } from "./party-card";
import { partyKeys } from "./parties-query";
import { partyParsers } from "./parties-state";

/** The card on its own page: the tab is in the address, as in the list. */
export function PartyPage({
  orgId,
  id,
  name,
  options,
  can,
}: {
  orgId: string;
  id: string;
  name: string;
  options: CrmFormOptions;
  can: PartyCardPermissions;
}) {
  const t = useTranslations("modules.crm.ui");
  const queryClient = useQueryClient();
  const [tab, setTab] = useQueryState(
    "karta",
    partyParsers.karta.withOptions({ history: "replace" })
  );
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col overflow-hidden rounded-lg border bg-background">
      <nav className="flex h-12 items-center gap-1.5 border-b bg-muted/40 px-4 text-sm">
        <Link
          href={toUnsafeI18nHref(`/dashboard/crm/parties?selected=${id}`)}
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {t("parties")}
        </Link>
        <span className="text-muted-foreground/50">/</span>
        <span className="truncate">{name}</span>
      </nav>
      <PartyCard
        orgId={orgId}
        id={id}
        row={null}
        options={options}
        can={can}
        tab={tab}
        onTab={(next) => void setTab(next)}
        onChanged={() =>
          void queryClient.invalidateQueries({ queryKey: [...partyKeys.all(orgId), "list"] })
        }
      />
    </div>
  );
}
