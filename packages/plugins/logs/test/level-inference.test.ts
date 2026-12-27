/**
 * 050 FR-010 / NFR-002 (invariant I5): the default `LogLevelInference` is CONSERVATIVE —
 * stderr → warn, stdout → info, unknown/merged → info — and NEVER manufactures `error` from
 * message-text matching (no hallucinated severity, Principle 5).
 */

import { describe, expect, it } from 'vitest';
import { createDefaultLevelInference, defaultLevelInference } from '../src/level-inference.js';

describe('default LogLevelInference (FR-010 shipped default)', () => {
  it('stderr → warn, stdout → info, unknown → info', () => {
    expect(defaultLevelInference.infer({ stream: 'stderr', text: 'something happened' })).toBe('warn');
    expect(defaultLevelInference.infer({ stream: 'stdout', text: 'listening on 3000' })).toBe('info');
    expect(defaultLevelInference.infer({ text: 'merged stream chunk' })).toBe('info');
  });

  it('NEVER fabricates error from message text (I5 — the anti-hallucination rule)', () => {
    // A stdout/unknown chunk that SAYS "error" is still not an error-level fact.
    expect(defaultLevelInference.infer({ stream: 'stdout', text: 'error: fake alarm printed' })).toBe('info');
    expect(defaultLevelInference.infer({ text: 'FATAL ERROR text in a merged chunk' })).toBe('info');
    // Even stderr stays at the configured conservative default, not 'error'.
    expect(defaultLevelInference.infer({ stream: 'stderr', text: 'error: real diagnostics' })).toBe('warn');
  });

  it('the seam is configurable without changing callers (the Governance swap point)', () => {
    const strict = createDefaultLevelInference({ stderrLevel: 'error', unknownStreamDefault: 'debug' });
    expect(strict.infer({ stream: 'stderr', text: 'x' })).toBe('error');
    expect(strict.infer({ text: 'x' })).toBe('debug');
    expect(strict.infer({ stream: 'stdout', text: 'x' })).toBe('info');
  });
});
