/**
 * Decision B, the FLAG half — partial-fail "still generating" (030).
 *
 * The plugin owns FLAGGING a partially-failed background-built block as still-generating
 * (`_generating: true`) so `@ever-zero/kit-html` can surface the optional inert indicator (a tiny animated
 * `0` by default). Exercised here: the build-state predicate ({@link isStillGenerating}) maps a
 * `'building'`/`'fell-back'` `BuildOutcome` to the marker and a `'live'` one to NO marker; the marker
 * setter is additive + pure (every other field preserved); the convenience ties outcome → marker.
 *
 * Creds-free: no model, no network, no filesystem — pure functions over the recorded build OUTCOME.
 */

import { describe, it, expect } from 'vitest';
import {
  isStillGenerating,
  markStillGenerating,
  markStillGeneratingFor,
} from '../src/incomplete.js';
import type { IncompleteBlock } from '../src/incomplete.js';
import type { BuildOutcome } from '@ever-zero/runtime';

const building: BuildOutcome = { state: 'building' };
const fellBack: BuildOutcome = { state: 'fell-back', via: 'tier2-template', reason: 'budget' };
const live: BuildOutcome = { state: 'live', tier: 2 };

describe("Decision B (flag) — isStillGenerating maps the build outcome", () => {
  it('a building route is still-generating (skeleton served, retrying)', () => {
    expect(isStillGenerating(building)).toBe(true);
  });

  it('a fell-back route is still-generating (safe Tier-2 served while it retries)', () => {
    expect(isStillGenerating(fellBack)).toBe(true);
  });

  it('a live (complete) route is NOT still-generating', () => {
    expect(isStillGenerating(live)).toBe(false);
  });
});

describe('Decision B (flag) — markStillGenerating sets the additive _generating marker', () => {
  it('flags a block _generating: true while preserving every other field', () => {
    const block: IncompleteBlock = { component: 'JobCard', _extra: 7 } as IncompleteBlock;
    const flagged = markStillGenerating(block);
    expect(flagged._generating).toBe(true);
    // additive: the original fields survive untouched, and the source object is not mutated.
    expect(flagged.component).toBe('JobCard');
    expect((flagged as Record<string, unknown>)._extra).toBe(7);
    expect(block._generating).toBeUndefined();
  });

  it('is idempotent in effect (flagging an already-flagged block stays flagged)', () => {
    const once = markStillGenerating({ component: 'Hero' });
    const twice = markStillGenerating(once);
    expect(twice._generating).toBe(true);
    expect(twice.component).toBe('Hero');
  });

  it('produces exactly the marker the kit reads (a UINode-shaped object)', () => {
    // The marker is the SAME `_generating` field `@ever-zero/kit-html`'s UINode carries — a kit node shape
    // (component/props) flows through unchanged but now flagged.
    const node = { component: 'Section', props: { title: 'Roles' } };
    const flagged = markStillGenerating(node);
    expect(flagged).toMatchObject({ component: 'Section', props: { title: 'Roles' }, _generating: true });
  });
});

describe('Decision B (flag) — markStillGeneratingFor ties the build outcome to the marker', () => {
  it('flags the block when the outcome is still-generating', () => {
    const flagged = markStillGeneratingFor({ component: 'JobCard' }, fellBack);
    expect(flagged._generating).toBe(true);
  });

  it('leaves the block UNCHANGED when the outcome is live (no marker on a complete route)', () => {
    const block = { component: 'JobCard' };
    const out = markStillGeneratingFor(block, live);
    expect(out._generating).toBeUndefined();
    expect(out).toBe(block); // same reference — untouched
  });
});
