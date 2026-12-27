/**
 * T011 — `generateAi` produces a typed module through the consumed AgentProvider, Untrusted + seeded.
 * @ever-zero/runtime · packages/runtime/test/generate-ai.test.ts
 *
 * Asserts: a `tools/x.yaml` (or 0-chat-learned) tool fact with no body is generated to a typed module
 * THROUGH the existing AgentProvider (the scripted offline agent), the output is reproducible by
 * `(target, dataVersion, seed)`, and the result rides out branded `Untrusted`. The engine depends
 * ONLY on the AgentProvider interface — NO model SDK.
 *
 * FR-007, FR-004, NFR-002, NFR-007; data-model §5; acceptance #4.
 */

import { describe, it, expect } from "vitest";
import { unwrap } from "@ever-zero/core";
import { generateAi } from "../src/materialize/generate-ai.js";
import {
  defaultFacts,
  aiToolDescriptor,
  makeFakeAgent,
  decode,
} from "./fixtures/materialize-fakes.js";

describe("generateAi (T011 — AgentProvider, Untrusted, seed-reproducible)", () => {
  it("calls the AgentProvider.generate exactly once (the SAME web-render engine)", async () => {
    const calls: Array<"generate" | "stream"> = [];
    const agent = makeFakeAgent({ onCall: (which) => calls.push(which) });
    await generateAi(agent, aiToolDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7, dataVersion: "dv0" });
    expect(calls).toEqual(["generate"]);
  });

  it("binds the seed into GenOpts so the call is reproducible (Principle 3)", async () => {
    let seenSeed: number | undefined;
    const agent = makeFakeAgent({ onCall: (_w, o) => { seenSeed = o?.seed; } });
    await generateAi(agent, aiToolDescriptor(), defaultFacts(), { target: "runtime:a", seed: 42, dataVersion: "dv0" });
    expect(seenSeed).toBe(42);
  });

  it("is reproducible by (target, dataVersion, seed): same inputs → byte-identical module", async () => {
    const agent = makeFakeAgent();
    const facts = defaultFacts();
    const a = await generateAi(agent, aiToolDescriptor(), facts, { target: "runtime:a", seed: 7, dataVersion: "dv0" });
    const b = await generateAi(agent, aiToolDescriptor(), facts, { target: "runtime:a", seed: 7, dataVersion: "dv0" });
    expect(unwrap(a).bytes).toEqual(unwrap(b).bytes);
  });

  it("a DIFFERENT seed yields different bytes (the seed is a real generation dimension)", async () => {
    const agent = makeFakeAgent();
    const facts = defaultFacts();
    const a = await generateAi(agent, aiToolDescriptor(), facts, { target: "runtime:a", seed: 1, dataVersion: "dv0" });
    const b = await generateAi(agent, aiToolDescriptor(), facts, { target: "runtime:a", seed: 2, dataVersion: "dv0" });
    expect(unwrap(a).bytes).not.toEqual(unwrap(b).bytes);
  });

  it("rides out branded Untrusted with provenance on the 'ai' path", async () => {
    const agent = makeFakeAgent();
    const out = await generateAi(agent, aiToolDescriptor(), defaultFacts(), {
      target: "runtime:a",
      seed: 7,
      dataVersion: "dv0",
    });
    const inner = unwrap(out);
    expect(inner.provenance.path).toBe("ai");
    expect(inner.provenance.status).toBe("Untrusted");
    expect(inner.provenance.seed).toBe(7);
    expect(inner.provenance.dataVersion).toBe("dv0");
    // The produced module bytes come from the agent plan (a typed module), not free-form prose.
    expect(decode(inner.bytes)).toContain("export default");
  });
});
