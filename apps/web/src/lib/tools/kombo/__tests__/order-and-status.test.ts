/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { normalizePartNumber, parsePastedNumbers } from "../normalize";
import { parseOrderRows } from "../order-parser";
import { komboStatus, suggestSources } from "../status";
import { sha256Hex } from "../file-hash";
import type { GroupStockItem, GroupStockLot } from "../types";

describe("normalizePartNumber", () => {
  it("drops spaces and punctuation and upper-cases", () => {
    expect(normalizePartNumber("xa0 141-575 bj")).toBe("XA0141575BJ");
    expect(normalizePartNumber(null)).toBe("");
  });
});

describe("parsePastedNumbers", () => {
  it("splits lines, commas and tabs and drops duplicates", () => {
    expect(parsePastedNumbers("XN2270388BJ\nXD5271788BJ, xn2 270 388 bj\tXS3810295A\n\n1")).toEqual(
      ["XN2270388BJ", "XD5271788BJ", "XS3810295A"]
    );
  });
});

describe("parseOrderRows", () => {
  it("reads an AutoStacja order and sums repeated parts", () => {
    const r = parseOrderRows([
      ["Lp.", "Numer katalogowy", "Nazwa", "Ilość zamawiana", "Ilość u importera"],
      [1, "XN2270388BJ", "Uszczelka drzwi", 3, 1],
      [2, "XD5271788BJ", "Dywaniki gumowe", "2", 12],
      [3, "XN2 270 388 BJ", "Uszczelka drzwi", 1, 1],
      [4, null, null, null, null],
    ]);
    expect(r).toEqual({
      ok: true,
      lines: [
        { partNumber: "XN2270388BJ", qty: 4, importerQty: 1, name: "Uszczelka drzwi" },
        { partNumber: "XD5271788BJ", qty: 2, importerQty: 12, name: "Dywaniki gumowe" },
      ],
    });
  });

  it("needs the part number column", () => {
    expect(parseOrderRows([["Lp.", "Towar"]])).toEqual({ ok: false, code: "no_header" });
  });
});

function lot(over: Partial<GroupStockLot>): GroupStockLot {
  return {
    warehouse_id: "w1",
    warehouse: "Magazyn 110 (części) 11 VWO_9136",
    warehouse_code: "110",
    warehouse_kind: "części",
    location: "Szczecin, Portowa",
    party_id: null,
    is_own: false,
    doc_number: "PZ(110)/1/26/1",
    doc_date: "2026-01-01",
    qty: 1,
    value: 100,
    days: 100,
    qty_available: 1,
    blocks: false,
    ...over,
  };
}

function item(lots: GroupStockLot[], over: Partial<GroupStockItem> = {}): GroupStockItem {
  return {
    number: "X1",
    part_number: "X1",
    part_name: null,
    rejects: lots.some((l) => l.blocks),
    own_qty: lots.filter((l) => l.is_own).reduce((s, l) => s + l.qty, 0),
    group_qty: lots.filter((l) => !l.is_own).reduce((s, l) => s + l.qty, 0),
    max_days: Math.max(0, ...lots.filter((l) => !l.is_own).map((l) => l.days)),
    lots,
    ...over,
  };
}

describe("komboStatus", () => {
  it("orders the statuses: rejects, own, aging, in group, none", () => {
    expect(komboStatus(item([lot({ blocks: true }), lot({ is_own: true })]), 180)).toBe("rejects");
    expect(komboStatus(item([lot({ is_own: true }), lot({ days: 200 })]), 180)).toBe("own");
    expect(komboStatus(item([lot({ days: 200 })]), 180)).toBe("aging");
    expect(komboStatus(item([lot({ days: 20 })]), 180)).toBe("in_group");
    expect(komboStatus(item([]), 180)).toBe("none");
  });
});

describe("suggestSources", () => {
  it("takes the blocking lot first, then the oldest", () => {
    const a = lot({ warehouse_id: "a", days: 500, qty: 1, qty_available: 1 });
    const b = lot({ warehouse_id: "b", days: 300, qty: 2, qty_available: 2, blocks: true });
    const picks = suggestSources(item([a, b]), 3, true);
    expect(picks.map((p) => [p.lot.warehouse_id, p.qty])).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
  });

  it("respects the available quantity shared by a warehouse's lots", () => {
    const a1 = lot({ warehouse_id: "a", doc_number: "1", days: 400, qty: 2, qty_available: 1 });
    const a2 = lot({ warehouse_id: "a", doc_number: "2", days: 300, qty: 2, qty_available: 1 });
    const c = lot({ warehouse_id: "c", days: 10, qty: 5, qty_available: 5 });
    const picks = suggestSources(item([a1, a2, c]), 3, true);
    expect(picks.map((p) => [p.lot.warehouse_id, p.lot.doc_number, p.qty])).toEqual([
      ["a", "1", 1],
      ["c", "PZ(110)/1/26/1", 2],
    ]);
  });

  it("skips our own lots and, when asked, lots with nothing available", () => {
    const own = lot({ is_own: true, days: 900 });
    const none = lot({ warehouse_id: "z", days: 800, qty_available: 0 });
    expect(suggestSources(item([own, none]), 1, true)).toEqual([]);
    expect(suggestSources(item([own, none]), 1, false).map((p) => p.lot.warehouse_id)).toEqual([
      "z",
    ]);
  });
});

describe("sha256Hex", () => {
  it("gives the standard fingerprint", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});
