/**
 * @ever-zero/source-contentful — `subscribe` operation tests (spec 008, T041/T023; FR-015, Principle 5).
 *
 * Creds-free/offline: FAKE `CmsClient` + FAKE `WebhookVerifier` + FAKE `CommitPort`. Asserts a
 * VERIFIED event re-syncs ONLY the affected entry (one file, one commit); an UNVERIFIED event is
 * refused and NOTHING is committed (no spoofed-webhook fact injection).
 */

import { describe, expect, it } from 'vitest';

import type { CommitInput, CommitResult, UpstreamEvent } from '@ever-zero/source-core';

import { createContentfulDataSource, UnverifiedWebhookError } from '../src/index.js';
import type { CmsClient, CmsEntry, WebhookVerifier } from '../src/index.js';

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

const ENTRIES: CmsEntry[] = [
  { id: 'post-a', collection: 'blog', fields: { title: 'Post A' }, body: 'First.' },
  { id: 'post-b', collection: 'blog', fields: { title: 'Post B' }, body: 'Second.' },
];

function fakeClient(entries: CmsEntry[]): CmsClient {
  const byId = new Map(entries.map((e) => [e.id, e] as const));
  return {
    entries: async () => entries,
    entry: async (id) => byId.get(id),
  };
}

const EVENT: UpstreamEvent = { headers: { 'x-contentful-topic': 'Entry.publish' }, body: new Uint8Array() };

describe('ContentfulDataSource.subscribe', () => {
  it('re-syncs ONLY the affected entry on a verified event → one file, one commit', async () => {
    const rec = recordingCommit();
    const verifier: WebhookVerifier = { verify: () => ({ ok: true, entryId: 'post-b' }) };
    const ds = createContentfulDataSource({ client: fakeClient(ENTRIES), verifier, commit: rec.commit });

    const result = await ds.subscribe(EVENT);

    // Only post-b's file — post-a is untouched (FR-015).
    expect(result.files.map((f) => f.path)).toEqual(['blog/post-b.md']);
    expect(rec.calls).toHaveLength(1);
    expect(rec.calls[0]!.files.map((f) => f.path)).toEqual(['blog/post-b.md']);
    expect(rec.calls[0]!.message).toBe('resync: contentful post-b');
  });

  it('refuses an unverified event and commits NOTHING (Principle 5)', async () => {
    const rec = recordingCommit();
    const verifier: WebhookVerifier = { verify: () => ({ ok: false }) };
    const ds = createContentfulDataSource({ client: fakeClient(ENTRIES), verifier, commit: rec.commit });

    await expect(ds.subscribe(EVENT)).rejects.toBeInstanceOf(UnverifiedWebhookError);
    expect(rec.calls).toHaveLength(0);
  });
});
