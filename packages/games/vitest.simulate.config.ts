import { defineConfig } from "vitest/config";

/** Balance simulations (not part of `test`): `SIM="..." pnpm --filter @repo/games simulate` */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.sim.ts"],
    testTimeout: 30 * 60_000,
  },
});
