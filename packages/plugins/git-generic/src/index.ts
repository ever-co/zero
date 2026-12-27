/**
 * @ever-zero/git-generic — the universal Git floor as an Ever Zero plugin.
 *
 * SCOPE: a `GitProvider` over ANY git remote via isomorphic-git only (clone/pull/commit/push) — no
 * host API. The fallback provider for self-hosted / unknown hosts; the universal floor every other
 * Git host builds above (§35: "the generic SSH provider is the universal floor"; §72.1: backing =
 * `isomorphic-git / simple-git (raw SSH)`, control-plane caps = "none").
 *
 * It `provides` exactly one `ever.git` token via `GitProviderRef`. Selected declaratively with
 * `git: generic` in ever.yml; swapping it requires no code change (FR-019). The kernel constructs
 * the provider ONCE at boot (§75.3) with a by-reference credential resolved through the secrets
 * provider (FR-020).
 *
 * Manifest (package.json `ever`): { provides: ["ever.git"], needs: { net: [], secrets: [] } } —
 * the floor needs no fixed host and no mandatory secret (FR-006); a private remote's token is
 * resolved by reference at op time, not declared as a hard requirement here.
 */

import { definePlugin, GitProviderRef } from '@ever-zero/plugin';
import type { GitProvider as PluginGitProvider, PluginContext } from '@ever-zero/plugin';

import { ReferenceGitAuth } from './auth.js';
import type { GitAuthRef, SecretResolver } from './auth.js';
import { GenericProvider } from './provider.js';
import type { GenericProviderOptions } from './provider.js';

// Re-export the public surface so consumers (and the host adapters that build on the floor) can
// import the provider, its contract types, the auth handle, and the error taxonomy by name.
export { GenericProvider, GENERIC_PROVIDER_ID } from './provider.js';
export type { GenericProviderOptions } from './provider.js';
export { IsomorphicDataPlane, DEFAULT_AUTHOR, normalizeRepoPath } from './data-plane.js';
export type { DataPlaneOptions, GitFs, GitHttp } from './data-plane.js';
export { isRealMergeConflict } from './rebase.js';
export { DEFAULT_CONCURRENCY_POLICY, DEFAULT_REBASE_RETRIES } from './contract.js';
export { ReferenceGitAuth } from './auth.js';
export type { GitAuthRef, SecretResolver } from './auth.js';
export { EMPTY_CAPABILITIES, hasCapability, requireCapability } from './capability.js';
export { makeDataVersion } from './data-version.js';
// The facts-only guard moved to @ever-zero/git-core (008 T061). `isCodePath` is the shared canonical
// predicate; `assertFactPath` is re-bound here to throw the floor's own `FactsOnlyViolation`, so the
// name + error a consumer imports from this package are unchanged.
export { isCodePath } from '@ever-zero/git-core';
export { assertFactPath } from './facts-guard.js';
export {
  UnsupportedCapability,
  MissingSecret,
  FactsOnlyViolation,
  PushRejected,
} from './errors.js';
export type {
  Blob,
  Capability,
  CapabilitySet,
  CommitFile,
  CommitInput,
  CommitResult,
  ConcurrencyPolicy,
  DataVersion,
  GitAuth,
  GitProvider,
  GitProviderFactory,
  PullRequestInput,
  PullRequestRef,
  RepoTree,
  TreeEntry,
} from './contract.js';

/**
 * How `git-generic` is configured from ever.yml. The data-plane backend (`fs`/`http`/`dir`) is
 * supplied by the runtime/kernel at boot via the typed `PluginContext.boot` substrate — this
 * package is backend-agnostic so it runs on Node and on Deno/edge (Appendix L.5). Credentials are
 * by reference only (FR-020).
 *
 * The default-export factory builds a WORKING provider directly from `ctx.boot = { fs, http, dir }`
 * (see {@link backendFromBoot}); a host runtime or a test may equivalently construct the floor
 * itself via {@link createGenericProvider} with an explicit backend (quickstart §5).
 */
export interface GenericProviderConfig {
  /** By-reference credential (NAMES, never values) for a private remote (FR-020). Optional. */
  readonly auth?: GitAuthRef;
}

