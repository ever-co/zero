/**
 * Branch coverage for the 037 materialize engine family — the last real-logic gaps the existing
 * materialize suites leave open. Every external seam is an in-process scripted fake (the engine under
 * test is never mocked); no credentials, no network.
 *
 * Closes:
 *   - copy-skill.ts: BOTH MissingFactError throws (no skill ref in the descriptor; the ref's bytes
 *     absent from the bundle).
 *   - observe.ts: the contained `catch` arm of `makeEmit` (a throwing observer must NOT fail the
 *     materialization — observability is a side effect).
 *   - strategy.ts: a plain `deterministic` generatorHint falls through to its own return (kind 5).
 *   - gather.ts: the MissingFactError when a declared source fact is absent from the layout/bundle.
 *   - generate-ai.ts: the `moduleSourceFromOutput` fallback (a plan with no `props.source` string),
 *     and the DEFAULT_MODULE_SCHEMA.validate path (the permissive schema the AI path binds when the
 *     target advertises none) exercised through an agent that honours the bound output schema.
 *   - generate-deterministic.ts: the `schedule-module` and `agent-entry` 1:1 deterministic kinds.
 *   - materialize-config.ts: `normalizeRuntime` over a STRUCTURED `runtime` (target + codegen).
 *   - provenance.ts: the I7 invariant throw (an artifact inlines a raw secret VALUE).
 *   - regenerate.ts + eval-gate.ts: the `copy` strategy branch of `materializeOne`, the golden-layer
 *     FAIL arm, and the empty-artifact seed-provenance fallback of `runEvalGate`.
 */

import { describe, it, expect } from "vitest";
import { brandUntrusted, unwrap, MissingFactError } from "@ever-zero/core";
import type {
  AgentProvider,
  ArtifactDescriptor,
  Event,
  GenOpts,
  MaterializedArtifact,
  Output,
  Prompt,
} from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import {
  copySkill,
  decideStrategy,
  generateAi,
  generateDeterministic,
  makeEmit,
  assertInvariants,
  parseMaterializeConfig,
  regenerateArtifact,
  runEvalGate,
} from "../src/index.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import { dataVersionFor } from "../src/materialize/index.js";
import { materialize } from "../src/materialize/driver.js";
import {
  defaultFacts,
  defaultLayout,
  instructionsDescriptor,
  skillDescriptor,
  makeDescriptor,
  makeBundle,
  makeFactEntry,
  makeFakeCache,
  makeFakeAgent,
  makeFakeGrounding,
  makeFakePolicyGate,
  makeFakeRuntimeValidator,
  makeFakeTarget,
  makeEmitSpy,
  decode,
} from "./fixtures/materialize-fakes.js";

const FACT_TEXT: Record<string, string> = {
  "skill:triage": "---\nname: triage\n---\n# Triage\nSort the inbox by urgency.\n",
};
function readFact(ref: { source: string; key: string }) {
  const v = FACT_TEXT[`${ref.source}:${ref.key}`];
  return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
}

// ── copy-skill.ts — both MissingFactError throws ──────────────────────────────

describe("copySkill — never copies from a hole (both MissingFactError arms)", () => {
  it("throws when the descriptor declares NO source fact at all", async () => {
    // a skill-copy descriptor with an EMPTY sourceFacts list → ref === undefined.
    const descriptor = makeDescriptor("skill-copy", "skills/empty/SKILL.md", []);
    await expect(copySkill(descriptor, defaultFacts(), { target: "runtime:a" })).rejects.toBeInstanceOf(
      MissingFactError,
    );
  });

  it("throws when the declared skill ref is absent from the fact bundle", async () => {
    const descriptor = skillDescriptor(); // declares skill:triage
    const emptyBundle = makeBundle([]); // …which is not present
    await expect(copySkill(descriptor, emptyBundle, { target: "runtime:a" })).rejects.toBeInstanceOf(
      MissingFactError,
    );
  });
});

// ── observe.ts — a throwing observer is contained ─────────────────────────────

describe("makeEmit — a throwing observability sink never fails the materialization (FR-011)", () => {
  it("swallows an observer that throws (the catch arm) and is a no-op when absent", () => {
    let calls = 0;
    const emit = makeEmit((event: Event) => {
      calls++;
      void event;
      throw new Error("sink exploded");
    });
    // must NOT propagate the throw
    expect(() => emit({ ns: "materialize", step: "generate", at: new Date().toISOString() })).not.toThrow();
    expect(calls).toBe(1);

    // absent observer → a no-op emit (defined, callable, never throws)
    const noop = makeEmit(undefined);
    expect(() => noop({ ns: "materialize", step: "x", at: "t" })).not.toThrow();
  });
});

// ── strategy.ts — a plain deterministic hint falls through to its return ───────

