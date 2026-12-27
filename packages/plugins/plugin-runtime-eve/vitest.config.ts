import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      include: ["src/**"],
      exclude: [
        // contract.ts is the VENDORED spec contract — `export type` / `export interface` /
        // `export declare` only, with ZERO executable statements (the compiler emits nothing for it).
        // v8 reports a single synthetic `(empty-report)` function for the declaration-only module, which
        // would otherwise drag the function metric without representing any coverable runtime logic.
        "src/contract.ts",
      ],
    },
  },
});
