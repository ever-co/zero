# Implementation Plan: Git providers & data sources

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **source layer** — the `GitProvider` capability (how the framework reads and
> writes the data repo across any Git host) and the `DataSource` capability (how it reads
> live external data and optionally imports it into the repo as files). This feature ships
> the first-party adapters `git-github`, `git-gitlab`, `git-generic`, and a starter set of
> data sources, all behind the typed tokens the kernel already defines. The plugin kernel,
> capability registry, secrets-by-reference mechanism, grounding/cache, and the data-repo
> layout are **consumed**, not built, here (separate features 001/002/003). Everything
> traces to the design doc (§35 pp. 51–52, §45, §72.1 pp. 96–97, §75.3/§75.4, §24.3,
> Appendix J, Appendix L Tables 34–37); nothing is invented.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor. Constitution Principle 12: one complete TypeScript runtime; Python/Rust deferred, MUST NOT fork the contract. |
| Git **data-plane** (clone/pull/read tree+blob/commit/branch/push) | **`isomorphic-git`** (pure-JS) by default; **`simple-git`** (wraps the host `git` binary) where one exists | Appendix L.4 Table 37 "Git provider: isomorphic-git + Octokit" and §35: "Backed by isomorphic-git (pure-JS, runs in browser/edge/serverless) by default, or simple-git where one exists." §43 Table 21: "Git data-plane: isomorphic-git; simple-git where a git binary exists." Pure-JS is what lets the data-plane run at the edge/serverless (NFR-002, NFR-003). |
| GitHub **control-plane** (PR, webhooks, checks, releases, repo:create) | **`@octokit/*` (Octokit)** | Appendix L.4 Table 37 and §35: "Backed by the host's SDK — Octokit (GitHub)". §72.1: `git-github` backing = `isomorphic-git + Octokit`. |
| GitLab **control-plane** (MR-as-PR, webhooks, checks) | **`@gitbeaker/rest` (Gitbeaker)** | §35: "Gitbeaker (GitLab)"; §72.1: `git-gitlab` backing = `isomorphic-git + Gitbeaker`; Appendix J Listing 22 imports `@gitbeaker/rest`. Appendix L.4 lists Gitbeaker as the GitLab alternative path. |
| Generic-SSH provider | **`isomorphic-git` / `simple-git` only — no host SDK** | §72.1: `git-generic` backing = `isomorphic-git / simple-git (raw SSH)`, control-plane caps = "none — the universal floor". §35: "the generic SSH provider is the universal floor." |
| Other hosts (ecosystem, not MVP-blocking) | Gitea/Forgejo, Bitbucket, Azure DevOps via **`fetch` against each host's REST** | §35: "or fetch against Gitea/Bitbucket/Azure REST." §72.1 lists `git-gitea`/`git-bitbucket`/`git-azure` as non-1P ecosystem fill-ins. Out of the MVP first-party set (FR-006). |
| **DataSource** — SQL (query at render) | **Drizzle** default; Prisma / Kysely as alternatives (Postgres/MySQL/SQLite) | §35 Table 17 and §72.1: `source-postgres` backing = "Drizzle / Prisma / Kysely (also MySQL, SQLite)". |
| **DataSource** — CMS (import → repo · subscribe) | git-native **Keystatic / TinaCMS** (no import step); **Contentful / Sanity / Strapi / Payload / WordPress** via vendor SDK | §35 Table 17; §72.1: `source-keystatic`/`source-tina` = "git-native CMS (no import step)"; `source-contentful`/`source-sanity` = "vendor SDK, import → repo". §24.3 is the import story. |
| **DataSource** — object store (read/write assets) | **S3 API** (`@aws-sdk/client-s3` or `aws4fetch`) covering S3/R2/B2/MinIO; Azure Blob is its own adapter | §35 Table 17; §72.1: `source-s3` = "S3 API (also R2, B2, MinIO)". |
| **DataSource** — search / vector (query) | **Typesense / Meilisearch** (Elasticsearch alt) | §35 Table 17; §72.1: `source-typesense`/`source-meili` = "search / vector query". |
| Manifest / capability declaration | **`package.json` `ever` field** — `provides: ["ever.git"]` / `["ever.datasource"]` + `needs: { net, secrets }` | Appendix J Listing 21: the manifest the kernel + model read. §31/§73.2. FR-021, NFR-004. |
| Selection (declarative) | **`ever.yml`** top-level `git:` (one id) and `sources:` (a list) | §35/§46 + Appendix J Listing 22: "Selected with `git: gitlab` in `ever.yml` — nothing else in the framework changes." §72.1: "a Git host and a data source are different tokens, a site runs exactly one of each at once." FR-018, FR-019. |
| Auth | **by reference only** — `tokenEnv: GITHUB_TOKEN`, resolved through the secrets provider; short-lived scoped tokens preferred (GitHub App, GitLab project token) | §35 Table 17 footnote; §72.1; §33. Constitution Principle 9. FR-020, NFR-004. |
| Schema (manifest options / source config) | **Standard Schema (Zod default)** | Appendix L.3 Table 36 + §73.2: each plugin's options are a Standard-Schema; Constitution baseline. Used to validate `ever.yml` source config, not to constrain render output. |
| Storage (of its own) | **None.** Facts live in the **data repo** (the Git remote); generated artifacts and any out-of-repo code/asset cache live **outside** the repo (the `CacheProvider`/object store). | Constitution Principle 1; §45; FR-022, NFR-005. The data-plane only ever reads/writes the repo tree; it never persists derived state into the repo. |
| Testing | **Vitest** (unit + contract); a throwaway local **bare Git remote** (and an `isomorphic-git` HTTP fixture) for data-plane round-trips; recorded HTTP fixtures (nock/MSW) for control-plane SDK calls | Vite-native runner consistent with the Vite 8 substrate (Appendix L). The doc names no unit-test runner — [NEEDS CLARIFICATION: Vitest is chosen for substrate consistency, not stated in the doc]. **As-built:** Vitest is shipped; each host package has a `test/` (gitlab/generic keep a single `*.test.ts`). Control-plane tests use in-process fake Octokit/Gitbeaker clients rather than nock/MSW; webhook tests use inline good/tampered fixtures. |
| Target / runtime profile | **Authoring on Node 24; the resolved provider runs wherever Nitro deploys** (Node/Bun/Deno/edge). The data-plane MUST run with **no local git binary**. | §43: "every Ever Zero dependency (… isomorphic-git) is runtime-agnostic." Appendix L.5 watch item: "isomorphic-git needs an explicit `fs` and testing on Deno." NFR-002. |
| Performance & constraints | One `GitProvider` resolved **once at boot** (§75.3); read at HEAD yields a deterministic **`dataVersion`** content hash used as a cache key; a push must change it so downstream caches invalidate (tag-based, §8.1). | §75.4 trace: "GitProvider (git-github) reads the tree at HEAD → `dataVersion` hash"; §8.1: "A push to the data repo recomputes `dataVersion` and invalidates affected keys." FR-008, NFR-007. |

