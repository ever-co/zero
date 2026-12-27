import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/export-core. Tests live under `test/` and import the source directly; the
 * suite is creds-free (offline fidelity projection + the family completeness guardrail). The
 * coverage exclude pins the ONE declaration-only module so the metrics reflect real runtime logic.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      include: ["src/**"],
      exclude: [
        // export-report.ts is the LOCAL 042 `ExportReport` placeholder: `export interface` ONLY,
        // with ZERO executable statements (the compiler emits nothing for it). v8 reports it as 0%
        // because there is no runtime code to execute.
        "src/export-report.ts",
      ],
    },
  },
});
