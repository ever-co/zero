import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/compliance-sec (047-compliance-sec; T005).
 *
 * Creds-free by default: the offline unit + integration suites live colocated under `src/`
 * (mirroring @ever-zero/deploy-vercel) and drive the in-memory 17a-4-conforming sink + a declared
 * disclosure set — no live model, network, or secret (NFR-008). The `test/live/**` tree holds
 * the OPT-IN, credential-gated suites for an external WORM/archive transport; it is EXCLUDED
 * from the default run and enabled only when `EVER_COMPLIANCE_SEC_LIVE` is set, so a bare
 * `pnpm -F @ever-zero/compliance-sec test` is deterministic and offline (FR-010, Principle 9).
 */
const live = process.env.EVER_COMPLIANCE_SEC_LIVE === "1";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    exclude: live ? [] : ["test/live/**"],
    environment: "node",
  },
});
