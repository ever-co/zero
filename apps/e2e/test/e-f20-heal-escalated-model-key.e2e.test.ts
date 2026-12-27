/**
 * END-TO-END (e-f20): the ESCALATED-MODEL cache key on the REAL kit-html self-heal path
 * (029-self-healing-codegen, FR-005a / FR-009a; RESOLVED — Governance, Clarification #1/#5).
 *
 * The companion of pipeline-v2.e2e.test.ts's heal leg (which exercises @ever-zero/runtime's heal
 * controller). This drives @ever-zero/kit-html's REAL render-side heal stack end-to-end:
 *
 *   - a deployment's `ever.yml` heal block is loaded by the REAL `loadHealPolicy` (029 T029) into the
 *     in-code EscalationPolicy + attempt bound — no hand-built policy;
 *   - that policy drives the REAL `createHealController`, whose REAL escalation (`paramsForAttempt`)
 *     bumps to the stronger model on the final attempt;
 *   - on the passing (bumped) attempt the controller records the ESCALATED model-version in the
 *     healed artifact's cacheKey — so the golden snapshot stays pinned to the escalated model and a
 *     later BASE-model request does NOT falsely hit it;
 *   - on exhaustion the REAL `createKitFallbackSeam` renders the kit's own never-broken safe template.
 *
 * Only the consumed seam EDGES (the model regenerate, the Oxc transpile, the §58 gate decision, the
 * sandbox load) are faked — the same "wire the real packages, mock only the seam edges" posture as
 * pipeline-v2. The escalation, the dual-bound, the keying, and the fallback are all real kit-html
 * code. Creds-free + deterministic: no model, network, git, or filesystem.
 */

import { describe, expect, it } from "vitest";

import {
  createHealController,
  createKitFallbackSeam,
  loadHealPolicy,
  modelVersionString,
  defaultCatalog,
  type CacheKey,
  type CompileError,
  type HealContext,
  type HealControllerDeps,
  type HealedArtifact,
} from "@ever-zero/kit-html";

// The §10 cache key the sandbox stamps onto a loaded artifact (owned by 003). The heal loop returns
// it unchanged on a base-model pass and pins `modelVersion` to the escalated model on a bump.
const BASE_KEY: CacheKey = {
  intent: "tier3-careers-detail",
  dataVersion: "v42",
  modelVersion: "base@1", // == modelVersionString({id:'base',version:'1'})
  seed: "seed-1",
  kitVersion: "kit-html@1",
};
const BASE_MODEL = { id: "base", version: "1" };
const STRONG_MODEL = { id: "strong", version: "2" };
const INTENT = { id: "tier3-careers-detail" };
const PROFILE = { name: "strict" } as const;
const GATE_ERROR: CompileError = {
  stage: "validate",
  message: "banned construct: eval(",
  ruleId: "no-eval",
  rejectReason: "banned-pattern",
};

const unboundedBudget = { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 };

/**
 * Build the heal deps with faked seam edges. Attempt 1 fails the §58 gate (its source still contains
 * `eval(`); the re-prompt repairs it and the next attempt passes. The sandbox stamps the artifact with
 * BASE_KEY so the controller has a real key to (not) pin. The §58 profile is asserted immutable.
 */
function makeHealDeps(): { deps: HealControllerDeps; cached: HealedArtifact[]; fedBack: (CompileError | undefined)[] } {
  const cached: HealedArtifact[] = [];
  const fedBack: (CompileError | undefined)[] = [];
  let gen = 0;
  const deps: HealControllerDeps = {
    regenerate: {
      generate: async (_i, _p, fb) => {
        fedBack.push(fb);
        // Attempt 1 emits code that trips the no-eval gate; the repaired retry drops it.
        return ++gen === 1 ? "export default () => eval('1')" : "export default () => 'repaired'";
      },
    },
    transpile: { transpile: async (source: string) => ({ ok: true as const, js: source }) },
    policyGate: {
      gate: async (js: string, profile) => {
        expect(profile).toBe(PROFILE); // immutable across attempts (NFR-003, FR-011)
        return js.includes("eval(") ? { ok: false as const, error: GATE_ERROR } : { ok: true as const };
      },
    },
    sandbox: {
      load: async (js: string) => ({
        ok: true as const,
        artifact: { compiledJs: js, healed: false, attempts: 0, cacheKey: { ...BASE_KEY } } as HealedArtifact,
      }),
    },
    cache: { put: async (a: HealedArtifact) => { cached.push(a); } },
    // The REAL kit fallback seam — renders the kit's own safe template on exhaustion (never reached here).
    fallback: createKitFallbackSeam(defaultCatalog),
  };
  return { deps, cached, fedBack };
}

