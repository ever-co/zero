import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/plugin-client-sandbox-ses (026 FR-009; NFR-006). Tests live under `test/` and
 * import the source directly. The suite drives the REAL SES sandbox (NOT a mock): it calls the actual
 * `lockdown()` + runs benign + hostile scripts in real hardened `Compartment`s and proves the guest has
 * NO ambient authority (no fetch/process/require/DOM unless endowed, FR-009). Creds-free.
 *
 * CRITICAL: `lockdown()` is process-global + IRREVERSIBLE — it freezes the realm's shared intrinsics
 * for the rest of that worker process. We run in a FORKED pool with `isolate` so the lockdown is
 * contained to this suite's worker and does not harden (and potentially break) sibling test processes.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
    // Contain the irreversible lockdown() to a dedicated forked worker.
    pool: "forks",
    isolate: true,
    maxWorkers: 1,
  },
});
