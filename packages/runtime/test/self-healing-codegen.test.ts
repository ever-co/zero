/**
 * Self-healing Tier-3 compile loop (029-self-healing-codegen, §9.3 / §25 / §58).
 *
 * Exercises the REAL bounded heal controller: generate → transpile → §58 validate → sandbox-load,
 * re-prompted with the EXACT error and escalated params until success OR the dual bound (N AND the
 * §25 budget) is exhausted, then a SAFE fallback (Tier-2 template / DSL) — never broken code. The
 * same immutable profile passes every attempt; a healed artifact is cached + keyed identically to a
 * first-pass one (healed at most once). Every seam (model/transpiler/gate/sandbox/cache/fallback/
 * budget/events) is an in-process fake — no Oxc, no model SDK, no real gate.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  createHealController,
  synthesizeWithHeal,
  runAttempt,
  transpileError,
  validateError,
  sandboxLoadError,
  isRepromptable,
  classifyCompileError,
  DEFAULT_ESCALATION,
  paramsFor,
  modelBumped,
  checkBudget,
  passOutcome,
  fallbackOutcome,
} from '../src/index.js';
import type {
  CompileError,
  HealContext,
  HealControllerDeps,
  HealEvent,
  HealedArtifact,
  RequestBudgetHandle,
  SafeFallback,
  Tier3Intent,
} from '../src/index.js';

const INTENT: Tier3Intent = { id: 'page-jobs' };

function artifact(over: Partial<HealedArtifact> = {}): HealedArtifact {
  return {
    compiledJs: 'export const C = () => null;',
    healed: false,
    attempts: 1,
    cacheKey: { intent: 'page-jobs', dataVersion: 'dv0', modelVersion: 'm0', seed: 's', kitVersion: 'k0' },
    ...over,
  };
}

/** A budget handle that never binds (the §25 budget is generous). */
function looseBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => 10_000, remainingCost: () => 1 };
}

/** Wire a HealControllerDeps whose seams are fakes; `failures` scripts the per-attempt outcomes. */
function makeDeps(opts: {
  /** error to return at the given stage on attempt k (1-based); undefined ⇒ that attempt passes. */
  failuresByAttempt: (CompileError | undefined)[];
  emit?: (e: HealEvent) => void;
  fallback?: SafeFallback;
}): { deps: HealControllerDeps; generate: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn>; feedbacks: (CompileError | undefined)[] } {
  let attempt = 0;
  const feedbacks: (CompileError | undefined)[] = [];
  const generate = vi.fn(async (_i: Tier3Intent, _p: unknown, feedback?: CompileError) => {
    feedbacks.push(feedback);
    return `source-attempt-${++attempt}`;
  });
  const put = vi.fn(async () => {});

  // The transpile/gate/sandbox seams replay the scripted failure for the CURRENT attempt index.
  let stageIndex = 0;
  const nextFailure = (): CompileError | undefined => opts.failuresByAttempt[stageIndex++];

  const deps: HealControllerDeps = {
    regenerate: { generate },
    transpile: {
      async transpile(js: string) {
        const f = nextFailure();
        if (f && f.stage === 'transpile') return { ok: false, error: f };
        // stash the non-transpile failure for the gate/sandbox by re-reading it below
        if (f) pending = f;
        return { ok: true, js };
      },
    },
    policyGate: {
      async gate() {
        if (pending && pending.stage === 'validate') { const e = pending; pending = undefined; return { ok: false, error: e }; }
        return { ok: true };
      },
    },
    sandbox: {
      async load(js: string) {
        if (pending && pending.stage === 'sandbox-load') { const e = pending; pending = undefined; return { ok: false, error: e }; }
        return { ok: true, artifact: artifact({ compiledJs: js }) };
      },
    },
    cache: { put },
    fallback: { async select(_i, reason) { return opts.fallback ?? { kind: 'tier-2-template', templateId: 'jobs-tmpl', reason }; } },
    emit: opts.emit ?? (() => {}),
  };
  let pending: CompileError | undefined;
  return { deps, generate, put, feedbacks };
}

function ctx(maxAttempts = 3, budget = looseBudget()): HealContext {
  return {
    budget: { maxAttempts, requestBudget: budget },
    policy: DEFAULT_ESCALATION,
    profile: { name: 'strict' },
    seed: 'seed-1',
    routeId: '/jobs',
  };
}

