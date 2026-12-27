import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/plugin-sandbox-agentos (054-server-sandbox-providers). Tests live under
 * `test/` and import the source directly.
 *
 * The whole suite is CREDS-FREE and SDK-FREE: it drives the REAL ServerSandbox seam logic via an
 * injected fake `AgentosVm` (the sandbox-vercel `options.api` precedent) — the egress deny-by-default
 * mapping, the hardTimeoutMs/SandboxLimits → kernel-limits mapping, GatePass-only acceptance, the
 * session teardown-in-finally, the breach → `terminated` classification, and the typed
 * SandboxNotProvisionedError when the `@rivet-dev/agentos-core` SDK / managed host is absent are all
 * exercised for real (no kernel process, no token, no network).
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
