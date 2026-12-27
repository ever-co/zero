/**
 * @ever-zero/source-keystatic — the git-native property (spec 008, FR-016).
 *
 * Keystatic is a Git-backed CMS: its content already lives in the data repo, so this source
 * advertises `query` ONLY and advertises NEITHER `import` NOR `subscribe` — YET it is fully usable:
 * `query()` over a repo-native collection returns branded `Untrusted<>` rows with provenance, and the
 * non-advertised ops refuse EXPLICITLY (a typed `UnsupportedOperationError`, FR-024) rather than being
 * silent no-ops. All tests inject a FAKE `CollectionReader` — no SDK, no filesystem, no credential.
 */

import { describe, expect, it } from 'vitest';

import { isUntrusted, unwrap } from '@ever-zero/core';
import { UnsupportedOperationError } from '@ever-zero/source-core';

import {
  createKeystaticDataSource,
  KeystaticDataSource,
  type CollectionReader,
} from '../src/index.js';

/** A fake repo-native collection reader — deterministic, no filesystem, no creds. */
function fakeReader(
  data: Record<string, Record<string, unknown>[]>,
): CollectionReader {
  return {
    async list(collection: string): Promise<Record<string, unknown>[]> {
      return data[collection] ?? [];
    },
  };
}

const FIXED = () => new Date('2026-07-04T00:00:00.000Z');

describe('KeystaticDataSource — git-native (FR-016)', () => {
  it('advertises query ONLY — not import, not subscribe', () => {
    const src = createKeystaticDataSource({ reader: fakeReader({}), now: FIXED });
    expect(src.operations.has('query')).toBe(true);
    // The git-native property: no import step (facts already in the repo), no external subscribe.
    expect(src.operations.has('import')).toBe(false);
    expect(src.operations.has('subscribe')).toBe(false);
  });

  it('is nonetheless USABLE: query() over a fake reader returns branded rows + provenance', async () => {
    const posts = [
      { slug: 'hello', title: 'Hello' },
      { slug: 'world', title: 'World' },
    ];
    const src = createKeystaticDataSource({ reader: fakeReader({ posts }), now: FIXED });

    const result = await src.query({ select: 'posts' });

    // Rows are the parsed entries, one per collection entry.
    expect(result.rows).toHaveLength(2);
    // Every external row is branded Untrusted<> before grounding (FR-031, Principle 5).
    for (const row of result.rows) {
      expect(isUntrusted(row)).toBe(true);
    }
    expect(unwrap(result.rows[0]!)).toEqual({ slug: 'hello', title: 'Hello' });

    // Provenance accompanies the result (Principle 5, NFR-006).
    expect(result.provenance.source).toBe('keystatic');
    expect(result.provenance.retrievedAt).toBe('2026-07-04T00:00:00.000Z');
    expect(result.provenance.detail).toMatchObject({ collection: 'posts', count: 2 });
  });

  it('accepts the { collection } selector form as well as a bare string', async () => {
    const src = createKeystaticDataSource({
      reader: fakeReader({ authors: [{ id: 'a1' }] }),
      now: FIXED,
    });
    const result = await src.query({ select: { collection: 'authors' } });
    expect(result.rows).toHaveLength(1);
    expect(unwrap(result.rows[0]!)).toEqual({ id: 'a1' });
    expect(result.provenance.detail).toMatchObject({ collection: 'authors' });
  });

  it('rejects an empty/invalid selector rather than guessing a collection', async () => {
    const src = createKeystaticDataSource({ reader: fakeReader({}), now: FIXED });
    await expect(src.query({ select: '' })).rejects.toThrow(/non-empty/);
    await expect(src.query({ select: 123 })).rejects.toThrow(/collection name/);
  });

  it('an unreachable reader degrades to an UNGROUNDED result, never a fabricated value (NFR-006)', async () => {
    const failing: CollectionReader = {
      async list() {
        throw new Error('collection unreachable');
      },
    };
    const src = createKeystaticDataSource({ reader: failing, now: FIXED });
    const result = await src.query({ select: 'posts' });

    // No fabricated rows — empty, with the unavailability flagged in provenance.
    expect(result.rows).toHaveLength(0);
    expect(result.provenance.source).toBe('keystatic');
    expect(result.provenance.detail).toMatchObject({
      collection: 'posts',
      unavailable: true,
      reason: 'collection unreachable',
    });
  });

  it('import() refuses EXPLICITLY (git-native, FR-016) — a typed UnsupportedOperationError', async () => {
    const src = createKeystaticDataSource({ reader: fakeReader({}), now: FIXED });
    // Not advertised ⇒ explicit rejection, never a silent no-op (FR-024).
    await expect(src.import!({ assets: 'fetch-into-repo' })).rejects.toBeInstanceOf(
      UnsupportedOperationError,
    );
    await expect(src.import!({ assets: 'fetch-into-repo' })).rejects.toMatchObject({
      source: 'keystatic',
      operation: 'import',
    });
  });

  it('subscribe() refuses EXPLICITLY — a typed UnsupportedOperationError', async () => {
    const src = createKeystaticDataSource({ reader: fakeReader({}), now: FIXED });
    const event = { headers: {}, body: new Uint8Array() };
    await expect(src.subscribe!(event)).rejects.toBeInstanceOf(UnsupportedOperationError);
    await expect(src.subscribe!(event)).rejects.toMatchObject({
      source: 'keystatic',
      operation: 'subscribe',
    });
  });

  it('is constructible via the class directly (parity with createKeystaticDataSource)', () => {
    const src = new KeystaticDataSource({ reader: fakeReader({}) });
    expect(src.id).toBe('keystatic');
    expect(src.operations.has('query')).toBe(true);
  });
});

describe('@ever-zero/source-keystatic plugin default export', () => {
  it('is a discoverable plugin that provides ever.datasource without touching creds at construction', async () => {
    const plugin = (await import('../src/index.js')).default;
    expect(plugin.name).toBe('@ever-zero/source-keystatic');
    expect(plugin.provides).toHaveLength(1);
    const binding = plugin.provides![0]!;
    expect(binding.ref.id).toBe('ever.datasource');

    // Construction MUST NOT resolve a secret or touch the filesystem (creds-free boot): building
    // the impl with a fake context succeeds and yields a usable, query-advertising source.
    const impl = binding.impl({} as never) as { operations: ReadonlySet<string>; id?: string };
    expect(impl.operations.has('query')).toBe(true);
  });
});
