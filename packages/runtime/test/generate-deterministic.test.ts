/**
 * T010 — `generateDeterministic` templates a 1:1 artifact with NO model call.
 * @ever-zero/runtime · packages/runtime/test/generate-deterministic.test.ts
 *
 * Asserts: a 1:1 fact (model id / instructions / sandbox choice / agent scaffold) templates to a
 * BYTE-STABLE artifact and the scripted AgentProvider's `generate`/`stream` is NEVER invoked; the
 * same facts → byte-identical output; the provenance is on the `det` path.
 *
 * FR-007, NFR-002; data-model §5; acceptance #3.
 */

import { describe, it, expect } from "vitest";
import { generateDeterministic } from "../src/materialize/generate-deterministic.js";
import {
  defaultFacts,
  instructionsDescriptor,
  sandboxDescriptor,
  makeFakeAgent,
  decode,
} from "./fixtures/materialize-fakes.js";

describe("generateDeterministic (T010 — no model call, byte-stable)", () => {
  it("NEVER calls the AgentProvider (no generate, no stream)", async () => {
    let called = 0;
    const agent = makeFakeAgent({ onCall: () => { called += 1; } });
    await generateDeterministic(instructionsDescriptor(), defaultFacts(), {
      target: "runtime:a",
      seed: 7,
      agent,
    });
    expect(called).toBe(0);
  });

  it("templates instructions to byte-stable output for fixed facts (same facts → identical bytes)", async () => {
    const facts = defaultFacts();
    const a = await generateDeterministic(instructionsDescriptor(), facts, { target: "runtime:a", seed: 7 });
    const b = await generateDeterministic(instructionsDescriptor(), facts, { target: "runtime:a", seed: 7 });
    expect(a.bytes).toEqual(b.bytes);
    // The produced artifact embeds the instructions fact content (1:1 map).
    expect(decode(a.bytes)).toContain("triage assistant");
  });

  it("templates the sandbox selection deterministically (the sandbox fact value, no model)", async () => {
    let called = 0;
    const agent = makeFakeAgent({ onCall: () => { called += 1; } });
    const out = await generateDeterministic(sandboxDescriptor(), defaultFacts(), {
      target: "runtime:a",
      seed: 1,
      agent,
    });
    expect(called).toBe(0);
    expect(decode(out.bytes)).toContain("node:vm");
  });

  it("records provenance on the 'det' path (no model ref)", async () => {
    const out = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    expect(out.provenance.path).toBe("det");
    expect(out.provenance.target).toBe("runtime:a");
    expect(out.provenance.status).toBe("Untrusted");
  });
});
