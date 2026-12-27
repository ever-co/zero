/**
 * The remaining REAL input-validation guard branches in @ever-zero/plugin's authoring
 * helpers. Every helper is a typed-identity builder that does NO work for well-formed input; these
 * assert the additive guards that turn malformed input into an immediate, clearly-attributed
 * `TypeError` at the authoring site (instead of a latent runtime failure far from the source).
 *
 * `validation.test.ts` already covers the common malformed cases; this file fills the specific
 * defensive branches it left untaken (measured uncovered under --coverage):
 *   - placement.ts definePlacementOptIn / definePlacementPolicy null & non-object guards
 *     (+ the `=== null ? 'null' : typeof x` message ternaries, both sides);
 *   - placement.ts definePlacementPolicy / assertAllowedProfiles non-ARRAY allowlist guards;
 *   - define-plugin.ts the non-null-non-object message branch (`typeof plugin`);
 *   - tokens.ts describeId's `null` message branch (defineToken/definePoint(null)).
 *
 * These call the REAL exported helpers with bad input and assert the throw — never a mutant/no-op.
 */

import { describe, expect, it } from 'vitest';
import {
  definePlugin,
  defineToken,
  definePoint,
  definePlacementOptIn,
  definePlacementPolicy,
  PLACEMENT_FLOOR,
} from '../src/index.js';

type OptInArg = Parameters<typeof definePlacementOptIn>[0];
type PolicyArg = Parameters<typeof definePlacementPolicy>[0];

describe('definePlacementOptIn — null / non-object guard (placement.ts 207-213)', () => {
  it('throws a TypeError naming "null" when passed null', () => {
    // The `=== null` branch + the `'null'` side of the message ternary.
    expect(() => definePlacementOptIn(null as unknown as OptInArg)).toThrow(TypeError);
    expect(() => definePlacementOptIn(null as unknown as OptInArg)).toThrow(/requires an opt-in object/);
    expect(() => definePlacementOptIn(null as unknown as OptInArg)).toThrow(/got null/);
  });

  it('throws a TypeError naming the typeof when passed a non-object (string)', () => {
    // The `typeof optIn !== 'object'` branch + the `typeof optIn` side of the message ternary.
    expect(() => definePlacementOptIn('client' as unknown as OptInArg)).toThrow(/requires an opt-in object/);
    expect(() => definePlacementOptIn('client' as unknown as OptInArg)).toThrow(/got string/);
  });

  it('throws when passed a number (a second non-object shape)', () => {
    expect(() => definePlacementOptIn(7 as unknown as OptInArg)).toThrow(/got number/);
  });
});

describe('definePlacementOptIn — non-array allowedExecutionProfiles (assertAllowedProfiles 287-289)', () => {
  it('throws when allowedExecutionProfiles is present but not an array', () => {
    // Reaches assertAllowedProfiles with a defined-but-non-array value (the opt-in path does NOT
    // pre-check Array.isArray, so this is the branch that fires the "must be an array" guard).
    expect(() =>
      definePlacementOptIn({
        placement: 'client',
        allowedExecutionProfiles: 'standard',
      } as unknown as OptInArg),
    ).toThrow(/allowedExecutionProfiles must be an array/);
  });

  it('accepts an undefined allowedExecutionProfiles (the early-return short-circuit)', () => {
    const optIn = { placement: 'client' as const };
    expect(definePlacementOptIn(optIn)).toBe(optIn);
  });
});

describe('definePlacementPolicy — null / non-object guard (placement.ts 253-259)', () => {
  it('throws a TypeError naming "null" when passed null', () => {
    expect(() => definePlacementPolicy(null as unknown as PolicyArg)).toThrow(TypeError);
    expect(() => definePlacementPolicy(null as unknown as PolicyArg)).toThrow(/requires a policy object/);
    expect(() => definePlacementPolicy(null as unknown as PolicyArg)).toThrow(/got null/);
  });

  it('throws a TypeError naming the typeof when passed a non-object (string)', () => {
    expect(() => definePlacementPolicy('deny' as unknown as PolicyArg)).toThrow(/requires a policy object/);
    expect(() => definePlacementPolicy('deny' as unknown as PolicyArg)).toThrow(/got string/);
  });
});

describe('definePlacementPolicy — non-array allowedExecutionProfiles (placement.ts 267-269)', () => {
  it('throws when allowedExecutionProfiles is not an array (the policy-path Array.isArray guard)', () => {
    const badProfiles = {
      clientExecution: 'deny',
      allowedExecutionProfiles: 'standard', // not an array
      placementFloor: PLACEMENT_FLOOR,
    } as unknown as PolicyArg;
    expect(() => definePlacementPolicy(badProfiles)).toThrow(/needs an `allowedExecutionProfiles` array/);
  });

  it('throws when placementFloor is null (the floor null/non-object guard)', () => {
    const nullFloor = {
      clientExecution: 'deny',
      allowedExecutionProfiles: [],
      placementFloor: null,
    } as unknown as PolicyArg;
    expect(() => definePlacementPolicy(nullFloor)).toThrow(/needs a `placementFloor`/);
  });
});

describe('definePlugin — non-null non-object message branch (define-plugin.ts:43)', () => {
  it('throws naming the typeof when passed a number (the `typeof plugin` side of the ternary)', () => {
    expect(() => definePlugin(42 as never)).toThrow(/requires a plugin object/);
    expect(() => definePlugin(42 as never)).toThrow(/got number/);
  });

  it('throws naming "null" when passed null (the `null` side of the ternary)', () => {
    expect(() => definePlugin(null as never)).toThrow(/got null/);
  });
});

describe('defineToken / definePoint — describeId null branch (tokens.ts:96)', () => {
  it('defineToken(null) throws naming "null" (the id === null ? "null" message branch)', () => {
    expect(() => defineToken(null as unknown as string)).toThrow(TypeError);
    expect(() => defineToken(null as unknown as string)).toThrow(/non-empty string/);
    expect(() => defineToken(null as unknown as string)).toThrow(/got null/);
  });

  it('definePoint(null) throws naming "null" as well', () => {
    expect(() => definePoint(null as unknown as string)).toThrow(/got null/);
  });

  it('defineToken(42) reports the typeof (the non-string, non-null message branch)', () => {
    expect(() => defineToken(42 as unknown as string)).toThrow(/got number/);
  });
});
