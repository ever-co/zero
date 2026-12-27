# `@ever-zero/git-github`

> **`GitProvider` for GitHub: isomorphic-git (data plane) + Octokit (capability-flagged control
> plane); plus a read-only GitHub `DataSource`. Facts only.** GitHub is the **default** host and
> advertises the full five-flag control plane (FR-006).
> Spec: `docs/specs/008-git-providers/`. Constitution: Principles 1, 5, 8, 9.
> License: Apache-2.0. Private/`restricted` publish.

One provider object, two tiers: the **universal data plane** every host shares, and a
**capability-flagged control plane** backed by `@octokit/rest`. Its manifest (`package.json`
`ever`) declares `provides: ["ever.git"]`, `net: [github.com, api.github.com,
raw.githubusercontent.com]`, `secrets: [GITHUB_TOKEN, GITHUB_WEBHOOK_SECRET]` — the kernel
grants exactly those, nothing more (FR-021, Principle 9). Exactly one `GitProvider` wins per
environment, resolved **once at boot** against `GitProviderRef` (FR-018, §75.3, Principle 8).

## What ships here

- **Data plane — `DataPlane`** (FR-002, NFR-002): clone / pull / `readTree` / `readBlob` /
  `branch` / `commit` / `push` / `dataVersion(ref)` over isomorphic-git — pure JS, edge-safe.
  `push(branch?, { force? })` defaults to a safe non-force push; a non-fast-forward surfaces as
  `PushConflict`, never auto-rebases (FR-025, D9). Optional `cloneDepth` / `singleBranch` tune
  clone performance, defaults preserve the full-clone behavior (FR-026). The facts-only gate
  (`assertFactsOnly` / `isCodePath` → `FactsOnlyViolation`) and `normalizeRepoPath` containment
  (NFR-009) run *before* any write — **the data repo stores FACTS, NEVER CODE** (Principle 1).
- **Control plane — `GitHubControlPlane`** (FR-003/FR-005): `openPullRequest`, `manageWebhook`,
  `reportCheck`, `manageRelease`, `createRepo`, each gated through `assertCapable` against
  `GITHUB_CAPABILITIES = { pr, webhooks, checks, releases, repo:create }` — GitHub is the one
  first-party host advertising **all five** flags. `makeOctokit` accepts an
  `OctokitExtraOptions` bag (`baseUrl` for GitHub Enterprise Server, `userAgent`, a custom
  `request` transport); the resolved by-reference token always wins for `auth` (FR-027, FR-020).
- **Webhook verification — `verifyGitHubWebhook`** (FR-010, NFR-008): HMAC-SHA256 over the raw
  body against `GITHUB_SIGNATURE_HEADER` (`x-hub-signature-256`), timing-safe, total (returns a
  boolean, never throws). Unverifiable payloads are rejected before the runtime acts.
- **`GitHubDataSource` — read-only, `query` only** (FR-011/FR-012, FR-017): a distinct
  capability from the GitProvider. It lists a collection at a ref through any `RepoReader` and
  returns rows **branded `Untrusted<>`** with `Provenance` attached — results go to grounding,
  never to a commit (Principle 5, FR-031). It deliberately advertises neither `import` (the
  repo is git-native) nor `subscribe` (push webhooks are a GitProvider concern).
- **Auth by reference — `resolveGitHubAuth`**: NAMES in config (`tokenEnv`, defaults
  `GITHUB_TOKEN`; `webhookSecretEnv`, defaults `GITHUB_WEBHOOK_SECRET`), values resolved through
  the `SecretResolver`; unresolvable → `MissingSecret`, no unauthenticated fallback (FR-020).
- **`dataVersionFromOid` / `toCoreDataVersion`**: the deterministic `{ ref, hash }` revision id
  caches key on, plus the conversion to `@ever-zero/core`'s opaque `DataVersion` so grounding can
  stamp facts with the content-addressed identity (FR-008, FR-030, NFR-007).

## Select it in `ever.yml`

Declarative, one line; `git: github` → `git: gitlab` is a config diff with **no other change**
(FR-019, AC-2):

```yaml
# ever.yml (quickstart §1)
git: github
github:
  repo: ever-co/acme-facts
  tokenEnv: GITHUB_TOKEN            # by reference — no literal token in ever.yml (FR-020)
```

