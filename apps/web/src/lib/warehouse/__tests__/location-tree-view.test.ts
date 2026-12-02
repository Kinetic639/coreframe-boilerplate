import { describe, expect, it } from "vitest";
import type { WarehouseLocation } from "@/lib/warehouse/location-tree";
import {
  childrenIndex,
  foldText,
  forbiddenParents,
  initialExpanded,
  locationPath,
  stockSummaries,
  visibleTreeRows,
} from "@/lib/warehouse/location-tree-view";

function loc(
  id: string,
  parent: string | null,
  name: string,
  code: string | null = null,
  sort = 0
) {
  return {
    id,
    parent_id: parent,
    name,
    code,
    sort_order: sort,
  } as unknown as WarehouseLocation;
}

// MAG ─ HALA ─ R01 ─ P1, P2 ; MAG ─ R10 ; ZWR (top)
const tree = [
  loc("p2", "r01", "Półka 2", "R01-P2"),
  loc("p1", "r01", "Półka 1", "R01-P1"),
  loc("r01", "hala", "Regał R01", "R01"),
  loc("hala", "mag", "Hala A", "HA"),
  loc("r10", "mag", "Regał R10", "R10"),
  loc("mag", null, "Magazyn", "MAG"),
  loc("zwr", null, "Zwroty", "ZWR"),
];

describe("childrenIndex", () => {
  it("groups by parent and sorts numerically by code", () => {
    const index = childrenIndex(tree);
    expect(index.get(null)?.map((l) => l.id)).toEqual(["mag", "zwr"]);
    expect(index.get("r01")?.map((l) => l.id)).toEqual(["p1", "p2"]);
    expect(index.get("mag")?.map((l) => l.id)).toEqual(["hala", "r10"]);
  });

  it("puts a location whose parent is missing at the top", () => {
    const index = childrenIndex([loc("a", "gone", "A")]);
    expect(index.get(null)?.map((l) => l.id)).toEqual(["a"]);
  });
});

describe("locationPath", () => {
  it("returns the ancestors from the top down and survives a cycle", () => {
    const byId = new Map(tree.map((l) => [l.id, l]));
    expect(locationPath(byId, "p1").map((l) => l.id)).toEqual(["mag", "hala", "r01", "p1"]);
    const cyclic = new Map([
      ["a", loc("a", "b", "A")],
      ["b", loc("b", "a", "B")],
    ]);
    expect(locationPath(cyclic, "a")).toHaveLength(2);
    expect(locationPath(byId, null)).toEqual([]);
  });
});

describe("visibleTreeRows", () => {
  it("shows only open branches", () => {
    const rows = visibleTreeRows(tree, new Set(["mag"]));
    expect(rows.map((r) => [r.location.id, r.depth])).toEqual([
      ["mag", 0],
      ["hala", 1],
      ["r10", 1],
      ["zwr", 0],
    ]);
    expect(rows[1]).toMatchObject({ hasChildren: true, expanded: false });
  });

  it("with a search shows the matches with their ancestors open, folding Polish letters", () => {
    const rows = visibleTreeRows(tree, new Set(), "polka 2");
    expect(rows.map((r) => [r.location.id, r.match])).toEqual([
      ["mag", false],
      ["hala", false],
      ["r01", false],
      ["p2", true],
    ]);
  });

  it("with a filter shows the passing locations with their ancestors, also combined with a search", () => {
    const shelf = (l: WarehouseLocation) => l.id.startsWith("p");
    expect(
      visibleTreeRows(tree, new Set(), "", shelf).map((r) => [r.location.id, r.match])
    ).toEqual([
      ["mag", false],
      ["hala", false],
      ["r01", false],
      ["p1", true],
      ["p2", true],
    ]);
    expect(visibleTreeRows(tree, new Set(), "R01-P1", shelf).map((r) => r.location.id)).toEqual([
      "mag",
      "hala",
      "r01",
      "p1",
    ]);
    expect(visibleTreeRows(tree, new Set(), "", () => false)).toEqual([]);
  });
});

describe("initialExpanded", () => {
  it("opens the top level and the ancestors of the selection", () => {
    expect([...initialExpanded(tree, "p1")].sort()).toEqual(["hala", "mag", "r01", "zwr"]);
  });
});

describe("stockSummaries", () => {
  it("sums quantity and distinct SKUs up the tree", () => {
    const summaries = stockSummaries(tree, [
      { locationId: "p1", variantId: "v1", onHandQuantity: 3 },
      { locationId: "p2", variantId: "v1", onHandQuantity: 2 },
      { locationId: "p2", variantId: "v2", onHandQuantity: 1 },
      { locationId: "r10", variantId: "v3", onHandQuantity: 4 },
    ]);
    expect(summaries.get("p2")).toEqual({
      directQuantity: 3,
      directSkus: 2,
      totalQuantity: 3,
      totalSkus: 2,
    });
    expect(summaries.get("r01")).toMatchObject({
      directQuantity: 0,
      totalQuantity: 6,
      totalSkus: 2,
    });
    expect(summaries.get("mag")).toMatchObject({ totalQuantity: 10, totalSkus: 3 });
    expect(summaries.get("zwr")).toMatchObject({ totalQuantity: 0, totalSkus: 0 });
  });
});

describe("forbiddenParents", () => {
  it("is the location and everything under it", () => {
    expect([...forbiddenParents(tree, "hala")].sort()).toEqual(["hala", "p1", "p2", "r01"]);
    expect(forbiddenParents(tree, null).size).toBe(0);
  });
});

describe("foldText", () => {
  it("folds case and Polish letters", () => {
    expect(foldText("Półka ŁĄCZNIKÓW")).toBe("polka lacznikow");
  });
});
