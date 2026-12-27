/**
 * Governance Decision 1 — opt-in stronger-model bump on the LAST self-heal attempt only (029, §9.3,
 * FR-005/FR-005a/FR-009a; Spec Clarification #1/#5).
 *
 * Exercises the REAL config seam + the REAL bounded heal controller (every model/transpile/gate/
 * sandbox/cache/fallback/budget/events edge is an in-process fake — no live model, creds-free):
 *
 *  - the config flag `synthesis.escalation.modelBumpOnLastAttempt` maps onto the EscalationPolicy the
 *    loop honors — DEFAULT OFF reproduces today's deterministic behavior (same model EVERY attempt);
 *  - ON, only the FINAL permitted attempt escalates to the configured stronger model; earlier
 *    attempts stay on the base model;
 *  - the determinism trade-off (the opt-in cost): when the bump produces the passing artifact the
 *    ESCALATED model-version is recorded in the §10 cache key, so a base-model request would miss it
 *    (FR-009a) — and the cached entry keys identically to the served outcome.
 */

import { describe, it, expect, vi } from "vitest";
import {
  createHealController,
  escalationPolicyFromConfig,
  DEFAULT_ESCALATION,
  paramsFor,
  modelBumped,
  passOutcome,
  transpileError,
} from "../src/index.js";
import type {
  CompileError,
  EscalationPolicy,
  HealContext,
  HealControllerDeps,
  HealedArtifact,
  ModelRef,
  RequestBudgetHandle,
  SafeFallback,
  Tier3Intent,
} from "../src/index.js";

const INTENT: Tier3Intent = { id: "page-jobs" };
const BASE: ModelRef = { id: "base", version: "1" };
const STRONG: ModelRef = { id: "strong", version: "2" };

function looseBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => 10_000, remainingCost: () => 1 };
}

function artifact(over: Partial<HealedArtifact> = {}): HealedArtifact {
  return {
    compiledJs: "export const C = () => null;",
    healed: false,
    attempts: 1,
    // The §10 cache key the cache stage computed — note modelVersion === the BASE version here.
    cacheKey: { intent: "page-jobs", dataVersion: "dv0", modelVersion: "1", seed: "s", kitVersion: "k0" },
    ...over,
  };
}

/**
 * Wire a HealControllerDeps whose seams are fakes. `failuresByAttempt[k-1]` is the error returned on
 * attempt k (undefined ⇒ that attempt passes). `onParams` records the model each attempt generated
 * under, so a test can assert WHICH model the final attempt used.
 */
function makeDeps(opts: {
  failuresByAttempt: (CompileError | undefined)[];
  onModel?: (model: ModelRef) => void;
  fallback?: SafeFallback;
}): { deps: HealControllerDeps; put: ReturnType<typeof vi.fn> } {
  let pending: CompileError | undefined;
  const put = vi.fn(async () => {});
  let genIndex = 0;
  let stageIndex = 0;

  const deps: HealControllerDeps = {
    regenerate: {
      async generate(_i, params) {
        opts.onModel?.(params.model);
        genIndex += 1;
        return `source-attempt-${genIndex}`;
      },
    },
    transpile: {
      async transpile(js: string) {
        const f = opts.failuresByAttempt[stageIndex++];
        if (f && f.stage === "transpile") return { ok: false, error: f };
        if (f) pending = f;
        return { ok: true, js };
      },
    },
    policyGate: {
      async gate() {
        if (pending && pending.stage === "validate") {
          const e = pending;
          pending = undefined;
          return { ok: false, error: e };
        }
        return { ok: true };
      },
    },
    sandbox: {
      async load(js: string) {
        if (pending && pending.stage === "sandbox-load") {
          const e = pending;
          pending = undefined;
          return { ok: false, error: e };
        }
        return { ok: true, artifact: artifact({ compiledJs: js }) };
      },
    },
    cache: { put },
    fallback: {
      async select(_i, reason) {
        return opts.fallback ?? { kind: "tier-2-template", templateId: "jobs-tmpl", reason };
      },
    },
    emit: () => {},
  };
  return { deps, put };
}

function ctx(policy: EscalationPolicy, maxAttempts = 3): HealContext {
  return {
    budget: { maxAttempts, requestBudget: looseBudget() },
    policy,
    profile: { name: "strict" },
    seed: "seed-1",
    routeId: "/jobs",
  };
}

