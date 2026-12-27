import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/plugin-sandbox-vercel (026 FR-005). Tests live under `test/` and import the
 * source directly.
 *
 * - The CREDS-FREE suite (always runs) drives the REAL ServerSandbox seam logic via an injected fake
 *   `VercelSandboxApi` — the egress-firewall mapping, GatePass-only acceptance, microVM teardown, the
 *   timeout/firewall termination classification, and the typed-pending behavior when creds are absent
 *   are all exercised for real (no real microVM needed, no creds).
 * - The LIVE leg (test/live/*.live.test.ts) hits the REAL Vercel API and is gated on
 *   `it.skipIf(!hasCred("VERCEL_TOKEN"))`; with no token it SKIPS and the package stays green. The full
 *   Firecracker microVM leg additionally needs VERCEL_TEAM_ID + VERCEL_PROJECT_ID.
 *
 * `testTimeout` is generous so a real Vercel API round-trip (live leg) never flakes; the creds-free
 * suite is fast.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 120000,
    hookTimeout: 120000,
  },
});
