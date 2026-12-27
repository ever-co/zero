/**
 * E-F46b · The BOUND Flue materialization seam end-to-end through the REAL kernel boot
 * (044-plugin-runtime-flue + 037-generation-layer + 035-runtime-provider). The end-to-end wiring's
 * integrated witness: `e-f46` proved a `runtime: flue` boot binds the RUNTIME; this proves the SAME boot
 * now BINDS THE MATERIALIZE SEAM (`booted.materialize`, the gap `e-f46` previously pinned as dormant),
 * and that the bound provider runs the FULL data → transpile → gate loop over the code-free sample repo:
 *
 *   1. BOOT `runtime: flue` through the REAL `bootFromPlugins` ⇒ `booted.materialize` is DEFINED and
 *      sourced from `@ever-zero/plugin-runtime-flue` (the kernel scans `provides[MaterializationProviderRef]`
 *      — the deterministic-materialize-provider precedent — and threads the resolved default `AgentProvider` onto the
 *      provider factory ctx so its AI tool-codegen path has the agent).
 *   2. MATERIALIZE the gathered facts via `booted.materialize.provider.materialize(facts, "runtime:flue")`
 *      ⇒ a born-`Untrusted` module set: a DETERMINISTIC `agents/support.ts` (createAgent shape, no model
 *      call), a copied user-authored `tools/x.ts` (verbatim), an AI-generated `tools/search.ts` (the
 *      declarative `tools/search.yaml` → the offline agent's constrained body), and a copied
 *      `skills/triage/SKILL.md`. Byte-identical on a re-run (cacheable; no drift).
 *   3. GATE + STAGE the module set with `stageAndValidateFlue` into the gitignored build cache
 *      (`ever.output/flue/**`, NEVER `.ever/`); a fake `flue build` (offline L2) passes; the artifacts
 *      stay `Untrusted` (the eval gate mints no trust).
 *   4. SERVE one in-process turn via `booted.runtime.requestFacet().generate()` (the injected offline
 *      engine), returning a born-`Untrusted` Output.
 *
 * Creds-free + deterministic: the ONLY mocked externals are the model-side seams — a deterministic
 * offline `AgentProvider` (no model/network/secret, honoring the typed-tool `outputSchema`), a scripted
 * single-turn engine, and a fake `flue build`. Everything between — `bootFromPlugins`, `apply` filtering,
 * `resolveRuntime`, `resolveMaterialize` (the new agent/options ctx threading), the Flue self-contained
 * `materialize`, and `stageAndValidateFlue` — is REAL product code.
 *
 * Grounding: docs/specs/044-plugin-runtime-flue/spec.md (FR-004/006/007/008/011/014; acceptance #3/#4/
 * #5/#6/#8/#10), docs/specs/037-generation-layer/spec.md, docs/specs/035-runtime-provider/spec.md.
 */

import { describe, expect, it } from "vitest";

import { bootFromPlugins } from "@ever-zero/kernel";
import {
  AgentProviderRef,
  isUntrusted,
  isOutputPayload,
  makeOutput,
  unwrap,
  type AgentProvider,
  type Delta,
  type FactBundle,
  type FactEntry,
  type FactSource,
  type GenOpts,
  type MaterializedArtifact,
  type Output,
  type PlanNode,
  type Prompt,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";

import fluePlugin, { FLUE_TARGET, stageAndValidateFlue } from "@ever-zero/plugin-runtime-flue";

// ---------------------------------------------------------------------------
// (1) The deterministic, creds-free offline AgentProvider — bound as the default AgentProviderRef and
//     threaded by the kernel onto the Flue materialize provider's factory ctx for AI tool codegen.
//     When the turn pins an outputSchema (the typed-tool path) it fills `{ module }`; else a plan node.
// ---------------------------------------------------------------------------

const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f46b", validate: (value: unknown) => ({ value }) },
};

