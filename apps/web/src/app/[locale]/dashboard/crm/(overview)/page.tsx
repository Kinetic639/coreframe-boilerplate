import type { ComponentType, ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Plus,
  Settings2,
  Truck,
  Users,
} from "lucide-react";
import { Link, redirect } from "@/i18n/navigation";
import { toUnsafeI18nHref } from "@/lib/i18n/unsafe-href";
import { Button } from "@/components/ui/button";
import { createClient } from "@/utils/supabase/server";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import {
  CRM_CONTACTS_CREATE,
  CRM_PARTIES_CREATE,
  CRM_READ,
  CRM_SETTINGS_MANAGE,
} from "@/lib/constants/permissions";
import { CrmDashboardService, type CrmDashboard } from "@/server/services/crm-dashboard.service";
import { formatDateTime } from "@/lib/date-time/format";
import { WidgetFrame } from "../../start/_components/home-sections";

const EMPTY: CrmDashboard = {
  parties: 0,
  archived_parties: 0,
  suppliers: 0,
  clients: 0,
  contacts: 0,
  new_parties_30d: 0,
  recent_parties: [],
  suppliers_without_tax_id: 0,
  suppliers_without_tax_id_list: [],
  vat_issues: 0,
  vat_issues_list: [],
  recent_deliveries: [],
};

const PARTIES = "/dashboard/crm/parties";
const partyHref = (id: string) => toUnsafeI18nHref(`${PARTIES}?selected=${id}`);

/**
 * The CRM's start page, in the style of the dashboard start: the tiles with
 * the counts (each one a way in), what needs attention, and the latest
 * deliveries. One query (crm_dashboard) on the server; no client code.
 */
