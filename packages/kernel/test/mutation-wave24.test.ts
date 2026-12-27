/**
 * Mutation-killing tests for kernel boot-decision seams.
 *
 * Each block was driven by a SURVIVING mutant the existing suites failed to catch:
 *
 *  - SURVIVOR (config/select.ts · Selection.toApplyConfig): the apply-seed an opt-in plugin's
 *    `apply` predicate reads BEFORE the config waterfall (FR-019) had ZERO direct coverage — the
 *    top-level layer mirror, the `providers`/`extensions`/`secrets` presence gates, and the
 *    "don't clobber an existing top-level key" guard (`if (!(layer in cfg))`) were all unasserted.
 *  - SURVIVOR (lifecycle/governance-resolve.ts · source label): the `source` field
 *    (`init.provider !== undefined ? 'selected' : 'native'`) — what `0 why` shows as the governance
 *    binding's origin — was never asserted (tests only checked it was *defined*).
 *
 * Creds-free / offline-deterministic — scripted seam fakes only, no model/network/secrets.
 */
import { describe, it, expect } from 'vitest';
import {
  type GovernancePosture,
  type RiskTier,
  TIER_POSTURE,
} from '@ever-zero/core';
import { Selection } from '../src/config/select.js';
import { resolveGovernance } from '../src/lifecycle/governance-resolve.js';

// ---------------------------------------------------------------------------
// SURVIVOR: Selection.toApplyConfig — the opt-in apply-predicate seed (FR-019).
// ---------------------------------------------------------------------------

describe('Selection.toApplyConfig (apply-predicate seed — FR-019)', () => {
  it('mirrors each selected provider layer at the top level AND under `providers`', () => {
    // Mutant flipping `if (!(layer in cfg))` would drop/garble the top-level mirror a predicate
    // reading `cfg.runtime` directly relies on.
    const sel = new Selection({
      providers: { runtime: 'flue', materialize: 'flue' },
      extensions: [],
    });
    const cfg = sel.toApplyConfig();
    // Both spellings present — the top-level layer AND the providers map.
    expect(cfg.runtime).toBe('flue');
    expect(cfg.materialize).toBe('flue');
    expect(cfg.providers).toEqual({ runtime: 'flue', materialize: 'flue' });
  });

  it('carries `extensions` ONLY when at least one is switched on (presence gate)', () => {
    // Mutant flipping `if (this.enabledExtensions.size > 0)` would emit an empty `extensions: []`
    // (or drop a populated one) — a predicate gating on `extensions:` would mis-decide.
    const none = new Selection({ providers: {}, extensions: [] }).toApplyConfig();
    expect(none.extensions).toBeUndefined();
    expect('extensions' in none).toBe(false);

    const some = new Selection({ providers: {}, extensions: ['graphql', 'rest'] }).toApplyConfig();
    expect(some.extensions).toEqual(['graphql', 'rest']);
  });

  it('carries `secrets` BY NAME only when present, and `providers` only when non-empty', () => {
    const empty = new Selection({ providers: {}, extensions: [] }).toApplyConfig();
    expect(empty.providers).toBeUndefined();
    expect(empty.secrets).toBeUndefined();
    expect(empty).toEqual({}); // a fully empty selection seeds an empty config

    const withSecrets = new Selection({
      providers: { git: 'github' },
      extensions: [],
      secrets: { github: 'env:GITHUB_TOKEN' },
    }).toApplyConfig();
    expect(withSecrets.providers).toEqual({ git: 'github' });
    // secrets ride BY NAME (env reference), never an inlined value (FR-015).
    expect(withSecrets.secrets).toEqual({ github: 'env:GITHUB_TOKEN' });
  });

  it('does NOT overwrite a top-level key already taken by an earlier provider layer', () => {
    // The `if (!(layer in cfg))` guard: if a layer named e.g. `providers` collided, the explicit
    // providers map must still win at the end. We assert the top-level mirror never clobbers the
    // canonical `providers` object.
    const sel = new Selection({ providers: { providers: 'weird', runtime: 'flue' }, extensions: [] });
    const cfg = sel.toApplyConfig();
    // The canonical providers MAP (set last) is the object, not the mirrored scalar.
    expect(cfg.providers).toEqual({ providers: 'weird', runtime: 'flue' });
    expect(cfg.runtime).toBe('flue');
  });
});

// ---------------------------------------------------------------------------
// SURVIVOR: resolveGovernance source label — diagnostics / `0 why` origin.
// ---------------------------------------------------------------------------

describe('resolveGovernance — source label (diagnostics / 0 why)', () => {
  function selectionFor(risk_tier?: string): Selection {
    return new Selection({
      providers: {},
      extensions: [],
      ...(risk_tier !== undefined ? { compliance: { risk_tier } } : {}),
    });
  }

  it("labels the always-on DEFAULT engine 'native' (no plugin bound)", async () => {
    // Mutant flipping `provider !== undefined ? 'selected' : 'native'` would mislabel the default.
    const resolution = await resolveGovernance({ selection: selectionFor('low') });
    expect(resolution.source).toBe('native');
  });

  it("labels an INJECTED GovernanceProvider 'selected'", async () => {
    let calls = 0;
    const provider = {
      resolve(tier: RiskTier): GovernancePosture {
        calls++;
        return TIER_POSTURE[tier];
      },
    };
    const resolution = await resolveGovernance({ selection: selectionFor('low'), provider });
    expect(resolution.source).toBe('selected');
    expect(calls).toBe(1); // the injected provider actually produced the posture
  });
});
