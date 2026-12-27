/**
 * Governance: the budget-out "simplified view" FLAG (029 #3, Decision A,
 * runtime half) + the OSS-only-defaults runtime sandbox MIRROR fix (Decision C).
 *
 * A · A budget-exhausted Tier-2 fallback must be FLAGGED degraded — `evaluateBudget` returns
 *     `degraded: "simplified"` on a breach (the runtime "flagging the served outcome/metadata"), and
 *     `simplifiedViewMeta()` produces the `{ degraded: "simplified" }` fragment a project/persist stage
 *     stamps onto the served plan's `meta` (the kit then surfaces the subtle indicator). A within-budget
 *     decision carries NO `degraded` (nothing to flag) — the flag is purely additive.
 * C · The runtime placement MIRROR's default server-sandbox backend is the OSS `node:vm`, matching
 *     `@ever-zero/core`'s `DEFAULT_SERVER_SANDBOX_BACKEND` — NOT the commercial `vercel-sandbox` (the prior
 *     default that violated the OSS-only-defaults rule). `vercel-sandbox` stays a legal OPT-IN value.
 *
 * Creds-free, no network, no model: pure decision + constant assertions over the exported surface.
 */

import { describe, it, expect } from 'vitest';
import {
  // Decision A (runtime half)
  evaluateBudget,
  simplifiedViewMeta,
  InMemorySpendMeter,
  RenderTier,
  // Decision C (OSS-only-defaults mirror)
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
} from '../src/index.js';
import type { Budget, BudgetDecision, RenderDegradation, ServerSandboxBackend } from '../src/index.js';

const cap = (scope: Budget['scope'], capUsd: number): Budget => ({
  scope,
  capUsd,
  onBreach: 'degrade-cheap-tier',
});

describe('Decision A (runtime) — budget-out "simplified view" flag (029 #3)', () => {
  it('FLAGS the served outcome degraded:"simplified" when a budget breaches (degrade-cheap-tier)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('route:/jobs', 2.0);
    const d: BudgetDecision = evaluateBudget([cap('route', 1.0)], { route: '/jobs' }, meter);
    // The runtime already degrades to the safe cheaper tier — unchanged behavior …
    expect(d.allowSynthesis).toBe(false);
    expect(d.maxTier).toBe(RenderTier.CachedGen);
    expect(d.reason).toBe('degrade-cheap-tier');
    // … and now ALSO carries the additive degradation FLAG the kit surfaces.
    expect(d.degraded).toBe('simplified');
  });

  it('does NOT flag a within-budget decision (nothing degraded → no indicator)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('route:/jobs', 0.25);
    const d = evaluateBudget([cap('route', 1.0)], { route: '/jobs' }, meter);
    expect(d.allowSynthesis).toBe(true);
    expect(d.reason).toBe('within-budget');
    expect(d.degraded).toBeUndefined();
  });

  it('with no caps configured, synthesis is allowed and the flag is absent', () => {
    const d = evaluateBudget([], { client: 'c1', route: '/jobs' }, new InMemorySpendMeter());
    expect(d.allowSynthesis).toBe(true);
    expect(d.degraded).toBeUndefined();
  });

  it('simplifiedViewMeta() produces the additive { degraded: "simplified" } stamp for the served plan', () => {
    const meta = simplifiedViewMeta();
    expect(meta).toEqual({ degraded: 'simplified' });
    // It is the SAME marker value the breach decision carries (one source of truth).
    const v: RenderDegradation = meta.degraded;
    expect(v).toBe('simplified');
  });
});

describe('Decision C — runtime sandbox MIRROR OSS-only-default (node:vm, not vercel)', () => {
  it('the default server-sandbox backend is the OSS node:vm (matching @ever-zero/core)', () => {
    const backend: ServerSandboxBackend = DEFAULT_SERVER_SANDBOX_BACKEND;
    expect(backend).toBe('node:vm');
    // It must NOT be the commercial vercel default the mirror previously declared.
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).not.toBe('vercel-sandbox');
  });

  it('the default is NEVER a member of the commercial opt-in set (the OSS-only-defaults invariant)', () => {
    expect(isCommercialOptInBackend(DEFAULT_SERVER_SANDBOX_BACKEND)).toBe(false);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).not.toContain(DEFAULT_SERVER_SANDBOX_BACKEND);
  });

  it('vercel-sandbox remains a legal OPT-IN backend, flagged commercial (additive, not removed)', () => {
    // Still assignable to the open union (a deployment may opt in) …
    const optIn: ServerSandboxBackend = 'vercel-sandbox';
    expect(optIn).toBe('vercel-sandbox');
    // … and correctly classified as commercial opt-in only.
    expect(isCommercialOptInBackend('vercel-sandbox')).toBe(true);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).toContain('vercel-sandbox');
  });

  it('node:vm and the other OSS backends are NOT commercial opt-in', () => {
    expect(isCommercialOptInBackend('node:vm')).toBe(false);
    expect(isCommercialOptInBackend('quickjs-wasm')).toBe(false);
    expect(isCommercialOptInBackend('ses')).toBe(false);
  });
});
