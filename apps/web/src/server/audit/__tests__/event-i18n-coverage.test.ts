/**
 * @vitest-environment node
 *
 * Every registered event must render as a sentence in every language:
 * a translation for each perspective, naming only arguments the summary
 * builder can always provide. A missing key used to show the raw English
 * template with `{{placeholders}}` in the activity feeds.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import pl from "../../../../messages/pl.json";
import en from "../../../../messages/en.json";
import { EVENT_REGISTRY } from "@/server/audit/event-registry";
import { buildEventSummary } from "@/server/audit/summary-builder";
import { generateSummary } from "@/server/audit/projection";
import type { PlatformEventRow } from "@/server/audit/types";

const PERSPECTIVES = ["self", "default", "audit"] as const;
const LOCALES = { pl, en } as Record<string, unknown>;

function lookup(messages: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined,
      messages
    );
}

/** Arguments that the summary builder sets for every event. */
const ALWAYS_PROVIDED = new Set(["actorName", "entityLabel"]);

describe("event translations", () => {
  for (const entry of Object.values(EVENT_REGISTRY)) {
    for (const [locale, messages] of Object.entries(LOCALES)) {
      it(`${entry.actionKey} has ${locale} text for every perspective`, () => {
        for (const perspective of PERSPECTIVES) {
          const message = lookup(messages, `${entry.i18nKey}.${perspective}`);
          expect(typeof message, `${entry.i18nKey}.${perspective}`).toBe("string");
          expect(message as string).not.toMatch(/\{\{/);
        }
      });
    }
  }

  it("module events name only arguments that come from the builder or the metadata schema", () => {
    const problems: string[] = [];
    for (const entry of Object.values(EVENT_REGISTRY)) {
      if (entry.actionKey.startsWith("auth.") || entry.actionKey.startsWith("org.")) continue;
      const shape = (entry.metadataSchema as { shape?: Record<string, unknown> }).shape ?? {};
      for (const perspective of PERSPECTIVES) {
        const message = lookup(pl, `${entry.i18nKey}.${perspective}`) as string;
        for (const [, name] of message.matchAll(/\{\s*(\w+)\s*\}/g)) {
          if (!ALWAYS_PROVIDED.has(name) && !(name in shape)) {
            problems.push(`${entry.i18nKey}.${perspective}: {${name}}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

function row(overrides: Partial<PlatformEventRow>): PlatformEventRow {
  return {
    id: "evt-1",
    created_at: "2026-12-01T10:00:00Z",
    organization_id: "org-1",
    branch_id: null,
    actor_user_id: "user-1",
    actor_type: "user",
    module_slug: "warehouse",
    action_key: "warehouse.location.created",
    entity_type: "warehouse_location",
    entity_id: "loc-1",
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

describe("module event summaries", () => {
  it("names the location and links to it", () => {
    const event = row({ metadata: { location_name: "A-01-02", location_id: "loc-1" } });
    const built = buildEventSummary({
      event,
      entry: EVENT_REGISTRY["warehouse.location.created"],
      viewerUserId: "someone-else",
      viewerScope: "org",
      enrichedActorDisplays: new Map(),
    });
    expect(built.summaryParams.entityLabel).toBe("A-01-02");
    expect(built.primaryHref).toBe("/dashboard/warehouse/locations?selected=loc-1&view=tree");
    expect(built.summaryEntities.entity?.href).toBe(built.primaryHref);
  });

  it("never exposes sensitive metadata as a translation param outside audit scope", () => {
    const entry = Object.values(EVENT_REGISTRY).find(
      (e) =>
        !e.actionKey.startsWith("auth.") &&
        !e.actionKey.startsWith("org.") &&
        e.sensitiveFields.length > 0
    );
    if (!entry) return;
    const secret = entry.sensitiveFields[0];
    const built = buildEventSummary({
      event: row({ action_key: entry.actionKey, metadata: { [secret]: "secret-value" } }),
      entry,
      viewerUserId: "someone-else",
      viewerScope: "org",
      enrichedActorDisplays: new Map(),
    });
    expect(Object.values(built.summaryParams)).not.toContain("secret-value");
  });

  it("legacy summary fills metadata placeholders and drops unknown ones", () => {
    const event = row({ metadata: { location_name: "A-01-02" } });
    expect(generateSummary(event, "Created location {{location_name}}")).toBe(
      "Created location A-01-02"
    );
    expect(generateSummary(event, "Updated RepairOrder header ({{fields}})")).toBe(
      "Updated RepairOrder header"
    );
  });
});

describe("product event labels", () => {
  it("names the product, not the code that was added", () => {
    const built = buildEventSummary({
      event: row({
        action_key: "warehouse.inventory.product.code.added",
        entity_type: "inventory_product",
        entity_id: "prod-1",
        metadata: { product_id: "prod-1", code_id: "code-1", code: "5901234123457" },
      }),
      entry: EVENT_REGISTRY["warehouse.inventory.product.code.added"],
      viewerUserId: "user-1",
      viewerScope: "personal",
      enrichedActorDisplays: new Map(),
    });
    // Empty here; reference enrichment fills it with the product name.
    expect(built.summaryParams.entityLabel).toBe("");
    expect(built.summaryParams.code).toBe("5901234123457");
    expect(built.primaryHref).toBe("/dashboard/warehouse/items/prod-1");
  });

  it("keeps the product group's own name", () => {
    const built = buildEventSummary({
      event: row({
        action_key: "warehouse.inventory.product_group.created",
        entity_type: "inventory_product_group",
        entity_id: "grp-1",
        metadata: { group_id: "grp-1", name: "Filtry" },
      }),
      entry: EVENT_REGISTRY["warehouse.inventory.product_group.created"],
      viewerUserId: "user-1",
      viewerScope: "personal",
      enrichedActorDisplays: new Map(),
    });
    expect(built.summaryParams.entityLabel).toBe("Filtry");
  });
});
