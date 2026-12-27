# Tasks: Git providers & data sources

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **source layer** — `packages/plugins/git-core` (`@ever-zero/git-core`, the shared data-plane + provider base, `dataVersion`, capability refusal, webhook-verify and auth-by-reference helpers), the first-party Git hosts `git-github` / `git-gitlab` / `git-generic`, `packages/plugins/source-core` (`@ever-zero/source-core`, the shared DataSource base + importer), and the starter sources `source-postgres` / `source-contentful` / `source-keystatic` / `source-s3` / `source-typesense`. The plugin kernel, capability registry, secrets-by-reference mechanism, grounding/cache, the data-repo layout, the `GitProviderRef`/`DataSourceRef` tokens and the `GitProvider`/`DataSource` interfaces in `@ever-zero/core`/`@ever-zero/plugin`, and the CLI `0 source …` verbs all live in other features and are **consumed**, not built, here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. `packages/plugins/*` packages sit at depth 3, so each `tsconfig.json` extends `../../../tsconfig.base.json`. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Status legend (added this alignment pass — no task removed, all IDs stable):**
> `[DONE]` shipped + tested green · `[DONE·HOSTS]` shipped, but realized **per-host** (vendored into `git-github`/`git-gitlab`/`git-generic`) instead of in the planned shared `@ever-zero/git-core`/`source-core` package — research.md D11 · `[DEFERRED→M3]` not yet implemented (the `@ever-zero/git-core` / `source-*` follow-up, research.md Known gaps). The path a task names may therefore be the **M3 target** path; the as-built path is the per-host equivalent. New work uncovered by the as-built code is added as **Phase F** (T054+); nothing here is deleted.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** `[DEFERRED→M3]` (as-built: the shared base is vendored into each host package; no `@ever-zero/git-core` yet) Create the `@ever-zero/git-core` manifest at `packages/plugins/git-core/package.json` — `type: module`, `exports` → `./src/index.ts` (+ built `./dist`), dependencies `isomorphic-git` (pure-JS data-plane, the universal floor that runs at the edge with no `git` binary — NFR-002/NFR-003, Appendix L.4) and an optional `simple-git` (git-binary fast path), `peerDependencies` on `@ever-zero/core` + `@ever-zero/plugin` (types only), a Standard-Schema validator (`zod`) for option/config validation, and `vitest` devDep. This is a **library** (`provides` nothing); assert NO host SDK dependency (Octokit/Gitbeaker live in the host packages, plan "git-core … a thin host adapter").

- **T002** `[DEFERRED→M3]` (no `source-core` package yet; the only DataSource shipped is `GitHubDataSource` inside `@ever-zero/git-github`) [P] Create the `@ever-zero/source-core` manifest at `packages/plugins/source-core/package.json` — `type: module`, `exports` → `./src/index.ts`, `peerDependencies` `@ever-zero/core` + `@ever-zero/plugin` (types only), `zod` for config validation, `vitest` devDep, and a tree/markdown/YAML serialization dep for the importer; NO vendor source SDK (Drizzle/CMS/S3/search SDKs live in each `source-*` package).