export default async function CrmOverviewPage() {
  const [locale, context, t] = await Promise.all([
    getLocale(),
    loadDashboardContextV2(),
    getTranslations("modules.crm.ui"),
  ]);
  if (!context?.app.activeOrgId) return redirect({ href: "/sign-in", locale });
  const snapshot = context.user.permissionSnapshot;
  if (!checkPermission(snapshot, CRM_READ)) {
    return redirect({
      href: { pathname: "/dashboard/access-denied", query: { reason: "crm_read_required" } },
      locale,
    });
  }

  const supabase = await createClient();
  const result = await CrmDashboardService.get(supabase, context.app.activeOrgId);
  const data = result.success ? { ...EMPTY, ...result.data } : EMPTY;
  const attention = data.vat_issues + data.suppliers_without_tax_id;
  const date = (value: string | null) =>
    value ? formatDateTime(value, locale, { dateStyle: "short" }) : "—";

  const tiles: Array<{
    href: string;
    icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
    title: string;
    value?: number;
    caption: string;
    tone?: "attention";
  }> = [
    {
      href: PARTIES,
      icon: Building2,
      title: t("overview.parties"),
      value: data.parties,
      caption: t("overview.partiesCaption", { count: data.new_parties_30d }),
    },
    {
      href: `${PARTIES}?rola=supplier`,
      icon: Truck,
      title: t("overview.suppliers"),
      value: data.suppliers,
      caption: t("overview.suppliersCaption", { count: data.clients }),
    },
    {
      href: "/dashboard/crm/contacts",
      icon: Users,
      title: t("contacts"),
      value: data.contacts,
      caption: t("overview.contactsCaption"),
    },
    {
      href: `${PARTIES}?vat=not_registered,invalid`,
      icon: AlertTriangle,
      title: t("overview.attention"),
      value: attention,
      caption: t("overview.attentionCaption", {
        vat: data.vat_issues,
        missing: data.suppliers_without_tax_id,
      }),
      tone: attention ? "attention" : undefined,
    },
    ...(checkPermission(snapshot, CRM_SETTINGS_MANAGE)
      ? [
          {
            href: "/dashboard/crm/settings",
            icon: Settings2,
            title: t("overview.settings"),
            caption: t("overview.settingsCaption"),
          },
        ]
      : []),
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("overview.title")}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("overview.description")}</p>
        </div>
        <div className="flex gap-2">
          {checkPermission(snapshot, CRM_CONTACTS_CREATE) ? (
            <Button asChild size="sm" variant="outline">
              <Link href={toUnsafeI18nHref("/dashboard/crm/contacts/new")}>
                <Plus className="mr-1.5 size-3.5" />
                {t("contact.new")}
              </Link>
            </Button>
          ) : null}
          {checkPermission(snapshot, CRM_PARTIES_CREATE) ? (
            <Button asChild size="sm">
              <Link href={toUnsafeI18nHref(`${PARTIES}/new`)}>
                <Plus className="mr-1.5 size-3.5" />
                {t("form.newParty")}
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      {!result.success ? (
        <p role="status" className="rounded-md border border-dashed p-4 text-sm">
          {t("overview.unavailable")}
        </p>
      ) : null}

      <nav
        aria-label={t("overview.title")}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] max-md:[&>*:last-child:nth-child(odd)]:col-span-2"
      >
        {tiles.map(({ href, icon: Icon, title, value, caption, tone }) => (
          <Link
            key={title}
            href={toUnsafeI18nHref(href)}
            className="group flex min-h-28 min-w-0 flex-col bg-card p-3 text-card-foreground transition-colors duration-150 hover:bg-accent/50 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
          >
            <div className="mb-2 flex items-center justify-between">
              <span
                className={
                  tone === "attention"
                    ? "rounded bg-amber-500/10 p-1.5 text-amber-700 dark:text-amber-300"
                    : "rounded bg-primary/10 p-1.5 text-primary"
                }
              >
                <Icon aria-hidden className="size-4" />
              </span>
              <ArrowUpRight
                aria-hidden
                className="size-3.5 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transform-none"
              />
            </div>
            <p className="text-sm font-medium">{title}</p>
            {value !== undefined ? (
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
            ) : null}
            <p className="mt-auto line-clamp-2 pt-1 text-xs leading-4 text-muted-foreground">
              {caption}
            </p>
          </Link>
        ))}
      </nav>

      <div className="grid gap-3 lg:grid-cols-3">
        <WidgetFrame
          id="crm-vat"
          title={t("overview.vatTitle")}
          description={t("overview.vatDescription")}
          count={data.vat_issues}
          tone={data.vat_issues ? "attention" : "default"}
        >
          <PartyList
            empty={t("overview.vatEmpty")}
            items={data.vat_issues_list.map((item) => ({
              id: item.id,
              name: item.display_name,
              meta: t(`vatShort.${item.vat_status}`),
            }))}
          />
        </WidgetFrame>
        <WidgetFrame
          id="crm-missing"
          title={t("overview.missingTitle")}
          description={t("overview.missingDescription")}
          count={data.suppliers_without_tax_id}
          tone={data.suppliers_without_tax_id ? "attention" : "default"}
        >
          <PartyList
            empty={t("overview.missingEmpty")}
            items={data.suppliers_without_tax_id_list.map((item) => ({
              id: item.id,
              name: item.display_name,
              meta: `#${item.counterparty_number}`,
            }))}
          />
        </WidgetFrame>
        <WidgetFrame
          id="crm-new"
          title={t("overview.newTitle")}
          description={t("overview.newDescription")}
          count={data.new_parties_30d}
        >
          <PartyList
            empty={t("overview.newEmpty")}
            items={data.recent_parties.map((item) => ({
              id: item.id,
              name: item.display_name,
              meta: date(item.created_at),
            }))}
          />
        </WidgetFrame>
      </div>

      <WidgetFrame
        id="crm-deliveries"
        title={t("overview.deliveriesTitle")}
        description={t("overview.deliveriesDescription")}
      >
        {data.recent_deliveries.length ? (
          <ul className="divide-y text-sm">
            {data.recent_deliveries.map((delivery) => (
              <li key={delivery.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                <Link
                  href={{
                    pathname: "/dashboard/warehouse/inventory/movements/[movementId]",
                    params: { movementId: delivery.id },
                  }}
                  className="font-medium hover:underline"
                >
                  {delivery.document_number ?? "—"}
                </Link>
                <Link
                  href={partyHref(delivery.counterparty_id)}
                  className="min-w-0 flex-1 truncate text-muted-foreground hover:text-foreground hover:underline"
                >
                  {delivery.party_name ?? "—"}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {date(delivery.posted_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>{t("overview.deliveriesEmpty")}</Empty>
        )}
      </WidgetFrame>
    </div>
  );
}

function PartyList({
  items,
  empty,
}: {
  items: Array<{ id: string; name: string; meta: string }>;
  empty: string;
}) {
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y text-sm">
      {items.slice(0, 6).map((item) => (
        <li key={item.id} className="flex items-center gap-2 py-1.5 first:pt-0">
          <Link
            href={partyHref(item.id)}
            className="min-w-0 flex-1 truncate font-medium hover:underline"
          >
            {item.name}
          </Link>
          <span className="shrink-0 text-xs text-muted-foreground">{item.meta}</span>
        </li>
      ))}
    </ul>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-3 text-sm text-muted-foreground">{children}</p>;
}
