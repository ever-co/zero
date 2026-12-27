/**
 * @ever-zero/plugin-runtime-flue · test/codegen-tool.test.ts — T012: constrained AI codegen for tool BODIES.
 *
 * A declarative `tools/search.yaml` (a JSON-Schema spec with NO body) is transpiled into a typed
 *   `tools/search.ts` through the SAME consumed `AgentProvider` (037's AI path) — grounded in the spec
 *   (no free invention; Principle 5), constrained to Flue's typed-tool shape via
 *   `providerOptions.{target:'runtime:flue', outputSchema}`, seed-pinned, and born `Untrusted`
 *   (FR-008/Principle 3/6). The offline AgentProvider drives it creds-free; `copy` never upgrades to
 *   `ai` (asserted in copy.test). Exactly ONE generate call per tool.
 *
 * Creds-free + deterministic. RED until T023.
 */

import { describe, expect, it } from "vitest";

import { generateFlueTool } from "../src/gen/codegen-tool.js";
import { makeOfflineAgent, PASSTHROUGH_SCHEMA } from "./fixtures/flue-fakes.js";
import { isOutputPayload } from "@ever-zero/core";
import type { ResolvedTool, StandardSchema } from "@ever-zero/core";

/** A `{ module: string }` typed-module schema so the offline fill produces a typed module deterministically. */
const TS_MODULE_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "test-flue-tool",
    validate: (v: unknown) => {
      if (v !== null && typeof v === "object" && typeof (v as { module?: unknown }).module === "string") {
        return { value: v };
      }
      return { issues: [{ message: "expected string at module", path: ["module"] }] };
    },
  },
};

const SEARCH_SPEC: ResolvedTool = {
  name: "search",
  description: "Search the Acme product knowledge base for facts relevant to a query.",
  inputSchema: PASSTHROUGH_SCHEMA,
  outputSchema: PASSTHROUGH_SCHEMA,
  relevantFacts: ["tool:search"],
  tsModuleSchema: TS_MODULE_SCHEMA,
};

describe("generateFlueTool — AI path through the consumed AgentProvider", () => {
  it("produces a born-Untrusted Output whose plan is a typed module", async () => {
    const out = await generateFlueTool(makeOfflineAgent(), SEARCH_SPEC, 7);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("calls the AgentProvider exactly once, seed-pinned + constrained to runtime:flue", async () => {
    const seen: Array<{ method: string; target?: string; seed?: number }> = [];
    const agent = makeOfflineAgent({ onCall: (info) => seen.push(info) });
    await generateFlueTool(agent, SEARCH_SPEC, 11);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("generate");
    expect(seen[0]?.target).toBe("runtime:flue");
    expect(seen[0]?.seed).toBe(11);
  });

  it("is deterministic: same spec + seed → identical plan (cacheable; Principle 3)", async () => {
    const a = (await generateFlueTool(makeOfflineAgent(), SEARCH_SPEC, 3)) as { plan: unknown };
    const b = (await generateFlueTool(makeOfflineAgent(), SEARCH_SPEC, 3)) as { plan: unknown };
    expect(a.plan).toEqual(b.plan);
  });

  it("constrains to the tool's typed-module schema (grounded, no free invention)", async () => {
    const out = (await generateFlueTool(makeOfflineAgent(), SEARCH_SPEC, 5)) as {
      plan: { module?: unknown };
    };
    // The offline fill satisfies the tsModuleSchema → the plan carries a typed `module`.
    expect(typeof out.plan.module).toBe("string");
  });
});
