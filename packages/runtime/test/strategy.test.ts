/**
 * T009 — `decideStrategy(descriptor, facts)` resolves the per-artifact generation MODE.
 * @ever-zero/runtime · packages/runtime/test/strategy.test.ts
 *
 * Asserts the GENERATE SPLIT (one engine's mode selection, NOT a second engine):
 *  - `copy` for a skill (verbatim; may NEVER upgrade);
 *  - `deterministic` where a 1:1 fact→artifact map exists (export / agent scaffold / channel /
 *    instructions / sandbox / a tool that carries a concrete impl);
 *  - `ai` where no 1:1 map exists (a YAML / 0-chat-learned tool with no body);
 *  - the `ai` hint MAY downgrade to deterministic; the `copy` hint may NEVER upgrade.
 *
 * FR-007, FR-008, FR-026; data-model §4/§5; acceptance #3/#4/#5, invariant 4.
 */

import { describe, it, expect } from "vitest";
import { decideStrategy } from "../src/materialize/strategy.js";
import {
  defaultFacts,
  makeBundle,
  makeFactEntry,
  skillDescriptor,
  instructionsDescriptor,
  sandboxDescriptor,
  exportDescriptor,
  aiToolDescriptor,
  concreteToolDescriptor,
  makeDescriptor,
} from "./fixtures/materialize-fakes.js";

describe("decideStrategy (T009 — the GENERATE split)", () => {
  it("returns 'copy' for a skill-copy artifact (verbatim, never AI)", () => {
    expect(decideStrategy(skillDescriptor(), defaultFacts())).toBe("copy");
  });

  it("returns 'deterministic' for instructions (a 1:1 fact→artifact map)", () => {
    expect(decideStrategy(instructionsDescriptor(), defaultFacts())).toBe("deterministic");
  });

  it("returns 'deterministic' for a sandbox-selection module (1:1 map)", () => {
    expect(decideStrategy(sandboxDescriptor(), defaultFacts())).toBe("deterministic");
  });

  it("returns 'deterministic' for an export-adapter artifact (1:1 map; export emits no ai)", () => {
    expect(decideStrategy(exportDescriptor(), defaultFacts())).toBe("deterministic");
  });

  it("returns 'ai' for a declarative tool YAML with NO concrete impl body", () => {
    expect(decideStrategy(aiToolDescriptor(), defaultFacts())).toBe("ai");
  });

  it("DOWNGRADES an 'ai' hint to 'deterministic' when the tool fact carries a concrete impl (1:1 map)", () => {
    const facts = makeBundle([
      makeFactEntry(
        "tool",
        "tools/echo",
        "name: echo\nimpl: |\n  export default (input) => input\n",
      ),
    ]);
    // The descriptor HINTS 'ai', but a concrete impl is present → the engine downgrades to det.
    const desc = concreteToolDescriptor({ generatorHint: "ai" });
    expect(decideStrategy(desc, facts)).toBe("deterministic");
  });

  it("NEVER upgrades a 'copy' hint to 'ai' (hard zero-translation)", () => {
    // Even if a skill artifact were (wrongly) hinted ai, copy-kind stays copy.
    const desc = skillDescriptor({ generatorHint: "ai" });
    expect(decideStrategy(desc, defaultFacts())).toBe("copy");
  });

  it("honors an explicit 'deterministic' hint for an agent-entry scaffold", () => {
    const desc = makeDescriptor("agent-entry", "agent.ts", [
      { source: "config", key: "agent.model" },
      { source: "instructions", key: "identity" },
    ]);
    expect(decideStrategy(desc, defaultFacts())).toBe("deterministic");
  });
});
