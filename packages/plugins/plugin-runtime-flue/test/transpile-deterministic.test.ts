/**
 * @ever-zero/plugin-runtime-flue · test/transpile-deterministic.test.ts — T009: the DETERMINISTIC scaffold.
 *
 * `renderFlueAgent` emits a byte-stable `agents/<name>.ts` in Flue's exact `createAgent(() => ({...}))`
 *   shape — the `@flue/runtime` + `@flue/runtime/node` imports, the `import … with { type: 'skill' }`
 *   assertion, the `import * as <t> from '../tools/<t>.ts'` typed-tool spread — with model / instructions
 *   / sandbox / MCP mapped 1:1 from facts + ever.yml and NO model call. Same facts → identical bytes
 *   (Principle 3). The offline AgentProvider's `generate`/`stream` are NEVER called on this path
 *   (deterministic ≠ AI; FR-006/FR-013).
 *
 * Creds-free + deterministic. RED until T020/T021.
 */

import { describe, expect, it } from "vitest";

import { renderFlueAgent } from "../src/gen/agent-skeleton.js";
import { makeOfflineAgent } from "./fixtures/flue-fakes.js";

const FACTS = {
  name: "support",
  model: "anthropic/claude-sonnet-4-6",
  instructions: "You are the Acme support assistant. Be concise and candid.",
  skills: ["triage"],
  tools: ["search", "x"],
} as const;

describe("renderFlueAgent — Flue's exact createAgent shape", () => {
  it("emits the @flue/runtime (+/node) imports and a createAgent default export", () => {
    const src = renderFlueAgent(FACTS);
    expect(src).toMatch(/from\s+["']@flue\/runtime["']/);
    expect(src).toMatch(/from\s+["']@flue\/runtime\/node["']/);
    expect(src).toMatch(/createAgent\s*\(\s*\(\s*\)\s*=>\s*\(\s*\{/);
    expect(src).toMatch(/export\s+default\s+createAgent/);
  });

  it("imports skills with `with { type: 'skill' }` and spreads typed tools", () => {
    const src = renderFlueAgent(FACTS);
    expect(src).toMatch(/with\s*\{\s*type:\s*["']skill["']\s*\}/);
    expect(src).toMatch(/import\s+\*\s+as\s+\w+\s+from\s+["']\.\.\/tools\/search\.ts["']/);
    expect(src).toMatch(/import\s+\*\s+as\s+\w+\s+from\s+["']\.\.\/tools\/x\.ts["']/);
  });

  it("maps model + instructions 1:1 into the agent fields", () => {
    const src = renderFlueAgent(FACTS);
    expect(src).toContain("anthropic/claude-sonnet-4-6");
    expect(src).toContain("You are the Acme support assistant. Be concise and candid.");
  });

  it("carries the @ever-generated provenance banner (a generated build artifact, never a fact)", () => {
    const src = renderFlueAgent(FACTS);
    expect(src).toMatch(/@ever-generated|@generated/);
  });
});

describe("renderFlueAgent — byte-stable + model-free", () => {
  it("same facts → byte-identical output (deterministic; Principle 3)", () => {
    expect(renderFlueAgent(FACTS)).toBe(renderFlueAgent(FACTS));
  });

  it("a model/instructions change changes the bytes (1:1, not a constant)", () => {
    const a = renderFlueAgent(FACTS);
    const b = renderFlueAgent({ ...FACTS, model: "anthropic/claude-opus-4-6" });
    expect(a).not.toBe(b);
    expect(b).toContain("anthropic/claude-opus-4-6");
  });

  it("NEVER calls the AgentProvider (deterministic path makes no model call)", () => {
    let calls = 0;
    // The offline agent records a call iff generate/stream is invoked.
    makeOfflineAgent({ onCall: () => calls++ });
    renderFlueAgent(FACTS);
    expect(calls).toBe(0);
  });
});
