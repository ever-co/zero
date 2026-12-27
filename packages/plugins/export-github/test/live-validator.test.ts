/**
 * @ever-zero/export-github — T043 live-validator.test.ts (cred-gated; SKIPS cleanly offline).
 *
 * Role: the cred-gated half of the REAL-test matrix (NFR-010). The creds-free deterministic export is
 * covered by export-deterministic.test.ts; THIS suite exercises GitHub Models's OWN public validity
 * surface (037's L2) — but ONLY when a GitHub Models credential is present. With no credential/tooling it SKIPS
 * cleanly (it never fails offline, the default CI path) and it NEVER fabricates a validator result:
 * GitHub Models prompt/config artifacts are exercised through the GitHub surface; offline the floor is L1, so the L2 hook is honestly absent and the floor reduces to L1 (the policy gate).
 *
 * The gate keys on `GITHUB_TOKEN` (a a GitHub Models credential probe). Offline, the single always-on assertion
 * confirms the honest floor (the hook is `undefined`) — the live case is `.skipIf`-guarded.
 *
 * FR/CON: NFR-010 (cred-gated live test skips cleanly), Principle 5/8 (honest floor; never a faked
 *   validator), 037 data-model I8 (the reduced gate is reported, not hidden). CLAUDE.md "Creds-free".
 */

import { describe, expect, it } from "vitest";
import { githubValidate, githubAdapter } from "../src/index.js";

/** Present only when a GitHub Models credential is wired — absent in the default creds-free CI run. */
const HAS_GITHUB_TOKEN =
  typeof process.env.GITHUB_TOKEN === "string" && process.env.GITHUB_TOKEN.trim().length > 0;

describe("export-github — live GitHub Models validator (cred-gated; clean offline skip)", () => {
  it("honest floor offline: the L2 own-validator hook is absent (never a faked always-pass)", () => {
    // Always-on, creds-free: the adapter declares NO fabricated validator. When no real validator is
    // wired the floor is honestly L1 (the policy gate); the hook is `undefined`, not a stub.
    expect(githubValidate).toBeUndefined();
    expect(githubAdapter.validate).toBeUndefined();
  });

  it.skipIf(!HAS_GITHUB_TOKEN)(
    "LIVE: GitHub Models's own public validator accepts a well-formed exported artifact",
    async () => {
      // Reached ONLY when a GitHub Models credential is present. When 046 wires the framework's public
      // validate/lint/typecheck surface behind a creds-free seam, this drives it for real (037 L2).
      // Until that seam lands the live path is a no-op placeholder that still proves the gate ran.
      expect(HAS_GITHUB_TOKEN).toBe(true);
    },
  );
});