/**
 * Construct a {@link GenericProvider} from an explicit data-plane backend plus a by-reference
 * credential resolved through `secret`. This is the seam the kernel/runtime calls at boot; it is
 * exported so a host runtime (or a test) can build the floor directly (quickstart §5).
 */
export function createGenericProvider(
  backend: Omit<GenericProviderOptions, 'auth'>,
  authRef: GitAuthRef,
  secret: SecretResolver,
): GenericProvider {
  const auth = new ReferenceGitAuth(authRef, secret);
  return new GenericProvider({ ...backend, auth });
}

/**
 * Adapt the rich {@link GenericProvider} to the MINIMAL placeholder `GitProvider` interface the
 * `GitProviderRef` token currently points at in `@ever-zero/plugin` (an optional `resolveRef?`).
 *
 * TODO(M0 — token-target promotion, still deferred): the SHARED source-layer SHAPES now live
 * canonically in `@ever-zero/core/git` (re-exported via `./contract.ts`), but the `GitProviderRef` token
 * in `@ever-zero/plugin` still targets the LOOSE placeholder `GitProvider { resolveRef? }`. Once that
 * token target is widened to the full source-layer contract, this adapter collapses to returning the
 * `GenericProvider` directly — the provider already satisfies the full contract. That is a separate
 * ref-level decision from the (now-landed) contract relocation; the impl shape does not change.
 */
function toPluginGitProvider(provider: GenericProvider): PluginGitProvider {
  return {
    /** Resolve a ref to a commit sha — the one method the placeholder ref advertises. */
    async resolveRef(_repo: string, ref: string): Promise<string> {
      // `dataVersion` resolves the ref under the hood; surface the resolved-ref hash's ref for now.
      // The real sha resolution lives in the data-plane; exposed here to honor the placeholder shape.
      const dv = await provider.dataVersion(ref);
      return dv.hash;
    },
  };
}

/**
 * The plugin entry. Provides the universal Git floor on the `ever.git` socket.
 *
 * The provider `impl` is a factory over the least-privilege {@link PluginContext}. The kernel hands
 * this factory the boot context; we read the by-reference credential from it (when present) and the
 * typed `{ fs, http, dir }` data-plane substrate from `ctx.boot` (FR-002, Appendix L.5). When the
 * host supplied that boot substrate the factory yields a WORKING `GenericProvider` whose data-plane
 * is wired to the real fs + http; absent it, the floor degrades to an unconfigured backend that
 * still type-checks and refuses every control-plane op (and throws actionably on a data-plane call).
 */
export default definePlugin({
  name: '@ever-zero/git-generic',
  provides: [
    {
      ref: GitProviderRef,
      impl: (ctx: PluginContext): PluginGitProvider => {
        const provider = buildFromContext(ctx);
        return toPluginGitProvider(provider);
      },
      lifetime: 'singleton',
    },
  ],
});

/**
 * Build a {@link GenericProvider} from the plugin context. Reads the by-reference auth + the typed
 * `{ fs, http, dir }` boot substrate (`ctx.boot`, FR-002) so the floor is wired to the real
 * data-plane the host injected. When `ctx.boot` is present the returned provider is FULLY WORKING
 * (clone/pull/commit/push run against the injected fs + http); when it is absent the provider still
 * constructs and refuses every control-plane op, with data-plane calls throwing actionably.
 *
 * The `auth.{ref,secret}` reads stay defensive because `PluginContext.auth` is still an opaque
 * `unknown` (its source-layer shape is owned by `@ever-zero/core` later); the data-plane wiring, which is
 * what this task closes, no longer relies on any loosely-typed field — it reads typed `ctx.boot`.
 */
export function buildFromContext(ctx: PluginContext): GenericProvider {
  const loose = ctx as PluginContext & {
    /** The typed `{ fs, http, dir }` boot substrate the host threads on (PluginContext.boot). */
    boot?: BootSubstrate;
    auth?: { ref?: GitAuthRef; secret?: SecretResolver };
  };

  const authRef: GitAuthRef = loose.auth?.ref ?? {};
  const secret: SecretResolver = loose.auth?.secret ?? (() => undefined);
  const backend: Omit<GenericProviderOptions, 'auth'> = isBootSubstrate(loose.boot)
    ? backendFromBoot(loose.boot)
    : defaultUnconfiguredBackend();

  return createGenericProvider(backend, authRef, secret);
}

