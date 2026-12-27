/**
 * @ever-zero/export-copilot — T026 validator-floor.test.ts (TDD: written to FAIL first).
 *
 * Role: the adapter declares its eval-gate FLOOR HONESTLY (the honesty contract, Principle 5/8). Copilot
 * ships no PUBLIC machine validator Ever Zero may invoke (CL-3 / research NEEDS-CLARIFICATION), so the L2
 * own-validator hook is ABSENT (`copilotValidate === undefined`) — and the adapter NEVER claims a
 * validator it lacks. With L2 absent the floor reduces to L1 (the policy gate + any code typecheck);
 * 037's data-model I8 still applies. The adapter MUST NOT fabricate a validator (no always-ok stub
 * masquerading as a real framework validator).
 *
 * FR/CON: Principle 8 (delegate validity to the framework's own surface; never reimplement), FR-009
 *   (honest about what is/ isn't validated), 037 data-model I8 (reduced gate reported, not hidden).
 */

import { describe, expect, it } from "vitest";
import { copilotAdapter, copilotValidate } from "../src/index.js";

describe("export-copilot — honest eval-gate floor (L1/schema-only; no faked L2 validator)", () => {
  it("declares NO L2 own-validator (Copilot ships no public machine validator)", () => {
    // The exported hook is honestly absent — never a fabricated always-ok stub.
    expect(copilotValidate).toBeUndefined();
  });

  it("the adapter carries no validate member (the L2 hook is honestly absent)", () => {
    expect(copilotAdapter.validate).toBeUndefined();
  });

  it("still declares a manifest + fidelity (L1 + policy gate remain the floor)", () => {
    expect(typeof copilotAdapter.declareManifest).toBe("function");
    expect(typeof copilotAdapter.fidelityFor).toBe("function");
  });
});
