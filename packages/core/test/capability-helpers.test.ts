/**
 * @ever-zero/core — direct unit coverage for the honest-capability constructor helpers and the
 * runtime-provider barrel re-export (035 FR-013).
 *
 * The capabilities suite drives `createNativeRuntime` / fake guests, but never the standalone
 * `provided()` / `notProvided()` constructors directly (so `provided()` was uncovered), nor the
 * `runtimeArtifactStatus` value re-exported through `runtime-provider.ts` (the only non-type export
 * of that barrel, otherwise unevaluated). Both are exercised here against observable output.
 */
import { describe, it, expect } from 'vitest';
import { provided, notProvided } from '../src/runtime/capabilities.js';
import {
  runtimeArtifactStatus,
  type CapabilityState,
} from '../src/runtime/runtime-provider.js';

describe('capability constructors — provided() / notProvided()', () => {
  it('notProvided() yields a typed { provided:false } with optional reason', () => {
    expect(notProvided()).toEqual({ provided: false });
    expect(notProvided('no sessions here')).toEqual({ provided: false, reason: 'no sessions here' });
  });

  it('provided() yields a typed { provided:true } with optional detail', () => {
    const bare: CapabilityState = provided();
    expect(bare).toEqual({ provided: true });
    expect(provided({ durable: true })).toEqual({ provided: true, detail: { durable: true } });
  });
});

describe('runtime-provider barrel re-exports the runtimeArtifactStatus value', () => {
  it('re-exports a callable runtimeArtifactStatus from runtime-provider.js', () => {
    expect(typeof runtimeArtifactStatus).toBe('function');
  });
});
