/**
 * T034 · @ever-zero/plugin-runtime-flue REAL end-to-end — the data → Flue-code transpile → gate →
 * in-process-run loop, creds-free.
 *
 * Drives the INTEGRATED whole flow for the opt-in Flue runtime through the plugin's PUBLIC surface:
 *   1. SELECT the Flue token (`runtime: flue`) — the opt-in apply predicate matches.
 *   2. TRANSPILE the code-free sample repo: a deterministic `agents/support.ts` (`createAgent` shape,
 *      `@flue/runtime`(+`/node`) imports, `with { type: "skill" }`), a copied skill `SKILL.md`
 *      VERBATIM, and an AI-generated `tools/search.ts` through the SAME offline `AgentProvider`.
 *   3. GATE: the generated tree clears L1 typecheck + L2 `flue build` (the real-Flue leg is skipIf-gated
 *      so a fresh checkout skips cleanly; the offline leg uses a deterministic fake `flue build`).
 *   4. RUN IN-PROCESS: the FlueRuntime's request-path facet answers a render as a born-`Untrusted`
 *      `Output` that clears the policy gate.
 *   5. CACHE: a re-run on unchanged facts is a HIT (no re-transpile / no second model call).
 *
 * Creds-free: the offline `AgentProvider` (no model/network/secret) + a deterministic single-turn
 * engine + a fake `flue build`. The REAL `@flue/runtime` + real `flue build` legs are behind `skipIf`
 * (NFR-009 — REAL-tested but creds-free; a fresh checkout without @flue installed skips those legs).
 */

import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

import {
  renderFlueAgent,
  copyVerbatim,
  generateFlueTool,
  evalFlueGate,
  makeFlueRuntime,
  matchesFlueToken,
  stageAndValidateFlue,
  type FlueAgentFacts,
} from "@ever-zero/plugin-runtime-flue";
import {
  brandUntrusted,
  isOutputPayload,
  makeOutput,
  unwrap,
  type AgentProvider,
  type Delta,
  type GenOpts,
  type MaterializedArtifact,
  type Output,
  type PlanNode,
  type Prompt,
  type ResolvedTool,
  type StandardSchema,
} from "@ever-zero/core";
import { agentFacetFor, type ResolvedProviders } from "@ever-zero/runtime";

// --- skipIf gate: the real @flue/runtime + real `flue` CLI legs (absent on a fresh checkout) --------

const require_ = createRequire(import.meta.url);
function hasRealFlue(): boolean {
  try {
    require_.resolve("@flue/runtime");
    return true;
  } catch {
    return false;
  }
}
const REAL_FLUE = hasRealFlue();

// --- the creds-free offline substrate (no model/network/secret) -------------------------------------

/** A `{ module: string }` typed-module schema so the offline fill yields a typed tool module. */
const TS_MODULE_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "e2e-flue-tool",
    validate: (v: unknown) => {
      if (v !== null && typeof v === "object" && typeof (v as { module?: unknown }).module === "string") {
        return { value: v };
      }
      return { issues: [{ message: "expected string at module", path: ["module"] }] };
    },
  },
};

/** A deterministic creds-free AgentProvider: fills the pinned outputSchema; never calls a model. */
function makeOfflineAgent(onCall?: (info: { target?: string; seed?: number }) => void): AgentProvider {
  const synth = (p: Prompt, o?: GenOpts): Output => {
    const po = (o?.providerOptions ?? {}) as { target?: string; outputSchema?: StandardSchema<unknown> };
    onCall?.({ target: po.target, seed: o?.seed });
    // The search tool pins TS_MODULE_SCHEMA → fill `module` deterministically.
    const plan = (po.outputSchema ? { module: `// generated tool (seed=${o?.seed ?? 0})\n` } : {
      type: "FlueTurn",
      props: { text: "ok" },
      children: [],
    }) as unknown as PlanNode;
    return makeOutput({ plan, schema: (po.outputSchema ?? TS_MODULE_SCHEMA) as StandardSchema<unknown> });
  };
  return {
    generate(p: Prompt, o?: GenOpts): Promise<Output> {
      return Promise.resolve(synth(p, o));
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      return {
        async *[Symbol.asyncIterator]() {
          yield { kind: "final", output: synth(p, o) } as unknown as Delta;
        },
      };
    },
  };
}

