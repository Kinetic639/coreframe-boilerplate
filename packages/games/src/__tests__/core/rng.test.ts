import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRng, hashSeed, pick, randomInt, shuffle } from "../../core/rng";

describe("rng", () => {
  it("is deterministic for the same seed", () => {
    const a = createRng("game-1");
    const b = createRng("game-1");
    const c = createRng("game-2");
    const seqA = Array.from({ length: 20 }, () => a());
    expect(Array.from({ length: 20 }, () => b())).toEqual(seqA);
    expect(Array.from({ length: 20 }, () => c())).not.toEqual(seqA);
  });

  it("hashes strings to unsigned 32-bit numbers", () => {
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(hashSeed("abc")).not.toBe(hashSeed("abd"));
    fc.assert(
      fc.property(fc.string(), (s) => {
        const h = hashSeed(s);
        return Number.isInteger(h) && h >= 0 && h < 2 ** 32;
      })
    );
  });

  it("returns values in [0, 1) and integers in range", () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 1, max: 1000 }), (seed, max) => {
        const rng = createRng(seed);
        for (let i = 0; i < 50; i++) {
          const x = rng();
          if (x < 0 || x >= 1) return false;
          const n = randomInt(rng, max);
          if (!Number.isInteger(n) || n < 0 || n >= max) return false;
        }
        return true;
      })
    );
  });

  it("shuffle keeps the same items and does not change the input", () => {
    fc.assert(
      fc.property(fc.integer(), fc.array(fc.integer()), (seed, items) => {
        const copy = [...items];
        const result = shuffle(createRng(seed), items);
        expect(items).toEqual(copy);
        expect([...result].sort((x, y) => x - y)).toEqual([...items].sort((x, y) => x - y));
      })
    );
  });

  it("pick returns an item of the list", () => {
    const rng = createRng(7);
    const items = ["a", "b", "c"];
    for (let i = 0; i < 30; i++) expect(items).toContain(pick(rng, items));
  });
});
