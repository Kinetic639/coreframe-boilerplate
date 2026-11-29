/** A location kind: only how a location looks (name, icon, colour, code prefix). */
export interface WarehouseLocationKind {
  id: string;
  organization_id: string;
  name: string;
  icon_name: string;
  color: string | null;
  code_prefix: string | null;
  sort_order: number;
  is_hidden: boolean;
  seed_key: string | null;
}

/** Location behaviour: the only setting that changes how stock is handled. */
export type LocationBehaviour = "standard" | "receiving" | "fixed";

export const LOCATION_KIND_ERRORS = {
  NAME_TAKEN: "kind_name_taken",
  IN_USE: "kind_in_use",
  NOT_FOUND: "kind_not_found",
} as const;

/** Icon names a location or a location kind may use (location-icons.tsx renders them). */
export const LOCATION_ICON_NAMES: readonly string[] = [
  "className?",
  "Layers",
  "MapPin",
  "Box",
  "Inbox",
  "Truck",
  "RotateCcw",
  "ShieldAlert",
  "CheckSquare",
  "Server",
  "Construction",
  "Briefcase",
  "Layout",
  "Car",
  "Flag",
  "ArrowRightLeft",
  "Archive",
  "Shield",
  "Tag",
  "Zap",
  "Star",
  "Heart",
  "Coffee",
  "Key",
  "Hammer",
  "Maximize2",
  "AlertCircle",
  "Clock",
  "ExternalLink",
  "Copy",
  "Trash2",
  "Search",
  "Fingerprint",
  "ShieldCheck",
  "Triangle",
  "Package",
  "Circle",
];
