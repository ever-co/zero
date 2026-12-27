# @ever-zero/git-core

The shared substrate every **git-\*** provider adapter builds on. It holds only what is genuinely
common — byte-identical — across `@ever-zero/git-generic`, `@ever-zero/git-github`, and `@ever-zero/git-gitlab`,
so there is ONE canonical definition instead of three field-for-field copies.

## What lives here

- **The source-layer GitProvider type contract** (`src/contract.ts`): the capability tokens
  (`Capability`, `CapabilitySet`), the data-plane values (`DataVersion`, `TreeEntry`, `RepoTree`,
  `Blob`, `CommitFile`, `CommitInput`, `CommitResult`), the auth-by-reference handle (`GitAuth`),
  and the control-plane I/O shapes (`PullRequestInput`/`PullRequestRef`, `WebhookInput`/`WebhookRef`,
  `CheckInput`, `ReleaseInput`/`ReleaseRef`, `RepoInput`/`RepoRef`). These mirror
  `docs/specs/008-git-providers/contracts/git-provider.ts` (FR-001..FR-010, FR-018..FR-022 ·
  Design §35, §72.1).
- **The host-agnostic capability gate** (`src/capability.ts`): `capabilitySet`, `hasCapability`,
  `requireCapability` — plus the shared `UnsupportedCapability` error (`src/errors.ts`) the guard
  throws. The refusal is total (FR-005): an absent flag throws, never a silent no-op.
- **The canonical isomorphic-git data-plane** (`src/data-plane.ts`, 008 T061): the single
  `IsomorphicDataPlane` — clone / pull / readTree / readBlob / branch / commit / push / dataVersion +
  the auto-rebase concurrency policy — extracted from the three adapters that each vendored a copy.
  Its DEFAULTS reproduce git-github's behavior (commit-oid `dataVersion`, ref-based commit,
  `refs/heads/<ref>` pushes); a small `DataPlaneStrategy` surface (`dataVersionKind`, `commitMode`,
  `remoteRefMode`, `factsGuard`, `conflictError`, `commitSignature`, `anonymousAuthFallback`,
  `rethrowNonRejectPush`, `normalizePaths`, `singleBranch`) lets each adapter bind its exact prior
  behavior. `fs`/`http` are optional (default `node:fs` + `isomorphic-git/http/node`), so github/gitlab
  get the bundled backend while git-generic injects its edge-safe clients.
- **The facts-only commit guard** (`src/facts.ts`): the canonical code-path predicate (`isCodePath` /
  `CODE_EXTENSIONS`) plus `makeFactsGuard(makeError)` so each adapter throws ITS taxonomy's error, and
  a default `assertFactsOnly` / `assertFactPath` / `FactsOnlyViolation`.
- **The deterministic `dataVersion` derivations** (`src/data-version.ts`): `dataVersionFromOid`
  (git-github), `dataVersionFromTreeOid` (git-gitlab), `makeDataVersion` (git-generic, SHA-256 over the
  tree OID), and `toCoreDataVersion`.
- **The auto-rebase concurrency policy** (`src/rebase.ts`): `ConcurrencyPolicy`, the ratified defaults
  (`DEFAULT_CONCURRENCY_POLICY` = `'auto-rebase'`, `DEFAULT_REBASE_RETRIES`), and `isRealMergeConflict`.
- **A pluggable data-plane backend** (`src/backends/`): the default is isomorphic-git; an OPTIONAL
  native `simple-git` backend (`SimpleGitDataPlane`, an optional peerDependency loaded lazily) offers a
  git-binary fast-path, selected only when `EVER_GIT_BACKEND=simple-git` AND it resolves
  (`selectBackend(env)`). `test/backend-parity.test.ts` proves the backends agree on tree-oid /
  dataVersion / commit results for the same content (gated on `simple-git` availability).

## What deliberately stays in each adapter (host-specific)

`git-core` does **not** own anything whose behavior is not expressible as a data-plane strategy knob:

- per-host auth token flows (`resolveGitHubAuth` + `x-access-token` vs `createGitLabAuth` + `oauth2`
  vs git-generic's `ReferenceGitAuth`);
- the control-plane SDK shells (Octokit / Gitbeaker) and the webhook verification schemes
  (`verifyGitHubWebhook` HMAC-SHA256 vs `verifyGitLabWebhook` shared-token);
- the divergent error CLASSES + messages (`MissingSecret`, each host's `FactsOnlyViolation`, and the
  push-rejection error — `PushRejected` on git-generic, `PushConflict` on git-github, an inline error
  on git-gitlab). git-core owns the shared PREDICATE + policy; each adapter injects its own error;
- the GitHub-only read-only `DataSource` contract.

Each adapter **re-exports** the shared names from `@ever-zero/git-core` (and binds the canonical data-plane
with its own strategy), so every name a downstream consumer imports from `@ever-zero/git-*` — including
`IsomorphicDataPlane` / `DataPlane`, `assertFactsOnly`, `isCodePath`, `normalizeRepoPath`,
`DEFAULT_AUTHOR` — stays stable and identical.

## Scripts

```bash
pnpm --filter @ever-zero/git-core build       # tsc -p tsconfig.json → dist/
pnpm --filter @ever-zero/git-core typecheck   # tsc --noEmit
pnpm --filter @ever-zero/git-core test        # vitest run
```

## Note

`TODO(M0)`: once `@ever-zero/core`/`@ever-zero/plugin` widen the `GitProvider`/`DataSource` placeholders to
the full source-layer contract, these shared types collapse into `@ever-zero/core` and this package
re-exports from there — the names and shapes do not change.