describe('the heal controller — bounded retry to a passing artifact (029 §9.3)', () => {
  it('a first-pass success returns first-pass at attempt 1 and caches the artifact (FR-006)', async () => {
    const { deps, generate, put } = makeDeps({ failuresByAttempt: [undefined] });
    const controller = createHealController(deps);
    const out = await controller.heal(INTENT, ctx());
    expect(out.kind).toBe('first-pass');
    expect(out.attempts).toBe(1);
    expect(generate).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledOnce(); // cache + promote (§8)
  });

  it('heals on a retry, re-prompting with the EXACT prior error (FR-002, §9.3 acceptance)', async () => {
    const err = validateError({ message: 'banned identifier eval', ruleId: 'no-eval', rejectReason: 'banned-pattern' });
    const { deps, generate, feedbacks } = makeDeps({ failuresByAttempt: [err, undefined] });
    const controller = createHealController(deps);
    const out = await controller.heal(INTENT, ctx());
    expect(out.kind).toBe('healed');
    if (out.kind === 'healed') {
      expect(out.attempts).toBe(2);
      expect(out.artifact.healed).toBe(true); // provenance marks it healed
    }
    // attempt 1 had no feedback; attempt 2 was re-prompted with the EXACT validate error.
    expect(feedbacks[0]).toBeUndefined();
    expect(feedbacks[1]).toEqual(err);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('escalates temperature each attempt (FR-005): +0.1/iter from the base', async () => {
    const events: HealEvent[] = [];
    const err = transpileError('Unexpected token', { line: 3, column: 5 });
    const { deps } = makeDeps({ failuresByAttempt: [err, undefined], emit: (e) => events.push(e) });
    const controller = createHealController(deps);
    await controller.heal(INTENT, ctx());
    const attempts = events.filter((e) => e.kind === 'attempt' && e.escalation);
    // attempt 1 ran at base 0.2; the healed attempt-2 event records base + step (≈0.3).
    const temps = attempts.map((e) => e.escalation!.temperature);
    expect(temps.length).toBeGreaterThanOrEqual(2);
    expect(temps[0]).toBeCloseTo(0.2);
    // each subsequent attempt nudges temperature up by exactly the policy step (+0.1/iter).
    expect(temps[1]! - temps[0]!).toBeCloseTo(DEFAULT_ESCALATION.temperatureStep);
  });

  it('falls back to a SAFE Tier-2 template after N attempts exhausted — never broken code (FR-007, NFR-001)', async () => {
    const err = sandboxLoadError('module load failed: missing export');
    const { deps, put } = makeDeps({ failuresByAttempt: [err, err, err] });
    const controller = createHealController(deps);
    const out = await controller.heal(INTENT, ctx(3));
    expect(out.kind).toBe('fallback');
    if (out.kind === 'fallback') {
      expect(out.fallback.kind).toBe('tier-2-template');
      expect(out.fallback.reason).toBe('attempts-exhausted');
      expect(out.attempts).toBe(3);
    }
    expect(put).not.toHaveBeenCalled(); // a failing artifact is NEVER cached
  });

  it('stops EARLY on the §25 budget before overrunning (FR-008): budget binds first', async () => {
    const tightBudget: RequestBudgetHandle = { wouldExceed: () => true, remainingMs: () => 0, remainingCost: () => 0 };
    const { deps, generate } = makeDeps({ failuresByAttempt: [undefined] });
    const controller = createHealController(deps);
    const out = await controller.heal(INTENT, ctx(3, tightBudget));
    expect(out.kind).toBe('fallback');
    if (out.kind === 'fallback') expect(out.fallback.reason).toBe('budget-exhausted');
    // the budget short-circuited BEFORE any generation ran.
    expect(generate).not.toHaveBeenCalled();
  });

  it('a degenerate (non-repromptable) error short-circuits to fallback rather than blind resampling', async () => {
    // an empty/generic message is not repromptable — attempt 2 must not blind-resample.
    const generic = transpileError('error');
    const { deps, generate } = makeDeps({ failuresByAttempt: [generic, undefined] });
    const controller = createHealController(deps);
    const out = await controller.heal(INTENT, ctx(3));
    expect(out.kind).toBe('fallback');
    expect(generate).toHaveBeenCalledOnce(); // only attempt 1 ran; no blind resample
  });

  it('synthesizeWithHeal delegates to the controller (the Tier-3 codegen entry, §75.3)', async () => {
    const { deps } = makeDeps({ failuresByAttempt: [undefined] });
    const controller = createHealController(deps);
    const spy = vi.spyOn(controller, 'heal');
    const out = await synthesizeWithHeal(controller, INTENT, ctx());
    expect(spy).toHaveBeenCalledOnce();
    expect(out.kind).toBe('first-pass');
  });
});

describe('runAttempt — one pipeline pass short-circuits at the first failing stage (029 FR-001/003)', () => {
  it('passes all three stages and returns the artifact', async () => {
    const { deps } = makeDeps({ failuresByAttempt: [undefined] });
    const result = await runAttempt({
      intent: INTENT,
      params: { temperature: 0.2, model: { id: 'base', version: '1' } },
      profile: { name: 'strict' },
      deps,
    });
    expect(result.ok).toBe(true);
  });

  it('short-circuits at the validate stage carrying the ruleId (FR-014)', async () => {
    const err = validateError({ message: 'network not allowed', ruleId: 'no-fetch', rejectReason: 'network-not-allowed' });
    const { deps } = makeDeps({ failuresByAttempt: [err] });
    const result = await runAttempt({
      intent: INTENT,
      params: { temperature: 0.2, model: { id: 'base', version: '1' } },
      profile: { name: 'strict' },
      deps,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.stage).toBe('validate');
      expect(result.error.ruleId).toBe('no-fetch');
    }
  });
});

describe('escalation policy — deterministic param sequence (029 FR-005/015)', () => {
  it('attempt 1 = base temp; attempt k = base + (k-1)*step', () => {
    const base = { id: 'base', version: '1' };
    expect(paramsFor(DEFAULT_ESCALATION, 1, 3, base).temperature).toBeCloseTo(0.2);
    expect(paramsFor(DEFAULT_ESCALATION, 2, 3, base).temperature).toBeCloseTo(0.3);
    expect(paramsFor(DEFAULT_ESCALATION, 3, 3, base).temperature).toBeCloseTo(0.4);
  });

  it('NO model bump by default; the final attempt keeps the base model (Clarification #1, off)', () => {
    const base = { id: 'base', version: '1' };
    expect(paramsFor(DEFAULT_ESCALATION, 3, 3, base).model).toEqual(base);
    expect(modelBumped(DEFAULT_ESCALATION, 3, 3)).toBe(false);
  });

  it('a bump applies ONLY on the final attempt when enabled', () => {
    const strong = { id: 'strong', version: '2' };
    const policy = { ...DEFAULT_ESCALATION, modelBumpEnabled: true, finalAttemptModel: strong };
    const base = { id: 'base', version: '1' };
    expect(paramsFor(policy, 2, 3, base).model).toEqual(base); // not final
    expect(paramsFor(policy, 3, 3, base).model).toEqual(strong); // final
    expect(modelBumped(policy, 3, 3)).toBe(true);
  });

  it('the same (policy, attempts) yields the same sequence (deterministic, P3)', () => {
    const base = { id: 'base', version: '1' };
    const seqA = [1, 2, 3].map((i) => paramsFor(DEFAULT_ESCALATION, i, 3, base).temperature);
    const seqB = [1, 2, 3].map((i) => paramsFor(DEFAULT_ESCALATION, i, 3, base).temperature);
    expect(seqA).toEqual(seqB);
  });
});

describe('the dual-bound budget gate (029 §9.3 FR-004/008)', () => {
  const params = { temperature: 0.2, model: { id: 'base', version: '1' } };

  it('proceeds within both bounds', () => {
    expect(checkBudget({ maxAttempts: 3, requestBudget: looseBudget() }, 1, params)).toEqual({ proceed: true });
  });

  it('the budget binds FIRST (a near-miss never runs a generation it cannot afford)', () => {
    const over: RequestBudgetHandle = { wouldExceed: () => true, remainingMs: () => 0, remainingCost: () => 0 };
    expect(checkBudget({ maxAttempts: 3, requestBudget: over }, 1, params)).toEqual({
      proceed: false,
      reason: 'budget-exhausted',
    });
  });

  it('stops on attempts-exhausted when index exceeds maxAttempts', () => {
    expect(checkBudget({ maxAttempts: 3, requestBudget: looseBudget() }, 4, params)).toEqual({
      proceed: false,
      reason: 'attempts-exhausted',
    });
  });
});

describe('compile-error feedback richness (029 FR-002/014)', () => {
  it('a validate error needs a ruleId/rejectReason to be repromptable', () => {
    expect(isRepromptable(validateError({ message: 'banned', ruleId: 'no-eval' }))).toBe(true);
    expect(isRepromptable(validateError({ message: 'banned' }))).toBe(false); // no rule → not repromptable
  });

  it('a generic message is never repromptable (must feed a SPECIFIC error)', () => {
    expect(isRepromptable(transpileError('it failed'))).toBe(false);
    expect(isRepromptable(transpileError(''))).toBe(false);
    expect(isRepromptable(transpileError('Unexpected token at line 3'))).toBe(true);
  });

  it('classify produces a coarse error class for heal-rate analysis (FR-012)', () => {
    expect(classifyCompileError(validateError({ message: 'x', rejectReason: 'banned-pattern' }))).toBe('validate:banned-pattern');
    expect(classifyCompileError(transpileError('Unexpected end of input'))).toBe('transpile:unexpected');
  });
});

describe('outcome construction (029 §10, healed-at-most-once)', () => {
  it('a healed artifact keys IDENTICALLY to a first-pass one (cacheKey unchanged, FR-009)', () => {
    const first = passOutcome(artifact(), 1);
    const healed = passOutcome(artifact(), 3);
    if (first.kind === 'first-pass' && healed.kind === 'healed') {
      // the cache key is unchanged by healing — only provenance differs.
      expect(healed.artifact.cacheKey).toEqual(first.artifact.cacheKey);
      expect(first.artifact.healed).toBe(false);
      expect(healed.artifact.healed).toBe(true);
      expect(healed.artifact.attempts).toBe(3);
    } else {
      throw new Error('unexpected outcome kinds');
    }
  });

  it('fallbackOutcome carries the safe fallback and attempt count', () => {
    const out = fallbackOutcome({ kind: 'constrained-dsl', reason: 'attempts-exhausted' }, 3);
    expect(out.kind).toBe('fallback');
    if (out.kind === 'fallback') expect(out.fallback.kind).toBe('constrained-dsl');
  });
});
