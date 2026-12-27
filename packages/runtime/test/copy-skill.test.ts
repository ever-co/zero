/**
 * T012 — `copySkill` copies a SKILL.md byte-for-byte, never generated, never AI-touched.
 * @ever-zero/runtime · packages/runtime/test/copy-skill.test.ts
 *
 * Asserts: an Agent-Skills `SKILL.md` is copied VERBATIM into the target's skill slot — never
 * generated, never AI-touched, never schema-transformed; the AgentProvider is NEVER called for a
 * skill slot. The output bytes equal the source fact bytes exactly.
 *
 * FR-008; data-model §5 (copy = the bytes themselves); acceptance #5.
 */

import { describe, it, expect } from "vitest";
import { copySkill } from "../src/materialize/copy-skill.js";
import {
  defaultFacts,
  skillDescriptor,
  makeFakeAgent,
} from "./fixtures/materialize-fakes.js";

describe("copySkill (T012 — byte-for-byte, agent never called)", () => {
  it("NEVER calls the AgentProvider for a skill slot", async () => {
    let called = 0;
    const agent = makeFakeAgent({ onCall: () => { called += 1; } });
    await copySkill(skillDescriptor(), defaultFacts(), { target: "runtime:a", agent });
    expect(called).toBe(0);
  });

  it("copies the SKILL.md source fact bytes EXACTLY (byte-for-byte)", async () => {
    const facts = defaultFacts();
    const out = await copySkill(skillDescriptor(), facts, { target: "runtime:a" });
    const sourceEntry = facts.entries.get("skill:triage");
    expect(sourceEntry).toBeDefined();
    expect(out.bytes).toEqual(sourceEntry!.bytes);
  });

  it("is idempotent + stable (same source → identical bytes every time)", async () => {
    const facts = defaultFacts();
    const a = await copySkill(skillDescriptor(), facts, { target: "runtime:a" });
    const b = await copySkill(skillDescriptor(), facts, { target: "runtime:a" });
    expect(a.bytes).toEqual(b.bytes);
  });

  it("records provenance on the 'det' path with a copy generator (never a model ref)", async () => {
    const out = await copySkill(skillDescriptor(), defaultFacts(), { target: "runtime:a" });
    expect(out.provenance.path).toBe("det");
    expect(out.provenance.generator).toContain("copy");
    expect(out.provenance.status).toBe("Untrusted");
  });

  it("writes the artifact at the descriptor target path (the skill slot)", async () => {
    const out = await copySkill(skillDescriptor(), defaultFacts(), { target: "runtime:a" });
    expect(out.path).toBe("skills/triage/SKILL.md");
  });
});
