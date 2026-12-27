/**
 * Least-privilege resource grants (FR-014; §33, §73.2, D7).
 *
 * A plugin's `ResourceGrant` equals its manifest `needs` — no more. "Least-
 * privilege grants flow straight from `needs`" (§73.2). A plugin reaching for an
 * UNDECLARED net host, fs scope, or secret is denied with `UNDECLARED_RESOURCE`;
 * the grant never widens (FR-014).
 */

import type { EverManifest, ResourceNeeds } from '../discovery/manifest.js';
import type { SecretRef, SecretsProvider, SecretHandle } from './secrets.js';
import { ScopedSecrets } from './secrets.js';
import { undeclaredResource } from '../errors.js';

/** The set of resources the kernel actually grants a plugin (contracts §72-77). */
export interface ResourceGrant {
  plugin: string;
  net: string[];
  secrets: SecretRef[];
  fs: string[];
}

/** Derive the grant strictly from a manifest's `needs` (no widening, FR-014). */
export function grantFromManifest(manifest: EverManifest): ResourceGrant {
  return grantFromNeeds(manifest.name, manifest.needs);
}

/** Derive a grant from a raw `needs` block.
 *
 * 053 additive fix: the observed manifest ALIASES (`network` beside `net`, `filesystem` beside
 * `fs`, and object `{path,mode}` filesystem scopes) now grant exactly what they DECLARED —
 * previously an alias-authored need silently granted nothing. Never wider than the declaration
 * (FR-014); the canonical keys behave byte-identically.
 */
export function grantFromNeeds(plugin: string, needs: ResourceNeeds | undefined): ResourceGrant {
  const net = [...new Set([...(needs?.net ?? []), ...(needs?.network ?? [])])];
  const fsPaths = [...(needs?.fs ?? []), ...(needs?.filesystem ?? [])].map((entry) =>
    typeof entry === 'string' ? entry : entry.path,
  );
  return {
    plugin,
    net,
    secrets: (needs?.secrets ?? []).map((name) => ({ name })),
    fs: [...new Set(fsPaths)],
  };
}

/**
 * A runtime-enforced view over a grant. The kernel hands this to a plugin's
 * provider factory + hooks so least privilege holds AT THE CALL SITE, not just
 * at declaration (T041). Accessing an undeclared resource throws
 * UNDECLARED_RESOURCE.
 */
export class GrantEnforcer {
  private readonly netHosts: ReadonlySet<string>;
  private readonly fsScopes: ReadonlySet<string>;
  private readonly secrets: ScopedSecrets;

  constructor(
    private readonly grant: ResourceGrant,
    secretsProvider: SecretsProvider,
  ) {
    this.netHosts = new Set(grant.net);
    this.fsScopes = new Set(grant.fs);
    this.secrets = new ScopedSecrets(
      secretsProvider,
      grant.secrets.map((s) => s.name),
    );
  }

  get net(): readonly string[] {
    return this.grant.net;
  }
  get fs(): readonly string[] {
    return this.grant.fs;
  }

  /** Whether `host` is one of the plugin's declared net hosts (no throw). */
  allowsNet(host: string): boolean {
    return this.netHosts.has(host);
  }

  /** Assert (and return) a net host the plugin declared; throw if undeclared. */
  assertNet(host: string): string {
    if (!this.netHosts.has(host)) {
      throw undeclaredResource(this.grant.plugin, 'net', host);
    }
    return host;
  }

  /** Whether `path` falls within one of the plugin's declared fs scopes (no throw). */
  allowsFs(path: string): boolean {
    for (const scope of this.fsScopes) {
      if (path === scope || path.startsWith(`${scope}/`)) return true;
    }
    return false;
  }

  /** Assert an fs scope the plugin declared; throw if undeclared. */
  assertFs(path: string): string {
    if (!this.allowsFs(path)) {
      throw undeclaredResource(this.grant.plugin, 'fs', path);
    }
    return path;
  }

  /** Whether `name` is a secret the plugin declared in `needs` (no throw). */
  allowsSecret(name: string): boolean {
    return this.secrets.grants(name);
  }

  /**
   * A by-name secret handle. Always returns a handle; resolving an UNDECLARED
   * name yields `undefined` (least privilege, FR-015) — the provider is never
   * consulted for a name outside the grant.
   */
  secret(name: string): SecretHandle {
    return this.secrets.handle(name);
  }
}

/** Build the per-plugin grant map for a set of manifests. */
export function buildGrants(
  manifests: ReadonlyArray<EverManifest>,
): ReadonlyMap<string, ResourceGrant> {
  const map = new Map<string, ResourceGrant>();
  for (const manifest of manifests) {
    map.set(manifest.name, grantFromManifest(manifest));
  }
  return map;
}