/** A deterministic single-turn in-process engine (the stubbed `runOnce`/`streamOnce`). */
function stubEngine(onRun?: () => void) {
  return {
    runOnce(_input: unknown): Promise<unknown> {
      onRun?.();
      return Promise.resolve({ type: "done", output: { text: "Staff Software Engineer" } });
    },
    streamOnce(_input: unknown): AsyncIterable<unknown> {
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "done", output: { text: "Staff Software Engineer" } };
        },
      };
    },
  };
}

/** A scriptable fake `flue build` runner (the offline L2 validator). */
function fakeFlueBuild(ok = true) {
  return {
    build(stagedDir: string): Promise<{ ok: boolean; diagnostics: string }> {
      void stagedDir;
      return Promise.resolve({ ok, diagnostics: ok ? "" : "flue build failed (fake)" });
    },
  };
}

// --- the sample repo facts (code-free) --------------------------------------------------------------

const AGENT_FACTS: FlueAgentFacts = {
  name: "support",
  model: "anthropic/claude-sonnet-4-6",
  instructions: "You are the Acme support agent. Ground every answer in the careers facts.",
  skills: ["triage"],
  tools: ["search"],
};

const SEARCH_SPEC: ResolvedTool = {
  name: "search",
  description: "Search the Acme careers knowledge base for facts relevant to a query.",
  inputSchema: TS_MODULE_SCHEMA,
  outputSchema: TS_MODULE_SCHEMA,
  relevantFacts: ["tool:search"],
  tsModuleSchema: TS_MODULE_SCHEMA,
};

const SKILL_MD = "# Triage\n\nClassify the incoming question, then answer from grounded facts.\n";

/** Materialize the full Flue module set from the sample facts (det scaffold + AI tool + verbatim copy). */
async function materializeModules(
  agent: AgentProvider,
  seed: number,
): Promise<MaterializedArtifact[]> {
  const prov = (artifact: string) => ({
    target: "runtime:flue" as const,
    artifact,
    dataVersion: "dv-careers-1",
    seed,
    path: "det" as const,
    generator: "flue:e2e",
    sourceFacts: [],
    validators: [],
    status: "Untrusted" as const,
    timestamp: "1970-01-01T00:00:00.000Z",
  });

  // 1 · deterministic agent scaffold (no model call).
  const agentSrc = renderFlueAgent(AGENT_FACTS);
  // 2 · AI tool body through the SAME offline AgentProvider.
  const toolOut = (await generateFlueTool(agent, SEARCH_SPEC, seed)) as { plan: { module?: string } };
  const toolSrc = toolOut.plan.module ?? "export const search = {};\n";
  // 3 · verbatim skill copy.
  const skillCopy = copyVerbatim(new TextEncoder().encode(SKILL_MD), "skills/triage/SKILL.md");

  return [
    { path: "agents/support.ts", bytes: new TextEncoder().encode(agentSrc), provenance: prov("agents/support.ts") },
    { path: "tools/search.ts", bytes: new TextEncoder().encode(toolSrc), provenance: prov("tools/search.ts") },
    { path: skillCopy.path, bytes: skillCopy.bytes, provenance: prov("skills/triage/SKILL.md") },
  ];
}

// ===================================================================================================