describe("Decision 1 · escalationPolicyFromConfig — the governance flag → policy mapping", () => {
  it("no config / empty config ⇒ DEFAULT_ESCALATION (temp-only, NO model bump — unchanged default)", () => {
    expect(escalationPolicyFromConfig()).toEqual(DEFAULT_ESCALATION);
    expect(escalationPolicyFromConfig({})).toEqual(DEFAULT_ESCALATION);
    expect(escalationPolicyFromConfig({ escalation: {} })).toEqual(DEFAULT_ESCALATION);
    // default keeps the bump OFF
    expect(escalationPolicyFromConfig({ escalation: {} }).modelBumpEnabled).toBe(false);
  });

  it("modelBumpOnLastAttempt:false keeps the bump OFF even when a stronger model is supplied", () => {
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: false, strongerModel: STRONG },
    });
    expect(policy.modelBumpEnabled).toBe(false);
    expect(policy.finalAttemptModel).toBeUndefined();
  });

  it("modelBumpOnLastAttempt:true + a stronger model ⇒ the bump is ENABLED and targets that model", () => {
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    expect(policy.modelBumpEnabled).toBe(true);
    expect(policy.finalAttemptModel).toEqual(STRONG);
  });

  it("opting in WITHOUT naming a stronger model is INERT (stays deterministic on the base model)", () => {
    const policy = escalationPolicyFromConfig({ escalation: { modelBumpOnLastAttempt: true } });
    expect(policy.modelBumpEnabled).toBe(false);
    expect(policy.finalAttemptModel).toBeUndefined();
  });

  it("carries through custom temperatures; coerces non-finite knobs to the defaults", () => {
    const policy = escalationPolicyFromConfig({
      escalation: { baseTemperature: 0.5, temperatureStep: 0.25 },
    });
    expect(policy.baseTemperature).toBeCloseTo(0.5);
    expect(policy.temperatureStep).toBeCloseTo(0.25);
    const coerced = escalationPolicyFromConfig({
      escalation: { baseTemperature: Number.NaN, temperatureStep: Number.POSITIVE_INFINITY },
    });
    expect(coerced.baseTemperature).toBeCloseTo(DEFAULT_ESCALATION.baseTemperature);
    expect(coerced.temperatureStep).toBeCloseTo(DEFAULT_ESCALATION.temperatureStep);
  });
});

describe("Decision 1 · flag OFF ⇒ same model on EVERY attempt (deterministic, unchanged)", () => {
  it("paramsFor keeps the base model on the final attempt under the default policy", () => {
    const policy = escalationPolicyFromConfig({ escalation: { modelBumpOnLastAttempt: false } });
    expect(paramsFor(policy, 1, 3, BASE).model).toEqual(BASE);
    expect(paramsFor(policy, 2, 3, BASE).model).toEqual(BASE);
    expect(paramsFor(policy, 3, 3, BASE).model).toEqual(BASE); // final attempt: STILL base
    expect(modelBumped(policy, 3, 3)).toBe(false);
  });

  it("through the controller: every generate runs on the base model; the key is NOT escalated", async () => {
    const models: ModelRef[] = [];
    const err = transpileError("Unexpected token at line 3", { line: 3, column: 5 });
    const { deps, put } = makeDeps({
      failuresByAttempt: [err, err, undefined], // heal succeeds on attempt 3 (the final one)
      onModel: (m) => models.push(m),
    });
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: false, strongerModel: STRONG },
    });
    const out = await createHealController(deps, BASE).heal(INTENT, ctx(policy, 3));
    expect(out.kind).toBe("healed");
    // all three attempts (including the final) ran on the base model — deterministic.
    expect(models).toEqual([BASE, BASE, BASE]);
    if (out.kind === "healed") {
      // key unchanged: the healed artifact still keys under the BASE model-version (reproducible).
      expect(out.artifact.cacheKey.modelVersion).toBe(BASE.version);
    }
    // the cached entry is the SAME artifact the outcome serves (keys identically).
    expect(put).toHaveBeenCalledOnce();
    const cached = put.mock.calls[0]![0] as HealedArtifact;
    expect(cached.cacheKey.modelVersion).toBe(BASE.version);
  });
});

