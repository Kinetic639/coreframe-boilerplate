/**
 * @vitest-environment node
 *
 * Stage 4b activity events: the helper that records them after a successful
 * write, and the sentences the new events render as.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const emit = vi.hoisted(() => vi.fn());
const afterFn = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/event.service", () => ({ eventService: { emit } }));
vi.mock("next/server", () => ({ after: afterFn }));
vi.mock("@/utils/supabase/request-id", () => ({ getRequestId: () => "req-1" }));

import pl from "../../../../messages/pl.json";
import { recordActivity, withActivity } from "../record-activity";
import { EVENT_REGISTRY } from "../event-registry";
import { buildEventSummary } from "../summary-builder";
import type { PlatformEventRow } from "../types";

const input = {
  actionKey: "org.position.created",
  actorUserId: "user-1",
  organizationId: "org-1",
  entityType: "org_position",
  entityId: "pos-1",
  metadata: { name: "Magazynier" },
};

beforeEach(() => {
  emit.mockReset().mockResolvedValue({ success: true, data: { id: "evt-1" } });
  afterFn.mockReset().mockImplementation((fn: () => Promise<void>) => void fn());
});

describe("recordActivity", () => {
  it("writes after the response, with the request id and the user as actor", async () => {
    recordActivity(input);
    await Promise.resolve();
    expect(afterFn).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKey: "org.position.created",
        actorType: "user",
        actorUserId: "user-1",
        requestId: "req-1",
        metadata: { name: "Magazynier" },
      })
    );
  });

  it("records a system action when nobody is signed in", async () => {
    recordActivity({ ...input, actorUserId: null });
    await Promise.resolve();
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ actorType: "system" }));
  });

  it("writes immediately outside a request and never throws", async () => {
    afterFn.mockImplementation(() => {
      throw new Error("outside request scope");
    });
    expect(() => recordActivity(input)).not.toThrow();
    await Promise.resolve();
    expect(emit).toHaveBeenCalledTimes(1);
  });
});

describe("withActivity", () => {
  it("passes the result through and records only a success", async () => {
    const ok = { success: true as const, data: { id: "pos-1" } };
    await expect(withActivity(ok, () => input)).resolves.toBe(ok);
    const failed = { success: false as const, error: "nope" };
    await expect(withActivity(failed, () => input)).resolves.toBe(failed);
    await Promise.resolve();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("skips when the builder returns null and survives a failing builder", async () => {
    const ok = { success: true as const, data: 0 };
    await withActivity(ok, () => null);
    await expect(
      withActivity(ok, () => {
        throw new Error("boom");
      })
    ).resolves.toBe(ok);
    expect(emit).not.toHaveBeenCalled();
  });
});

function row(overrides: Partial<PlatformEventRow>): PlatformEventRow {
  return {
    id: "evt-1",
    created_at: "2026-12-04T10:00:00Z",
    organization_id: "org-1",
    branch_id: null,
    actor_user_id: "user-1",
    actor_type: "user",
    module_slug: "qr",
    action_key: "qr.code.created",
    entity_type: "qr_code",
    entity_id: "qr-1",
    target_type: null,
    target_id: null,
    metadata: {},
    event_tier: "baseline",
    request_id: null,
    ip_address: null,
    user_agent: null,
    ...overrides,
  };
}

// The test setup mocks next-intl; the sentences need the real ICU formatter.
let createTranslator: (typeof import("next-intl"))["createTranslator"];
beforeAll(async () => {
  ({ createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl"));
});

function render(event: PlatformEventRow): { text: string; href?: string } {
  const entry = EVENT_REGISTRY[event.action_key];
  const built = buildEventSummary({
    event,
    entry,
    viewerUserId: "someone-else",
    viewerScope: "org",
    enrichedActorDisplays: new Map([["user-1", "Anna Nowak"]]),
  });
  const t = createTranslator({ locale: "pl", messages: pl });
  const text = (t as unknown as (key: string, values: unknown) => string)(
    `${entry.i18nKey}.default`,
    built.summaryParams
  );
  return { text, href: built.primaryHref };
}

describe("stage 4b event sentences (pl)", () => {
  it("names the QR code by its label, or the token prefix without one", () => {
    const assigned = render(
      row({
        action_key: "qr.code.assigned",
        metadata: { qr_code_id: "qr-1", target_type: "warehouse.location", label: "Regał A" },
      })
    );
    expect(assigned.text).toContain("przypisał kod QR Regał A");
    expect(assigned.href).toBe("/dashboard/qr");

    const unassigned = render(
      row({
        action_key: "qr.code.unassigned",
        metadata: { qr_code_id: "qr-1", token_prefix: "x7Kp" },
      })
    );
    expect(unassigned.text).toContain("odpiął kod QR x7Kp");
  });

  it("counts QR codes with Polish plurals", () => {
    const batch = (count: number) =>
      render(
        row({
          action_key: "qr.codes.batch_created",
          entity_type: "qr_batch",
          metadata: { count },
        })
      ).text;
    expect(batch(1)).toContain("wygenerował 1 kod QR");
    expect(batch(3)).toContain("wygenerował 3 kody QR");
    expect(batch(25)).toContain("wygenerował 25 kodów QR");
  });

  it("names the unit by its name, or its code without one", () => {
    const named = render(
      row({
        action_key: "org.unit.created",
        module_slug: "organization-management",
        entity_type: "branch_unit",
        metadata: { code: "110", name: "Serwis" },
      })
    );
    expect(named.text).toContain("dodał jednostkę Serwis");
    expect(named.href).toBe("/dashboard/organization/branches");

    const coded = render(
      row({
        action_key: "org.unit_warehouse.deleted",
        module_slug: "organization-management",
        entity_type: "unit_warehouse",
        metadata: { code: "116", name: null },
      })
    );
    expect(coded.text).toContain("usunął magazyn 116");
  });

  it("names the position and the member it was given to", () => {
    const { text, href } = render(
      row({
        action_key: "org.position.assigned",
        module_slug: "organization-management",
        entity_type: "org_position",
        entity_id: "pos-1",
        target_type: "user",
        target_id: "user-2",
        metadata: { name: "Magazynier" },
      })
    );
    expect(text).toMatch(/przypisał stanowisko Magazynier użytkownikowi \S+/);
    expect(href).toBe("/dashboard/organization/users/positions");
  });
});

describe("attachments, CRM and plan sentences (pl)", () => {
  it("counts repair order attachments and links to the order", () => {
    const added = (count: number) =>
      render(
        row({
          action_key: "workshop.attachments.added",
          module_slug: "workshop",
          entity_type: "repair_order",
          entity_id: "ro-1",
          metadata: { count, file_name: "faktura.pdf", zlNumber: "ZL/12/2026/110/BL" },
        })
      );
    expect(added(1).text).toContain("dodał załącznik faktura.pdf do zlecenia ZL/12/2026/110/BL");
    expect(added(4).text).toContain("dodał 4 załączniki do zlecenia");
    expect(added(1).href).toBe("/dashboard/workshop/ro-1");
  });

  it("names the contractor and the linked contact", () => {
    const { text, href } = render(
      row({
        action_key: "crm.party.contact_linked",
        module_slug: "crm",
        entity_type: "crm_party",
        entity_id: "party-1",
        metadata: { name: "Auto-Serwis Sp. z o.o.", contact_name: "Jan Kowalski" },
      })
    );
    expect(text).toContain(
      "dodał osobę kontaktową Jan Kowalski do kontrahenta Auto-Serwis Sp. z o.o."
    );
    expect(href).toBe("/dashboard/crm/parties?selected=party-1");
  });

  it("keeps contact events to their author and auditors", () => {
    expect(EVENT_REGISTRY["crm.contact.created"].visibilityClass).toBe("audit");
    expect(EVENT_REGISTRY["crm.party.created"].visibilityClass).toBe("org_activity");
  });
});

describe("movement events written by the database", () => {
  const sql = readFileSync(
    path.resolve(
      __dirname,
      "../../../../supabase-target/supabase/migrations/20261214090000_movement_activity_events.sql"
    ),
    "utf8"
  );

  it("writes only registered keys, with metadata the registry accepts", () => {
    for (const key of [
      "warehouse.inventory.movement.posted",
      "warehouse.inventory.movement.reversed",
    ]) {
      expect(sql).toContain(`'${key}'`);
      expect(() =>
        EVENT_REGISTRY[key].metadataSchema.parse({
          movement_id: "6f1c1d3e-1b2a-4c3d-8e9f-0a1b2c3d4e5f",
          movement_number: "PZ/1/2026",
          status: "posted",
          movement_type_code: "101",
        })
      ).not.toThrow();
    }
    for (const field of ["movement_id", "movement_number", "status", "movement_type_code"]) {
      expect(sql).toContain(`'${field}'`);
    }
  });

  it("is the only writer: the application no longer emits these events", () => {
    const actions = readFileSync(
      path.resolve(__dirname, "../../../app/actions/warehouse/inventory/index.ts"),
      "utf8"
    );
    expect(actions).not.toContain('"warehouse.inventory.movement.posted"');
    expect(actions).not.toContain('"warehouse.inventory.movement.reversed"');
  });
});

describe("module histories (pl)", () => {
  it("says what happened to the task and links to it", () => {
    const { text, href } = render(
      row({
        action_key: "planning.task.activity",
        module_slug: "planning",
        entity_type: "planning_task",
        entity_id: "task-1",
        metadata: { activity: "completed", name: "Inwentaryzacja", task_number: "PT-1" },
      })
    );
    expect(text).toContain("ukończył zadanie Inwentaryzacja");
    expect(href).toBe("/dashboard/planning/tasks/task-1");
  });

  it("falls back to a general sentence for an unknown kind", () => {
    const { text } = render(
      row({
        action_key: "helpdesk.ticket.activity",
        module_slug: "help-desk",
        entity_type: "helpdesk_ticket",
        metadata: { activity: "something_new", name: "Drukarka" },
      })
    );
    expect(text).toContain("zmienił zgłoszenie Drukarka");
  });

  it("names the block", () => {
    const { text } = render(
      row({
        action_key: "warehouse.inventory.stock_block.activity",
        module_slug: "warehouse",
        entity_type: "inventory_stock_block",
        metadata: { activity: "blocked", code: "BLK/3" },
      })
    );
    expect(text).toContain("zablokował towar (blokada BLK/3)");
  });

  it("keeps helpdesk history to sensitive readers", () => {
    expect(EVENT_REGISTRY["helpdesk.ticket.activity"].visibilityClass).toBe("org_sensitive");
  });
});

describe("warehouse configuration sentences (pl)", () => {
  const wh = (overrides: Partial<PlatformEventRow>) =>
    render(row({ module_slug: "warehouse", ...overrides }));

  it("names location groups and kinds and links to where they are managed", () => {
    const group = wh({
      action_key: "warehouse.location_group.created",
      entity_type: "warehouse_location_group",
      metadata: { name: "Strefa A" },
    });
    expect(group.text).toContain("dodał grupę lokalizacji Strefa A");
    expect(group.href).toBe("/dashboard/warehouse/locations");

    const kind = wh({
      action_key: "warehouse.location_kind.deleted",
      entity_type: "warehouse_location_kind",
      metadata: { name: "Regał" },
    });
    expect(kind.text).toContain("usunął rodzaj lokalizacji Regał");
    expect(kind.href).toBe("/dashboard/warehouse/settings?tab=locations");
  });

  it("counts fixed products with Polish plurals", () => {
    const assigned = (count: number) =>
      wh({
        action_key: "warehouse.location.fixed_products_assigned",
        entity_type: "warehouse_location",
        entity_id: "loc-1",
        metadata: { location_id: "loc-1", location_name: "A-01", count },
      });
    expect(assigned(1).text).toContain("przypisał 1 produkt na stałe do lokalizacji A-01");
    expect(assigned(3).text).toContain("przypisał 3 produkty na stałe");
    expect(assigned(12).text).toContain("przypisał 12 produktów na stałe");
  });

  it("names the supplier", () => {
    const { text } = wh({
      action_key: "warehouse.inventory.product.supplier_added",
      entity_type: "inventory_product",
      entity_id: "prod-1",
      metadata: { product_id: "prod-1", supplier_name: "Bosch", name: "Filtr oleju" },
    });
    expect(text).toContain("dodał dostawcę Bosch do produktu");
  });

  it("says whether public maps were turned on or off", () => {
    const maps = (enabled: boolean) =>
      wh({
        action_key: "warehouse.public_maps.updated",
        entity_type: "branch",
        metadata: { enabled },
      }).text;
    expect(maps(true)).toContain("włączył publiczne mapy magazynu");
    expect(maps(false)).toContain("wyłączył publiczne mapy magazynu");
  });

  it("names the default counterparty, or says it was cleared", () => {
    const set = (metadata: Record<string, unknown>) =>
      wh({
        action_key: "warehouse.settings.default_counterparty_set",
        entity_type: "organization",
        entity_id: "org-1",
        metadata,
      }).text;
    expect(set({ name: "Auto-Serwis", cleared: false })).toContain(
      "ustawił domyślnego kontrahenta magazynu: Auto-Serwis"
    );
    expect(set({ name: null, cleared: true })).toContain(
      "wyczyścił domyślnego kontrahenta magazynu"
    );
  });
});

describe("transfers and internal orders written by the database", () => {
  const sql = readFileSync(
    path.resolve(
      __dirname,
      "../../../../supabase-target/supabase/migrations/20261214110000_transfer_internal_order_activity_events.sql"
    ),
    "utf8"
  );

  it("writes only registered keys, with metadata the registry accepts", () => {
    const transferKeys = ["created", "sent", "accepted", "declined", "cancelled"].map(
      (step) => `warehouse.inventory.branch_transfer.${step}`
    );
    for (const key of transferKeys) {
      expect(sql).toContain(`'${key}'`);
      expect(() =>
        EVENT_REGISTRY[key].metadataSchema.parse({
          transfer_id: "6f1c1d3e-1b2a-4c3d-8e9f-0a1b2c3d4e5f",
          transfer_number: "MMJ/1/2026",
          source_branch_id: "6f1c1d3e-1b2a-4c3d-8e9f-0a1b2c3d4e5f",
          destination_branch_id: null,
          partial: true,
        })
      ).not.toThrow();
    }
    for (const key of ["created", "completed", "cancelled", "external_number_set"]) {
      const full = `warehouse.internal_order.${key}`;
      expect(sql).toContain(
        key === "completed" || key === "cancelled"
          ? "'warehouse.internal_order.' || new.status"
          : `'${full}'`
      );
      expect(() =>
        EVENT_REGISTRY[full].metadataSchema.parse({
          internal_order_id: "6f1c1d3e-1b2a-4c3d-8e9f-0a1b2c3d4e5f",
          code: "ZW/1/2026",
          external_number: "AS-1",
        })
      ).not.toThrow();
    }
  });

  it("is the only writer of transfer events", () => {
    const actions = readFileSync(
      path.resolve(__dirname, "../../../app/actions/warehouse/inventory/index.ts"),
      "utf8"
    );
    expect(actions).not.toContain('"warehouse.inventory.branch_transfer.');
  });
});

describe("maps, counts, drafts and internal orders (pl)", () => {
  const wh = (overrides: Partial<PlatformEventRow>) =>
    render(row({ module_slug: "warehouse", ...overrides }));

  it("names the internal order and links to it", () => {
    const created = wh({
      action_key: "warehouse.internal_order.created",
      entity_type: "internal_order",
      entity_id: "io-1",
      metadata: { internal_order_id: "io-1", code: "ZW/7/2026" },
    });
    expect(created.text).toContain("utworzył zamówienie wewnętrzne ZW/7/2026");
    expect(created.href).toBe("/dashboard/warehouse/internal-orders/io-1");

    const numbered = wh({
      action_key: "warehouse.internal_order.external_number_set",
      entity_type: "internal_order",
      metadata: { internal_order_id: "io-1", code: "ZW/7/2026", external_number: "AS-55" },
    });
    expect(numbered.text).toContain(
      "nadał numer AutoStacji AS-55 zamówieniu wewnętrznemu ZW/7/2026"
    );
  });

  it("names the transfer by its number", () => {
    const { text } = wh({
      action_key: "warehouse.inventory.branch_transfer.sent",
      entity_type: "inventory_branch_transfer",
      metadata: { transfer_id: "t-1", transfer_number: "MMJ/3/2026" },
    });
    expect(text).toContain("wysłał przesunięcie MMJ/3/2026");
  });

  it("names the map and counts its shapes", () => {
    const saved = wh({
      action_key: "warehouse.layout.map_saved",
      entity_type: "warehouse_layout",
      entity_id: "lay-1",
      metadata: { layout_id: "lay-1", layout_name: "Hala A", count: 5 },
    });
    expect(saved.text).toContain("zapisał mapę magazynu Hala A (5 elementów)");
    expect(saved.href).toBe("/dashboard/warehouse/map/lay-1");
  });

  it("says what happened in the stock count", () => {
    expect(
      wh({
        action_key: "warehouse.inventory.count_session.status_updated",
        entity_type: "inventory_count_session",
        metadata: { count_session_id: "cs-1", status: "submitted" },
      }).text
    ).toContain("przekazał inwentaryzację do zatwierdzenia");
    expect(
      wh({
        action_key: "warehouse.inventory.count_line.bulk_approved",
        entity_type: "inventory_count_line",
        metadata: { approved_count: 4, skipped_count: 0 },
      }).text
    ).toContain("zatwierdził 4 pozycje inwentaryzacji");
  });

  it("names document drafts", () => {
    const draft = wh({
      action_key: "warehouse.inventory.movement.draft_created",
      entity_type: "inventory_movement",
      entity_id: "mv-1",
      metadata: { movement_id: "mv-1", movement_number: "PZ/S/12" },
    });
    expect(draft.text).toContain("utworzył szkic dokumentu PZ/S/12");
    expect(draft.href).toBe("/dashboard/warehouse/inventory/movements/mv-1");
  });

  it("says which order was changed", () => {
    expect(
      wh({
        action_key: "warehouse.locations.reordered",
        entity_type: "branch",
        metadata: { kind: "groups", count: 3 },
      }).text
    ).toContain("zmienił kolejność grup lokalizacji");
  });
});
