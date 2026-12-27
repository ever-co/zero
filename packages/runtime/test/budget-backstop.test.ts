/**
 * Denial-of-wallet budget backstop (§76.5 / NFR-010) — the cheap-tier-default degrade.
 *
 * The runtime always owns the backstop the budgeted tool loop (027) and the self-healing loop (029)
 * lean on: when any applicable per-scope cap (client / route / global) breaches, DEGRADE to the
 * cheap tier (cap at Tier-1 cached) rather than pay for synthesis. The spend meter is in-memory; no
 * Stripe, no metering vendor.
 */

import { describe, it, expect } from 'vitest';
import { evaluateBudget, scopeKeyFor, InMemorySpendMeter, RenderTier } from '../src/index.js';
import type { Budget } from '../src/index.js';

const cap = (scope: Budget['scope'], capUsd: number): Budget => ({
  scope,
  capUsd,
  onBreach: 'degrade-cheap-tier',
});

describe('evaluateBudget — the cheap-tier backstop (§76.5)', () => {
  it('allows full synthesis when no caps are configured', () => {
    const d = evaluateBudget([], { client: 'c1', route: '/jobs' }, new InMemorySpendMeter());
    expect(d.allowSynthesis).toBe(true);
    expect(d.maxTier).toBe(RenderTier.Synthesis);
    expect(d.reason).toBe('within-budget');
  });

  it('allows synthesis while spend is under the cap', () => {
    const meter = new InMemorySpendMeter();
    meter.add('route:/jobs', 0.5);
    const d = evaluateBudget([cap('route', 1.0)], { route: '/jobs' }, meter);
    expect(d.allowSynthesis).toBe(true);
  });

  it('DEGRADES to Tier-1 cached when a scope breaches its cap (degrade-cheap-tier)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('client:c1', 5.0);
    const d = evaluateBudget([cap('client', 5.0)], { client: 'c1' }, meter);
    expect(d.allowSynthesis).toBe(false);
    expect(d.maxTier).toBe(RenderTier.CachedGen);
    expect(d.reason).toBe('degrade-cheap-tier');
  });

  it('breaches on the GLOBAL scope independent of client/route keys', () => {
    const meter = new InMemorySpendMeter();
    meter.add('global', 100);
    const d = evaluateBudget([cap('global', 100)], {}, meter);
    expect(d.allowSynthesis).toBe(false);
  });

  it('skips a scope whose key is absent from the request', () => {
    const meter = new InMemorySpendMeter();
    meter.add('client:c1', 999);
    // a client cap with NO client key in this request cannot breach.
    const d = evaluateBudget([cap('client', 1)], { route: '/jobs' }, meter);
    expect(d.allowSynthesis).toBe(true);
  });

  it('InMemorySpendMeter accumulates spend per scope key', () => {
    const meter = new InMemorySpendMeter();
    meter.add('global', 1);
    meter.add('global', 2.5);
    expect(meter.spent('global')).toBe(3.5);
    expect(meter.spent('unseen')).toBe(0);
  });
});

describe('evaluateBudget — additive hardening (§76.5)', () => {
  it('attributes WHICH scope + key breached on the decision', () => {
    const meter = new InMemorySpendMeter();
    meter.add('route:/jobs', 2);
    const d = evaluateBudget([cap('route', 1)], { route: '/jobs' }, meter);
    expect(d.allowSynthesis).toBe(false);
    expect(d.breachedScope).toBe('route');
    expect(d.breachedKey).toBe('route:/jobs');
  });

  it('the FIRST breach wins when several scopes are over cap', () => {
    const meter = new InMemorySpendMeter();
    meter.add('client:c1', 10);
    meter.add('global', 10);
    const d = evaluateBudget(
      [cap('client', 5), cap('global', 5)],
      { client: 'c1' },
      meter,
    );
    expect(d.breachedScope).toBe('client'); // declared first
  });

  it('honors a configurable degrade tier (defaults to CachedGen)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('global', 10);
    const d = evaluateBudget([cap('global', 5)], {}, meter, { degradeTier: RenderTier.Prebaked });
    expect(d.maxTier).toBe(RenderTier.Prebaked);
  });

  it('skips a cap that is negative or non-finite (cannot meaningfully bound spend)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('global', 1000);
    const negative: Budget = { scope: 'global', capUsd: -1, onBreach: 'degrade-cheap-tier' };
    expect(evaluateBudget([negative], {}, meter).allowSynthesis).toBe(true);
  });
});

describe('InMemorySpendMeter — guards + reset (§76.5)', () => {
  it('ignores non-finite / non-positive deltas (cannot corrupt or refund the accumulator)', () => {
    const meter = new InMemorySpendMeter();
    meter.add('k', 5);
    meter.add('k', -3); // ignored
    meter.add('k', Number.NaN); // ignored
    meter.add('k', 0); // ignored
    expect(meter.spent('k')).toBe(5);
  });

  it('reset clears one key or all keys', () => {
    const meter = new InMemorySpendMeter();
    meter.add('a', 1);
    meter.add('b', 2);
    meter.reset('a');
    expect(meter.spent('a')).toBe(0);
    expect(meter.spent('b')).toBe(2);
    meter.reset();
    expect(meter.spent('b')).toBe(0);
  });
});

describe('scopeKeyFor — consistent meter keys (§76.5)', () => {
  it('resolves each scope key, or undefined when the identifier is absent', () => {
    expect(scopeKeyFor('client', { client: 'c1' })).toBe('client:c1');
    expect(scopeKeyFor('route', { route: '/jobs' })).toBe('route:/jobs');
    expect(scopeKeyFor('global', {})).toBe('global');
    expect(scopeKeyFor('client', { route: '/x' })).toBeUndefined();
  });
});