At boot the kernel's selection step calls `configureGitHub({ config, secrets, fs? })` once with
the resolved `GitHubConfig` (`repo`, `tokenEnv?`, `webhookSecretEnv?`, `defaultBranch?`,
`dir?`), then the default-export plugin's factory builds ONE singleton via
`buildGitHubProvider()`. Unconfigured resolution throws actionably — there is **no**
unauthenticated fallback. Tests and host runtimes can construct directly through
`createGitHubProvider({ config, secrets, dir, fs? })`.

## Public API surface (named exports)

- **Provider / wiring**: `GitHubProvider`, `createGitHubProvider`, `configureGitHub`,
  `buildGitHubProvider` (+ `GitHubProviderOptions`, `GitHubConfig`, `GitHubWiring` types), and
  the `default` plugin (`definePlugin`).
- **DataSource**: `GitHubDataSource` (+ `GitHubDataSourceOptions`, `RepoReader` types).
- **Data plane**: `DataPlane`, `DEFAULT_DATA_PLANE_AUTHOR`, `normalizeRepoPath`, `isCodePath`,
  `assertFactsOnly` (+ `DataPlaneOptions`, `GitFs` types).
- **Control plane**: `GitHubControlPlane`, `makeOctokit`, `parseRepoSlug` (+
  `ControlPlaneOptions`, `SecretLookup`, `RepoCoordinates`, `OctokitExtraOptions` types).
- **Webhooks**: `verifyGitHubWebhook`, `GITHUB_SIGNATURE_HEADER`, `GITHUB_SIGNATURE_SCHEME`.
- **Auth**: `resolveGitHubAuth` (+ `GitHubAuthRef`, `SecretResolver` types).
- **Capabilities / versioning**: `GITHUB_CAPABILITIES`, `capabilitySet`, `assertCapable`,
  `dataVersionFromOid`, `toCoreDataVersion`.
- **Errors**: `UnsupportedCapability`, `MissingSecret`, `PushConflict`, `FactsOnlyViolation`.
- **Contract types** (vendored from `docs/specs/008-git-providers/contracts/`): `GitProviderContract`,
  `DataSourceContract`, `Capability`, `CapabilitySet`, `DataVersion`, `RepoTree`, `TreeEntry`,
  `Blob`, `CommitInput`, `CommitResult`, `GitAuth`, `PullRequestInput`, `PullRequestRef`,
  `WebhookInput`, `WebhookRef`, `CheckInput`, `ReleaseInput`, `ReleaseRef`, `RepoInput`,
  `RepoRef`, `DataSourceOperation`, `QueryRequest`, `QueryResult`, `Provenance`,
  `ImportOptions`, `ImportedFile`, `ImportResult`, `UpstreamEvent`.

## Honest seams (TODO-gated, never silently faked)

- **`TODO(M3)`** — the data plane, capability gate, auth, errors, webhook-HMAC core,
  `dataVersion` derivation, and contract types are **vendored here** pending extraction into the
  shared `@ever-zero/git-core`; names/shapes do not change.
- **`GitProviderRef` is still minimal** in `@ever-zero/plugin` (an optional `resolveRef`);
  `GitHubProvider` satisfies it structurally *and* implements the full source-layer contract,
  so registration needs no adapter — the token's target type widens later without an impl change
  (FR-029).
- **D3 / D9** — capability-vocabulary openness and push-conflict handling are
  `[NEEDS CLARIFICATION]` items routed to Governance; the MVP ships closed-with-extensibility
  and fail-with-`PushConflict` (no auto-rebase).

## Boundaries (by design, not gaps)

- The external `source-*` DataSources (SQL / CMS / object-store / search) do **not** live here —
  the only shipped source is the git-native, read-only `GitHubDataSource` (spec 008 as-built).
- Kernel, secrets resolution, grounding, and cache-key computation are consumed, not owned.
- Sibling hosts: `@ever-zero/git-gitlab` (MR-as-PR, the swap-proof second provider) and
  `@ever-zero/git-generic` (the data-plane-only universal floor).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@octokit/rest`, `@octokit/webhooks`,
`isomorphic-git`.

## License

[Apache-2.0](../../../LICENSE).