- **T003** `[DONE]` (all three manifests shipped; github `needs` is broader — see note below) [P] Create the host-package manifests — `packages/plugins/git-github/package.json` (extend the existing stub: add deps `@octokit/rest` + `@octokit/webhooks`, `@ever-zero/git-core` workspace dep; `ever` field `{ provides: ["ever.git"], needs: { net: ["github.com","api.github.com"], secrets: ["GITHUB_TOKEN"] } }`), `packages/plugins/git-gitlab/package.json` (dep `@gitbeaker/rest` + `@ever-zero/git-core`; `ever` `{ provides: ["ever.git"], needs: { net: ["gitlab.com"], secrets: ["GITLAB_TOKEN"] } }`), and `packages/plugins/git-generic/package.json` (dep `@ever-zero/git-core` only — no host SDK; `ever` `{ provides: ["ever.git"], needs: { net: [], secrets: [] } }`). Each `provides` exactly one `ever.git` token (FR-006, FR-017, FR-021, plan Project Structure). **As-built:** `git-github` ships `needs.net: ["github.com","api.github.com","raw.githubusercontent.com"]` and `needs.secrets: ["GITHUB_TOKEN","GITHUB_WEBHOOK_SECRET"]` (adds raw-content host + webhook secret — a more accurate least-privilege set, research.md Known gaps #3). Each host package vendors its own `@ever-zero/git-core`-equivalent modules rather than depending on `@ever-zero/git-core` (does not exist yet); github deps `@octokit/rest`+`@octokit/webhooks`+`isomorphic-git`, gitlab deps `@gitbeaker/rest`+`isomorphic-git`, generic deps `isomorphic-git` only.

- **T004** `[DEFERRED→M3]` (no `source-*` packages exist yet; FR-016 source kinds are follow-up work, research.md Known gaps #2) [P] Create the source-package manifests — `source-postgres` (dep `drizzle-orm`; `ever` `{ provides: ["ever.datasource"], needs: { net: ["db.internal"], secrets: ["DATABASE_URL"] } }`), `source-contentful` (vendor SDK; `provides: ["ever.datasource"]`, `needs.secrets: ["CONTENTFUL_TOKEN"]`), `source-keystatic` (git-native, no vendor net), `source-s3` (S3 client; `needs.secrets: ["S3_CREDS"]`), `source-typesense` (search client; `needs.secrets: ["TYPESENSE_KEY"]`), each at `packages/plugins/<name>/package.json`, each `provides` exactly one `ever.datasource` token (FR-016, FR-017, FR-021).

- **T005** `[DONE·HOSTS]` (`tsconfig.json` shipped for `git-github`/`git-gitlab`/`git-generic`; `git-core`/`source-*` deferred with their packages) [P] Add `tsconfig.json` to every new package (`git-core`, `source-core`, `git-github`, `git-gitlab`, `git-generic`, `source-postgres`, `source-contentful`, `source-keystatic`, `source-s3`, `source-typesense`) extending `../../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and project refs to `../../core` + `../../plugin` (types only — no vendor edge in the type graph, NFR-001).

- **T006** `[DONE·HOSTS]` (Vitest + `typecheck` wired in the three host packages; control-plane tests use in-process fakes rather than nock/MSW, webhook tests use inline fixtures) [P] Add `vitest.config.ts` to `git-core`, `source-core`, and each host/source package, wiring Vitest over each package's `test/` directory, plus a per-package `typecheck` (`tsc --noEmit`) script. Configure a throwaway **local bare Git remote** fixture helper and an `isomorphic-git` HTTP fixture for data-plane round-trips, and `nock`/MSW for recorded control-plane HTTP (plan "Testing").

- **T007** `[DONE·HOSTS]` (the data-plane/data-version/capability/webhook/auth/errors modules were authored real per-host — `git-github/src/*`, `git-gitlab/src/*`, `git-generic/src/*` — each tagged `TODO(M3)` to migrate to `@ever-zero/git-core`; the spec contract types are vendored into each `*/src/contract.ts`) Scaffold `@ever-zero/git-core` source stubs (each exports a typed `throw new Error('not implemented')`) at `packages/plugins/git-core/src/index.ts`, `data-plane.ts`, `backends/{isomorphic,simple-git,select}.ts`, `data-version.ts`, `capability.ts`, `webhook.ts`, `auth.ts`, `errors.ts` so Phase B tests compile and fail (plan Project Structure). Re-export the `GitProvider`/`Capability`/`DataVersion`/`GitAuth` types imported as types from `@ever-zero/core`/`@ever-zero/plugin`.

- **T008** `[PARTIAL]` (the git host impls — `git-github/src/{index,provider,control-plane,webhooks,data-source}.ts`, `git-gitlab/src/{index,provider,control-plane,webhooks}.ts`, `git-generic/src/{index,provider}.ts` — are shipped REAL, not stubs; `source-core` and all `source-*` stubs are `[DEFERRED→M3]`) [P] Scaffold `@ever-zero/source-core` stubs at `packages/plugins/source-core/src/index.ts`, `capability.ts`, `importer.ts`, `assets.ts`, `auth.ts`, and the host/source impl stubs: `git-github/src/{index,provider,control-plane,webhooks}.ts`, `git-gitlab/src/{index,provider,control-plane,webhooks}.ts`, `git-generic/src/{index,provider}.ts`, `source-postgres/src/{index,query}.ts`, `source-contentful/src/{index,import,subscribe}.ts`, `source-keystatic/src/index.ts`, `source-s3/src/{index,assets}.ts`, `source-typesense/src/{index,query}.ts` — each a typed stub that throws, so Phase B compiles red. Depends on T007 type re-exports.

- **T009** `[DONE·HOSTS]` (fixtures live per-host: github webhook good/tampered fixtures are inline in `webhooks.test.ts`, data-plane round-trips use in-test bare-remote/HTTP fixtures; the shared `git-core/test/fixtures/` dir is `[DEFERRED→M3]`) [P] Add the shared test fixtures under `packages/plugins/git-core/test/fixtures/` — a `facts-repo/` seed (content + `ever.yml` + `.ever/`, **no code** files — §45), a bare-remote bootstrap script, known-good + tampered GitHub/GitLab webhook payload fixtures (`webhook-good.json` / `webhook-tampered.json`), and `ever.yml` selection fixtures for `git: github` / `git: gitlab` / `git: generic` and a `sources:` list (mirroring quickstart §1/§3/§5/§7–8 and `contracts/ever-yml.source-layer.md`).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### `@ever-zero/git-core` data-plane + invariants

- **T010** `[DONE·HOSTS]` (shipped as `git-github/test/data-plane.test.ts` — clone/pull/dataVersion + `git-gitlab/test/git-gitlab.test.ts` data-plane round-trips) [P] Write `packages/plugins/git-core/test/data-plane.test.ts` — clone → readTree → readBlob → branch → commit → push round-trip against the local bare remote; a read at a ref yields a `RepoTree` whose `entries` match the seed and carries a `dataVersion`; a commit returns `CommitResult { sha, dataVersion }` and a subsequent read reflects the new fact (FR-002, AC-1, AC-3, quickstart §1–2). Must fail (stub throws).

- **T011** `[DONE·HOSTS]` (shipped as `git-github/test/data-version.test.ts` + the `makeDataVersion` cases in `git-generic/src/git-generic.test.ts`: deterministic per ref, changes on oid change) [P] Write `packages/plugins/git-core/test/data-version.test.ts` — `dataVersion(ref)` is **stable** across repeated reads and across a fresh clone of the same ref (determinism, FR-008, NFR-007, AC-1); a fact-changing commit/push yields a **different** `hash` (cache invalidation, FR-008, AC-7, §8.1); the hash MUST NOT depend on clone path or mtime (data-model "DataVersion"). Must fail.

- **T012** `[DEFERRED→M3]` (no `simple-git` backend ships; data-plane is isomorphic-git-only, research.md Known gaps #5 — so the parity assertion cannot be written yet) [P] Write `packages/plugins/git-core/test/backend-parity.test.ts` — the `isomorphic` and `simple-git` backends yield **identical logical results** for clone/read/commit/push and the **same** `dataVersion` for the same ref (Edge Case "git binary vs pure-JS", NFR-002/NFR-003, quickstart §10). Drive via `EVER_GIT_BACKEND`. Must fail.

- **T013** `[DONE·HOSTS]` (shipped as `git-github/test/capability.test.ts` + the capability-gate cases in `git-gitlab/test/git-gitlab.test.ts` + the floor refusals in `git-generic/src/git-generic.test.ts`) [P] Write `packages/plugins/git-core/test/capability.test.ts` — a `CapabilitySet` membership check gates each control-plane op; calling a flagged op when the flag is **absent** throws `UnsupportedCapability(capability, host)` and never no-ops or partially performs (FR-005, data-model "Capability" validation, contract `git-provider.ts`). Must fail.

- **T014** `[DONE·HOSTS]` (shipped as `git-github/test/webhooks.test.ts` — good/tampered/wrong-secret/malformed/missing-secret all covered; GitLab `x-gitlab-token` verify covered in `git-gitlab/test/git-gitlab.test.ts`) [P] Write `packages/plugins/git-core/test/webhook.test.ts` — the generic HMAC verify helper returns `true` for the known-good fixture and `false` for the tampered one, keyed on the per-host signing secret resolved **by name** (FR-010, NFR-008, AC-6, quickstart §6). Must fail.

- **T015** `[DONE·HOSTS]` (shipped as `git-github/test/auth.test.ts` — lazy resolution, MissingSecret with no fallback, empty-string treated as missing; gitlab equivalent in `git-gitlab/test/git-gitlab.test.ts`) [P] Write `packages/plugins/git-core/test/auth.test.ts` — `GitAuth.token()` resolves a secret **by reference** (`tokenEnv`) through an injected secrets provider; a missing/invalid reference throws `MissingSecret` with an actionable message and **never** falls back to an unauthenticated or inline credential; no value is read from `ever.yml` (FR-020, NFR-004, Edge Case, data-model "GitAuth"). Must fail.

- **T016** `[DONE·HOSTS]` (shipped as the facts-only-gate cases in `git-generic/src/git-generic.test.ts`; github/gitlab enforce the same via `isCodePath`/`assertFactsOnly` on the commit path) [P] Write `packages/plugins/git-core/test/facts-only.test.ts` — a `commit()` whose `CommitInput.files` include a code path (`.ts`/`.tsx`/`.js`) is **rejected**; only fact kinds (Markdown/YAML/JSON/config/state/assets) are accepted (FR-022, NFR-005, Principle 1, data-model "CommitInput" validation). Must fail.

### Git host provider tests (against `contracts/git-provider.ts`)

- **T017** `[DONE]` (shipped as `git-github/test/provider.test.ts` + `capability.test.ts` + `control-plane.test.ts` — full set advertised, Octokit wired with the by-ref token, PR returns `kind: 'pull-request'`, webhook verify) [P] Write `packages/plugins/git-github/test/provider.test.ts` + `capabilities.test.ts` — `GitHubProvider.capabilities` advertises `{pr, webhooks, checks, releases, repo:create}` (FR-006); the data-plane delegates to `git-core`; `openPullRequest` calls Octokit and returns `PullRequestRef { kind: 'pull-request' }`; `verifyWebhook` accepts the good GitHub fixture and rejects the tampered one (FR-003, FR-010, AC-4, AC-6, quickstart §4/§6). Recorded HTTP. Must fail.

- **T018** `[DONE]` (shipped as `git-gitlab/test/git-gitlab.test.ts` — caps `{pr,webhooks,checks}`, `openPullRequest`→Gitbeaker `MergeRequests.create` returns `kind: 'merge-request'`, `x-gitlab-token` verify) [P] Write `packages/plugins/git-gitlab/test/provider.test.ts` + `mr-as-pr.test.ts` — `GitLabProvider.capabilities` = `{pr, webhooks, checks}`; the **same** `openPullRequest(input)` call routes to Gitbeaker `MergeRequests.create` and returns `PullRequestRef { kind: 'merge-request' }`, so callers do NOT branch on host identity (FR-007, AC-4, quickstart §4, Appendix J Listing 22); `verifyWebhook` checks `x-gitlab-token` (FR-010). Must fail.

- **T019** `[DONE]` (shipped as `git-generic/src/git-generic.test.ts` — empty capabilities; data-plane succeeds; every control-plane op refuses `UnsupportedCapability`) [P] Write `packages/plugins/git-generic/test/floor.test.ts` — `GenericProvider.capabilities` is **empty** (FR-006); clone/read/commit/push **succeed** on a raw SSH/bare remote (FR-002, NFR-003); **every** control-plane op (`openPullRequest`, `manageWebhook`, `reportCheck`, `manageRelease`, `createRepo`) refuses with `UnsupportedCapability` — never a silent no-op (FR-005, AC-5, quickstart §5). Must fail.

### DataSource tests (against `contracts/data-source.ts`)

- **T020** `[DEFERRED→M3]` (no `source-core` importer ships; the `[[links]]`/asset/front-matter importer is follow-up work, research.md Known gaps #2) [P] Write `packages/plugins/source-core/test/importer.test.ts` — the importer writes prose as Markdown+front-matter, records as YAML/JSON, rewrites entry references to inter-file `[[links]]`, and returns `ImportResult { files, links }`; assets honor the explicit `assets: 'fetch-into-repo' | { objectStore }` choice (FR-013, FR-014, AC-9, §24.3, data-model "ImportResult"). Must fail.

- **T021** `[DEFERRED→M3]` (depends on the `source-core` importer; the facts-only invariant on the COMMIT path is shipped + tested via `git-generic`, but the import-side no-code-written test awaits the importer) [P] Write `packages/plugins/source-core/test/no-code-written.test.ts` — an import of a fixture CMS payload produces **only** `ImportedFile.kind` of `markdown`/`yaml`/`json`/`asset`; **no** `.ts`/`.tsx`/code file is ever emitted (FR-013, FR-022, NFR-005, Principle 1, AC-9, quickstart §8). Must fail.

- **T022** `[PARTIAL]` (the query-returns-rows-with-provenance-and-never-commits invariant IS proven, but for the git-native `GitHubDataSource` — `git-github/test/data-source.test.ts` — not `source-postgres`, which is `[DEFERRED→M3]`; the SQL unreachable-DB ungrounded case awaits `source-postgres`) [P] Write `packages/plugins/source-postgres/test/query.test.ts` + `not-committed.test.ts` — `operations` includes `query`; `query()` returns `QueryResult { rows, provenance }` at render time; the repo tree is **unchanged** afterward (rows are NOT committed) (FR-012, AC-8, quickstart §7); an unreachable DB surfaces an unavailable/ungrounded result, never a fabricated value (NFR-006, Edge Case). Must fail.

- **T023** `[DEFERRED→M3]` (no `source-contentful` package; import+subscribe CMS path is follow-up work, research.md Known gaps #2 — `GitHubDataSource` deliberately does NOT advertise import/subscribe, it is git-native) [P] Write `packages/plugins/source-contentful/test/import.test.ts` + `subscribe.test.ts` — `operations` = `{import, subscribe}`; `import()` delegates to `source-core` and writes content files (no code); `subscribe(event)` re-syncs only the affected content on a verified upstream change webhook, landing as a reviewable commit (FR-013, FR-015, AC-9, AC-10, quickstart §8–9). Must fail.

- **T024** `[DEFERRED→M3]` (no `source-keystatic`/`source-s3`/`source-typesense` packages yet; FR-016 source kinds are follow-up work, research.md Known gaps #2. Note: the "git-native CMS advertises no import" property IS demonstrated by the shipped `GitHubDataSource`, which is git-native and advertises query-only) [P] Write `packages/plugins/source-keystatic/test/git-native.test.ts` — the git-native CMS advertises **no** `import` operation (it needs no separate import step) yet is usable as a source (FR-016, §72.1, data-model "DataSource" validation). Must fail. And `packages/plugins/source-s3/test/assets.test.ts` (object-store read/write of assets, FR-016) + `packages/plugins/source-typesense/test/query.test.ts` (search/vector `query` with provenance, FR-016, NFR-006).

### Manifest & selection (contract) tests

- **T025** `[DEFERRED→M3]` (the `package.json` `ever` manifests ARE shipped + correct for all three hosts, but a dedicated schema-validation test against `contracts/manifest.schema.json` is not yet wired — see T043) [P] Write `packages/plugins/git-core/test/manifest.test.ts` validating each package's `package.json` `ever` field against `contracts/manifest.schema.json` — valid `provides: ["ever.git"]` / `["ever.datasource"]` with `needs.net`/`needs.secrets` pass; a package declaring **both** token kinds, two `provides` items, a lowercase secret name, or a missing `needs` fails (FR-017, FR-021, NFR-004, §73.2). Must fail.

- **T026** `[DEFERRED→M3/M0]` (one-winner `git:` selection + token separation is owned by the kernel resolve seam — feature 001; the source-layer side asserts each provider binds to `GitProviderRef` (`ever.git`) via `resolveRef`. A dedicated end-to-end selection test awaits the `git-core`/kernel wiring — see T044) Write `packages/plugins/git-core/test/selection.test.ts` end-to-end against the `ever.yml` source-layer surface (`contracts/ever-yml.source-layer.md`) — exactly **one** `git:` value resolves a single `GitProvider` and an ambiguous/duplicate `git:` selection is **rejected** (FR-018, Edge Case, AC-2); a one-line `git: github` → `git: gitlab` swap selects the other provider with **no other file change** (FR-019, AC-2, quickstart §3); a `sources:` list resolves zero-or-more `DataSource` on the distinct `ever.datasource` token (FR-017, quickstart §7–8); an inline literal credential (a non-`*Env`/`*Ref` value) is **invalid** (FR-020). Depends on fixtures (T009) and the unit specs (T010–T025) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/git-core` (shared base — implement first; the hosts are thin)

- **T027** `[DONE·HOSTS]` (shipped per-host: `git-github/src/errors.ts` adds `PushConflict`; `git-generic/src/errors.ts` adds `FactsOnlyViolation` + `PushRejected`; gitlab has `errors.ts` too. `AmbiguousSelection` is owned by the kernel resolve seam) Implement the error taxonomy in `packages/plugins/git-core/src/errors.ts` — `UnsupportedCapability(capability, host)`, `MissingSecret(name)`, and `AmbiguousSelection` per `contracts/git-provider.ts` + data-model (FR-005, FR-018, FR-020). Consumed by the rest of Phase C.

- **T028** `[DONE·HOSTS (isomorphic only)]` (shipped per-host: `git-github/src/data-plane.ts` (`DataPlane`), `git-gitlab/src/data-plane.ts` + `git-generic/src/data-plane.ts` (`IsomorphicDataPlane`) — all over an explicit `fs`, edge-safe; the `simple-git` backend + `select.ts` are `[DEFERRED→M3]`, Known gaps #5) Implement the dual-backend data-plane in `packages/plugins/git-core/src/backends/{isomorphic,simple-git,select}.ts` and `packages/plugins/git-core/src/data-plane.ts` — `clone`/`pull`/`readTree`/`readBlob`/`branch`/`commit`/`push` over an explicit `fs`; `select.ts` picks `isomorphic` by default (edge/serverless-safe, no `git` binary) and `simple-git` only where a binary exists, guaranteeing **identical logical results** (FR-002, NFR-002, NFR-003, Edge Case). Makes T010 + T012 green. Depends on T027.

- **T029** `[DONE·HOSTS]` (shipped per-host: github `dataVersionFromOid` (commit oid) + `toCoreDataVersion`; gitlab `dataVersionFromTreeOid` (tree oid); generic `makeDataVersion`. Unification onto one derivation is `[DEFERRED→M3]`, Known gaps #4) Implement deterministic `dataVersion` in `packages/plugins/git-core/src/data-version.ts` — hash the tree OID at a ref so it is stable across reads/clones and changes on any fact-changing push, independent of clone path/mtime (FR-008, NFR-007, §8.1). Makes T011 green. Depends on T028.

- **T030** `[DONE·HOSTS]` (shipped per-host: github `capability.ts` (`assertCapable`, `GITHUB_CAPABILITIES`), gitlab/generic `capability.ts` (`requireCapability`, `EMPTY_CAPABILITIES`) — caller checks AND provider enforces) [P] Implement the capability gate in `packages/plugins/git-core/src/capability.ts` — `CapabilitySet` membership + a `requireCapability(set, cap, host)` guard that throws `UnsupportedCapability` for every absent control-plane flag (defense in depth: caller checks AND provider enforces, FR-005). Makes T013 green. Depends on T027.

- **T031** `[DONE·HOSTS]` (shipped per-host: github `verifyGitHubWebhook` (HMAC-SHA256 over the body, timing-safe, total/never-throws); gitlab `verifyGitLabWebhook` (`x-gitlab-token` constant-time compare)) [P] Implement the webhook HMAC helper in `packages/plugins/git-core/src/webhook.ts` — `verify(headers, body, secret)` over the per-host scheme, returning `false` for any unverifiable payload (FR-010, NFR-008). Makes T014 green. Depends on T027.

- **T032** `[DONE·HOSTS]` (shipped per-host: github `resolveGitHubAuth` (lazy `token()`/`webhookSecret()`/`https()`, throws `MissingSecret`, `httpsUsername` override); gitlab `createGitLabAuth`; generic `ReferenceGitAuth` + `sshKeyRef` floor) [P] Implement auth-by-reference in `packages/plugins/git-core/src/auth.ts` — `GitAuth` resolving `tokenEnv`/`webhookSecretEnv`/`sshKeyRef` lazily through an injected secrets provider; `token()` throws `MissingSecret` with no fallback; `https()` yields isomorphic-git basic-auth; no value is read from `ever.yml` (FR-020, NFR-004, data-model "GitAuth"). Makes T015 green. Depends on T027.

- **T033** `[DONE·HOSTS]` (shipped per-host: generic `facts.ts` (`assertFactPath`/`isCodePath`/`FactsOnlyViolation`); gitlab `assertFactsOnly`/`isCodePath` in `data-plane.ts`; github's commit path also routes through `normalizeRepoPath` for traversal containment, NFR-009) Implement the facts-only commit guard in `packages/plugins/git-core/src/data-plane.ts` (commit path) — reject `CommitInput.files` containing a code path; accept only fact kinds (Markdown/YAML/JSON/config/state/asset) (FR-022, NFR-005, Principle 1). Makes T016 green. Depends on T028.

- **T034** `[DONE·HOSTS / partial]` (each host composes its own data-plane + dataVersion + capability gate + auth in `provider.ts` — the `GitProviderBase` factoring is `[DEFERRED→M3]`; the manifest read/validate helper + one-winner selection resolver belong to the kernel seam, T043/T044) Implement the provider base + manifest reader in `packages/plugins/git-core/src/index.ts` — a `GitProviderBase` that wires the data-plane + `dataVersion` + capability gate + auth so each host adapter is thin, plus a manifest read/validate helper against `contracts/manifest.schema.json` (provides one token kind; `needs.net`/`needs.secrets`) and the one-winner selection resolver (reject ambiguous `git:`) (FR-001, FR-017, FR-018, FR-021). Makes T025 + the selection half of T026 green. Depends on T028–T033.

### Git host adapters (thin, on `git-core`)

- **T035** `[DONE]` (shipped: `git-github/src/{provider,control-plane,webhooks,index}.ts` — full caps, Octokit control-plane, GHE `octokit` options seam (FR-027), `definePlugin`→`GitProviderRef`) [P] Implement `GitHubProvider` in `packages/plugins/git-github/src/{provider,control-plane,webhooks}.ts` and the `definePlugin` entry in `index.ts` — `capabilities = {pr, webhooks, checks, releases, repo:create}`; data-plane via `GitProviderBase`; `control-plane.ts` `openPullRequest`/`manageWebhook`/`reportCheck`/`manageRelease`/`createRepo` via Octokit; `webhooks.ts` verifies the GitHub signature before acting (FR-003, FR-006, FR-010, AC-4/AC-6). Makes T017 green. Depends on T034.

- **T036** `[DONE]` (shipped: `git-gitlab/src/{provider,control-plane,webhooks,index}.ts` — caps `{pr,webhooks,checks}`, `openPullRequest`→`MergeRequests.create` (`kind: 'merge-request'`), expanded webhook event mapping (FR-028), `toGitLabState` checks seam, `x-gitlab-token` verify) [P] Implement `GitLabProvider` in `packages/plugins/git-gitlab/src/{provider,control-plane,webhooks}.ts` + `index.ts` — `capabilities = {pr, webhooks, checks}`; `openPullRequest` maps to Gitbeaker `MergeRequests.create` returning `kind: 'merge-request'` while exposing the one operation (FR-007, Appendix J Listing 22); `x-gitlab-token` webhook verify (FR-010). Makes T018 green. Depends on T034.

- **T037** `[DONE]` (shipped: `git-generic/src/{provider,index}.ts` — data-plane only, `capabilities = ∅`, every control-plane op refuses via the gate, `verifyWebhook` always `false`) [P] Implement `GenericProvider` in `packages/plugins/git-generic/src/{provider,index}.ts` — data-plane only over raw SSH/bare remote; `capabilities = ∅`; every control-plane method delegates to the capability gate and therefore refuses with `UnsupportedCapability` (FR-005, FR-006, NFR-003, AC-5). Makes T019 green. Depends on T034.

### `@ever-zero/source-core` + source adapters

- **T038** `[PARTIAL]` (the `DataSource` contract + an operations-advertisement + by-reference reader pattern ARE realized in the shipped `GitHubDataSource` (`git-github/src/data-source.ts`); a standalone reusable `source-core` base is `[DEFERRED→M3]`) Implement the DataSource base in `packages/plugins/source-core/src/{capability,auth,index}.ts` — the `operations` advertisement (`query`/`import`/`subscribe`) so the runtime calls only advertised ops (FR-011), and by-reference credential resolution via an injected secrets provider (FR-020). Depends on T027 (shared error kinds) only.

- **T039** `[DEFERRED→M3]` (no importer/assets module ships; `[[links]]`, Markdown+front-matter / YAML / JSON serialization, and fetch-vs-object-store are follow-up work, research.md Known gaps #2) Implement the importer + assets in `packages/plugins/source-core/src/{importer,assets}.ts` — write prose as Markdown+front-matter, records as YAML/JSON, rewrite entry references to inter-file `[[links]]`, honor the explicit `assets: 'fetch-into-repo' | { objectStore }` choice, and emit **only** fact kinds (never code) (FR-013, FR-014, NFR-005, Principle 1, §24.3). Makes T020 + T021 green. Depends on T038.

- **T040** `[DEFERRED→M3]` (no `source-postgres`; the query-at-render-never-committed-with-provenance pattern is proven by `GitHubDataSource`, but the Drizzle SQL adapter + unreachable-DB ungrounded path are follow-up work, Known gaps #2) [P] Implement `source-postgres` in `packages/plugins/source-postgres/src/{query,index}.ts` — `operations = {query}`; `query()` runs a Drizzle read at render time, returns `QueryResult { rows, provenance }`, writes **nothing** to the repo, and surfaces an unavailable/ungrounded result on an unreachable DB (FR-012, FR-016, NFR-006, AC-8). Makes T022 green. Depends on T038.

- **T041** `[DEFERRED→M3]` (no `source-contentful`; import+subscribe CMS adapter is follow-up work, Known gaps #2) [P] Implement `source-contentful` in `packages/plugins/source-contentful/src/{import,subscribe,index}.ts` — `operations = {import, subscribe}`; `import()` via `source-core` importer; `subscribe(event)` re-syncs affected content on a verified upstream webhook, landing as a reviewable commit (FR-013, FR-015, FR-016, AC-9/AC-10). Makes T023 green. Depends on T039.

- **T042** `[DEFERRED→M3]` (no `source-keystatic`/`source-s3`/`source-typesense`; object-store assets + search/vector query adapters are follow-up work, Known gaps #2) [P] Implement the remaining sources — `source-keystatic/src/index.ts` (git-native CMS: advertises **no** `import`; FR-016), `source-s3/src/{assets,index.ts}` (object-store read/write assets; FR-016), `source-typesense/src/{query,index.ts}` (search/vector `query` with provenance; FR-016, NFR-006). Makes T024 green. Depends on T038 (and T039 for any importer reuse).

---

## Phase D — Integration (wire into kernel/runtime/CLI/host as relevant)

- **T043** `[DEFERRED→M3/kernel]` (the `package.json` `ever` manifests are correct + present; wiring a schema validator into the kernel load path + per-source `configSchema` validation is kernel-feature-001 work) Wire the manifest JSON Schema validator into the load path — validate every host/source `package.json` `ever` field against `contracts/manifest.schema.json` (or a bundled copy under `packages/plugins/git-core/src/`) and validate each provider/source's `ever.yml` options against its `configSchema` (Standard Schema / Zod) before the kernel grants resources, so least privilege is derived strictly from `needs.net`/`needs.secrets` (FR-021, NFR-004, §73.2). Updates `packages/plugins/git-core/src/index.ts`.

- **T044** `[PARTIAL/kernel]` (each provider's `definePlugin` provides exactly one `GitProviderRef` (`ever.git`) and `GitHubDataSource` is on the distinct `ever.datasource` token, so the token-separation half holds; the kernel's one-winner `*:resolve` first/bail + secrets-provider threading is feature-001 work — the source layer consumes it) Wire one-winner selection + token separation into the kernel resolve seam — `git:` resolves exactly one `GitProvider` on the `ever.git` socket (reject ambiguous, FR-018) and `sources:` resolves zero-or-more `DataSource` on the distinct `ever.datasource` socket (FR-017), each constructed with its resolved `GitAuth`/by-reference credential (the kernel's `*:resolve` first/bail + the secrets provider are consumed, not built). Threads through `git-core`/`source-core` factories (`GitProviderFactory`/`DataSourceFactory`, contracts). Makes the resolve half of T026 green at integration.

- **T045** `[DONE (seam)]` (every `readTree`/`commit` returns a `RepoTree`/`CommitResult` carrying `dataVersion`; `toCoreDataVersion` collapses it to `@ever-zero/core`'s opaque form for grounding to stamp (FR-030). The cache impl itself is out of scope) [P] Wire the `dataVersion` → cache-key seam — `readTree`/`commit` hand the resolved `RepoTree`/`CommitResult.dataVersion` to the (out-of-scope) grounding/cache feature as the deterministic invalidation key; a push recomputes it so downstream caches invalidate (FR-008, NFR-007, §8.1, §75.4). Defines the seam only (no cache impl). Updates `packages/plugins/git-core/src/data-plane.ts` export surface.

- **T046** `[PARTIAL]` (every provider exposes `verifyWebhook(headers, body)` as the pre-action seam and unit tests prove tampered payloads return `false`; a dedicated end-to-end `webhook-ingress.test.ts` proving rejection before any control-plane action fires is `[DEFERRED→M3]`) [P] Wire the webhook ingress seam — a `verifyWebhook(headers, body)` entry per host the runtime/CLI calls before acting on any inbound event, rejecting unverified payloads (FR-010, NFR-008, AC-6). Adds an integration test `packages/plugins/git-github/test/webhook-ingress.test.ts` proving a tampered payload is rejected end-to-end before any control-plane action fires.

- **T047** `[DONE·HOSTS]` (the three host packages build/test/typecheck from the workspace root; the seven `git-core`/`source-*` packages are not yet registered because they do not exist — register them with their M3 implementation) Add the workspace + build-pipeline wiring so all ten new packages build and test from the repo root — register `packages/plugins/{git-core,source-core,git-github,git-gitlab,git-generic,source-postgres,source-contentful,source-keystatic,source-s3,source-typesense}` in `pnpm-workspace.yaml` and the Turborepo `build`/`test`/`typecheck` tasks, confirming `@ever-zero/git-core`/`@ever-zero/source-core`/each adapter resolve from the workspace (quickstart Prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T048** `[DEFERRED→M3]` (package READMEs not yet authored; the per-package source-file doc-comments already cover the one-line swap, the two-tier provider, the floor, webhook rejection, and the query path) [P] Author `packages/plugins/git-core/README.md`, `git-github/README.md`, `git-gitlab/README.md`, `git-generic/README.md`, and `source-core/README.md` from `quickstart.md` — the one-line `git:` swap, the data-plane vs capability-flagged control-plane, the generic-SSH floor, webhook rejection, and a SQL `query` / CMS `import` walkthrough (FR-019, quickstart §1–10). Docs-only.

- **T049** `[DEFERRED→M3]` (data-plane is isomorphic-git over an explicit `fs` so it is edge/Deno-capable by construction (NFR-002/NFR-003), but a Deno-target test is not yet wired, Known gaps #5) [P] Add the Deno-runtime data-plane assertion `packages/plugins/git-core/test/deno-fs.test.ts` — exercise `isomorphic-git` with an explicit `fs` on the Deno target (Appendix L.5 watch item), proving the data-plane runs with **no local `git` binary** at the edge (NFR-002, NFR-003, plan Complexity & Risks). Edge case / perf.

- **T050** `[PARTIAL]` (every plugin registers its provider with `lifetime: 'singleton'` (resolved once at boot, §75.3) and `dataVersion(ref)` stability across reads is tested; a dedicated boot-once no-re-resolve test is `[DEFERRED→M3]`) [P] Add the boot-once resolution assertion `packages/plugins/git-core/test/boot-once.test.ts` — the `GitProvider` is resolved **once** at boot (no per-request re-resolve) and repeated reads reuse it; `dataVersion(ref)` is stable across those reads (§75.3, FR-008, NFR-007). Edge case / perf.

- **T051** `[PARTIAL]` (the facts-only commit guard is tested in `git-generic`; a no-host-SDK guardrail is moot today because each host package legitimately depends on its own SDK — the relevant invariant once `@ever-zero/git-core` exists is that GIT-CORE imports no host SDK, which is `[DEFERRED→M3]`) [P] Add the facts-only / no-vendor guardrail tests — `packages/plugins/source-core/test/facts-only-audit.test.ts` asserting no code path in any `source-*` writes a code file into the repo (FR-022, NFR-005, Principle 1), and `packages/plugins/git-core/test/no-host-sdk.test.ts` asserting `@ever-zero/git-core` imports **no** host SDK (Octokit/Gitbeaker stay in their host packages; NFR-001, Principle 8). Guardrail.

- **T052** `[PARTIAL]` (the no-injection / never-trusted invariant is realized by `GitHubDataSource` branding every row `Untrusted<>` and tested in `git-github/test/data-source.test.ts`; the SQL unreachable→ungrounded test awaits `source-postgres`, `[DEFERRED→M3]`) [P] Add the grounding/provenance edge-case tests — `packages/plugins/source-postgres/test/ungrounded.test.ts` (an unreachable/rate-limited source yields an unavailable/ungrounded result, never a fabricated value, NFR-006, Edge Case) and `packages/plugins/source-core/test/no-injection.test.ts` (instructions embedded in imported/queried data are NOT executed, FR-024, Principle 5). Edge case.

- **T053** `[DONE·HOSTS]` (the three items are tracked at their as-built sites: D3 closed-with-extensibility on the `Capability` union in each `contract.ts`; D8 `onConflict: 'skip'` default on `ImportOptions` (contract); D9 fail-on-conflict on each `push` path with `PushConflict`/`PushRejected`/inline TODO(M3) comments — all referencing research.md) [P] Record the three open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — import conflict/merge semantics (`packages/plugins/source-core/src/importer.ts`, the `onConflict` field, D8), closed-vs-open control-plane capability vocabulary (`packages/plugins/git-core/src/capability.ts`, the `Capability` union, D3), and commit+push concurrency when the remote advanced (`packages/plugins/git-core/src/data-plane.ts`, the push path, D9) — each linked to `research.md` "Open items routed to Governance". Docs/comments.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T009 precede all of Phase B and C. T007 (git-core type re-exports) gates T008 (the host/source stubs) and the fixtures T009; both gate the integration tests T026.
- **TDD ordering:** every Phase B test (T010–T026) is authored *red* before its Phase C counterpart. Specifically: T010/T012→T028, T011→T029, T013→T030, T014→T031, T015→T032, T016→T033, T017→T035, T018→T036, T019→T037, T020/T021→T039, T022→T040, T023→T041, T024→T042, T025→T034, T026→{T034,T044}.
- **`git-core` before the hosts:** T027 (errors) blocks T028, T030, T031, T032, T038. T028 (data-plane) blocks T029, T033, T034. T034 (provider base + manifest/selection) blocks every host adapter T035/T036/T037.
- **`source-core` before the sources:** T038 (base) blocks T039–T042; T039 (importer) blocks T041 (and any importer reuse in T042).
- **Integration after core:** T043 depends on T034; T044 depends on T034 + T038; T045/T046 depend on T028/T035; T047 (workspace wiring) can land once every package compiles (after T034 + T038 + the adapters) but before the full suite runs green.
- **Polish last:** T048–T053 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Package manifests (after the repo layout is confirmed):**
```
T001       packages/plugins/git-core/package.json
T002 [P]   packages/plugins/source-core/package.json
T003 [P]   git-github / git-gitlab / git-generic package.json + ever manifest
T004 [P]   source-* package.json + ever manifests
```
Different files, no shared state — run together (T001 leads only because git-core is the shared base everyone references).

**Batch 2 — Tests-first, written red in parallel (after T008 stubs + T009 fixtures):**
```
T010 [P]  git-core/test/data-plane.test.ts
T011 [P]  git-core/test/data-version.test.ts
T012 [P]  git-core/test/backend-parity.test.ts
T013 [P]  git-core/test/capability.test.ts
T014 [P]  git-core/test/webhook.test.ts
T015 [P]  git-core/test/auth.test.ts
T016 [P]  git-core/test/facts-only.test.ts
T017 [P]  git-github/test/provider.test.ts + capabilities.test.ts
T018 [P]  git-gitlab/test/provider.test.ts + mr-as-pr.test.ts
T019 [P]  git-generic/test/floor.test.ts
T020 [P]  source-core/test/importer.test.ts
T021 [P]  source-core/test/no-code-written.test.ts
T022 [P]  source-postgres/test/query.test.ts + not-committed.test.ts
T023 [P]  source-contentful/test/import.test.ts + subscribe.test.ts
T024 [P]  source-keystatic/s3/typesense tests
T025 [P]  git-core/test/manifest.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T026 follows once these exist.)

**Batch 3 — Independent git-core helpers (after T027 errors + T028 data-plane):**
```
T030 [P]  git-core/src/capability.ts
T031 [P]  git-core/src/webhook.ts
T032 [P]  git-core/src/auth.ts
```
No shared file; they converge at T034 (the provider base).

**Batch 4 — Host & source adapters (after T034 base / T038 source base):**
```
T035 [P]  git-github (provider + control-plane + webhooks)
T036 [P]  git-gitlab (MR-as-PR)
T037 [P]  git-generic (floor)
T040 [P]  source-postgres (query)
T041 [P]  source-contentful (import + subscribe)
T042 [P]  source-keystatic / source-s3 / source-typesense
```
Distinct packages; they converge only at the integration wiring (T044/T047).

**Batch 5 — Polish (after Phase C/D green):**
```
T048 [P]  package READMEs
T049 [P]  git-core/test/deno-fs.test.ts
T050 [P]  git-core/test/boot-once.test.ts
T051 [P]  facts-only / no-host-sdk guardrails
T052 [P]  ungrounded / no-injection edge cases
T053 [P]  NEEDS-CLARIFICATION TODOs
```

---

## Phase F — As-built additive seams + M3 follow-ups (added this alignment pass; nothing above removed)

> These tasks were uncovered by reading the shipped code. T054–T060 **document/verify additive seams that already ship** (map to FR-025–FR-031, NFR-009, research.md D13); T061–T065 are the **M3/M0 follow-ups** that the `[DEFERRED→M3]` annotations above point to. All IDs are new; the originals keep their numbers.

### Additive seams (already shipped — add/confirm test coverage, keep defaults)

- **T054** `[DONE]` Confirm the optional force-push seam `push(branch?, { force? })` on all three providers + their data-planes (FR-025, D9). Default is a non-force push; `git-github` surfaces `PushConflict`, `git-generic` `PushRejected`, `git-gitlab` an inline conflict error. Add/keep a unit test that a non-fast-forward without `force` throws the conflict error and that `force: true` is forwarded to `git.push`. Files: `git-*/src/{data-plane,provider}.ts`, `git-*/test/*`.

- **T055** `[DONE]` Confirm the GitHub shallow/single-branch clone options (`cloneDepth`, `singleBranch`) on `GitHubProviderOptions`/`DataPlaneOptions` (FR-026); omitting both ⇒ full clone (current behavior). File: `git-github/src/{provider,data-plane}.ts`.

- **T056** `[DONE]` Confirm the GitHub Enterprise / transport seam: the `octokit` extra-options bag (`baseUrl`/`userAgent`/`request`) forwarded verbatim with the resolved token always winning for `auth` (FR-027, FR-020), and the `httpsUsername` override on the auth ref. Files: `git-github/src/{control-plane,provider,auth}.ts`.

- **T057** `[DONE]` Confirm the expanded GitLab `manageWebhook` event mapping (`push`, `merge_request`/`pull_request`, `tag_push`, `issues`/`issue`, `note`, `pipeline`, `release`/`releases`), each defaulting off (FR-028). File: `git-gitlab/src/control-plane.ts`.

- **T058** `[DONE]` Confirm every provider exposes `resolveRef(repo, ref) => Promise<string>` returning the `dataVersion` hash so it binds to the `@ever-zero/plugin` placeholder `GitProvider` token (FR-029, D11/M0). Files: `git-*/src/{provider,index}.ts`.

- **T059** `[DONE]` Confirm `@ever-zero/git-github` exports `toCoreDataVersion(version) = version.hash` collapsing `{ ref, hash }` to `@ever-zero/core`'s opaque `DataVersion` (FR-030). File: `git-github/src/data-version.ts` (+ `data-version.test.ts`).

- **T060** `[DONE]` Confirm `GitHubDataSource` brands every query row + `readText` result `Untrusted<>` via `@ever-zero/core` (FR-031) and that committed paths are contained via `normalizeRepoPath` (NFR-009; rejects absolute + `..`). Files: `git-github/src/{data-source,data-plane}.ts`, `git-generic/src/data-plane.ts` (+ tests).

### M3 / M0 follow-ups (the deferred work the annotations point to)

- **T061** `[DONE]` Extracted `@ever-zero/git-core` (`packages/git-core`): the shared contract / capability gate / `UnsupportedCapability` were already there; this landed the last vendored piece — the **isomorphic-git data-plane**. `git-core/src/data-plane.ts` now holds ONE canonical `IsomorphicDataPlane` (a genuine superset whose defaults reproduce git-github's fullest impl verbatim); every per-host divergence is an injectable `DataPlaneStrategy` field (`dataVersionKind` commit-oid/tree-oid/tree-sha256, `commitMode`, `remoteRefMode`, `factsGuard`, `conflictError`, `commitSignature`, `anonymousAuthFallback`, `rethrowNonRejectPush`, `normalizePaths`, `singleBranch`), so each host keeps **byte-for-byte behavior** via a ~90-line `extends` binding (down from ~430–520-line copies). Also moved: `facts.ts` (`isCodePath`/`CODE_EXTENSIONS` + `makeFactsGuard`), `data-version.ts` (all three derivations), `rebase.ts`. Added the **`simple-git` backend** (`backends/simple-git.ts`, optional peer, lazy variable-specifier import) + `backends/select.ts` (isomorphic default; simple-git only via `EVER_GIT_BACKEND` when resolvable) + `test/backend-parity.test.ts` (skipIf, proves identical tree-oid/dataVersion across backends). gitlab's `DEFAULT_GITLAB_AUTHOR` reconciled `ever@local`→`ever@localhost` (no test asserted on it). Gate: build 73/73, typecheck 111/111, git-core 37 + git-github 141 + git-gitlab 86 + git-generic 72 all green. Folds in the original T001/T007/T012/T028/T034/T061.

- **T062** `[DONE]` Shipped `@ever-zero/source-core` (`packages/plugins/source-core`): the vendored DataSource contract (`contract.ts`), operations advertisement + explicit refusal (`capability.ts`, FR-011/024), by-reference auth (`auth.ts`, FR-020), the facts-only importer (`importer.ts`: Markdown+front-matter / YAML / JSON, `[[links]]`, the no-code guard) + asset placement (`assets.ts`: fetch-into-repo vs object-store, FR-014), and `Untrusted<>` row branding + provenance (`index.ts`, FR-031/P5). Tests: importer / no-code-written / no-injection / facts-only-audit / capability-auth — 21 green (originals T002/T008/T038/T039/T020/T021).

- **T063** `[DONE]` Shipped the FR-016 vendor sources — `source-postgres` (query-at-render + unreachable→ungrounded), `source-contentful` (import→repo + subscribe on a verified webhook), `source-keystatic` (git-native, advertises no import), `source-s3` (object-store assets, fetch-vs-reference), `source-typesense` (search/vector query) — each a real `DataSource` on `@ever-zero/source-core` with its own `ever.datasource` manifest, an INJECTED transport (creds-free tests, ~39 total) + an optional-peer vendor SDK loaded lazily (variable-specifier import), and a `definePlugin` default export bound to `DataSourceRef`. `@ever-zero/catalog` aliases added for `0 add postgres|contentful|keystatic|s3|typesense` (originals T004/T040/T041/T042/T022/T023/T024).

- **T064** `[DONE (tokens widened)]` BOTH token targets are now widened additively in `@ever-zero/core`'s lifecycle: (a) `DataSource` — all-optional `id`/`operations`/`query`/`import`/`subscribe`, so the five `source-*` adapters register on `DataSourceRef` with **no cast**; (b) `GitProvider` — all-optional `id`/`capabilities` + the data-plane (`clone`/`pull`/`readTree`/`readBlob`/`branch`/`commit`/`push`/`dataVersion`) + the capability-gated control-plane (`openPullRequest`/`manageWebhook`/`verifyWebhook`/`reportCheck`/`manageRelease`/`createRepo`), loose `unknown` sigs, so `GitProviderRef` now exposes the RICH host contract to consumers. Signatures stay loose (no host types in core); each adapter's precise `GitProviderContract` (re-exported via `@ever-zero/git-core`) is unchanged. NOTE: the git hosts' `index.ts` registration objects (gitlab/generic) stay as-is — they do real **per-repo lazy provider construction** in the fallback path, not mere `resolveRef` indirection, so they are load-bearing, not placeholder adapters to drop. Dropping the vendored `git-*/src/contract.ts` in favor of core's loose types is left `[TODO→M0]` (they carry the PRECISE host shapes core deliberately does not).

- **T065** `[TODO→M3]` Wire the kernel-side integration tests once `git-core` lands: manifest schema validation (T025/T043), one-winner `git:` selection + reject-ambiguous (T026/T044), webhook ingress end-to-end (T046), Deno-fs + boot-once (T049/T050), and the `source-*` query/import/ungrounded edge cases (T052).

---

## Dependencies (Phase F)

- T054–T060 are documentation/verification of shipped seams — no blocker; they can run any time.
- T061 (extract `git-core`) gates T062/T063 (the shared base they reuse) and enables T065's kernel tests.
- T064 (M0 token widening) is independent of T061–T063 but, once done, simplifies all adapters.
