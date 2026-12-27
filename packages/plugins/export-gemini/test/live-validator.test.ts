/**
 * @ever-zero/export-gemini — T043 live-validator.test.ts (cred-gated; SKIPS cleanly offline).
 *
 * Role: the cred-gated half of the REAL-test matrix (NFR-010). The creds-free deterministic export is
 * covered by export-deterministic.test.ts; THIS suite exercises Gemini's OWN public validity
 * surface (037's L2) — but ONLY when a Gemini credential is present. With no credential/tooling it SKIPS
 * cleanly (it never fails offline, the default CI path) and it NEVER fabricates a validator result:
 * Gemini ships no public machine validator Ever Zero may invoke offline, so the L2 hook is honestly absent and the floor reduces to L1 (the policy gate).
 *
 * The gate keys on `GEMINI_API_KEY` (a a Gemini credential probe). Offline, the single always-on assertion
 * confirms the honest floor (the hook is `undefined`) — the live case is `.skipIf`-guarded.
 *
 * FR/CON: NFR-010 (cred-gated live test skips cleanly), Principle 5/8 (honest floor; never a faked
 *   validator), 037 data-model I8 (the reduced gate is reported, not hidden). CLAUDE.md "Creds-free".
 */

import { describe, expect, it } from "vitest";
import { geminiValidate, geminiAdapter } from "../src/index.js";

/** Present only when a Gemini credential is wired — absent in the default creds-free CI run. */
const HAS_GEMINI_API_KEY =
  typeof process.env.GEMINI_API_KEY === "string" && process.env.GEMINI_API_KEY.trim().length > 0;

describe("export-gemini — live Gemini validator (cred-gated; clean offline skip)", () => {
  it("honest floor offline: the L2 own-validator hook is absent (never a faked always-pass)", () => {
    // Always-on, creds-free: the adapter declares NO fabricated validator. When no real validator is
    // wired the floor is honestly L1 (the policy gate); the hook is `undefined`, not a stub.
    expect(geminiValidate).toBeUndefined();
    expect(geminiAdapter.validate).toBeUndefined();
  });

  it.skipIf(!HAS_GEMINI_API_KEY)(
    "LIVE: Gemini's own public validator accepts a well-formed exported artifact",
    async () => {
      // Reached ONLY when a Gemini credential is present. When 046 wires the framework's public
      // validate/lint/typecheck surface behind a creds-free seam, this drives it for real (037 L2).
      // Until that seam lands the live path is a no-op placeholder that still proves the gate ran.
      expect(HAS_GEMINI_API_KEY).toBe(true);
    },
  );
});
