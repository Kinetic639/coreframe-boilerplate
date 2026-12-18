/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { bestLot, buildCheckRows, checkRowsToTsv, countStatuses, otherLots } from "../check";
import type { GroupStockItem, GroupStockLot, OrderLine } from "../types";

function lot(over: Partial<GroupStockLot>): GroupStockLot {
  return {
    warehouse_id: "w1",
    warehouse: "Magazyn 110 (części) 11 VWO_9136",
    warehouse_code: "110",
    warehouse_kind: "części",
    location: "Szczecin, Portowa",
    party_id: null,
    is_own: false,
    doc_number: "PZ/1",
    doc_date: "2026-01-01",
    qty: 1,
    value: 100,
    days: 100,
    qty_available: 5,
    blocks: false,
    ...over,
  };
}

function item(number: string, lots: GroupStockLot[]): GroupStockItem {
  const other = lots.filter((l) => !l.is_own);
  return {
    number,
    part_number: number,
    part_name: "Część z bazy",
    rejects: lots.some((l) => l.blocks),
    own_qty: lots.filter((l) => l.is_own).reduce((a, l) => a + l.qty, 0),
    group_qty: other.reduce((a, l) => a + l.qty, 0),
    max_days: other.length ? Math.max(...other.map((l) => l.days)) : null,
    lots,
  };
}

const line = (partNumber: string, qty: number | null = null): OrderLine => ({
  partNumber,
  qty,
  importerQty: null,
  name: null,
});

const rule = { warn_days: 180, skip_unavailable: true };

describe("buildCheckRows", () => {
  const items = [
    item("AAA111", [
      lot({ doc_number: "A", days: 300, value: 400, blocks: true, location: "Poznań" }),
      lot({ doc_number: "B", days: 50, warehouse_id: "w2", location: "Gniezno" }),
    ]),
    item("BBB222", [lot({ days: 200 })]),
    item("CCC333", [lot({ is_own: true, qty: 2 })]),
    item("DDD444", [lot({ days: 10 })]),
  ];

  const rows = buildCheckRows(
    [
      line("aaa-111", 2),
      line("BBB 222"),
      line("CCC333"),
      line("DDD444"),
      line("EEE555"),
      line("AAA111"),
    ],
    items,
    rule
  );

  it("keeps the order of the lines, once per number, and gives each a status", () => {
    expect(rows.map((r) => [r.number, r.status])).toEqual([
      ["aaa-111", "rejects"],
      ["BBB 222", "aging"],
      ["CCC333", "own"],
      ["DDD444", "in_group"],
      ["EEE555", "none"],
    ]);
    expect(countStatuses(rows)).toEqual({ rejects: 1, aging: 1, in_group: 1, own: 1, none: 1 });
  });

  it("takes the name from the database when the line has none", () => {
    expect(rows[1].name).toBe("Część z bazy");
    expect(rows[4].name).toBeNull();
  });

  it("suggests the blocking lot first and counts branches", () => {
    const first = rows[0];
    expect(first.sources.map((s) => [s.lot.doc_number, s.qty])).toEqual([
      ["A", 1],
      ["B", 1],
    ]);
    expect(first.locations).toBe(2);
    expect(bestLot(first)?.doc_number).toBe("A");
    expect(otherLots(first).map((l) => [l.lot.doc_number, l.pick])).toEqual([
      ["A", 1],
      ["B", 1],
    ]);
  });

  it("lists own lots apart and suggests nothing from them", () => {
    expect(rows[2].ownLots).toHaveLength(1);
    expect(rows[2].sources).toEqual([]);
    expect(bestLot(rows[2])).toBeNull();
  });
});

describe("checkRowsToTsv", () => {
  it("writes a line per suggested lot and escapes tabs", () => {
    const rows = buildCheckRows(
      [
        { partNumber: "AAA111", qty: 2, importerQty: null, name: "Uszczelka\tdrzwi" },
        line("ZZZ999"),
      ],
      [
        item("AAA111", [
          lot({ doc_number: "A", qty: 1, days: 300 }),
          lot({ doc_number: "B", qty: 1, days: 280, warehouse_id: "w2" }),
        ]),
      ],
      rule
    );
    const tsv = checkRowsToTsv(rows, {
      header: ["Numer", "Nazwa", "Ilość", "Status", "Oddział", "Magazyn", "Partia", "Dni", "Wziąć"],
      status: { rejects: "R", aging: "Z", in_group: "G", own: "U", none: "B" },
    });
    expect(tsv.split("\n")).toEqual([
      "Numer\tNazwa\tIlość\tStatus\tOddział\tMagazyn\tPartia\tDni\tWziąć",
      "AAA111\tUszczelka drzwi\t2\tZ\tSzczecin, Portowa\tMagazyn 110 (części) 11 VWO_9136\tA\t300\t1",
      "AAA111\tUszczelka drzwi\t2\tZ\tSzczecin, Portowa\tMagazyn 110 (części) 11 VWO_9136\tB\t280\t1",
      "ZZZ999\t\t\tB\t\t\t\t\t",
    ]);
  });
});