function makeOfflineAgent(onCall?: () => void): AgentProvider {
  const synth = (p: Prompt, o?: GenOpts): Output => {
    const po = (o?.providerOptions ?? {}) as { outputSchema?: StandardSchema<unknown> };
    onCall?.();
    const plan = (
      po.outputSchema
        ? { module: `// @ever-generated search tool (seed=${o?.seed ?? 0})\nexport const search = {};\n` }
        : { type: "page", props: { title: "served-by-flue" }, children: [] }
    ) as unknown as PlanNode;
    return makeOutput({ plan, schema: (po.outputSchema ?? PASSTHROUGH_SCHEMA) as StandardSchema<unknown> });
  };
  return {
    generate: (p: Prompt, o?: GenOpts): Promise<Output> => Promise.resolve(synth(p, o)),
    stream: (p: Prompt, o?: GenOpts): AsyncIterable<Delta> => ({
      async *[Symbol.asyncIterator]() {
        yield { kind: "final", output: synth(p, o) } as unknown as Delta;
      },
    }),
  };
}

function agentPlugin(onCall?: () => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-f46b-agent",
    provides: [{ ref: AgentProviderRef, impl: makeOfflineAgent(onCall) }],
  });
}

// ---------------------------------------------------------------------------
// (2) The scripted single-turn in-process Flue engine (the runtime facet seam) + a fake `flue build`.
// ---------------------------------------------------------------------------

function createFakeEngine() {
  const turns: unknown[] = [];
  return {
    turns,
    runOnce(input: unknown): Promise<unknown> {
      turns.push(input);
      return Promise.resolve({ type: "done", output: { text: "Staff Software Engineer" } });
    },
    streamOnce(input: unknown): AsyncIterable<unknown> {
      turns.push(input);
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "done", output: { text: "Staff Software Engineer" } };
        },
      };
    },
  };
}

function fakeFlueBuild(ok = true) {
  return {
    build(_stagedDir: string): Promise<{ ok: boolean; diagnostics: string }> {
      return Promise.resolve({ ok, diagnostics: ok ? "" : "flue build failed (fake)" });
    },
  };
}

// ---------------------------------------------------------------------------
// (3) The gathered FactBundle for the code-free sample repo (037 `gather` output).
// ---------------------------------------------------------------------------

const enc = new TextEncoder();
function fact(source: FactSource, key: string, text: string, origin: string): FactEntry {
  return { ref: { source, key }, bytes: enc.encode(text), hash: `h-${source}-${key}`, origin };
}

function sampleFacts(): FactBundle {
  return {
    entries: new Map<string, FactEntry>([
      [
        "instructions:instructions",
        fact("instructions", "instructions", "You are the Acme support agent.", ".ever/instructions.md"),
      ],
      ["config:agent.model", fact("config", "agent.model", "anthropic/claude-sonnet-4-6", "ever.yml")],
      ["tool:search", fact("tool", "search", "name: search\ndescription: Search the KB.\n", "tools/search.yaml")],
      ["tool:x", fact("tool", "x", 'export const x = { run: () => "x" };\n', "tools/x.ts")],
      ["skill:triage", fact("skill", "triage", "# Triage\n\nClassify, then answer.\n", "skills/triage/SKILL.md")],
    ]),
  };
}

// ---------------------------------------------------------------------------
// Boot helper — `runtime: flue` with the offline agent (AgentProviderRef) + the injected engine/seed.
// ---------------------------------------------------------------------------

const NO_SECRETS = { get: () => undefined };

function bootFlue(onAiCall?: () => void) {
  const engine = createFakeEngine();
  const plugins = [agentPlugin(onAiCall), fluePlugin as unknown as EverPlugin];
  return {
    engine,
    booted: bootFromPlugins(
      {
        root: ".",
        env: {},
        selection: { providers: { runtime: "flue" }, extensions: [] as string[] },
        secretsProvider: NO_SECRETS,
        // ONE options block serves both seams: the runtime facet reads `engine`; the materialize
        // provider reads `seed` (the AI tool path's reproducibility pin). The default AgentProvider is
        // injected onto BOTH factory ctxs by the kernel separately (resolve-runtime / resolve-materialize).
        pluginOptions: { "@ever-zero/plugin-runtime-flue": { engine, seed: 7 } },
      },
      plugins,
    ),
  };
}

function decode(a: MaterializedArtifact): string {
  return new TextDecoder().decode(a.bytes);
}

// ===========================================================================

