/**
 * @ever-zero/source-s3 — creds-free tests over a FAKE in-memory object store (NO SDK, NO network, NO secret).
 *
 * Exercises the object-store capability end-to-end via injected fakes (FR-016/FR-014, T042/T024):
 *   - put→get round-trips the exact bytes (read/write assets)
 *   - import() of 2 objects under a prefix → ImportResult.files ALL `kind: 'asset'` at
 *     `<collection>/assets/<key>`, committed as ONE commit through a fake CommitPort; NO code file
 *   - an object-store placement REFERENCES (a link), never writes a file and never commits
 *   - query / subscribe are refused EXPLICITLY (never a silent no-op)
 */

import { describe, expect, it } from 'vitest';

import { UnsupportedOperationError, type CommitInput, type CommitResult } from '@ever-zero/source-core';

import { createS3DataSource, putGetRoundTrip, type AssetStore } from '../src/index.js';

// ─────────────────────────────── fakes (no SDK, no network) ───────────────────────────────

/** A fake in-memory `AssetStore` — the injected transport for every test. */
function fakeStore(seed: Record<string, Uint8Array> = {}): AssetStore & { readonly data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>(Object.entries(seed));
  return {
    data,
    list(prefix?: string) {
      const keys = [...data.keys()]
        .filter((k) => (prefix === undefined ? true : k.startsWith(prefix)))
        .sort();
      return Promise.resolve(keys.map((key) => ({ key })));
    },
    get(key: string) {
      const bytes = data.get(key);
      if (bytes === undefined) return Promise.reject(new Error(`no such object: ${key}`));
      return Promise.resolve(bytes);
    },
    put(key: string, bytes: Uint8Array) {
      data.set(key, bytes);
      return Promise.resolve();
    },
  };
}

/** A fake `CommitPort` recording every commit it receives. */
function fakeCommit() {
  const commits: CommitInput[] = [];
  const port = (input: CommitInput): Promise<CommitResult> => {
    commits.push(input);
    return Promise.resolve({ sha: `sha-${commits.length}` });
  };
  return { port, commits };
}

const bytes = (s: string) => new TextEncoder().encode(s);

// ─────────────────────────────── tests ───────────────────────────────

describe('AssetStore put/get round-trip', () => {
  it('put then get returns the exact same bytes', async () => {
    const store = fakeStore();
    const payload = bytes('hello object store');
    const out = await putGetRoundTrip(store, 'media/logo.png', payload);
    expect(out).toEqual(payload);
    expect(store.data.get('media/logo.png')).toEqual(payload);
  });
});

describe('import (fetch-into-repo)', () => {
  it('imports 2 objects under a prefix as ALL asset files at <collection>/assets/<key>, one commit, no code file', async () => {
    const store = fakeStore({
      'media/a.png': bytes('AAA'),
      'media/b.jpg': bytes('BBB'),
      'other/c.gif': bytes('CCC'), // outside the prefix → must be excluded
    });
    const commit = fakeCommit();
    const src = createS3DataSource({
      store,
      commit: commit.port,
      collection: 'brand',
      prefix: 'media/',
    });

    const result = await src.import({ assets: 'fetch-into-repo' });

    // ALL files are assets, under brand/assets/<key>, and only the 2 prefixed objects.
    expect(result.files.map((f) => f.path).sort()).toEqual([
      'brand/assets/media/a.png',
      'brand/assets/media/b.jpg',
    ]);
    expect(result.files.every((f) => f.kind === 'asset')).toBe(true);
    // No code file, ever.
    expect(result.files.some((f) => /\.(ts|js|py|rb|go|rs|sh)$/.test(f.path))).toBe(false);

    // Exactly ONE commit carrying both asset blobs (with the real bytes).
    expect(commit.commits).toHaveLength(1);
    const committed = commit.commits[0]!;
    expect(committed.files).toHaveLength(2);
    const byPath = new Map(committed.files.map((f) => [f.path, f]));
    const a = byPath.get('brand/assets/media/a.png')!;
    expect('bytes' in a && a.bytes).toEqual(bytes('AAA'));
  });
});

describe('import (objectStore reference)', () => {
  it('references objects (as links) instead of writing files, and commits nothing', async () => {
    const store = fakeStore({
      'img/x.png': bytes('X'),
      'img/y.png': bytes('Y'),
    });
    const commit = fakeCommit();
    const src = createS3DataSource({
      store,
      commit: commit.port,
      collection: 'brand',
      prefix: 'img/',
    });

    const result = await src.import({ assets: { objectStore: 'https://cdn.example.com/bucket' } });

    // No files written into the repo …
    expect(result.files).toHaveLength(0);
    // … references become links to <objectStore>/<key>.
    expect(result.links.map(([, to]) => to).sort()).toEqual([
      'https://cdn.example.com/bucket/img/x.png',
      'https://cdn.example.com/bucket/img/y.png',
    ]);
    // Nothing to commit → no commit fired.
    expect(commit.commits).toHaveLength(0);
  });
});

describe('non-advertised operations refuse explicitly', () => {
  it('advertises import only', () => {
    const src = createS3DataSource({ store: fakeStore(), commit: fakeCommit().port });
    expect([...src.operations]).toEqual(['import']);
  });

  it('query rejects with UnsupportedOperationError', async () => {
    const src = createS3DataSource({ store: fakeStore(), commit: fakeCommit().port });
    await expect(src.query!({ select: 'anything' })).rejects.toBeInstanceOf(UnsupportedOperationError);
  });

  it('subscribe rejects with UnsupportedOperationError', async () => {
    const src = createS3DataSource({ store: fakeStore(), commit: fakeCommit().port });
    await expect(src.subscribe!({ headers: {}, body: new Uint8Array() })).rejects.toBeInstanceOf(
      UnsupportedOperationError,
    );
  });
});

describe('lazy transport', () => {
  it('builds the store lazily on first import, not at construction', async () => {
    let built = 0;
    const store = fakeStore({ 'k.png': bytes('K') });
    const src = createS3DataSource({
      buildStore: () => {
        built += 1;
        return store;
      },
      commit: fakeCommit().port,
    });
    expect(built).toBe(0); // construction did NOT build the transport
    await src.import({ assets: 'fetch-into-repo' });
    expect(built).toBe(1); // first import built it
    await src.import({ assets: 'fetch-into-repo' });
    expect(built).toBe(1); // memoized
  });
});
