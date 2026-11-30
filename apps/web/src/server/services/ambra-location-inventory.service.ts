import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AmbraLocationInventorySnapshot,
  ContainerLine,
  LocationContainer,
  LocationInventoryLine,
  LocationMovementLine,
  LocationPutawayRule,
} from "@/app/[locale]/dashboard/warehouse/locations/_ambra/types";

export type ServiceResult<T> = { success: true; data: T } | { success: false; error: string };

/**
 * Zone 6: the history shows what a movement IS, not its numeric code --
 * 801 / 311 / 312 move stock between locations, 261 issues it to a repair
 * order, and so on. Unknown codes fall through unchanged.
 */
export function movementKindForCode(code: string): string {
  switch (code) {
    case "101":
      return "receipt";
    case "801":
    case "311":
    case "312":
      return "transfer";
    case "261":
    case "201":
      return "issue";
    case "401":
    case "402":
    case "102":
      return "adjustment";
    case "900":
      return "reversal";
    default:
      return code;
  }
}

function toNumber(value: number | string | null | undefined): number {
  if (value == null) return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isMissingRelationError(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || /does not exist/i.test(error?.message ?? "");
}

/** PostgREST returns a to-one embed as an object, or as an array on older shapes. */
function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

type PersonRow = { first_name: string | null; last_name: string | null; email: string | null };

function personName(person: PersonRow | null): string | null {
  if (!person) return null;
  return [person.first_name, person.last_name].filter(Boolean).join(" ") || person.email || null;
}

/** variant → product (by its own FK, not the product's default variant) → base unit. */
const VARIANT_EMBED =
  "inventory_variants!inventory_balances_variant_fk(sku, product_id, inventory_products!inventory_variants_product_fk(name, inventory_units!inventory_products_base_unit_fk(code)))";

type VariantEmbed = {
  sku: string | null;
  product_id?: string | null;
  inventory_products:
    | { name: string | null; inventory_units: { code: string | null } | null }
    | { name: string | null; inventory_units: { code: string | null } | null }[]
    | null;
} | null;

/** Rows per page when reading every balance of a branch. */
const BALANCE_PAGE = 1000;
/** Safety stop: a branch with more stock lines than this is read up to here. */
const BALANCE_MAX = 50_000;
/** Movement lines per history page. */
export const MOVEMENT_PAGE = 50;
/** Location ids per history query, so the request URL stays short. */
const LOCATION_IDS_PER_QUERY = 120;

export class AmbraLocationInventoryService {
  /**
   * What the location tree needs up front, in one round trip of three queries
   * run side by side: every stock line with its names, the containers with
   * their lines, and the putaway rules. The movement history is not part of it:
   * it is read per location, page by page (listMovements).
   */
  static async getSnapshot(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<AmbraLocationInventorySnapshot>> {
    const [balances, containers, putawayRules] = await Promise.all([
      AmbraLocationInventoryService.listBalances(supabase, orgId, branchId),
      AmbraLocationInventoryService.listContainers(supabase, orgId, branchId),
      AmbraLocationInventoryService.listPutawayRules(supabase, orgId, branchId),
    ]);

    if (balances.success === false) return { success: false, error: balances.error };
    if (containers.success === false) return { success: false, error: containers.error };
    if (putawayRules.success === false) return { success: false, error: putawayRules.error };

    return {
      success: true,
      data: {
        balances: balances.data,
        movements: [],
        containers: containers.data,
        putawayRules: putawayRules.data,
      },
    };
  }

  private static async listBalances(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<LocationInventoryLine[]>> {
    type Row = {
      id: string;
      location_id: string;
      variant_id: string;
      on_hand_quantity: number | string;
      available_quantity: number | string | null;
      reserved_quantity: number | string;
      allocated_quantity: number | string;
      blocked: number | string | null;
      inventory_variants: VariantEmbed | VariantEmbed[];
      inventory_movement_headers:
        | { document_number: string | null; draft_number: string | null }
        | { document_number: string | null; draft_number: string | null }[]
        | null;
    };

    const rows: Row[] = [];
    // Every line, page by page: a fixed limit made the tree's totals too low
    // once a branch had more stock lines than the limit.
    for (let from = 0; from < BALANCE_MAX; from += BALANCE_PAGE) {
      const { data, error } = await supabase
        .from("inventory_balances")
        .select(
          `id, location_id, variant_id, on_hand_quantity, available_quantity, reserved_quantity, allocated_quantity, blocked, ${VARIANT_EMBED}, inventory_movement_headers!inventory_balances_last_movement_id_fkey(document_number, draft_number)`
        )
        .eq("organization_id", orgId)
        .eq("branch_id", branchId)
        .gt("on_hand_quantity", 0)
        .order("id", { ascending: true })
        .range(from, from + BALANCE_PAGE - 1);
      if (error) return { success: false, error: error.message };
      const page = (data ?? []) as unknown as Row[];
      rows.push(...page);
      if (page.length < BALANCE_PAGE) break;
    }

    return {
      success: true,
      data: rows.map((row) => {
        const variant = one(row.inventory_variants);
        const product = one(variant?.inventory_products ?? null);
        const unit = one(product?.inventory_units ?? null);
        const movement = one(row.inventory_movement_headers);
        return {
          id: row.id,
          locationId: row.location_id,
          variantId: row.variant_id,
          productId: variant?.product_id ?? null,
          sku: variant?.sku ?? "",
          productName: product?.name ?? "",
          unitCode: unit?.code ?? "",
          onHandQuantity: toNumber(row.on_hand_quantity),
          availableQuantity: toNumber(row.available_quantity),
          reservedQuantity: toNumber(row.reserved_quantity),
          allocatedQuantity: toNumber(row.allocated_quantity),
          blockedQuantity: toNumber(row.blocked),
          lastMovementNumber: movement?.document_number ?? movement?.draft_number ?? null,
          containerId: null,
          containerCode: null,
        };
      }),
    };
  }

  /**
   * One page of the movement history of these locations, newest first, in one
   * query per 120 locations (names, units and people come embedded).
   * `before` is the createdAt of the last line already shown.
   */
  static async listMovements(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string,
    locationIds: string[],
    options: { before?: string | null; limit?: number } = {}
  ): Promise<ServiceResult<{ lines: LocationMovementLine[]; hasMore: boolean }>> {
    const ids = [...new Set(locationIds)];
    if (ids.length === 0) return { success: true, data: { lines: [], hasMore: false } };
    const limit = Math.min(Math.max(options.limit ?? MOVEMENT_PAGE, 1), 200);

    type Row = {
      id: string;
      movement_id: string;
      variant_id: string;
      source_location_id: string | null;
      destination_location_id: string | null;
      quantity: number | string;
      created_at: string;
      header: {
        document_number: string | null;
        draft_number: string | null;
        movement_type_code: string;
        status: string;
        created_at: string;
        posted_at: string | null;
        poster: PersonRow | PersonRow[] | null;
        creator: PersonRow | PersonRow[] | null;
      } | null;
      variant: {
        sku: string | null;
        product: { name: string | null } | { name: string | null }[] | null;
      } | null;
      unit: { code: string | null } | null;
      source: { name: string | null } | null;
      destination: { name: string | null } | null;
    };

    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += LOCATION_IDS_PER_QUERY) {
      chunks.push(ids.slice(i, i + LOCATION_IDS_PER_QUERY));
    }

    const results = await Promise.all(
      chunks.map((chunk) => {
        const list = chunk.join(",");
        let query = supabase
          .from("inventory_movement_lines")
          .select(
            "id, movement_id, variant_id, source_location_id, destination_location_id, quantity, created_at, header:inventory_movement_headers!inventory_movement_lines_header_fk(document_number, draft_number, movement_type_code, status, created_at, posted_at, poster:users!inventory_movement_headers_posted_by_fkey(first_name, last_name, email), creator:users!inventory_movement_headers_created_by_fkey(first_name, last_name, email)), variant:inventory_variants!inventory_movement_lines_variant_fk(sku, product:inventory_products!inventory_variants_product_fk(name)), unit:inventory_units!inventory_movement_lines_unit_fk(code), source:warehouse_locations!inventory_movement_lines_source_location_fk(name), destination:warehouse_locations!inventory_movement_lines_destination_location_fk(name)"
          )
          .eq("organization_id", orgId)
          .eq("branch_id", branchId)
          .is("deleted_at", null)
          .or(`source_location_id.in.(${list}),destination_location_id.in.(${list})`)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit + 1);
        if (options.before) query = query.lt("created_at", options.before);
        return query;
      })
    );

    const rows: Row[] = [];
    for (const result of results) {
      if (result.error) return { success: false, error: result.error.message };
      rows.push(...((result.data ?? []) as unknown as Row[]));
    }
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) =>
      a.created_at === b.created_at
        ? b.id.localeCompare(a.id)
        : b.created_at.localeCompare(a.created_at)
    );
    const page = unique.slice(0, limit);

    return {
      success: true,
      data: {
        hasMore: unique.length > limit,
        lines: page
          .filter((row) => row.header)
          .map((row) => {
            const header = row.header!;
            const product = one(row.variant?.product ?? null);
            return {
              id: row.id,
              movementId: row.movement_id,
              movementNumber: header.document_number ?? header.draft_number ?? "",
              movementKind: movementKindForCode(header.movement_type_code),
              movementTypeCode: header.movement_type_code,
              status: header.status,
              variantId: row.variant_id,
              sku: row.variant?.sku ?? "",
              productName: product?.name ?? "",
              unitCode: row.unit?.code ?? "",
              quantity: toNumber(row.quantity),
              sourceLocationId: row.source_location_id,
              sourceLocationName: row.source?.name ?? null,
              destinationLocationId: row.destination_location_id,
              destinationLocationName: row.destination?.name ?? null,
              containerId: null,
              containerCode: null,
              createdAt: header.created_at,
              postedAt: header.posted_at,
              actorName: personName(one(header.poster)) ?? personName(one(header.creator)),
            };
          }),
      },
    };
  }

  private static async listContainers(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<LocationContainer[]>> {
    type LineRow = {
      id: string;
      container_id: string;
      variant_id: string;
      unit_id: string;
      quantity: number | string;
      deleted_at: string | null;
      variant: {
        sku: string | null;
        product: { name: string | null } | { name: string | null }[] | null;
      } | null;
      unit: { code: string | null } | null;
    };
    type Row = {
      id: string;
      code: string;
      type: string;
      status: string;
      current_location_id: string;
      reference_type: string | null;
      reference_id: string | null;
      created_at: string;
      updated_at: string;
      lines?: LineRow[] | null;
    };

    const select =
      "id, code, type, status, current_location_id, reference_type, reference_id, created_at, updated_at, lines:inventory_container_lines!inventory_container_lines_container_fk(id, container_id, variant_id, unit_id, quantity, deleted_at, variant:inventory_variants!inventory_container_lines_variant_fk(sku, product:inventory_products!inventory_variants_product_fk(name)), unit:inventory_units!inventory_container_lines_unit_fk(code))";
    const { data, error } = await (supabase as any)
      .from("inventory_containers")
      .select(select)
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .order("updated_at", { ascending: false })
      .limit(500);

    if (isMissingRelationError(error)) return { success: true, data: [] };
    if (error) return { success: false, error: error.message };

    return {
      success: true,
      data: ((data ?? []) as Row[]).map((row) => ({
        id: row.id,
        code: row.code,
        type: row.type,
        status: row.status,
        currentLocationId: row.current_location_id,
        referenceType: row.reference_type,
        referenceId: row.reference_id,
        lines: (row.lines ?? [])
          .filter((line) => line.deleted_at === null)
          .map(
            (line): ContainerLine => ({
              id: line.id,
              containerId: line.container_id,
              variantId: line.variant_id,
              unitId: line.unit_id,
              quantity: toNumber(line.quantity),
              sku: line.variant?.sku ?? "",
              productName: one(line.variant?.product ?? null)?.name ?? "",
              unitCode: line.unit?.code ?? "",
            })
          ),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  }

  private static async listPutawayRules(
    supabase: SupabaseClient,
    orgId: string,
    branchId: string
  ): Promise<ServiceResult<LocationPutawayRule[]>> {
    type Row = {
      id: string;
      branch_id: string;
      product_id: string | null;
      variant_id: string | null;
      product_category: string | null;
      destination_location_id: string;
      priority: number;
      is_active: boolean;
      variant: {
        sku: string | null;
        product: { name: string | null } | { name: string | null }[] | null;
      } | null;
      product: { name: string | null } | null;
    };

    const { data, error } = await (supabase as any)
      .from("inventory_putaway_rules")
      .select(
        "id, branch_id, product_id, variant_id, product_category, destination_location_id, priority, is_active, variant:inventory_variants!inventory_putaway_rules_variant_fk(sku, product:inventory_products!inventory_variants_product_fk(name)), product:inventory_products!inventory_putaway_rules_product_fk(name)"
      )
      .eq("organization_id", orgId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .order("priority", { ascending: true })
      .limit(500);

    if (isMissingRelationError(error)) return { success: true, data: [] };
    if (error) return { success: false, error: error.message };

    return {
      success: true,
      data: ((data ?? []) as Row[]).map((row) => {
        const variantProduct = one(row.variant?.product ?? null)?.name ?? null;
        const label = row.variant
          ? [row.variant.sku, variantProduct].filter(Boolean).join(" · ") || null
          : (row.product?.name ?? null);
        return {
          id: row.id,
          branchId: row.branch_id,
          productId: row.product_id,
          variantId: row.variant_id,
          productCategory: row.product_category,
          destinationLocationId: row.destination_location_id,
          priority: row.priority,
          isActive: row.is_active,
          label,
        };
      }),
    };
  }
}
