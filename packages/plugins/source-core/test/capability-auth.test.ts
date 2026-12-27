/**
 * Unit coverage for the DataSource base: operations advertisement + explicit refusal (FR-011/FR-024),
 * by-reference credential resolution (FR-020), and provenance stamping (Principle 5, NFR-006).
 */
import { describe, expect, it } from 'vitest';

import {
  advertise,
  makeProvenance,
  MissingSecretError,
  optionalSecret,
  refuse,
  requireSecret,
  supports,
  UnsupportedOperationError,
} from '../src/index.js';

describe('capability advertisement + refusal (FR-011)', () => {
  it('advertise builds an immutable operations set; supports checks membership', () => {
    const ops = advertise('query', 'import');
    expect(supports(ops, 'query')).toBe(true);
    expect(supports(ops, 'import')).toBe(true);
    expect(supports(ops, 'subscribe')).toBe(false);
  });

  it('refuse rejects EXPLICITLY with a typed error (never a silent no-op)', async () => {
    await expect(refuse('postgres', 'import')).rejects.toBeInstanceOf(UnsupportedOperationError);
    await expect(refuse('postgres', 'import')).rejects.toThrow(/does not advertise operation 'import'/);
  });
});

describe('by-reference credentials (FR-020)', () => {
  it('requireSecret returns the value, or throws MissingSecretError (fails closed)', () => {
    expect(requireSecret((n) => (n === 'DB' ? 'postgres://x' : undefined), 'DB', 'pg')).toBe('postgres://x');
    expect(() => requireSecret(() => undefined, 'DB', 'pg')).toThrow(MissingSecretError);
    // An EMPTY string reads as unset — a blank env var never passes as a credential.
    expect(() => requireSecret(() => '', 'DB', 'pg')).toThrow(MissingSecretError);
  });

  it('optionalSecret returns undefined for unset/empty', () => {
    expect(optionalSecret((n) => (n === 'T' ? 'tok' : undefined), 'T')).toBe('tok');
    expect(optionalSecret(() => undefined, 'T')).toBeUndefined();
    expect(optionalSecret(() => '', 'T')).toBeUndefined();
  });
});

describe('provenance (Principle 5)', () => {
  it('stamps source + ISO timestamp + optional detail (clock injectable)', () => {
    const p = makeProvenance('typesense', { collection: 'docs' }, () => new Date('2026-07-04T00:00:00.000Z'));
    expect(p).toEqual({
      source: 'typesense',
      retrievedAt: '2026-07-04T00:00:00.000Z',
      detail: { collection: 'docs' },
    });
    // No detail → omitted, not undefined.
    expect('detail' in makeProvenance('s', undefined, () => new Date(0))).toBe(false);
  });
});
