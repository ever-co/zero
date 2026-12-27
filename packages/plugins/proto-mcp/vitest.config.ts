import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/proto-mcp. Tests live under `test/` and import the source directly; the
 * suite is fully in-process (the MCP surface runs over `Request`/`Response`) and creds-free. The
 * coverage exclude pins the ONE declaration-only module so the metrics reflect real runtime logic.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      include: ["src/**"],
      exclude: [
        // types.ts is the typed MCP surface contract: `export type` / `export interface` ONLY, with
        // ZERO executable statements (the compiler emits nothing for it). v8 reports it as 0%
        // because there is no runtime code to execute.
        "src/types.ts",
      ],
    },
  },
});
