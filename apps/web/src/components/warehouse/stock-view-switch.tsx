"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The Stany tab's two views of the same stock (2026-12-09): per jednostka and
 * magazyn (whose the parts are, the default) and per location (where they lie).
 * The two are separate balances, so they are two tables, not one.
 */
export function StockViewSwitch({
  warehouses,
  locations,
  labels,
}: {
  warehouses: React.ReactNode;
  locations: React.ReactNode;
  labels: { warehouses: string; locations: string; switch: string };
}) {
  const [view, setView] = useState<"warehouses" | "locations">("warehouses");
  const options = [
    { key: "warehouses" as const, label: labels.warehouses },
    { key: "locations" as const, label: labels.locations },
  ];
  return (
    <div className="grid gap-3">
      <div
        role="radiogroup"
        aria-label={labels.switch}
        className="inline-flex w-fit rounded-md border p-0.5"
      >
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={view === option.key}
            data-testid={`stock-view-${option.key}`}
            onClick={() => setView(option.key)}
            className={cn(
              "rounded px-3 py-1 text-sm",
              view === option.key
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      {view === "warehouses" ? warehouses : locations}
    </div>
  );
}