describe("decideStrategy — a deterministic generatorHint stays deterministic (the final arm)", () => {
  it("returns 'deterministic' for a non-DETERMINISTIC_KINDS descriptor with a deterministic hint", () => {
    // connection-module defaults to an `ai` hint; force a `deterministic` hint so the function reaches
    // the final `return descriptor.generatorHint` arm with no concrete-impl downgrade in play.
    const descriptor = makeDescriptor(
      "connection-module",
      "connections/db.ts",
      [{ source: "tool", key: "tools/search" }],
      { generatorHint: "deterministic" },
    );
    expect(decideStrategy(descriptor, defaultFacts())).toBe("deterministic");
  });
});

// ── gather.ts — a missing source fact throws ──────────────────────────────────

describe("gatherFacts (via generateDeterministic factText) — a missing fact throws", () => {
  it("generateDeterministic throws when a declared source fact is absent from the bundle", async () => {
    // instructions descriptor declares instructions:identity, but we pass an empty bundle.
    await expect(
      generateDeterministic(instructionsDescriptor(), makeBundle([]), { target: "runtime:a", seed: 1 }),
    ).rejects.toBeInstanceOf(MissingFactError);
  });
});

// ── generate-deterministic.ts — the schedule-module + agent-entry kinds ────────

describe("generateDeterministic — the schedule-module and agent-entry 1:1 deterministic kinds", () => {
  it("schedule-module emits the cron schedule fact verbatim into an exported const", async () => {
    const descriptor = makeDescriptor("schedule-module", "schedule.ts", [{ source: "schedule", key: "nightly" }]);
    const art = await generateDeterministic(descriptor, defaultFacts(), { target: "runtime:a", seed: 0 });
    const text = decode(art.bytes);
    expect(text).toContain("export const schedule =");
    expect(text).toContain("cron: 0 0 * * *");
  });

  it("agent-entry emits a 1:1 scaffold referencing the resolved facts", async () => {
    const descriptor = makeDescriptor("agent-entry", "agent.ts", [{ source: "instructions", key: "identity" }]);
    const art = await generateDeterministic(descriptor, defaultFacts(), { target: "runtime:a", seed: 0 });
    const text = decode(art.bytes);
    expect(text).toContain("export default {");
    expect(text).toContain("1:1 scaffold");
  });
});

// ── generate-ai.ts — the no-source fallback + the bound default schema ─────────

describe("generateAi — plan without props.source falls back; the bound output schema validates", () => {
  it("serializes the plan when the model returns NO props.source string", async () => {
    // an agent whose plan has props but NO `source` field → moduleSourceFromOutput fallback.
    const agent: AgentProvider = {
      async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
        return makeOutput({
          plan: { type: "module", props: { offline: true }, children: [] },
          schema: { "~standard": { version: 1, vendor: "t", validate: (v: unknown) => ({ value: v }) } },
        });
      },
      // eslint-disable-next-line require-yield
      stream() {
        return {
          async *[Symbol.asyncIterator]() {
            /* not used by generateAi */
          },
        } as AsyncIterable<never>;
      },
    };
    const descriptor = makeDescriptor("tool-module", "tools/x.ts", [{ source: "tool", key: "tools/search" }]);
    const art = unwrap(
      await generateAi(agent, descriptor, defaultFacts(), { target: "runtime:a", seed: 1, dataVersion: "dv" }),
    );
    const text = decode(art.bytes);
    expect(text).toContain("@generated (no module source on plan)");
    expect(text).toContain("export default");
  });

  it("binds the DEFAULT_MODULE_SCHEMA when no outputSchema is supplied (the agent honours it)", async () => {
    // an agent that EXERCISES the bound output schema's validate() — covering DEFAULT_MODULE_SCHEMA.validate.
    let boundVendor: string | undefined;
    const agent: AgentProvider = {
      async generate(_p: Prompt, o?: GenOpts): Promise<Output> {
        const schema = (o?.providerOptions as { outputSchema?: { "~standard": { vendor: string; validate: (v: unknown) => unknown } } } | undefined)?.outputSchema;
        boundVendor = schema?.["~standard"].vendor;
        // run the bound schema's validate so the default schema's validate arm executes
        schema?.["~standard"].validate({ source: "export default 1;" });
        return makeOutput({
          plan: { type: "module", props: { source: "export default 1;\n" }, children: [] },
          schema: { "~standard": { version: 1, vendor: "t", validate: (v: unknown) => ({ value: v }) } },
        });
      },
      stream() {
        return { async *[Symbol.asyncIterator]() {} } as AsyncIterable<never>;
      },
    };
    const descriptor = makeDescriptor("tool-module", "tools/y.ts", [{ source: "tool", key: "tools/search" }]);
    const art = unwrap(
      await generateAi(agent, descriptor, defaultFacts(), { target: "runtime:a", seed: 1, dataVersion: "dv" }),
    );
    expect(boundVendor).toBe("ever.materialize"); // the DEFAULT_MODULE_SCHEMA was bound
    expect(decode(art.bytes)).toContain("export default 1;");
  });
});

