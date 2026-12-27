# `@ever-zero/git-generic`

> **`GitProvider` for ANY git remote — the universal floor.** Pure-JS isomorphic-git data plane
> only (clone / pull / read / commit / branch / push); `capabilities` is **empty**, so every
> control-plane op refuses with `UnsupportedCapability` — never a silent no-op (FR-005/FR-006).
> Spec: `docs/specs/008-git-providers/`. Constitution: Principles 1, 5, 8, 9.
> License: Apache-2.0. Private/`restricted` publish.

This is the fallback provider for self-hosted / unknown hosts and the floor every other Git host
builds above. Its manifest (`package.json` `ever`) declares `provides: ["ever.git"]` with
`net: []` and `secrets: []` — the floor needs **no fixed host and no mandatory secret**; a
private remote's credential is resolved **by reference** through a `SecretResolver` at op time,
never inlined (FR-020). Exactly one `GitProvider` wins per environment, resolved **once at
boot** by the kernel against the `GitProviderRef` token (FR-018, Principle 8).

## What ships here

- **Data plane — `IsomorphicDataPlane`** (FR-002, NFR-002): clone, pull, `readTree`, `readBlob`,
  `branch`, `commit`, `push`, and `dataVersion(ref)` — a deterministic `{ ref, hash }` revision
  identifier downstream caches key on (FR-008, NFR-007). Pure JS, no `git` binary, edge-safe.
  `push(branch?, { force? })` defaults to a safe non-force push; a non-fast-forward rejection
  surfaces as `PushRejected`, never auto-rebases (FR-025, research.md D9).
- **Control plane — refused, totally** (AC-5): `openPullRequest`, `manageWebhook`,
  `reportCheck`, `manageRelease`, `createRepo` are all gated by `requireCapability` against
  `EMPTY_CAPABILITIES`, so each throws `UnsupportedCapability` before any work. `verifyWebhook`
  is the boolean predicate exception: it always returns `false` — the floor manages no hooks, so
  no payload is ever verifiable (FR-010, NFR-008).
- **Facts-only commit gate** (Principle 1, FR-022, NFR-005): `assertFactPath` / `isCodePath`
  reject any commit file that looks like code (`FactsOnlyViolation`) *before* staging, and
  `normalizeRepoPath` contains every write inside the working dir — no `..` escape, no absolute
  path (NFR-009). **The data repo stores FACTS, NEVER CODE.**
- **Auth by reference — `ReferenceGitAuth`**: holds NAMES (`GitAuthRef`), resolves values lazily
  through the injected `SecretResolver`; an unresolvable name throws `MissingSecret` — there is
  no unauthenticated or inline fallback (FR-020, Principle 9).

## Select it in `ever.yml`

Declarative, one line; swapping hosts is a config diff, never a code change (FR-019):

```yaml
# ever.yml (quickstart §5)
git: generic
generic:
  url: git@example.com:acme/acme-facts.git
  sshKeyRef: ACME_DEPLOY_KEY        # by reference — no literal secret in ever.yml (FR-020)
```

The default-export plugin registers ONE singleton on `GitProviderRef`. Its factory reads the
typed boot substrate `ctx.boot = { fs, http, dir }` (`PluginContext.boot`, FR-002) and yields a
**working** provider wired to the injected fs + http; absent `ctx.boot`, the provider still
constructs, refuses every control-plane op, and throws **actionably** on a data-plane call —
the floor is never silently a no-op. A host runtime (or a test) can equivalently build it
directly: `createGenericProvider({ fs, http, dir }, authRef, secret)`.

## Public API surface (named exports)

- **Provider**: `GenericProvider`, `GENERIC_PROVIDER_ID` (`'generic'`),
  `createGenericProvider`, the `GenericProviderConfig` / `GenericProviderOptions` types, and
  the `default` plugin (`definePlugin`).
- **Data plane**: `IsomorphicDataPlane`, `DEFAULT_AUTHOR`, `normalizeRepoPath`
  (+ `DataPlaneOptions`, `GitFs`, `GitHttp` types).
- **Auth**: `ReferenceGitAuth` (+ `GitAuthRef`, `SecretResolver` types).
- **Capability gate**: `EMPTY_CAPABILITIES`, `hasCapability`, `requireCapability`.
- **Facts / versioning**: `assertFactPath`, `isCodePath`, `makeDataVersion`.
- **Errors**: `UnsupportedCapability`, `MissingSecret`, `FactsOnlyViolation`, `PushRejected`.
- **Contract types** (vendored from `docs/specs/008-git-providers/contracts/`): `Blob`,
  `Capability`, `CapabilitySet`, `CommitFile`, `CommitInput`, `CommitResult`, `DataVersion`,
  `GitAuth`, `GitProvider`, `GitProviderFactory`, `PullRequestInput`, `PullRequestRef`,
  `RepoTree`, `TreeEntry` — plus the `VERSION` marker.

## Honest seams (TODO-gated, never silently faked)

- **`TODO(M0)`** — `GitProviderRef` in `@ever-zero/plugin` is still a minimal placeholder (an
  optional `resolveRef` only), so the default export registers a thin adapter that delegates
  `resolveRef` to `dataVersion`. Once core promotes the full source-layer contract behind the
  token, the adapter collapses to registering `GenericProvider` directly.
- **`TODO(M3)`** — the data plane, capability gate, errors, and contract types are **vendored
  per package** (the shared `@ever-zero/git-core` does not exist yet); names/shapes do not change on
  extraction.
- **`TODO(D3)` / D9** — capability-vocabulary openness and push-conflict handling are
  `[NEEDS CLARIFICATION]` items routed to Governance; the MVP ships the provisional defaults
  (closed-with-extensibility vocabulary; fail-with-`PushRejected`, no auto-rebase).

## Boundaries (by design, not gaps)

- No host SDK, no `DataSource`, no webhook management — by definition of the floor. Host-API
  control planes live in the siblings `@ever-zero/git-github` (Octokit, all five flags) and
  `@ever-zero/git-gitlab` (Gitbeaker, MR-as-PR).
- The kernel, secrets mechanism, grounding, and cache-key computation are consumed, not owned
  (spec 008 "Out of Scope").

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (src/*.test.ts, incl. the isomorphic-git integration test)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `isomorphic-git`.

## License

[Apache-2.0](../../../LICENSE).