describe("E-F46b · `runtime: flue` BINDS the materialize seam + runs data→transpile→gate→serve", () => {
  it("binds booted.materialize from the Flue plugin (the gap e-f46 pinned as dormant is now wired)", async () => {
    const { booted } = bootFlue();
    const resolved = await booted;
    expect(resolved.materialize).toBeDefined();
    expect(resolved.materialize!.source).toBe("@ever-zero/plugin-runtime-flue");
    expect(typeof resolved.materialize!.provider.materialize).toBe("function");
  });

  it("the bound provider materializes the sample repo: det agent + AI tool + copied skill + copied user-ts", async () => {
    let aiCalls = 0;
    const resolved = await bootFlue(() => aiCalls++).booted;
    const result = await resolved.materialize!.provider.materialize(sampleFacts(), FLUE_TARGET);

    expect(isUntrusted(result)).toBe(true); // born Untrusted (only the §58 policy gate clears it)
    const arts = unwrap(result);
    const byPath = new Map(arts.map((a) => [a.path, a]));

    // Deterministic agent scaffold (no model call) in Flue's published createAgent shape.
    const agentSrc = decode(byPath.get("agents/support.ts")!);
    expect(agentSrc).toContain("export default createAgent(() => ({");
    expect(agentSrc).toContain('import { createAgent } from "@flue/runtime";');
    expect(byPath.get("agents/support.ts")!.provenance.path).toBe("det");

    // The declarative tools/search.yaml AI-generated → tools/search.ts (path 'ai', ONE generate call).
    expect(byPath.get("tools/search.ts")!.provenance.path).toBe("ai");
    expect(decode(byPath.get("tools/search.ts")!)).toContain("@ever-generated search tool");
    expect(aiCalls).toBe(1);

    // The user-authored tools/x.ts copied VERBATIM (det/copy; never AI-touched).
    expect(byPath.get("tools/x.ts")!.provenance.path).toBe("det");
    expect(decode(byPath.get("tools/x.ts")!)).toContain('run: () => "x"');

    // The SKILL.md copied verbatim (never gated as code).
    expect(decode(byPath.get("skills/triage/SKILL.md")!)).toContain("# Triage");
  });

  it("a re-run is byte-identical for the same facts + seed (cacheable; no drift)", async () => {
    const resolved = await bootFlue().booted;
    const a = unwrap(await resolved.materialize!.provider.materialize(sampleFacts(), FLUE_TARGET));
    const b = unwrap(await resolved.materialize!.provider.materialize(sampleFacts(), FLUE_TARGET));
    expect(b.length).toBe(a.length);
    for (let i = 0; i < a.length; i++) {
      expect(decode(b[i]!)).toBe(decode(a[i]!));
    }
  });

  it("the materialized tree STAGES under ever.output/flue + clears the eval gate (never under .ever/)", async () => {
    const resolved = await bootFlue().booted;
    const modules = await resolved.materialize!.provider.materialize(sampleFacts(), FLUE_TARGET);
    const staged: string[] = [];
    const result = await stageAndValidateFlue({
      modules,
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: fakeFlueBuild(true),
      stage: async (path: string) => {
        staged.push(path);
      },
    });
    expect(result.ok).toBe(true);
    expect(staged.length).toBeGreaterThan(0);
    // Every staged artifact lands under the gitignored build cache — NEVER under .ever/ (P1).
    for (const p of staged) {
      expect(p.startsWith("ever.output/flue/")).toBe(true);
      expect(p.includes(".ever/")).toBe(false);
    }
    // The eval gate mints NO trust — the artifacts stay Untrusted (only the policy gate clears them).
    expect(isUntrusted(modules)).toBe(true);
  });

  it("a FAILED flue build fails the stage-and-validate (the entry is never served ungated)", async () => {
    const resolved = await bootFlue().booted;
    const modules = await resolved.materialize!.provider.materialize(sampleFacts(), FLUE_TARGET);
    const result = await stageAndValidateFlue({
      modules,
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: fakeFlueBuild(false),
      stage: async () => {},
    });
    expect(result.ok).toBe(false);
  });

  it("the SAME boot serves one in-process Flue turn through requestFacet() (born Untrusted)", async () => {
    const { booted, engine } = bootFlue();
    const resolved = await booted;
    const out = await resolved.runtime!.requestFacet().generate({ intent: "render the careers page" });
    expect(engine.turns.length).toBe(1); // exactly one in-process turn served the render
    expect(isOutputPayload(out) || isOutputPayload(unwrap(out))).toBe(true);
  });
});
