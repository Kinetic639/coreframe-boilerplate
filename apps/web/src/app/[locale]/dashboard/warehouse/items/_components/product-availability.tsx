"use client";

import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { getProductAvailabilityAction } from "@/app/actions/warehouse/inventory";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { cn } from "@/lib/utils";
import type { BranchAvailability } from "@/server/services/warehouse-stock.service";

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

async function fetchAvailability(productId: string): Promise<BranchAvailability[]> {
  const result = await getProductAvailabilityAction({ productId });
  if (!result.success || !("data" in result)) {
    throw new Error("error" in result && result.error ? String(result.error) : "failed");
  }
  return result.data;
}

/**
 * Zakładka Dostępność (2026-12-09): the product on every branch of the
 * organization, like AutoStacja's "dostępność": on hand, reserved and free per
 * branch, and under each branch its magazyny. Your own branch comes first.
 */
export function ProductAvailability({ productId, unit }: { productId: string; unit: string }) {
  const t = useTranslations("warehouseInventory.availability");
  const activeBranchId = useAppStoreV2((state) => state.activeBranchId);
  const query = useQuery({
    queryKey: ["inventory-product-availability", productId],
    queryFn: () => fetchAvailability(productId),
    staleTime: 30 * 1000,
  });

  if (query.isPending) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("loading")}
      </p>
    );
  }
  if (query.isError) {
    return (
      <p className="text-sm text-destructive" data-testid="availability-error">
        {t("loadError")}
        <button type="button" className="ml-2 underline" onClick={() => query.refetch()}>
          {t("retry")}
        </button>
      </p>
    );
  }

  const branches = [...query.data].sort(
    (a, b) => Number(b.branchId === activeBranchId) - Number(a.branchId === activeBranchId)
  );

  return (
    <section className="grid gap-3" data-testid="product-availability">
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      {branches.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="availability-empty">
          {t("empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-3 font-medium">{t("branch")}</th>
                <th className="py-1.5 pr-3 text-right font-medium">{t("onHand")}</th>
                <th className="py-1.5 pr-3 text-right font-medium">{t("reserved")}</th>
                <th className="py-1.5 text-right font-medium">{t("available")}</th>
              </tr>
            </thead>
            <tbody>
              {branches.map((branch) => {
                const mine = branch.branchId === activeBranchId;
                return (
                  <Fragment key={branch.branchId}>
                    <tr
                      className={cn("border-t", mine && "bg-muted/40")}
                      data-testid="availability-branch"
                    >
                      <td className="py-2 pr-3 font-medium">
                        {branch.branchName}
                        {mine ? (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {t("yours")}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{fmt(branch.onHand)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmt(branch.reserved)}</td>
                      <td
                        className={cn(
                          "py-2 text-right font-mono font-semibold",
                          branch.available > 0 ? "text-emerald-700 dark:text-emerald-400" : ""
                        )}
                      >
                        {fmt(branch.available)}{" "}
                        <small className="text-xs font-normal text-muted-foreground">{unit}</small>
                      </td>
                    </tr>
                    {branch.warehouses.map((w) => (
                      <tr
                        key={w.warehouseId}
                        className="text-muted-foreground"
                        data-testid="availability-warehouse"
                      >
                        <td className="py-1 pr-3 pl-4 text-xs">
                          <span className="font-mono">{w.unitCode}</span>
                          <span className="mx-1">/</span>
                          <span className="font-mono">{w.warehouseCode}</span>
                          {w.warehouseName ? <span className="ml-2">{w.warehouseName}</span> : null}
                        </td>
                        <td className="py-1 pr-3 text-right font-mono text-xs">{fmt(w.onHand)}</td>
                        <td className="py-1 pr-3 text-right font-mono text-xs">
                          {fmt(w.reserved)}
                        </td>
                        <td className="py-1 text-right font-mono text-xs">{fmt(w.available)}</td>
                      </tr>
                    ))}
                    {branch.warehouses.length > 0 && branch.withoutWarehouse > 0 ? (
                      <tr className="text-muted-foreground">
                        <td className="py-1 pr-3 pl-4 text-xs">{t("withoutWarehouse")}</td>
                        <td className="py-1 pr-3 text-right font-mono text-xs">
                          {fmt(branch.withoutWarehouse)}
                        </td>
                        <td className="py-1 pr-3" />
                        <td className="py-1" />
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
