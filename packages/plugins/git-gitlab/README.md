# `@ever-zero/git-gitlab`

> **`GitProvider` for GitLab: isomorphic-git + Gitbeaker (MR-as-PR). The swap-proof second
> provider.** `openPullRequest` opens a GitLab **merge request** while exposing the same
> operation as GitHub, so `git: github` → `git: gitlab` is a one-line `ever.yml` change (FR-007,
> FR-019, AC-2/AC-4). Spec: `docs/specs/008-git-providers/`. Constitution: Principles 1, 5, 8, 9.
> License: Apache-2.0. Private/`restricted` publish.

This package exists to **prove the seam swaps**: same data repo, same calls, a different host,
no code change anywhere else (Appendix J of the design doc — "a worked extension: a GitLab
provider"). Its manifest (`package.json` `ever`) declares `provides: ["ever.git"]`,
`net: [gitlab.com]`, `secrets: [GITLAB_TOKEN]` — least privilege, granted by the kernel
(FR-021, Principle 9). Exactly one `GitProvider` wins per environment, resolved **once at
boot** against `GitProviderRef` (FR-018, §75.3, Principle 8).

## What ships here

- **Data plane — `IsomorphicDataPlane`** (FR-002, NFR-002): the same universal pure-JS plane as
  the siblings — clone / pull / `readTree` / `readBlob` / `branch` / `commit` / `push` /
  `dataVersion(ref)`, edge-safe, no `git` binary. `push(branch?, { force? })` defaults to a safe
  non-force push; a non-fast-forward fails with an actionable error, never auto-rebases (FR-025,
  D9). The facts-only gate (`assertFactsOnly` / `isCodePath`) runs before any write — **the data
  repo stores FACTS, NEVER CODE** (Principle 1, FR-022, NFR-005).
- **Control plane — `GitLabControlPlane`** over `@gitbeaker/rest` (FR-003/FR-005), advertising
  `capabilities = { pr, webhooks, checks }` (the §72.1 GitLab MVP row):
  - **MR-as-PR**: `openPullRequest` → Gitbeaker `MergeRequests.create`, returning
    `kind: 'merge-request'` — callers never branch on host identity (FR-007).
  - **Webhooks**: `manageWebhook` → `ProjectHooks.add`, mapping the uniform `events: string[]`
    onto GitLab's native hook flags, each off unless requested (FR-028).
  - **Checks**: `reportCheck` → `Commits.editStatus` (GitLab commit status = a CI check), with
    `toGitLabState` translating the uniform state vocabulary.
  - `manageRelease` / `createRepo` are **not advertised** and refuse with
    `UnsupportedCapability` through `requireCapability` — total refusal, never partial (FR-005).
- **Webhook verification — `verifyGitLabWebhook`** (FR-010, NFR-008): unlike GitHub's HMAC,
  GitLab sends a shared secret verbatim in `GITLAB_TOKEN_HEADER` (`x-gitlab-token`); the check
  is constant-time, total (boolean, never throws), and rejects anything unverifiable before the
  runtime acts.
- **Auth by reference — `createGitLabAuth`** (+ the ambient `envSecrets` provider): NAMES only
  (`tokenEnv`, defaults `GITLAB_TOKEN`; optional `webhookSecretEnv`, `username` — defaults to
  `oauth2` for PAT/project-token HTTPS auth); unresolvable → `MissingSecret`, no
  unauthenticated fallback (FR-020).
- **`dataVersionFromTreeOid`**: the deterministic `{ ref, hash }` revision id downstream caches
  key on (FR-008, NFR-007).

## Select it in `ever.yml`

The acceptance test of the whole seam — change one line, nothing else (AC-2, quickstart §3):

```yaml
# ever.yml
git: gitlab                         # the ONLY change from `git: github`
gitlab:
  repo: acme/acme-facts
  tokenEnv: GITLAB_TOKEN            # by reference — no literal token in ever.yml (FR-020)
```

The default-export plugin registers ONE singleton on `GitProviderRef`. Its factory reads the
typed boot substrate (`PluginContext.boot`, FR-002) as a `GitLabBootSubstrate` — only
`projectId` is required; `host` (default `https://gitlab.com`), `dir`, `url`, `defaultBranch`,
`tokenEnv`, `webhookSecretEnv`, and `username` all default sensibly. Absent a boot substrate the
factory degrades to per-repo lazy coordinates so refs still resolve creds-free — never a crash.
Direct construction for hosts/tests: `new GitLabProvider({ auth, url, dir, projectId, ... })` or
`createGitLabProvider({ auth }, repo)`.

## Public API surface (named exports)

- **Provider**: `GitLabProvider`, `createGitLabProvider` (+ `GitLabProviderOptions`,
  `GitLabBootSubstrate` types), and the `default` plugin (`definePlugin`).
- **Control plane**: `GitLabControlPlane`, `toGitLabState`, `DEFAULT_GITLAB_HOST`
  (+ `ControlPlaneConfig`, `GitLabCommitState`, `SecretLookup` types).
- **Data plane**: `IsomorphicDataPlane`, `assertFactsOnly`, `isCodePath`,
  `DEFAULT_GITLAB_AUTHOR` (+ `DataPlaneConfig` type).
- **Webhooks**: `verifyGitLabWebhook`, `GITLAB_TOKEN_HEADER`.
- **Auth**: `createGitLabAuth`, `envSecrets` (+ `GitLabAuthRef`, `SecretsProvider` types).
- **Capabilities / versioning**: `capabilitySet`, `hasCapability`, `requireCapability`,
  `dataVersionFromTreeOid`.
- **Errors**: `UnsupportedCapability`, `MissingSecret`.
- **Contract types** (vendored from `docs/specs/008-git-providers/contracts/`):
  `GitProviderContract`, `GitProviderFactory`, `Capability`, `CapabilitySet`, `DataVersion`,
  `RepoTree`, `TreeEntry`, `Blob`, `CommitInput`, `CommitResult`, `GitAuth`,
  `PullRequestInput`, `PullRequestRef`, `WebhookInput`, `WebhookRef`, `CheckInput`,
  `ReleaseInput`, `ReleaseRef`, `RepoInput`, `RepoRef` — plus the `VERSION` marker.

## Honest seams (TODO-gated, never silently faked)

- **`TODO(M0)`** — `GitProviderRef` in `@ever-zero/plugin` is still a minimal placeholder (an
  optional `resolveRef`), so the default export registers a thin adapter delegating `resolveRef`
  to `dataVersion`; the full `GitLabProvider` is reachable via the named exports. Once core
  promotes the full contract behind the token, the adapter drops.
- **`TODO(M3)`** — auth, capability gate, data plane, `dataVersion` derivation, errors, and the
  contract types are **vendored here** pending extraction into the shared `@ever-zero/git-core`; the
  Gitbeaker result shapes are kept narrow until its types are pinned; Releases is unadvertised
  until added to the capability set.
- **D3 / D9** — capability-vocabulary openness and push-conflict handling are
  `[NEEDS CLARIFICATION]` items routed to Governance; the MVP ships closed-with-extensibility
  and fail-on-non-fast-forward (no auto-rebase).

## Boundaries (by design, not gaps)

- No `DataSource` ships here (the only shipped source today is `@ever-zero/git-github`'s read-only
  `GitHubDataSource`); `releases` / `repo:create` are outside the GitLab MVP capability set.
- Kernel, secrets resolution, grounding, and cache-key computation are consumed, not owned.
- Siblings: `@ever-zero/git-github` (the default host, all five control-plane flags) and
  `@ever-zero/git-generic` (the data-plane-only universal floor).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (test/*.test.ts, incl. the Gitbeaker wire + iso-git integration tests)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@gitbeaker/rest`, `isomorphic-git`.

## License

[Apache-2.0](../../../LICENSE).
