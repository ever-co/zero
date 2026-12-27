/**
 * visibility-policy.test.ts — mutating => "app" + approval; lacking "app" => not app-callable.
 * FR-008, acceptance #5, edge case, quickstart §5.
 */
import { describe, expect, it } from 'vitest';
import { decideVisibility, isAppCallable } from '../src/tools/visibility-policy.js';

describe('decideVisibility — the deterministic policy', () => {
  it('read (mutates:false) => ["model","app"], no approval (FR-008)', () => {
    expect(decideVisibility({ mutates: false })).toEqual({
      visibility: ['model', 'app'],
      requiresHostApproval: false,
    });
  });

  it('mutate (mutates:true) => ["model","app"] WITH host approval (acceptance #5, FR-008)', () => {
    expect(decideVisibility({ mutates: true })).toEqual({
      visibility: ['model', 'app'],
      requiresHostApproval: true,
    });
  });

  it('modelOnly => ["model"] and is NOT app-callable (edge case, FR-008)', () => {
    const decision = decideVisibility({ mutates: false, modelOnly: true });
    expect(decision.visibility).toEqual(['model']);
    expect(isAppCallable(decision.visibility)).toBe(false);
  });

  it('modelOnly wins over mutates (an author keeps it off the app surface)', () => {
    expect(decideVisibility({ mutates: true, modelOnly: true }).visibility).toEqual(['model']);
  });

  it('"app" is present ONLY together with approval for a mutating tool (FR-008)', () => {
    const mutate = decideVisibility({ mutates: true });
    expect(isAppCallable(mutate.visibility)).toBe(true);
    expect(mutate.requiresHostApproval).toBe(true);
  });
});
