/**
 * Stock per AutoStacja magazyn of the active branch (U2, 2026-12-09): for every
 * jednostka and magazyn how many pieces it holds, how many of them are reserved
 * and how many are free, plus what is not booked to a magazyn yet. One block
 * per variant that has any stock. Renders on the server and in the client.
 */
export interface WarehouseStockSectionRow {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string | null;
  unitCode: string;
  unitName: string | null;
  quantity: number;
  /** Open reservations booked to this magazyn */
  reserved?: number;
}

export interface WarehouseStockSectionVariant {
  variantId: string;
  sku: string | null;
  rows: WarehouseStockSectionRow[];
  withoutWarehouse: number;
  /** Open reservations not booked to a magazyn */
  withoutWarehouseReserved?: number;
}

export interface WarehouseStockSectionLabels {
  title: string;
  hint: string;
  unit: string;
  warehouse: string;
  quantity: string;
  reserved: string;
  available: string;
  without: string;
  withoutHint: string;
  empty: string;
}

/**
 * Adds the open reservations to the magazyn rows: a reservation booked to a
 * magazyn counts there, one without a magazyn counts on the "bez magazynu" row.
 * A magazyn with only reservations (its stock already moved) still shows.
 */
export function withWarehouseReservations(
  variants: WarehouseStockSectionVariant[],
  reservations: Array<{ variantId: string; warehouseId?: string | null; openQuantity: number }>
): WarehouseStockSectionVariant[] {
  return variants.map((variant) => {
    const mine = reservations.filter((r) => r.variantId === variant.variantId);
    const byWarehouse = new Map<string, number>();
    let without = 0;
    for (const r of mine) {
      if (r.openQuantity <= 0) continue;
      if (r.warehouseId) {
        byWarehouse.set(r.warehouseId, (byWarehouse.get(r.warehouseId) ?? 0) + r.openQuantity);
      } else {
        without += r.openQuantity;
      }
    }
    return {
      ...variant,
      rows: variant.rows.map((row) => ({
        ...row,
        reserved: byWarehouse.get(row.warehouseId) ?? 0,
      })),
      withoutWarehouseReserved: without,
    };
  });
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function WarehouseStockSection({
  variants,
  showSku,
  labels,
  framed = true,
}: {
  variants: WarehouseStockSectionVariant[];
  showSku: boolean;
  labels: WarehouseStockSectionLabels;
  /** Own border and title; off where a switch above already names the view. */
  framed?: boolean;
}) {
  const shown = variants.filter(
    (v) => v.rows.length > 0 || v.withoutWarehouse > 0 || (v.withoutWarehouseReserved ?? 0) > 0
  );

  return (
    <section
      className={framed ? "grid gap-3 rounded-md border p-4" : "grid gap-3"}
      data-testid="warehouse-stock"
    >
      {framed ? (
        <div>
          <h2 className="text-lg font-medium">{labels.title}</h2>
          <p className="text-xs text-muted-foreground">{labels.hint}</p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{labels.hint}</p>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="warehouse-stock-empty">
          {labels.empty}
        </p>
      ) : null}
      {shown.map((v) => {
        const withoutReserved = v.withoutWarehouseReserved ?? 0;
        return (
          <div key={v.variantId} className="grid gap-1">
            {showSku && v.sku ? (
              <p className="font-mono text-xs text-muted-foreground">{v.sku}</p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-1.5 pr-3 font-medium">{labels.unit}</th>
                    <th className="py-1.5 pr-3 font-medium">{labels.warehouse}</th>
                    <th className="py-1.5 pr-3 text-right font-medium">{labels.quantity}</th>
                    <th className="py-1.5 pr-3 text-right font-medium">{labels.reserved}</th>
                    <th className="py-1.5 text-right font-medium">{labels.available}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((r) => {
                    const reserved = r.reserved ?? 0;
                    const available = r.quantity - reserved;
                    return (
                      <tr
                        key={r.warehouseId}
                        className="border-b last:border-0"
                        data-testid="warehouse-stock-row"
                      >
                        <td className="py-1.5 pr-3">
                          <span className="font-mono">{r.unitCode}</span>
                          {r.unitName ? (
                            <span className="ml-2 text-muted-foreground">{r.unitName}</span>
                          ) : null}
                        </td>
                        <td className="py-1.5 pr-3">
                          <span className="font-mono">{r.warehouseCode}</span>
                          {r.warehouseName ? (
                            <span className="ml-2 text-muted-foreground">{r.warehouseName}</span>
                          ) : null}
                        </td>
                        <td
                          className={`py-1.5 pr-3 text-right font-mono ${r.quantity < 0 ? "text-destructive" : ""}`}
                        >
                          {fmt(r.quantity)}
                        </td>
                        <td className="py-1.5 pr-3 text-right font-mono">{fmt(reserved)}</td>
                        <td
                          className={`py-1.5 text-right font-mono ${available < 0 ? "text-destructive" : ""}`}
                        >
                          {fmt(available)}
                        </td>
                      </tr>
                    );
                  })}
                  {v.withoutWarehouse > 0 || withoutReserved > 0 ? (
                    <tr className="text-muted-foreground" data-testid="warehouse-stock-without">
                      <td className="py-1.5 pr-3" colSpan={2} title={labels.withoutHint}>
                        {labels.without}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono">
                        {fmt(v.withoutWarehouse)}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono">{fmt(withoutReserved)}</td>
                      <td className="py-1.5 text-right font-mono">
                        {fmt(v.withoutWarehouse - withoutReserved)}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}
