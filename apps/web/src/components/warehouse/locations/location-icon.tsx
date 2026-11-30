"use client";

import { IconRenderer } from "@/app/[locale]/dashboard/warehouse/locations/_ambra/components/locations/location-icons";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import type { WarehouseLocationKind } from "@/lib/warehouse/location-kinds";
import { cn } from "@/lib/utils";

const RECEIVING_COLOR = "#E89B0C";

/** How a location looks: its kind's icon and colour, else its own icon. */
export function locationLook(
  location: Pick<WarehouseLocation, "kind_id" | "icon_name" | "color" | "purpose">,
  kindsById: ReadonlyMap<string, WarehouseLocationKind>
) {
  if (location.purpose === "receiving") return { icon: "Inbox", color: RECEIVING_COLOR };
  const kind = location.kind_id ? kindsById.get(location.kind_id) : undefined;
  return {
    icon: kind?.icon_name ?? location.icon_name ?? "Box",
    color: kind?.color ?? location.color ?? "#64748B",
  };
}

/** The small bordered square with the location's icon (list rows, picker, panel). */
export function LocationIcon({
  icon,
  color,
  size = 22,
  className,
}: {
  icon: string;
  color: string | null;
  size?: number;
  className?: string;
}) {
  const inner = size >= 40 ? "size-6" : size >= 28 ? "size-4" : "size-3.5";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-[5px] border bg-muted/40",
        className
      )}
      style={{ width: size, height: size, color: color ?? undefined }}
    >
      <IconRenderer name={icon} className={cn("shrink-0", inner)} />
    </span>
  );
}
