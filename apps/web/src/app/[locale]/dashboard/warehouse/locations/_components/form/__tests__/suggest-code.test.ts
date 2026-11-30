import { describe, expect, it } from "vitest";
import { suggestLocationCode } from "../suggest-code";

describe("suggestLocationCode", () => {
  it("continues the kind's prefix under the parent", () => {
    expect(
      suggestLocationCode({
        parentCode: "R01",
        prefix: "P",
        siblingCodes: ["R01-P1", "R01-P3", null],
      })
    ).toEqual({ code: "R01-P4", from: "siblings", after: "R01-P3" });
  });

  it("starts a prefix series when there is none", () => {
    expect(suggestLocationCode({ parentCode: "R01", prefix: "p", siblingCodes: [] })).toEqual({
      code: "R01-P1",
      from: "prefix",
    });
    expect(suggestLocationCode({ parentCode: null, prefix: "R", siblingCodes: [] })?.code).toBe(
      "R1"
    );
  });

  it("follows the siblings' letters", () => {
    expect(
      suggestLocationCode({
        parentCode: "R01",
        prefix: "P",
        siblingCodes: ["R01-A", "R01-B", "R01-C"],
      })
    ).toEqual({ code: "R01-D", from: "siblings", after: "R01-C" });
  });

  it("keeps the siblings' number width", () => {
    expect(
      suggestLocationCode({ parentCode: "MAG", prefix: null, siblingCodes: ["R01", "R02", "R09"] })
        ?.code
    ).toBe("R10");
    expect(
      suggestLocationCode({ parentCode: null, prefix: null, siblingCodes: ["R008", "R009"] })?.code
    ).toBe("R010");
  });

  it("suggests nothing without a prefix or a pattern", () => {
    expect(
      suggestLocationCode({ parentCode: "X", prefix: null, siblingCodes: ["ZWR"] })
    ).toBeNull();
  });

  it("never suggests a code over 20 characters", () => {
    expect(
      suggestLocationCode({ parentCode: "ABCDEFGHIJKLMNOPQR", prefix: "PP", siblingCodes: [] })
    ).toBeNull();
  });
});
