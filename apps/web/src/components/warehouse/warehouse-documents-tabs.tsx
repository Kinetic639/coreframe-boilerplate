"use client";

import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { isPrefixMatch } from "@/lib/sidebar/v2/active";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "movements", href: "/dashboard/warehouse/inventory/movements" },
  { key: "internalOrders", href: "/dashboard/warehouse/internal-orders" },
  { key: "reservations", href: "/dashboard/warehouse/reservations" },
  { key: "blocks", href: "/dashboard/warehouse/blocks" },
] as const;

/**
 * The warehouse "Documents" item: movements, internal orders (ZW),
 * reservations and blocks are one place in the menu, a tab each, every tab
 * the same data table list.
 */
export function WarehouseDocumentsTabs({ className }: { className?: string }) {
  const t = useTranslations("modules.warehouse.documentsTabs");
  const pathname = usePathname();

  return (
    <nav
      aria-label={t("label")}
      className={cn(
        "inline-flex h-9 w-fit max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-muted p-1 text-muted-foreground",
        className
      )}
      data-testid="warehouse-documents-tabs"
    >
      {TABS.map((tab) => {
        const active = isPrefixMatch(pathname, tab.href);
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-7 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              active
                ? "bg-background text-foreground shadow-sm"
                : "hover:bg-background/60 hover:text-foreground"
            )}
          >
            {t(tab.key)}
          </Link>
        );
      })}
    </nav>
  );
}