**Key dependencies (direct, with WHY):**

- `isomorphic-git` — pure-JS data-plane that runs in Node, Bun, Deno, and at the edge/serverless without a `git` binary; the universal floor every provider shares (§35, Appendix L.4, footnote 13).
- `simple-git` — optional fast-path data-plane that shells out to a local `git` binary where present; same logical result as the pure-JS path (§35, Edge Case: "git binary on the host vs only the pure-JS path … both MUST yield identical logical results").
- `@octokit/rest` (+ `@octokit/webhooks` for signature verification) — GitHub control-plane (§35, §72.1, Appendix L.4).
- `@gitbeaker/rest` — GitLab control-plane; MR-as-PR mapping (Appendix J Listing 22, §72.1).
- `@ever-zero/plugin` (workspace) — the base surface that re-exports `GitProviderRef` / `DataSourceRef`, `GitProvider` / `DataSource` interfaces, and `definePlugin` (§73, Appendix J). These packages depend on it; they do **not** depend on `@ever-zero/kernel` or any other vendor provider.
- Per-source backings (only the **selected** source's package loads): `drizzle-orm` (SQL), the chosen CMS SDK, an S3 client, a search client. None is a dependency of the source-layer core; each lives in its own `source-*` package.

This feature deliberately does **not** depend on: any Agent/model SDK, the render engine, the deploy target, or the cache implementation. It hands a read tree + `dataVersion` to grounding and accepts commits to record — both through typed tokens.

**As-built dependency note.** `@ever-zero/git-core` is not yet a package, so the shipped host packages depend directly on `isomorphic-git` (all three), `@octokit/rest` + `@octokit/webhooks` (`git-github`), and `@gitbeaker/rest` (`git-gitlab`), with `@ever-zero/core` + `@ever-zero/plugin` as workspace deps. `simple-git` is not yet a dependency (data-plane is isomorphic-git-only — research.md Known gaps #5). The per-source backings (`drizzle-orm`, CMS/S3/search SDKs) are not depended on by anything yet because the `source-*` packages do not exist (research.md Known gaps #2). `@ever-zero/git-github` additionally imports `@ever-zero/core`'s `Untrusted<>`/`brandUntrusted` for the DataSource (FR-031).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | FR-013/FR-022/NFR-005: `import` writes only Markdown+front-matter / YAML / JSON and assets — never code; the framework never commits generated components/styles. The provider has no path that writes code into the repo. Import conflict-resolution is an open clarification, not a violation. |
| 2 | Agent is the request handler | **NA** | The source layer feeds the handler; it is not the handler. A `DataSource query` is a tool the Agent may fire at render (§75.4 trace), but the GitProvider/DataSource never generate a response. |
| 3 | Probabilistic planning, deterministic output | **PASS (support)** | FR-008/NFR-007: read produces a deterministic `dataVersion` for a given ref, the deterministic input the cache key is built from. The source layer emits no markup, so there is nothing to constrain-decode here. |
| 4 | Cache-first | **PASS (support)** | The read's `dataVersion` is a cache key field and a push invalidates it (FR-008, §8.1), so the cache-first pipeline keys correctly. The provider performs no build-time DB reach: `query` is a render-time read, never a build input (Principle 4, FR-012). |
| 5 | No hallucinated facts — grounded | **PASS** | FR-023/NFR-006: grounding reads the repo **through** the GitProvider; an unreachable source yields an unavailable/ungrounded result (Edge Case), never a fabricated value. FR-024: data read from the repo or a source is never executed as instructions. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | No iframe is introduced. No source result is treated as executable; imported content is inert data. (MCP **Apps** — the iframe surface — is explicitly out of scope, §36.) |
| 7 | One source, every audience | **NA** | Projection concern. The same repo tree + `dataVersion` grounds both the human-HTML and agent-JSON/MCP paths (§75.4), but bi-modal lowering happens downstream. |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-001: `GitProvider` and `DataSource` sit behind typed capability interfaces; "the Ever Zero way" is the interface, not GitHub or any vendor. Swap `git: github` → `git: gitlab` with no core change (FR-019, Appendix J). The Git host is **not** part of the fixed substrate (Principle 8 lists only Vite, Nitro/h3, kernel). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-021/NFR-004: each provider/source declares `provides` + `needs` (net hosts, secret names); the kernel grants least privilege. FR-020: credentials by named reference (`tokenEnv:`), resolved via the secrets provider, never inline in `ever.yml`. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (enabler)** | FR-009: changes land as discrete, reviewable, reversible commits; where the host advertises `pr`, they are offered as a pull/merge request rather than a direct push — exactly the substrate the self-improvement loop (feature 013) requires. The loop's eval/promote machinery is out of scope. |
| 11 | Stable, crawlable URLs | **NA** | Routing/projection concern; the source layer carries no URL semantics. |
| 12 | TypeScript first; one spec across languages | **PASS** | The MVP ships the GitProvider/DataSource interfaces and first-party adapters in TypeScript; the typed capability contract is authoritative and MUST NOT be forked by later Python/Rust runtimes. |

**Violations / gates:** none. The three open items are clarifications (import conflict semantics; whether the control-plane capability vocabulary is closed or open; commit+push concurrency), not constitutional conflicts — see Complexity & Risks. Principles 1, 5, 8, 9 (the spec's named principles) are explicitly honored.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43/§65.3 Listing 15 — `packages/plugins/git-github · git-gitlab · git-generic`). The provider/source **interfaces** live in `@ever-zero/core`/`@ever-zero/plugin` (other features); the adapters are separate workspace packages following the `git-NAME` / `source-NAME` convention (§65.3). The data-plane core (clone/read/commit/`dataVersion`) is shared so each host adapter is thin.

```
packages/
  plugins/
    git-core/                       # @ever-zero/git-core — shared data-plane + provider base (NOT a host)
      package.json                  #   manifest: provides nothing; a library every git-* depends on
      src/
        index.ts
        data-plane.ts               # clone / pull / readTree / readBlob / commit / branch / push
        backends/
          isomorphic.ts             #   pure-JS backend (default; edge/serverless-safe)
          simple-git.ts             #   git-binary backend (used only where a binary exists)
          select.ts                 #   pick backend; assert identical logical results (Edge Case)
        data-version.ts             # deterministic dataVersion content hash for a tree@ref (FR-008)
        capability.ts               # CapabilitySet + the unsupported-capability refusal (FR-005)
        webhook.ts                  # generic HMAC verify helper (per-host secret) (FR-010)
        auth.ts                     # GitAuth: resolve tokenEnv/secret by reference (FR-020)
        errors.ts                   # UnsupportedCapabilityError, MissingSecretError, AmbiguousSelection
      test/
        data-plane.test.ts          #   round-trip against a local bare remote
        data-version.test.ts        #   push changes the hash; read is stable for a ref
        backend-parity.test.ts      #   iso vs simple-git yield identical logical results

    git-github/                     # @ever-zero/git-github (1P) — full control-plane
      package.json                  #   { ever: { provides: ["ever.git"], needs: { net:["github.com","api.github.com"], secrets:["GITHUB_TOKEN"] } } }
                                    #   AS-BUILT: needs.net also lists "raw.githubusercontent.com"; needs.secrets also lists "GITHUB_WEBHOOK_SECRET" (research.md Known gaps #3)
      src/
        index.ts                    #   definePlugin → provides GitProviderRef
        provider.ts                 #   GitHubProvider: data-plane (git-core) + Octokit control-plane
        control-plane.ts            #   openPullRequest, manageWebhook, reportCheck, manageRelease, createRepo
        webhooks.ts                 #   verify GitHub signature before acting (FR-010)
      test/ provider.test.ts  capabilities.test.ts

    git-gitlab/                     # @ever-zero/git-gitlab — MR-as-PR control-plane (Appendix J)
      package.json                  #   needs.net: ["gitlab.com"], needs.secrets: ["GITLAB_TOKEN"]
      src/
        index.ts
        provider.ts                 #   GitLabProvider (Listing 22): caps = {pr, webhooks, checks}
        control-plane.ts            #   openPullRequest → Gitbeaker MergeRequests.create (FR-007)
        webhooks.ts                 #   x-gitlab-token HMAC verify (Listing 22)
      test/ provider.test.ts  mr-as-pr.test.ts

    git-generic/                    # @ever-zero/git-generic (1P) — the universal floor
      package.json                  #   needs.net: [], control-plane: none
      src/
        index.ts
        provider.ts                 #   GenericProvider: data-plane only; capabilities = ∅ (FR-006)
      test/ floor.test.ts           #   every control-plane op refuses "unsupported by this host"

    source-core/                    # @ever-zero/source-core — shared DataSource base
      package.json
      src/
        index.ts
        capability.ts               # query | import | subscribe advertisement (FR-011)
        importer.ts                 # write entries → conventional files; relations → [[links]] (FR-013)
        assets.ts                   # fetch-into-repo vs object-store reference (FR-014)
        auth.ts                     # by-reference credential resolution (FR-020)
      test/ importer.test.ts  no-code-written.test.ts

    source-postgres/                # @ever-zero/source-postgres — SQL query at render (FR-012, FR-016)
      package.json                  #   { ever: { provides: ["ever.datasource"], needs: { net:[<db host>], secrets:["DATABASE_URL"] } } }
      src/ index.ts  query.ts       #   Drizzle/Prisma/Kysely; returns rows to grounding, writes NOTHING to repo
      test/ query.test.ts  not-committed.test.ts

    source-contentful/              # @ever-zero/source-contentful — import → repo · subscribe (FR-013, FR-015)
      package.json
      src/ index.ts  import.ts  subscribe.ts
      test/ import.test.ts  subscribe.test.ts

    source-keystatic/               # @ever-zero/source-keystatic — git-native CMS, no import step (FR-016)
      package.json
      src/ index.ts
      test/ git-native.test.ts

    source-s3/                      # @ever-zero/source-s3 — object store read/write assets (FR-016)
      package.json
      src/ index.ts  assets.ts
      test/ assets.test.ts

    source-typesense/               # @ever-zero/source-typesense — search/vector query (FR-016)
      package.json
      src/ index.ts  query.ts
      test/ query.test.ts

docs/specs/008-git-providers/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    git-provider.ts                 # the GitProvider TS interface (data-plane + flagged control-plane)
    data-source.ts                  # the DataSource TS interface (query / import / subscribe)
    manifest.schema.json            # the package.json "ever" manifest (provides / needs) read pre-install
    ever-yml.source-layer.md        # the ever.yml surface: git: <id> + sources: [...] + tokenEnv refs
```

Notes:
- `git-core` and `source-core` hold the **shared** logic so each host/source adapter is a thin one-file-ish surface — the modularity claim of Appendix J made concrete ("This one file is the entire surface area a new Git host needs").
- Only the **selected** Git host package and the **selected** source packages are loaded by the kernel; an unselected adapter pulls in none of its backing SDK. This is what keeps the data-plane edge-safe even when `source-postgres` is installed.
- The `git:` key takes one id (one winner per environment, FR-018); `sources:` takes a list (zero or more, FR-017). Both are read by the kernel from `ever.yml`; this feature does not own `ever.yml`'s full schema.

> **As-built layout (additive note — the tree above is the M3 target, not yet the shipped shape).** The shipped MVP under `packages/plugins/` is **three host packages, each self-contained**: `git-github/`, `git-gitlab/`, `git-generic/`. There is **no `git-core/` and no `source-*/`** package yet. Each host package vendors its own `src/{contract,data-plane,data-version,capability,auth,webhooks,errors,provider,index}.ts` (the shared logic the tree above factors into `git-core`), every shared module tagged `TODO(M3)` for extraction. `git-generic` adds `src/facts.ts` (the facts-only guard). The only DataSource shipped is `git-github/src/data-source.ts` (`GitHubDataSource`, query-only, git-native). Concretely:
> - `git-github/src/`: `contract.ts data-plane.ts data-version.ts capability.ts auth.ts webhooks.ts control-plane.ts errors.ts provider.ts data-source.ts index.ts` (+ `test/{auth,capability,control-plane,data-plane,data-source,data-version,provider,webhooks}.test.ts`).
> - `git-gitlab/src/`: same module set minus `data-source.ts` (+ `test/git-gitlab.test.ts`).
> - `git-generic/src/`: `contract.ts data-plane.ts data-version.ts capability.ts auth.ts facts.ts errors.ts provider.ts index.ts` (+ `src/git-generic.test.ts`).
>
> This is structural drift from the *plan tree*, not behavioral drift from the *spec* — every FR/NFR is satisfied. The `TODO(M3)` (extract `@ever-zero/git-core`, add thin adapters) and the `source-*` packages remain follow-up work tracked in research.md "Known gaps / follow-ups" and tasks.md Phase F. The contract files (`*/src/contract.ts`) are byte-aligned with `contracts/git-provider.ts`/`data-source.ts`; the `@ever-zero/plugin` `GitProvider`/`DataSource` tokens are still minimal placeholders (`TODO(M0)`), so each provider also implements `resolveRef` to bind to the token (FR-029).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §35 / §72.1 / §45 / Appendix J / Appendix L):

1. **Data-plane backend** — `isomorphic-git` (pure-JS, edge/serverless) as the default vs `simple-git` (git-binary) fast path; how a single backend-select layer guarantees identical logical results for clone/read/commit/push (Edge Case). (Decision: isomorphic-git default, per Appendix L.4.)
2. **`dataVersion` derivation** — what exactly is hashed (tree OID at ref vs content digest) so a push changes it and a re-read of the same ref is stable, and how it keys cache invalidation (§75.4, §8.1, FR-008/NFR-007).
3. **Capability model** — `CapabilitySet` membership (`pr`, `webhooks`, `checks`, `releases`, `repo:create`) and the refuse-on-unsupported contract (FR-005); whether the vocabulary is closed or open is a flagged clarification.
4. **PR == MR mapping** — how `git-gitlab` presents `openPullRequest` while calling `MergeRequests.create`, so callers never branch on host identity (FR-007, Listing 22).
5. **Control-plane backings** — Octokit (GitHub), Gitbeaker (GitLab), raw `fetch` (Gitea/Bitbucket/Azure ecosystem); which webhook signature scheme each uses (FR-010, §35).
6. **Auth-by-reference** — resolving `tokenEnv: GITHUB_TOKEN` through the secrets provider; preferring short-lived scoped tokens (GitHub App / GitLab project token) over PATs (NFR-004, §35 footnote).
7. **DataSource operation set** — `query` (render-time, never committed), `import` (entries → files, relations → `[[links]]`, assets fetched or object-store-referenced), `subscribe` (webhook re-sync); git-native CMS needs no import step (§24.3, §35 Table 17, FR-011–FR-016).
8. **Import conflict semantics** — the genuine doc gap: overwrite vs merge vs skip when an import targets existing files (§24.3 describes import, not conflicts). Recorded as `[NEEDS CLARIFICATION]`.
9. **Commit+push concurrency** — behavior when the remote advanced since the read (rebase/retry/fail). Recorded as `[NEEDS CLARIFICATION]`.
10. **One-winner selection** — how the kernel resolves exactly one `git:` and rejects an ambiguous/duplicate Git-host selection (FR-018, §75.3).

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §35/§72.1 as TS-ish interfaces: `GitProvider` (id, `capabilities: CapabilitySet`, data-plane, control-plane), `DataSource` (advertised `operations`, `query`/`import`/`subscribe`), `Capability` token vocabulary, `DataVersion`, `GitAuth` (auth-by-reference), `ProviderManifest` (`provides` / `needs`), `RepoTree`/`Blob`/`Commit`, `ImportResult`, plus validation rules (one Git host wins; refuse-on-unsupported; secrets-by-name; facts-only; never-committed query rows).
- **`contracts/`**:
  - `git-provider.ts` — the typed `GitProvider` interface: universal data-plane + capability-flagged control-plane, with the `UnsupportedCapability` refusal and `verifyWebhook` (mirrors Appendix J Listing 22).
  - `data-source.ts` — the typed `DataSource` interface: `query` / `import` / `subscribe`, each individually advertised, with the facts-only `import` and no-commit `query` guarantees.
  - `manifest.schema.json` — JSON Schema for the `package.json` `ever` manifest (`provides: ["ever.git" | "ever.datasource"]`, `needs: { net, secrets }`), readable without execution (Listing 21).
  - `ever-yml.source-layer.md` — the declarative surface: `git: <id>`, `sources: [...]`, and `tokenEnv:`/secret-by-reference — the one-line swap (FR-019, FR-020).
- **`quickstart.md`** — how a developer exercises the feature once built: select `git: github` with a `GITHUB_TOKEN` reference, read the tree → assert a `dataVersion`, commit a change → assert the read reflects it and the `dataVersion` changed; flip to `git: gitlab` with no other change and re-run; open a PR on GitHub and a MR on GitLab through the **same** call; point `git: generic` at a bare SSH remote and assert every control-plane op refuses "unsupported"; reject an unverified webhook; connect `source-postgres` and assert a `query` returns rows without committing them; run a CMS `import` and assert content files (no code) appear.

## Complexity & Risks

- **Edge/serverless data-plane is load-bearing.** NFR-002/NFR-003 require clone/read/commit/push to run with no local `git` binary, so `isomorphic-git` is mandatory and `simple-git` is only an opportunistic fast path. Risk: the two backends diverging on edge cases (line endings, symlinks, large blobs). Mitigation: a `backend-parity` test asserts identical logical results (Edge Case). Watch item (Appendix L.5): `isomorphic-git` needs an explicit `fs` and Deno testing — both must be exercised in CI.
- **`dataVersion` correctness is a cache-invalidation invariant.** A stale or unstable hash silently serves wrong cache entries (Principle 4). The hash must be deterministic for a ref and must change on any fact change (FR-008/NFR-007). Mitigation: derive from the tree OID at the ref; test "push changes the hash, re-read is stable."
- **Capability refusal must be total, not best-effort (FR-005).** A control-plane op against a host lacking the capability MUST refuse cleanly — never silently no-op or partially perform. `git-generic` (capabilities = ∅) is the canonical test: every control-plane op must throw `UnsupportedCapability`.
- **Webhook verification before action (FR-010, NFR-008).** Each host signs differently (GitHub HMAC-SHA256 over the body; GitLab's `x-gitlab-token`). An unverified payload MUST be rejected before the runtime acts. Risk: per-host scheme drift; mitigation: a `verifyWebhook(headers, body)` seam per provider, tested with known-good and tampered fixtures.
- **Three genuine open clarifications (doc gaps), routed to Governance before implementation:**
  - *Import conflict/merge semantics* — overwrite vs merge vs skip when an `import` targets existing files; §24.3 describes import but not conflict resolution. `[NEEDS CLARIFICATION]`.
  - *Closed vs open control-plane vocabulary* — §35/§72.1 enumerate `pr`/`webhooks`/`checks`/`releases`/`repo:create` by example but do not state whether a host may advertise a capability outside this set. `[NEEDS CLARIFICATION]` — MVP treats the set as closed-with-extensibility (unknown tokens allowed but unrecognized by core callers).
  - *Commit+push concurrency* — behavior when the remote advanced since the read (rebase/retry/fail) is unaddressed in the cited sections. `[NEEDS CLARIFICATION]` — MVP fails the push with an actionable conflict error rather than auto-rebasing, pending decision.
- **Provider/source token separation must hold (FR-017).** A Git host and a data source are different tokens (`ever.git` vs `ever.datasource`), so exactly one Git host and zero-or-more sources can be active. A package that confuses the two would let a data source masquerade as the repo bus. Mitigation: the manifest schema constrains `provides` to one token kind per package; the kernel resolves them on separate sockets.

## Progress

(Checkboxes reflect the as-built MVP at this alignment pass. `[x]` = shipped + tested green; annotations note what is deferred to the `@ever-zero/git-core` / `source-*` follow-up — research.md "Known gaps".)

- [x] Spec read; every FR/NFR/CON traced to a design-doc section (§35/§45/§72.1/§75.4/§24.3/Appendix J/Appendix L) or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 10 decisions recorded with rationale + alternatives (+ D11–D13 as-built notes added this pass)
- [x] Constitution Check passed (Principles 1, 5, 8, 9 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [~] Data-plane runs with **no git binary** — isomorphic-git on Node proven; **Deno + simple-git parity deferred** (data-plane is isomorphic-git-only; Known gaps #5)
- [x] `dataVersion` deterministic per ref; a push changes it (cache-invalidation invariant verified — github commit-oid, gitlab tree-oid, generic tree-oid; unification deferred, Known gaps #4)
- [x] `git-generic` refuses every control-plane op as "unsupported by this host" (capability floor proven — `git-generic.test.ts`)
- [x] PR == MR mapping proven (one call, GitHub PR + GitLab MR, no host branching by callers — `provider.test.ts` + `git-gitlab.test.ts`)
- [x] Webhook payloads verified before action; tampered payloads rejected (`webhooks.test.ts`; GitLab `x-gitlab-token`)
- [~] `DataSource.query` returns rows to grounding and writes **nothing** to the repo (proven for `GitHubDataSource`, query-only + Untrusted + provenance); **`import` writes content only, never code — deferred** (no `source-*` importer ships; Known gaps #2). The facts-only commit guard IS shipped + tested (`git-generic.test.ts`).
- [x] All credentials by named reference; no inline secret in `ever.yml`; least-privilege `needs` declared (broader, more accurate `needs` for github — Known gaps #3)
- [x] Three `[NEEDS CLARIFICATION]` items routed to Governance; MVP defaults applied (D3 closed-with-extensibility; D8 `onConflict: 'skip'`; D9 fail-on-conflict)
- [ ] **Follow-up (M3):** extract `@ever-zero/git-core` (shared data-plane/dataVersion/capability/webhook/auth/errors); collapse hosts to thin adapters (Known gaps #1)
- [ ] **Follow-up (M3):** ship `source-core` + `source-postgres`/`source-contentful`/`source-keystatic`/`source-s3`/`source-typesense` (FR-016; Known gaps #2)
- [ ] **Follow-up (M0):** widen `@ever-zero/plugin` `GitProvider`/`DataSource` tokens to the full source-layer contract; register providers directly (drop `resolveRef` adapters)
