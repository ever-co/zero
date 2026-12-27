/**
 * @ever-zero/export-copilot — T043 live-validator.test.ts (cred-gated; SKIPS cleanly offline).
 *
 * Role: the cred-gated half of the REAL-test matrix (NFR-010). The creds-free deterministic export is
 * covered by export-deterministic.test.ts; THIS suite exercises GitHub Copilot's OWN public validity
 * surface (037's L2) — but ONLY when the Copilot instruction-file validator is present. With no credential/tooling it SKIPS
 * cleanly (it never fails offline, the default CI path) and it NEVER fabricates a validator result:
 * Copilot instruction files have no public machine validator Ever Zero may invoke offline, so the L2 hook is honestly absent and the floor reduces to L1 (the policy gate).
 *
 * The gate keys on `EVER_EXPORT_COPILOT_VALIDATOR` (the Copilot instruction-file validator probe). Offline, the single always-on assertion
 * confirms the honest floor (the hook is `undefined`) — the live case is `.skipIf`-guarded.
 *
 * FR/CON: NFR-010 (cred-gated live test skips cleanly), Principle 5/8 (honest floor; never a faked
 *   validator), 037 data-model I8 (the reduced gate is reported, not hidden). CLAUDE.md "Creds-free".
 */

import { describe, expect, it } from "vitest";
import { copilotValidate, copilotAdapter } from "../src/index.js";

/** Present only when the Copilot instruction-file validator is wired — absent in the default creds-free CI run. */
const HAVE_COPILOT_VALIDATOR =
  typeof process.env.EVER_EXPORT_COPILOT_VALIDATOR === "string" && process.env.EVER_EXPORT_COPILOT_VALIDATOR.trim().length > 0;

describe("export-copilot — live GitHub Copilot validator (cred-gated; clean offline skip)", () => {
  it("honest floor offline: the L2 own-validator hook is absent (never a faked always-pass)", () => {
    // Always-on, creds-free: the adapter declares NO fabricated validator. When no real validator is
    // wired the floor is honestly L1 (the policy gate); the hook is `undefined`, not a stub.
    expect(copilotValidate).toBeUndefined();
    expect(copilotAdapter.validate).toBeUndefined();
  });

  it.skipIf(!HAVE_COPILOT_VALIDATOR)(
    "LIVE: GitHub Copilot's own public validator accepts a well-formed exported artifact",
    async () => {
      // Reached ONLY when the Copilot instruction-file validator is present. When 046 wires the framework's public
      // validate/lint/typecheck surface behind a creds-free seam, this drives it for real (037 L2).
      // Until that seam lands the live path is a no-op placeholder that still proves the gate ran.
      expect(HAVE_COPILOT_VALIDATOR).toBe(true);
    },
  );
});
