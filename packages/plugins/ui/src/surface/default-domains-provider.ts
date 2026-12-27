/**
 * The creds-free DEFAULT `DomainsProvider` binding + the workspace registry mirror
 * (052-domains, FR-008/FR-018, NFR-001/NFR-007).
 *
 * `createDefaultDomainsProvider()` is what `@ever-zero/plugin-ui` binds as `provides[DomainsProviderRef]`
 * (plugin.ts): the @ever-zero/core in-memory/local-file `Domain` store over `nodeDnsResolver()` — with
 * ZERO cloud credentials a single project can `0 domains add` → `verify` → `attach` and the Domains
 * page renders a real pool or an honest empty state. `verify` stays gated on a REAL DNS match
 * (creds-free ≠ fabricated — FR-006, NFR-002); the typed not-provisioned path is reserved for an
 * explicitly-selected-but-missing LIVE provider, never this default (FR-018).
 *
 * `createRegistryDomainsMirror(workspace)` is the FR-008 leg: on attach/detach the verified NAME is
 * mirrored into each project's `projects/<name>.yml` under `deploy.domains` as a reviewable,
 * reversible Git diff (Principle 10, NFR-007) — NAMES ONLY, never the challenge/status/token
 * (registry-not-vault, NFR-001). The legacy `deploy.domain` string is left untouched (the shipped
 * KEEP-BOTH writer default; readers union via `attachedDomainsOf`, FR-021).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import { createLocalDomainsProvider } from '@ever-zero/core';
import type {
  Domain,
  DomainAttachmentMirror,
  LocalDomainsProvider,
  LocalDomainsProviderOptions,
} from '@ever-zero/core';

import { projectEntryPath } from '../workspace/create-project.js';
import type { ResolvedWorkspace } from '../workspace/resolve-workspace.js';

/** Re-exported so page/tests reference the one helper (the sync-snapshot probe, FR-020). */
export { hasDomainsSnapshot } from '@ever-zero/core';

/** Options for the dashboard's default provider (additive over the core options). */
export interface DefaultDomainsProviderOptions extends LocalDomainsProviderOptions {
  /**
   * When the dashboard serves a WORKSPACE, pass it so attach/detach mirror the verified NAME into
   * each project's registry entry (`deploy.domains`) as a reviewable Git diff (FR-008). Absent ⇒
   * the provider records attachments in its own store only (e.g. single-project mode).
   */
  readonly workspace?: ResolvedWorkspace;
}

/**
 * Mutate one project entry's `deploy.domains` list on disk (YAML in, YAML out — declarative facts,
 * never code; Principle 1). A missing entry file is SKIPPED silently rather than invented — the
 * provider's own store still holds the attachment; the registry mirror lands only on real entries.
 */
function updateEntryDomains(
  ws: ResolvedWorkspace,
  projectId: string,
  update: (domains: string[]) => string[],
): void {
  const path = projectEntryPath(ws, projectId);
  if (!existsSync(path)) return;
  const doc = parseYaml(readFileSync(path, 'utf8')) as Record<string, unknown> | null;
  if (doc === null || typeof doc !== 'object') return;
  const deploy = (typeof doc['deploy'] === 'object' && doc['deploy'] !== null
    ? { ...(doc['deploy'] as Record<string, unknown>) }
    : {}) as Record<string, unknown> & { domains?: unknown };
  const current = Array.isArray(deploy.domains)
    ? deploy.domains.filter((d): d is string => typeof d === 'string')
    : [];
  const next = update(current);
  if (next.length > 0) deploy['domains'] = next;
  else delete deploy['domains'];
  doc['deploy'] = deploy;
  writeFileSync(path, stringifyYaml(doc), 'utf8');
}

/**
 * The FR-008 registry mirror: attach adds the verified NAME to each project's `deploy.domains`
 * (de-duplicated union — the legacy `deploy.domain` is never touched, KEEP-BOTH); detach removes
 * it. Reviewable, reversible Git diffs in the user-owned workspace (NFR-007); names only (NFR-001).
 */
export function createRegistryDomainsMirror(ws: ResolvedWorkspace): DomainAttachmentMirror {
  return {
    onAttach(domain: Domain, projectIds: ReadonlyArray<string>): void {
      for (const id of projectIds) {
        updateEntryDomains(ws, id, (domains) =>
          domains.includes(domain.name) ? domains : [...domains, domain.name],
        );
      }
    },
    onDetach(domain: Domain, projectIds: ReadonlyArray<string>): void {
      for (const id of projectIds) {
        updateEntryDomains(ws, id, (domains) => domains.filter((d) => d !== domain.name));
      }
    },
  };
}

/**
 * Create the creds-free DEFAULT `DomainsProvider` the plugin binds behind `DomainsProviderRef`
 * (FR-018). Defaults: `nodeDnsResolver()` (a REAL DNS check — never fabricated), `dns-txt`
 * challenges, in-memory store; pass `file` to persist the pool (`.ever/domains.json` convention)
 * and `workspace` to wire the FR-008 registry mirror.
 */
export function createDefaultDomainsProvider(
  options: DefaultDomainsProviderOptions = {},
): LocalDomainsProvider {
  const { workspace, ...core } = options;
  const mirror = core.mirror ?? (workspace ? createRegistryDomainsMirror(workspace) : undefined);
  return createLocalDomainsProvider({ ...core, ...(mirror ? { mirror } : {}) });
}
