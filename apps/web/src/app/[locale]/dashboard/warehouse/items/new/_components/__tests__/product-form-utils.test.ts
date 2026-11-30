import { describe, expect, it } from "vitest";
import { parseMoney, priceSummary, productTypeFor } from "../product-form-utils";

describe("productTypeFor", () => {
  it("stores a tracked stocked product as serialized or lot tracked", () => {
    expect(productTypeFor("stocked", "none")).toBe("stocked");
    expect(productTypeFor("stocked", "serial")).toBe("serialized");
    expect(productTypeFor("stocked", "batch")).toBe("lot_tracked");
  });

  it("keeps consumables and services as they are", () => {
    expect(productTypeFor("consumable", "serial")).toBe("consumable");
    expect(productTypeFor("service", "batch")).toBe("service");
  });
});

describe("parseMoney", () => {
  it("reads Polish and English amounts", () => {
    expect(parseMoney("1 234,50")).toBe(1234.5);
    expect(parseMoney("12.5")).toBe(12.5);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
  });
});

describe("priceSummary", () => {
  it("gives the gross price, margin, markup and profit", () => {
    expect(priceSummary(412, 589, 23)).toEqual({
      gross: 724.47,
      profit: 177,
      margin: 30.1,
      markup: 43,
    });
  });

  it("gives only the gross price without a purchase price", () => {
    expect(priceSummary(null, 100, 8)).toEqual({
      gross: 108,
      profit: null,
      margin: null,
      markup: null,
    });
  });
});