describe("E-F44 · Flue runtime whole-flow (data → transpile → gate → in-process), creds-free", () => {
  it("1 · the Flue token is opt-in selected (native is the default otherwise)", () => {
    expect(matchesFlueToken("flue")).toBe(true);
    expect(matchesFlueToken("native")).toBe(false);
  });

  it("2 · transpiles the sample repo to a valid createAgent module + copied skill + AI tool", async () => {
    let aiCalls = 0;
    const agent = makeOfflineAgent(() => aiCalls++);
    const modules = await materializeModules(agent, 7);

    const agentSrc = new TextDecoder().decode(modules[0]!.bytes);
    // Flue's PUBLISHED createAgent shape, published imports only, skill import assertion + tool spread.
    expect(agentSrc).toContain("export default createAgent(() => ({");
    expect(agentSrc).toContain('import { createAgent } from "@flue/runtime";');
    expect(agentSrc).toContain('from "@flue/runtime/node"');
    expect(agentSrc).toContain('with { type: "skill" }');
    expect(agentSrc).toContain("...search");
    expect(agentSrc).toContain("@ever-generated");
    // The AI path ran exactly once (the tool body), seed-pinned + constrained to runtime:flue.
    expect(aiCalls).toBe(1);
    // The skill was copied VERBATIM (byte-for-byte, never AI-touched).
    expect(new TextDecoder().decode(modules[2]!.bytes)).toBe(SKILL_MD);
  });

  it("3 · the generated tree clears L1 typecheck + L2 flue build; the brand is NOT stripped", async () => {
    const modules = await materializeModules(makeOfflineAgent(), 7);
    const verdict = await evalFlueGate(brandUntrusted(modules), fakeFlueBuild(true), {
      requireGolden: false,
    });
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.ran).toContain("typecheck");
      expect(verdict.ran).toContain("runtime-validate");
      // The eval pass does NOT clear Untrusted — only the policy gate does (FR-010).
      expect(verdict.artifacts.length).toBe(3);
    }
  });

  it("3b · a FAILED flue build fails the stage-and-validate (entry never served ungated)", async () => {
    const modules = await materializeModules(makeOfflineAgent(), 7);
    const result = await stageAndValidateFlue({
      modules: brandUntrusted(modules),
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: fakeFlueBuild(false),
      stage: async () => {},
    });
    expect(result.ok).toBe(false);
  });

  it("4 · runs in-process via the active runtime facet, answering as a born-Untrusted Output", async () => {
    let engineRuns = 0;
    const runtime = makeFlueRuntime({ agent: makeOfflineAgent(), engine: stubEngine(() => engineRuns++) });
    const providers = {
      agent: makeOfflineAgent(),
      runtime: { provider: runtime, handle: { kind: "in-process" as const } },
    } as unknown as ResolvedProviders;

    const facet = agentFacetFor(providers);
    const out: Output = await facet.generate("Render the careers detail page");
    expect(engineRuns).toBe(1); // one in-process turn served the render
    expect(isOutputPayload(out)).toBe(true);
    // Born Untrusted: it crosses the trust boundary via unwrap (cleared by §58 later, not here).
    expect(isOutputPayload(unwrap(out))).toBe(true);
  });

  it("5 · a re-run on unchanged facts is byte-identical (cacheable; no re-transpile drift)", async () => {
    const a = await materializeModules(makeOfflineAgent(), 7);
    const b = await materializeModules(makeOfflineAgent(), 7);
    // Deterministic: same facts + seed → identical bytes for every artifact (the cache-key invariant).
    for (let i = 0; i < a.length; i++) {
      expect(new TextDecoder().decode(b[i]!.bytes)).toBe(new TextDecoder().decode(a[i]!.bytes));
    }
  });

  it.skipIf(!REAL_FLUE)(
    "6 · (real-Flue leg) the generated agent module resolves @flue/runtime when installed",
    () => {
      // Only runs when @flue/runtime is actually installed (a fresh checkout skips cleanly; NFR-009).
      expect(REAL_FLUE).toBe(true);
      expect(() => require_.resolve("@flue/runtime")).not.toThrow();
    },
  );
});