// ── materialize-config.ts — structured runtime normalization ──────────────────

describe("parseMaterializeConfig — a STRUCTURED runtime (target + codegen) normalizes", () => {
  it("maps runtime.target -> runtime and carries runtime.codegen", () => {
    const result = parseMaterializeConfig({
      runtime: { target: "runtime:node", codegen: { outDir: "generated" } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.config.runtime).toBe("runtime:node");
    expect(result.config.codegen).toEqual({ outDir: "generated" });
  });
});

// ── provenance.ts — I7: a raw secret value inlined into an artifact throws ─────

describe("assertInvariants — I7 forbids a raw secret VALUE inlined into an artifact (Principle 9)", () => {
  it("throws InvariantViolation(I7) when an artifact's bytes contain a known secret value", () => {
    const secret = "sk-super-secret-token-12345";
    const artifact: MaterializedArtifact = {
      path: "tools/leaky.ts",
      bytes: new TextEncoder().encode(`export const apiKey = "${secret}";\n`),
      provenance: {
        target: "runtime:a",
        artifact: "tools/leaky.ts",
        dataVersion: "dv",
        seed: 0,
        path: "det",
        generator: "test",
        sourceFacts: [],
        validators: [],
        status: "Trusted",
        timestamp: new Date().toISOString(),
      },
    };
    expect(() =>
      assertInvariants([artifact], { isNativeSelection: false, secretValues: [secret] }),
    ).toThrow(/I7/);
  });
});

// ── eval-gate.ts — golden FAIL arm + empty-artifact seed-provenance fallback ───

describe("runEvalGate — the golden-layer FAIL arm and the empty-set seed fallback", () => {
  it("rejects at L3 golden when the golden suite fails (requireGolden true)", async () => {
    const art = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 1 });
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: true,
      maxRetries: 0,
      strictness: "raised",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      golden: async () => ({ ok: false, detail: "golden snapshot drift" }),
    });
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error("expected reject");
    expect(verdict.layer).toBe("golden");
    expect(verdict.diagnostics).toContain("golden snapshot drift");
  });

  it("seeds provenance from deps.target when the candidate artifact set is EMPTY", async () => {
    const verdict = await runEvalGate(brandUntrusted([] as readonly MaterializedArtifact[]), instructionsDescriptor(), {
      target: "runtime:seedfallback",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    });
    if (!verdict.ok) throw new Error("expected pass");
    // the seed fallback used deps.target + the descriptor path (no artifacts[0].provenance available)
    expect(verdict.provenance.target).toBe("runtime:seedfallback");
    expect(verdict.provenance.artifact).toBe(instructionsDescriptor().path);
  });
});

// ── regenerate.ts — the copy strategy branch of materializeOne ─────────────────

describe("regenerateArtifact — the copy strategy branch (skill verbatim, gated)", () => {
  it("regenerates a skill-copy artifact on a cache miss (the copy arm)", async () => {
    const cache = makeFakeCache();
    const descriptor = skillDescriptor(); // skill-copy → the copy strategy
    const facts = defaultFacts();
    const result = await regenerateArtifact(descriptor, facts, cache, {
      target: "runtime:a",
      seed: 7,
      agent: makeFakeAgent(),
      requireGolden: false,
      maxRetries: 1,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      commit: false,
      log: () => {},
    });
    expect(result.regenerated).toBe(true);
    // copy is verbatim — the produced bytes are the SKILL.md source content.
    expect(decode(result.artifact.bytes)).toContain("# Triage");
    // and it was cleared to Trusted by the policy clear.
    expect(result.artifact.provenance.status).toBe("Trusted");
    void dataVersionFor(descriptor, facts);
  });
});

// ── driver.ts — the copy-strategy eval-reject arm ─────────────────────────────

describe("materialize driver — a COPY artifact that fails the eval gate is rejected (the copy-reject arm)", () => {
  it("emits eval-reject and throws when a skill-copy artifact fails L2 runtime-validate", async () => {
    const spy = makeEmitSpy();
    // a target whose ONLY artifact is a skill-copy → the copy strategy runs first; a failing validator
    // takes the `if (!verdict.ok)` arm inside the copy branch (driver.ts 229-232).
    const deps = {
      target: makeFakeTarget({ artifacts: [skillDescriptor()] }),
      agent: makeFakeAgent(),
      grounding: makeFakeGrounding(),
      cache: makeFakeCache(),
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(
        makeFakeRuntimeValidator({ ok: false, diagnostics: "E_COPY_VALIDATE_FAILS" }),
      ),
      readFact,
      emit: spy.emit,
      log: () => {},
    };
    await expect(
      materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build", maxRetries: 0 }, deps),
    ).rejects.toThrow(/copy/);
  });
});
