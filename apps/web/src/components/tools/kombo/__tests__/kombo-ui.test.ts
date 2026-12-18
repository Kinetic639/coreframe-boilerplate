import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/tools/kombo", () => ({}));

import { daysSince, plDate, plMoney } from "../format";
import { parseRulesDraft } from "../rules-view";
import { linesFromText, shortWarehouse } from "../check-view";
import { getToolComponent } from "@/lib/tools/registry";

const draft = {
  reject_min_days: "270",
  reject_min_value: "300,00",
  value_basis: "lot" as const,
  warn_days: "180",
  stale_after_days: "3",
  skip_unavailable: true,
  count_days_to_today: true,
};

describe("Kombo rules form", () => {
  it("parses Polish decimals and integers", () => {
    expect(parseRulesDraft(draft)).toEqual({
      reject_min_days: 270,
      reject_min_value: 300,
      value_basis: "lot",
      warn_days: 180,
      stale_after_days: 3,
      skip_unavailable: true,
      count_days_to_today: true,
    });
    expect(parseRulesDraft({ ...draft, reject_min_value: "1 250,5" })?.reject_min_value).toBe(
      1250.5
    );
  });

  it("rejects values out of range or not numbers", () => {
    expect(parseRulesDraft({ ...draft, reject_min_days: "0" })).toBeNull();
    expect(parseRulesDraft({ ...draft, reject_min_days: "12.5" })).toBeNull();
    expect(parseRulesDraft({ ...draft, reject_min_value: "abc" })).toBeNull();
    expect(parseRulesDraft({ ...draft, stale_after_days: "61" })).toBeNull();
    expect(parseRulesDraft({ ...draft, warn_days: "" })).toBeNull();
  });
});

describe("Kombo formatting", () => {
  it("formats dates and money the Polish way", () => {
    expect(plDate("2026-12-18")).toBe("18.12.2026");
    expect(plDate(null)).toBe("—");
    expect(plMoney(12345.5).replace(/\s/g, " ")).toBe("12 345,50 zł");
  });

  it("counts days since a date", () => {
    const d = new Date();
    d.setDate(d.getDate() - 4);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(daysSince(iso)).toBe(4);
    expect(daysSince(null)).toBeNull();
  });
});

describe("Tools registry", () => {
  it("registers Kombo under its catalog slug", () => {
    expect(getToolComponent("kombo")).not.toBeNull();
  });
});

describe("Kombo order check", () => {
  it("turns pasted text into order lines without quantities", () => {
    expect(linesFromText("XN2270388BJ\nxn2 270 388 bj\nXS3810295A")).toEqual([
      { partNumber: "XN2270388BJ", qty: null, importerQty: null, name: null },
      { partNumber: "XS3810295A", qty: null, importerQty: null, name: null },
    ]);
  });

  it("shortens warehouse names", () => {
    expect(shortWarehouse("Magazyn 115 (blacharnia części) 31 VWO_9030")).toBe(
      "115 · blacharnia części"
    );
    expect(shortWarehouse("Inny magazyn")).toBe("Inny magazyn");
  });
});
