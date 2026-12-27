/**
 * @ever-zero/source-contentful — the `subscribe` operation (spec 008, T041/T023; FR-015, FR-010-style).
 *
 * Re-syncs ONLY the affected entry when Contentful fires a change webhook. The event is verified
 * FIRST: an unverified webhook is refused (a spoofed event cannot inject facts — Principle 5); only a
 * verified event's single entry is re-fetched, re-planned, and committed as ONE reviewable commit
 * touching only that entry's file(s) (FR-015). Serialization is delegated to `@ever-zero/source-core`.
 */

import {
  commitImport,
  planImport,
  type CommitPort,
  type ImportOptions,
  type ImportResult,
  type UpstreamEvent,
} from '@ever-zero/source-core';

import type { CmsClient, WebhookVerifier } from './client.js';
import { toSourceEntry } from './import.js';

/** Assets policy for a webhook re-sync (matches import's default — never overwrite owned facts). */
const RESYNC_OPTIONS: ImportOptions = { assets: 'fetch-into-repo', onConflict: 'skip' };

/** Thrown when an inbound webhook fails verification — the re-sync is refused, nothing is committed. */
export class UnverifiedWebhookError extends Error {
  constructor(sourceId: string) {
    super(
      `DataSource '${sourceId}' refused an unverified webhook: the event signature did not verify, ` +
        'so no content was re-synced (FR-015, Principle 5)',
    );
    this.name = 'UnverifiedWebhookError';
  }
}

/** Thrown when a verified webhook names an entry the CMS no longer returns (nothing to re-sync). */
export class MissingEntryError extends Error {
  readonly entryId: string;
  constructor(sourceId: string, entryId: string) {
    super(`DataSource '${sourceId}' webhook referenced entry '${entryId}', which the CMS did not return`);
    this.name = 'MissingEntryError';
    this.entryId = entryId;
  }
}

/**
 * Handle an inbound change webhook: verify → re-fetch the single affected entry → plan + commit only
 * that entry's file(s) as ONE reviewable commit (FR-015). Rejects (commits nothing) if the event is
 * unverified or the named entry is absent.
 */
export async function subscribeEvent(
  event: UpstreamEvent,
  deps: { readonly sourceId: string; readonly client: CmsClient; readonly verifier: WebhookVerifier; readonly commit: CommitPort },
): Promise<ImportResult> {
  const verified = deps.verifier.verify(event);
  if (!verified.ok) {
    throw new UnverifiedWebhookError(deps.sourceId);
  }

  const entry = await deps.client.entry(verified.entryId);
  if (entry === undefined) {
    throw new MissingEntryError(deps.sourceId, verified.entryId);
  }

  const plan = planImport({ entries: [toSourceEntry(entry)], options: RESYNC_OPTIONS });
  const { result } = await commitImport(plan, deps.commit, {
    message: `resync: contentful ${verified.entryId}`,
  });
  return result;
}
