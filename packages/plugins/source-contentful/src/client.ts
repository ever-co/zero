/**
 * @ever-zero/source-contentful — the injected transport ports (spec 008, T041; FR-013/FR-015/FR-020).
 *
 * The `ContentfulDataSource` never talks to Contentful directly: it takes a minimal structural
 * `CmsClient` (read entries) + a `WebhookVerifier` (authenticate an inbound change event). ALL tests
 * pass a FAKE implementing these ports — no `contentful` SDK, no network, no credential — keeping the
 * always-run suite creds-free/offline (CLAUDE.md, NFR-001). The real, SDK-backed builder lives in
 * `./real-client` and is loaded only on the live path (never in tests).
 */

import type { UpstreamEvent } from '@ever-zero/source-core';

/**
 * One CMS entry as this adapter consumes it — a stable id, a target collection, structured fields,
 * an optional prose body, and ids of entries it references (resolved to `[[links]]` by the importer).
 * Facts only: `fields` carries data, never functions/code (FR-013, Principle 1).
 */
export interface CmsEntry {
  /** Stable entry id — drives the output filename and `[[links]]` resolution. */
  readonly id: string;
  /** Target collection folder under the content root (e.g. `blog`, `authors`). */
  readonly collection: string;
  /** Structured record fields (front-matter for prose; the whole body for records). */
  readonly fields: Record<string, unknown>;
  /** Optional prose body — present ⇒ Markdown (`.md`); absent ⇒ a record (`.yaml`). */
  readonly body?: string;
  /** Ids of other entries this one references — resolved to inter-file `[[links]]` (§24.3). */
  readonly refs?: readonly string[];
}

/** The minimal read surface this DataSource needs from a headless CMS (structural, SDK-free). */
export interface CmsClient {
  /** List all entries to import (the `import` operation reads the full set). */
  entries(): Promise<CmsEntry[]>;
  /** Read ONE entry by id (the `subscribe` operation re-syncs just the affected entry, FR-015). */
  entry(id: string): Promise<CmsEntry | undefined>;
}

/** Result of verifying an inbound webhook: the affected entry id, or an explicit rejection. */
export type WebhookVerification = { ok: true; entryId: string } | { ok: false };

/**
 * Authenticates an inbound Contentful change webhook and extracts the affected entry id. An
 * unverified event MUST be refused (never re-synced) — a spoofed webhook cannot inject facts
 * (FR-010-style, Principle 5). Injected so tests exercise both the verified and unverified paths
 * without a real signing secret.
 */
export interface WebhookVerifier {
  verify(event: UpstreamEvent): WebhookVerification;
}