describe("Decision 1 · flag ON ⇒ ONLY the LAST attempt uses the escalation model", () => {
  it("paramsFor escalates the model on the final attempt only", () => {
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    expect(paramsFor(policy, 1, 3, BASE).model).toEqual(BASE); // first
    expect(paramsFor(policy, 2, 3, BASE).model).toEqual(BASE); // middle — NOT escalated
    expect(paramsFor(policy, 3, 3, BASE).model).toEqual(STRONG); // final — escalated
    expect(modelBumped(policy, 3, 3)).toBe(true);
  });

  it("through the controller: earlier attempts use base, the final attempt uses STRONG", async () => {
    const models: ModelRef[] = [];
    const err = transpileError("Unexpected token at line 3", { line: 3, column: 5 });
    const { deps } = makeDeps({
      failuresByAttempt: [err, err, undefined], // fails twice, heals on the final (3rd) attempt
      onModel: (m) => models.push(m),
    });
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    const out = await createHealController(deps, BASE).heal(INTENT, ctx(policy, 3));
    expect(out.kind).toBe("healed");
    // attempts 1 + 2 on base; attempt 3 (the LAST) on the stronger model.
    expect(models).toEqual([BASE, BASE, STRONG]);
  });

  it("the opt-in cost: a bump-healed artifact keys under the ESCALATED model-version (FR-009a)", async () => {
    const err = transpileError("Unexpected token at line 3", { line: 3, column: 5 });
    const { deps, put } = makeDeps({
      failuresByAttempt: [err, err, undefined], // heals on the final attempt (which is escalated)
    });
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    const out = await createHealController(deps, BASE).heal(INTENT, ctx(policy, 3));
    expect(out.kind).toBe("healed");
    if (out.kind === "healed") {
      // the artifact is pinned to the ESCALATED model-version, NOT the base — so a base-model request
      // (modelVersion "1") would MISS this entry. Reproducibility under the base model is intentionally
      // not preserved (the documented opt-in cost).
      expect(out.artifact.cacheKey.modelVersion).toBe(STRONG.version);
      expect(out.artifact.cacheKey.modelVersion).not.toBe(BASE.version);
    }
    // the CACHED artifact keys identically to the served outcome (no split-brain).
    const cached = put.mock.calls[0]![0] as HealedArtifact;
    expect(cached.cacheKey.modelVersion).toBe(STRONG.version);
  });

  it("a FIRST-PASS success never escalates the key even with the flag on (no bump occurred)", async () => {
    const { deps } = makeDeps({ failuresByAttempt: [undefined] }); // passes on attempt 1
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    const out = await createHealController(deps, BASE).heal(INTENT, ctx(policy, 3));
    expect(out.kind).toBe("first-pass");
    if (out.kind === "first-pass") {
      // attempt 1 is not the final attempt (maxAttempts=3) → no bump → key stays on the base version.
      expect(out.artifact.cacheKey.modelVersion).toBe(BASE.version);
    }
  });

  it("when N=1 (the first pass IS the last attempt), the bump applies and pins the escalated key", async () => {
    const models: ModelRef[] = [];
    const { deps } = makeDeps({ failuresByAttempt: [undefined], onModel: (m) => models.push(m) });
    const policy = escalationPolicyFromConfig({
      escalation: { modelBumpOnLastAttempt: true, strongerModel: STRONG },
    });
    const out = await createHealController(deps, BASE).heal(INTENT, ctx(policy, 1));
    // with a single permitted attempt, that attempt is the final one ⇒ it escalates.
    expect(models).toEqual([STRONG]);
    expect(out.kind).toBe("first-pass");
    if (out.kind === "first-pass") expect(out.artifact.cacheKey.modelVersion).toBe(STRONG.version);
  });
});

describe("Decision 1 · passOutcome escalated-key annotation (unit, FR-009a)", () => {
  it("no escalated version ⇒ the key is untouched (today's reproducible behavior)", () => {
    const out = passOutcome(artifact(), 3);
    if (out.kind === "healed") expect(out.artifact.cacheKey.modelVersion).toBe("1");
  });

  it("an escalated version replaces cacheKey.modelVersion (the opt-in cost)", () => {
    const out = passOutcome(artifact(), 3, "2");
    if (out.kind === "healed") {
      expect(out.artifact.cacheKey.modelVersion).toBe("2");
      // only the model-version changed; the rest of the key is preserved.
      expect(out.artifact.cacheKey.intent).toBe("page-jobs");
      expect(out.artifact.cacheKey.seed).toBe("s");
    }
  });

  it("an escalated version EQUAL to the base version is a no-op (no spurious key rewrite)", () => {
    const out = passOutcome(artifact(), 3, "1"); // same as the base modelVersion
    if (out.kind === "healed") expect(out.artifact.cacheKey.modelVersion).toBe("1");
  });
});
