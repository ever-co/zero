/**
 * @ever-zero/source-contentful — `import` operation tests (spec 008, T041/T023; FR-013, FR-009, §24.3).
 *
 * Creds-free/offline: a FAKE `CmsClient` supplies entries; a FAKE `CommitPort` captures the commit.
 * No `contentful` SDK, no network, no secret. Asserts: imported files are markdown/yaml/json ONLY
 * (never code, FR-013); the commit port received the files as ONE commit; and entry refs resolve to
 * inter-file `[[links]]` (§24.3).
 */

import { describe, expect, it } from 'vitest';

import type { CommitInput, CommitResult } from '@ever-zero/source-core';

import { createContentfulDataSource } from '../src/index.js';
import type { CmsClient, CmsEntry, WebhookVerifier } from '../src/index.js';

const denyingVerifier: WebhookVerifier = { verify: () => ({ ok: false }) };

/** A commit port that records every call so tests can assert one-commit + file set. */
function recordingCommit(): { commit: (i: CommitInput) => Promise<CommitResult>; calls: CommitInput[] } {
  const calls: CommitInput[] = [];
  return {
    calls,
    commit: async (input) => {
      calls.push(input);
      return { sha: `sha-${calls.length}` };
    },
  };
}

function fakeClient(entries: CmsEntry[]): CmsClient {
  const byId = new Map(entries.map((e) => [e.id, e] as const));
  return {
    entries: async () => entries,
    entry: async (id) => byId.get(id),
  };
}

describe('ContentfulDataSource.import', () => {
  const ENTRIES: CmsEntry[] = [
    // Prose entry with a ref to the other prose entry → a resolved [[link]].
    {
      id: 'post-a',
      collection: 'blog',
      fields: { title: 'Post A', published: true },
      body: 'Hello world. See [[post-b]] for more.',
      refs: ['post-b'],
    },
    // Second prose entry.
    {
      id: 'post-b',
      collection: 'blog',
      fields: { title: 'Post B' },
      body: 'The second post.',
    },
    // A record entry (no body) → serialized as YAML.
    {
      id: 'author-1',
      collection: 'authors',
      fields: { name: 'Ada', role: 'editor' },
    },
  ];

  it('imports prose + records as fact files (markdown/yaml only, NO code)', async () => {
    const rec = recordingCommit();
    const ds = createContentfulDataSource({
      client: fakeClient(ENTRIES),
      verifier: denyingVerifier,
      commit: rec.commit,
    });

    const result = await ds.import();

    // Exactly one file per entry, all facts — never code.
    expect(result.files.map((f) => f.path).sort()).toEqual([
      'authors/author-1.yaml',
      'blog/post-a.md',
      'blog/post-b.md',
    ]);
    for (const f of result.files) {
      expect(['markdown', 'yaml', 'json', 'asset']).toContain(f.kind);
    }
    expect(result.files.every((f) => !/\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs)$/.test(f.path))).toBe(true);
  });

  it('commits every file as ONE commit through the injected CommitPort', async () => {
    const rec = recordingCommit();
    const ds = createContentfulDataSource({
      client: fakeClient(ENTRIES),
      verifier: denyingVerifier,
      commit: rec.commit,
    });

    await ds.import();

    expect(rec.calls).toHaveLength(1);
    expect(rec.calls[0]!.message).toBe('import: contentful');
    expect(rec.calls[0]!.files.map((f) => f.path).sort()).toEqual([
      'authors/author-1.yaml',
      'blog/post-a.md',
      'blog/post-b.md',
    ]);
    // Every committed file carries bytes (facts serialized), none is a delete.
    for (const f of rec.calls[0]!.files) {
      expect('bytes' in f).toBe(true);
    }
  });

  it('resolves entry references to inter-file [[links]]', async () => {
    const rec = recordingCommit();
    const ds = createContentfulDataSource({
      client: fakeClient(ENTRIES),
      verifier: denyingVerifier,
      commit: rec.commit,
    });

    const result = await ds.import();

    // The explicit ref post-a → post-b resolves to the target path (plus the [[post-b]] body token).
    expect(result.links).toContainEqual(['blog/post-a.md', 'blog/post-b.md']);
  });

  it('advertises import + subscribe but refuses query (explicit rejection, FR-024)', async () => {
    const ds = createContentfulDataSource({
      client: fakeClient(ENTRIES),
      verifier: denyingVerifier,
      commit: recordingCommit().commit,
    });

    expect([...ds.operations].sort()).toEqual(['import', 'subscribe']);
    await expect(ds.query({ select: 'anything' })).rejects.toThrow(/does not advertise operation 'query'/);
  });
});
