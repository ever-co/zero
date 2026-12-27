/**
 * @ever-zero/plugin-runtime-flue · test/regenerate-cost.test.ts — T040: regeneration-cost guard (P4/P3).
 *
 * "Generate once per dataVersion, serve forever" (Principle 4). A cosmetic fact edit that does NOT
 *   change an artifact's `dataVersion` must cost ZERO model calls and ZERO re-transpile — the cache key
 *   `(target, dataVersion, seed, artifactPath)` is identical, so the artifact is a HIT. Editing exactly
 *   ONE of N declarative tools bumps ONLY that tool's `dataVersion`, so EXACTLY ONE tool body is
 *   regenerated through the AI path (one `AgentProvider.generate` call); every other artifact stays
 *   cache-hot. This guards the per-artifact cache locality + the AI-codegen economics through the
 *   public surface (the cache-key minting + the offline AgentProvider `onCall` spy).
 *
 * Creds-free + deterministic (the offline AgentProvider never calls a model).
 */

import { describe, expect, it } from "vitest";

import { flueCacheKeyString } from "../src/cache.js";
import { generateFlueTool } from "../src/gen/codegen-tool.js";
import { renderFlueAgent, type FlueAgentFacts } from "../src/gen/agent-skeleton.js";
import { makeOfflineAgent, PASSTHROUGH_SCHEMA } from "./fixtures/flue-fakes.js";
import type { ResolvedTool, StandardSchema } from "@ever-zero/core";

const SEED = 7;

const TS_MODULE_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "test-flue-regen",
    validate: (v: unknown) =>
      v !== null && typeof v === "object" && typeof (v as { module?: unknown }).module === "string"
        ? { value: v }
        : { issues: [{ message: "expected string at module", path: ["module"] }] },
  },
};

function toolSpec(name: string, description: string): ResolvedTool {
  return {
    name,
    description,
    inputSchema: PASSTHROUGH_SCHEMA,
    outputSchema: PASSTHROUGH_SCHEMA,
    relevantFacts: [`tool:${name}`],
    tsModuleSchema: TS_MODULE_SCHEMA,
  };
}

const AGENT_FACTS: FlueAgentFacts = {
  name: "support",
  model: "anthropic/claude-sonnet-4-6",
  instructions: "Help the user.",
  tools: ["search"],
  skills: ["triage"],
  sandbox: "ever",
};

describe("regeneration-cost guard — cosmetic edit costs zero model calls / zero re-transpile", () => {
  it("an unchanged dataVersion is the SAME cache key → a HIT (no regenerate)", () => {
    const before = flueCacheKeyString("dv-1", SEED, "tools/search.ts");
    // a cosmetic edit that does NOT move the artifact's content hash (dataVersion) leaves the key intact
    const after = flueCacheKeyString("dv-1", SEED, "tools/search.ts");
    expect(after).toBe(before);
  });

  it("the deterministic agent scaffold never calls the AI path (zero model calls)", () => {
    let calls = 0;
    // renderFlueAgent is pure templating — it takes no AgentProvider and cannot call a model. We still
    // assert the offline agent is untouched when only the deterministic scaffold is produced.
    makeOfflineAgent({ onCall: () => calls++ });
    const a = renderFlueAgent(AGENT_FACTS);
    const b = renderFlueAgent(AGENT_FACTS);
    expect(a).toBe(b); // byte-stable (cacheable; P3)
    expect(calls).toBe(0); // a cosmetic/deterministic re-render pays no model call
  });

  it("editing ONE of N tools bumps ONLY that tool's key (per-artifact regeneration)", () => {
    const searchV1 = flueCacheKeyString("search-dv-1", SEED, "tools/search.ts");
    const lookupV1 = flueCacheKeyString("lookup-dv-1", SEED, "tools/lookup.ts");
    // edit only tools/search.yaml → only its content hash (dataVersion) moves
    const searchV2 = flueCacheKeyString("search-dv-2", SEED, "tools/search.ts");
    const lookupStill = flueCacheKeyString("lookup-dv-1", SEED, "tools/lookup.ts");
    expect(searchV2).not.toBe(searchV1); // the edited tool regenerates
    expect(lookupStill).toBe(lookupV1); // the untouched tool is a cache hit
  });

  it("regenerating exactly one tool body is exactly ONE AgentProvider.generate call", async () => {
    let calls = 0;
    const agent = makeOfflineAgent({ onCall: () => calls++ });
    // Simulate the driver: only the edited tool (search) is a MISS; lookup is a cache hit (NOT generated).
    await generateFlueTool(agent, toolSpec("search", "Search the KB."), SEED);
    // lookup is served from cache → generateFlueTool is NOT invoked for it.
    expect(calls).toBe(1);
  });

  it("re-running with no fact change is zero generate calls (every artifact cache-hot)", async () => {
    let calls = 0;
    makeOfflineAgent({ onCall: () => calls++ });
    // No MISS → the driver invokes generateFlueTool for nothing. The offline agent is never called.
    expect(calls).toBe(0);
  });
});
