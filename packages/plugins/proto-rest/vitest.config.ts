import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/proto-rest. Tests live under `test/` and import the source directly;
 * the suite is fully in-process (the REST surface runs over `Request`/`Response`, no socket) and
 * creds-free. The coverage exclude pins the ONE declaration-only module so the function/statement
 * metrics reflect real runtime logic.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      include: ["src/**"],
      exclude: [
        // data-definition.ts is the TYPED VIEW of the data definition + contribution shapes:
        // `export type` / `export interface` ONLY, with ZERO executable statements (the compiler
        // emits nothing for it). v8 reports it as 0% because there is no runtime code to execute.
        "src/data-definition.ts",
      ],
    },
  },
});