describe("e-f20 — kit-html self-heal records the escalated model-version in the cache key (029 FR-005a/FR-009a)", () => {
  it("an `ever.yml` bump-on policy → the healed artifact keys under the ESCALATED model (real loader + real heal loop)", async () => {
    // The deployment's declarative heal block (as it would appear parsed from ever.yml).
    const loaded = loadHealPolicy({
      maxAttempts: 2, // attempt 2 is the FINAL attempt → the bump fires on it
      escalation: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: "strong@2" },
      fallback: { onExhaustion: "tier-2-template" },
    });
    expect(loaded.policy.modelBumpEnabled).toBe(true);
    expect(loaded.policy.finalAttemptModel).toEqual(STRONG_MODEL);

    const { deps, cached, fedBack } = makeHealDeps();
    const ctx: HealContext = {
      budget: { maxAttempts: loaded.maxAttempts, requestBudget: unboundedBudget },
      policy: loaded.policy,
      profile: PROFILE,
      seed: "seed-1",
      routeId: "/careers/staff-engineer",
      baseModel: BASE_MODEL,
    };

    const out = await createHealController(deps).heal(INTENT, ctx);

    // It HEALED on the bumped final attempt (attempt 2), not a first-pass, not a fallback.
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    expect(out.attempts).toBe(2);
    expect(out.artifact.compiledJs).toContain("repaired");
    // The retry was fed the EXACT prior §58 reject (the load-bearing repair signal, FR-002/FR-014).
    expect(fedBack[0]).toBeUndefined();
    expect(fedBack[1]?.ruleId).toBe("no-eval");

    // FR-009a — the ESCALATED model-version is recorded in the cache key; every other field intact.
    expect(out.artifact.cacheKey?.modelVersion).toBe(modelVersionString(STRONG_MODEL)); // "strong@2"
    expect(out.artifact.cacheKey).toEqual({ ...BASE_KEY, modelVersion: "strong@2" });
    expect(cached).toHaveLength(1);
    expect(cached[0]?.cacheKey?.modelVersion).toBe("strong@2");

    // ANTI-FALSE-HIT: the runtime's cache-first probe before a cold miss matches all five key fields.
    const probe = (k: CacheKey) =>
      cached.find(
        (a) =>
          a.cacheKey?.intent === k.intent &&
          a.cacheKey?.dataVersion === k.dataVersion &&
          a.cacheKey?.modelVersion === k.modelVersion &&
          a.cacheKey?.seed === k.seed &&
          a.cacheKey?.kitVersion === k.kitVersion,
      );
    // A subsequent BASE-model request (modelVersion "base@1") does NOT hit the escalated artifact …
    expect(probe(BASE_KEY)).toBeUndefined();
    // … but a request that re-derives the escalated model-version ("strong@2") DOES.
    expect(probe({ ...BASE_KEY, modelVersion: "strong@2" })).toBeDefined();
  });

  it("the DEFAULT (temperature-only) `ever.yml` policy keys the heal IDENTICALLY to base — byte-for-byte regression guard", async () => {
    // No heal block declared ⇒ the loader returns the temperature-only default (bump OFF). A heal under
    // it must key under the BASE model, indistinguishable from a first-pass artifact (FR-009a).
    const loaded = loadHealPolicy(undefined);
    expect(loaded.policy.modelBumpEnabled).toBe(false);

    const { deps, cached } = makeHealDeps();
    const ctx: HealContext = {
      budget: { maxAttempts: loaded.maxAttempts, requestBudget: unboundedBudget },
      policy: loaded.policy,
      profile: PROFILE,
      seed: "seed-1",
      routeId: "/careers/staff-engineer",
      baseModel: BASE_MODEL,
    };

    const out = await createHealController(deps).heal(INTENT, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    // The healed key is byte-for-byte the first-pass key — the temperature-only heal never touched it.
    expect(out.artifact.cacheKey).toEqual(BASE_KEY);
    expect(out.artifact.cacheKey?.modelVersion).toBe("base@1");
    expect(cached[0]?.cacheKey).toEqual(BASE_KEY);
  });

  it("on exhaustion the REAL kit fallback seam renders the kit's own never-broken safe markup (FR-007)", async () => {
    // A persistently-failing gate drives the loop to exhaustion; the REAL createKitFallbackSeam must
    // return RENDERED inert safe HTML (not a bare descriptor) — the kit's never-broken contract.
    const loaded = loadHealPolicy({ maxAttempts: 2, escalation: { baseTemperature: 0.2, temperatureStep: 0.1 } });
    const { deps } = makeHealDeps();
    const alwaysFail: HealControllerDeps = {
      ...deps,
      policyGate: { gate: async () => ({ ok: false as const, error: GATE_ERROR }) },
    };
    const ctx: HealContext = {
      budget: { maxAttempts: loaded.maxAttempts, requestBudget: unboundedBudget },
      policy: loaded.policy,
      profile: PROFILE,
      seed: "seed-1",
      routeId: "/careers/staff-engineer",
      baseModel: BASE_MODEL,
    };
    const out = await createHealController(alwaysFail).heal(INTENT, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind !== "fallback") throw new Error("expected fallback");
    // The REAL kit fallback rendered inert safe markup — never broken code, never an empty stub.
    expect(typeof out.fallback.html).toBe("string");
    expect(out.fallback.html && out.fallback.html.length).toBeGreaterThan(0);
    expect(out.fallback.html).not.toContain("<script");
  });
});