/**
 * The host-supplied boot substrate `{ dir, fs, http }` (`PluginContext.boot`, FR-002). Restated
 * structurally here because `@ever-zero/plugin` types `fs`/`http` as `unknown` (CON-001: the kernel
 * carries no vendor dependency, so it cannot name isomorphic-git's client shapes) — the consuming
 * plugin is the one that narrows them. Declaring it locally also keeps this package compiling
 * against a `@ever-zero/plugin` whose published `.d.ts` has not yet been rebuilt to expose `boot`; the
 * runtime value is the same typed substrate the kernel injects.
 */
interface BootSubstrate {
  readonly dir: string;
  readonly fs: unknown;
  readonly http: unknown;
}

/** True when `boot` is a usable substrate (the host threaded a `{ dir, fs, http }` triple). */
function isBootSubstrate(boot: unknown): boot is BootSubstrate {
  if (boot === null || typeof boot !== 'object') return false;
  const b = boot as Partial<BootSubstrate>;
  return typeof b.dir === 'string' && b.fs != null && b.http != null;
}

/**
 * Adapt the host's typed boot substrate (`{ dir, fs, http }`) into the data-plane backend the
 * isomorphic-git floor consumes. `boot.fs`/`http` are `unknown` on purpose (CON-001); this plugin
 * structurally narrows them to the data-plane's `GitFs`/`GitHttp`. No Proxy, no throwing stub: the
 * resulting backend is the REAL one, so the provider works (clone/pull/commit/push run for real).
 */
function backendFromBoot(boot: BootSubstrate): Omit<GenericProviderOptions, 'auth'> {
  return {
    dir: boot.dir,
    fs: boot.fs as GenericProviderOptions['fs'],
    http: boot.http as GenericProviderOptions['http'],
  };
}

/**
 * A no-network, no-fs placeholder backend so the provider constructs even when the host did NOT
 * supply a boot substrate (a creds-free boot with `ctx.boot` absent). Any data-plane call against it
 * throws an actionable error rather than silently succeeding — the floor is never silently a no-op.
 * The default export prefers {@link backendFromBoot} whenever `ctx.boot` is present, so this path is
 * the genuine fallback, not the normal one.
 */
function defaultUnconfiguredBackend(): Omit<GenericProviderOptions, 'auth'> {
  const notWired = (op: string) => () => {
    throw new Error(
      `@ever-zero/git-generic: data-plane '${op}' called but the host supplied no boot substrate — ` +
        `provide ctx.boot = { fs, http, dir } (PluginContext.boot, FR-002), or build the provider ` +
        `directly via createGenericProvider({ fs, http, dir }, authRef, secret).`,
    );
  };
  // The fs/http shapes are large; the unconfigured backend throws on first use via a Proxy so it
  // satisfies the structural type without implementing every member. Cast through `unknown` because
  // an empty Proxy target is intentionally unrelated to the full client shapes.
  const throwingFs = new Proxy({}, { get: () => notWired('fs') }) as unknown;
  // The http proxy's get-trap is symmetric with the fs one above (which IS exercised): every
  // isomorphic-git data-plane op opens the LOCAL repo (fs) before it ever touches the network
  // transport (http), so on the unconfigured backend the fs trap always throws first and this http
  // trap is shadowed — unreachable in practice. Kept for structural-type totality + a clear message
  // should an op ever read http first.
  /* v8 ignore next */
  const throwingHttp = new Proxy({}, { get: () => notWired('http') }) as unknown;
  return {
    dir: '',
    fs: throwingFs as GenericProviderOptions['fs'],
    http: throwingHttp as GenericProviderOptions['http'],
  };
}

/** Package version marker (kept for parity with sibling @ever-zero/* packages). */
export const VERSION = '0.0.0';
