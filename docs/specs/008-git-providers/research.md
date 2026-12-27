# Phase 0 Research: Git providers & data sources

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Every decision traces to the design doc (§35 pp. 51–52, §45, §72.1 pp. 96–97, §75.3/§75.4,
§24.3 pp. 39–40, Appendix J p. 128, Appendix L Tables 34–37 pp. 127–129) or a constitution
principle. Nothing is invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — Data-plane backend: pure-JS default, git-binary fast path

**Decision.** The universal data-plane (clone, pull, read tree/blob at a ref, commit, branch,
push) is implemented over **`isomorphic-git`** by default, with **`simple-git`** (wrapping a
local `git` binary) as an opportunistic fast path where a binary exists. A single
backend-select layer guarantees both yield identical logical results.

**Rationale.** §35: "Backed by isomorphic-git (pure-JS, runs in browser/edge/serverless) by
default, or simple-git (wraps the git binary) where one exists." Appendix L.4 Table 37 ("Git
provider: isomorphic-git + Octokit") and §43 Table 21 ("Git data-plane: isomorphic-git;
simple-git where a git binary exists"). Pure-JS is the only thing that satisfies NFR-002
(runs at the edge/serverless with no binary) and NFR-003 (the plain-SSH floor). The spec's
Edge Case mandates both paths "yield identical logical results for clone/read/commit/push."

**Alternatives considered.** `simple-git`-only (rejected: can't run where there's no git
binary — fails NFR-002). `nodegit` / libgit2 bindings (rejected: native build, not
edge/serverless-portable; not in the doc). Shelling out to `git` directly (rejected: that's
what `simple-git` wraps, and it's the non-portable case).

**Watch item.** Appendix L.5: "isomorphic-git needs an explicit `fs` and testing on Deno." CI
must run the data-plane on Node 24 and Deno with an injected filesystem.

---

## D2 — `dataVersion`: a deterministic content hash per ref

**Decision.** Reading the data repo at a ref produces `dataVersion` — a deterministic content
hash of the tree at that revision (derived from the Git tree object identity at the resolved
ref). A re-read of the same ref yields the same value; any change to the repo's facts (a new
commit/push) yields a different value.

**Rationale.** §75.4 request trace: "GitProvider (git-github) reads the tree at HEAD →
`dataVersion` hash"; the cache key is `hash(route, intent, AUDIENCE, visitorClass,
dataVersion, modelVersion, kitVersion)`. §8.1: "A push to the data repo recomputes
`dataVersion` and invalidates affected keys (tag-based)." FR-008 / NFR-007: the read MUST
yield a deterministic revision identifier so the cache key is correct-by-construction and a
push invalidates affected entries (Constitution Principle 3/4).

**Alternatives considered.** Using the raw commit SHA (workable but couples invalidation to
commit identity rather than tree content; a content hash lets two commits with identical trees
share cache entries). A per-file mtime/etag scheme (rejected: not deterministic across clones,
not edge-portable). Whether `dataVersion` is whole-tree or per-subtree (for finer tag-based
invalidation) is a §8.1 cache concern, out of scope here — this feature only guarantees the
whole-tree-at-ref identifier is stable and change-sensitive.

---

## D3 — Capability model and refuse-on-unsupported

**Decision.** Every `GitProvider` carries a `capabilities: Set<Capability>` advertising its
control-plane abilities. Callers test membership before invoking. A control-plane op invoked
against a provider lacking the capability MUST refuse with a clear `UnsupportedCapability`
outcome — never a silent no-op or partial execution. The MVP vocabulary is `pr`, `webhooks`,
`checks`, `releases`, `repo:create`.

**Rationale.** §35: "A provider advertises its capabilities (pr, webhooks, checks, …) so the
renderer and CLI never assume a feature a plain remote lacks; the generic SSH provider is the
universal floor." §72.1 control-plane-caps column: `git-github` = all five; `git-gitlab` =
`mr-as-pr, webhooks, checks`; `git-generic` = "none — the universal floor." Appendix J Listing
22: `capabilities = new Set(['pr', 'webhooks', 'checks'])`. FR-004/FR-005.

**Alternatives considered.** Throwing a generic error (rejected: the spec demands a *clear*
"unsupported by this host" outcome distinct from a runtime failure). Returning `null`/no-op
(rejected explicitly by the Edge Case: "not silently no-op or partially performed").

**`[NEEDS CLARIFICATION]`** — Whether the capability vocabulary is a **closed enumeration** or
**open per host**: §35/§72.1 list the five by example but never state whether a provider may
advertise a capability outside the set. MVP treats it as *closed-with-extensibility*: the core
recognizes the five; unknown tokens may be advertised but core callers won't request them.

---

## D4 — PR == MR: one operation, host-native mapping

**Decision.** A provider that advertises `pr` exposes a single `openPullRequest(...)`
operation. `git-gitlab` maps it to the GitLab merge-request API (`MergeRequests.create`) while
presenting the same operation name and shape to callers, so no caller branches on host
identity.

**Rationale.** §35: control-plane "open a pull/merge request." §72.1: `git-gitlab` caps =
`mr-as-pr`. Appendix J Listing 22: `async openPullRequest({ from, to, title }) { … PR == MR on
GitLab … return api.MergeRequests.create(...) }`. FR-007: "MUST map it to the host's native
equivalent … while exposing the same operation to callers."

**Alternatives considered.** Separate `openPR` / `openMR` methods (rejected: forces callers to
branch on host — the exact coupling FR-007 forbids). A union return type leaking host
specifics (rejected: callers must not depend on whether it was a PR or MR).

---

## D5 — Control-plane backings per host

**Decision.** GitHub control-plane uses **Octokit** (`@octokit/rest` + `@octokit/webhooks`);
GitLab uses **Gitbeaker** (`@gitbeaker/rest`); ecosystem hosts (Gitea/Forgejo, Bitbucket,
Azure DevOps) use **raw `fetch`** against each host's REST API. The data-plane is shared
(`isomorphic-git`) across all of them.

**Rationale.** §35: "Backed by the host's SDK — Octokit (GitHub), Gitbeaker (GitLab), or fetch
against Gitea/Bitbucket/Azure REST." §72.1 backing column confirms each. Appendix L.4 Table 37
names Octokit (default) and Gitbeaker (alternative). Appendix J Listing 22 imports `@gitbeaker/
rest`. Footnote 14: "Gitbeaker (GitLab) and Octokit (GitHub) — Git host SDKs."

**Alternatives considered.** A single generic REST client for all hosts (rejected: loses the
typed, maintained SDK surface the doc chose for the two first-party hosts). GraphQL APIs
(GitHub v4) — not needed for the MVP control-plane ops; REST suffices.

**Webhook signing schemes** (for D-webhook, FR-010): GitHub = HMAC-SHA256 over the raw body
(`X-Hub-Signature-256`); GitLab = the `X-Gitlab-Token` shared secret (Listing 22:
`hmacEqual(headers['x-gitlab-token'], this.auth.webhookSecret(), body)`). Each provider owns
its `verifyWebhook(headers, body)`.

---

## D6 — Auth strictly by reference; short-lived scoped tokens preferred

**Decision.** Every credential is supplied by **named reference** (e.g.
`tokenEnv: GITHUB_TOKEN`) and resolved through the secrets provider; no literal credential is
ever stored in `ever.yml`. Short-lived, scoped credentials (GitHub App installation tokens,
GitLab project access tokens) are preferred over long-lived PATs.

**Rationale.** §35 Table 17 footnote: "Auth is always by reference (e.g. `tokenEnv:
GITHUB_TOKEN`), never inline; short-lived scoped tokens preferred (GitHub App, GitLab project
token)." §72.1: "Auth is always by reference — `tokenEnv: GITHUB_TOKEN` (§33), never inline."
Appendix J Listing 21 `needs.secrets: ["GITLAB_TOKEN"]`. Constitution Principle 9; FR-020,
NFR-004. The secrets-resolution **mechanism** itself is out of scope (another feature); this
feature only consumes a `GitAuth` that resolves a name to a value.

**Alternatives considered.** Inline token in config (rejected outright — violates Principle 9
and FR-020). A single ambient `GITHUB_TOKEN` env read directly by the provider (rejected: must
go through the secrets provider so the kernel can grant least privilege per `needs.secrets`).

---

## D7 — DataSource: three individually-advertised operations

**Decision.** A `DataSource` advertises any subset of three operations, each individually
flagged: **`query`** (a live read at render time), **`import`** (pull external content into the
repo as files), **`subscribe`** (re-sync on an upstream change webhook). `query` results are
returned to grounding and are **never** committed to the repo. `import` writes prose as
Markdown+front-matter, records as YAML/JSON, turns entry references into `[[links]]`, and
fetches assets into the repo (or references a configured object store) — and writes **only
facts, never code**. Git-native CMS sources (Keystatic, Tina) need no import step.

**Rationale.** §35: "Data sources follow the same pattern via a DataSource interface: query
(live read at render), import (pull a CMS into the repo as files — the §24.3 story), and
subscribe (webhook-driven re-sync)." §35 Table 17 (SQL = query at render; CMS = import →
repo · subscribe; object store = read/write assets; search = query/vector). §24.3: "writes
each entry out as a plain file under the conventional folders — Markdown with YAML
front-matter for prose, structured YAML/JSON for records — pulling media into the repo (or
referencing a blob store) and turning entry references into [[links]] between files." §72.1:
`source-keystatic`/`source-tina` = "git-native CMS (no import step)." FR-011–FR-016;
Constitution Principle 1 (facts, never code) and Principle 5 (grounded).

**Alternatives considered.** A CMS adapter that keeps calling the live CMS forever (the §24.3
"retain as a tool" fallback — allowed only when a feed isn't owned, the uncommon case; the
default is import-and-retire). Committing `query` rows for caching (rejected by FR-012:
results must reach grounding without being written to the repo — that's the cache's job, keyed
on `dataVersion`).

---

## D8 — Import conflict semantics `[NEEDS CLARIFICATION]`

**Decision (provisional).** When an `import` targets content files that already exist in the
data repo, the conflict behavior (overwrite vs merge vs skip) is **not specified by the
design**. §24.3 describes the import (detect → import → retire/retain) but is silent on
collisions. The MVP placeholder is *skip-with-report* (never silently overwrite owned facts),
pending a Governance decision.

**Rationale.** Honest gap. Overwriting facts a human authored would violate the reviewable,
reversible expectation (Principle 10) and is too consequential to guess. Marked
`[NEEDS CLARIFICATION: import conflict/merge semantics when target files already exist are not
specified in the design]` in the spec (Clarifications block).

**Alternatives to be decided.** overwrite-always · merge-by-field · skip-and-report ·
import-into-a-branch-and-open-a-PR (most aligned with Principle 10).

---

## D9 — Commit+push concurrency `[RESOLVED — Governance ratified]`

**Decision (ratified).** When the remote has advanced since the read (the local
commit's parent is no longer the remote HEAD), Ever Zero **auto-rebases-and-retries** by default
(`concurrencyPolicy: 'auto-rebase'`): it re-reads the new remote head, **replays its commit onto it**
(isomorphic-git's 3-way `merge` with `abortOnConflict: true` / `fastForward: true`), and retries the
push, **bounded** to N attempts (default 3) so a hot remote cannot loop forever. This is the
`fetch-rebase-retry-N-times` alternative below, now selected. The previous behavior — fail-and-surface
— stays available as `concurrencyPolicy: 'fail-safe'` (nothing removed; additive).

**Never lose data.** Auto-rebase ONLY auto-resolves the *non-conflicting* concurrent-advance case
(the other side changed different facts). If the replay hits a **REAL content conflict** (both sides
changed the same file/fact), Ever Zero does **not** force-push — it falls back to the same typed conflict
error the fail-safe policy returns (`PushConflict` / `PushRejected` / inline), so a reviewable commit
is never silently reordered or dropped (Principle 10). An explicit `{ force }` remains the only
unconditional override.

**Decision (first version, superseded).** The MVP originally **failed the push with an
actionable conflict error** rather than auto-rebasing or force-pushing — the conservative default
until Governance decided. Retained here for history; the ratified default above now supersedes it,
and the fail-safe behavior is preserved as an opt-in policy.

**Rationale.** Auto-rebase or force-push *could* silently reorder or drop reviewable commits — so the
ratified design rebases only the non-conflicting case and falls back to the typed conflict error
(never a force-push) on a real same-fact conflict, which keeps Principle 10 intact while removing the
operational friction of refusing every concurrent advance.

**Alternatives considered.** fail-and-surface (the prior MVP, now the opt-in `'fail-safe'` policy) ·
**fetch-rebase-retry-N-times (RATIFIED default)** · always-via-PR-branch (never push to the default
branch directly — not selected; orthogonal and can layer on top later).

---

## D10 — Exactly one Git host wins; ambiguity is rejected

**Decision.** The kernel resolves exactly one `GitProvider` per environment from the `git:`
key in `ever.yml`. Two providers claiming the Git-host socket, or two `git:` values, is an
**ambiguous selection** and MUST be rejected — not silently picked. Data sources are a
different token (`ever.datasource`), resolved independently as a list.

**Rationale.** §75.3: the kernel's `:resolve` hooks ensure "exactly one implementation wins
each provider socket — one … GitProvider …". §72.1: "a Git host and a data source are
different tokens, a site runs exactly one of each at once." Edge Case: "exactly one Git host
MUST win per environment; an ambiguous selection MUST be rejected." FR-017/FR-018. The kernel
owns the resolution mechanism (feature 001); this feature relies on it and asserts the
one-winner / reject-ambiguous behavior at the source-layer boundary.

**Alternatives considered.** Last-write-wins or priority ordering (rejected: the Edge Case
demands rejection of ambiguity, not a silent tiebreak).

---

## Cross-check against Appendix L (the decided MVP stack)

| Layer | Appendix L choice | This feature uses | Consistent? |
|---|---|---|---|
| Git provider (Table 37, L.4) | `isomorphic-git + Octokit` (alt: Gitbeaker / simple-git) | isomorphic-git data-plane; Octokit (GitHub) / Gitbeaker (GitLab) control-plane; simple-git fast path | ✅ exact |
| Language / runtime (Table 34, L.1) | TypeScript on Node 24 | TypeScript, Node ≥ 24; runs on Bun/Deno/edge | ✅ |
| Config format (Table 34, L.1) | `ever.yml` declarative YAML | `git:` + `sources:` selected in `ever.yml` | ✅ |
| Schema (Table 36, L.3) | Standard Schema (Zod) | source config / manifest options validated via Standard Schema | ✅ |
| Cache/storage (Table 37, L.4) | unstorage | not owned here; `dataVersion` feeds the CacheProvider | ✅ (consumer) |
| SQL source (Table 17, §72.1) | Drizzle / Prisma / Kysely | `source-postgres` over Drizzle (default) | ✅ |
| CMS source (Table 17, §72.1) | Keystatic/Tina (git-native), Contentful/Sanity/Strapi/Payload/WordPress | `source-keystatic` (no import), `source-contentful` (import→repo) | ✅ |
| Object store (Table 17) | S3/R2/B2/MinIO; Azure Blob | `source-s3` (S3 API) | ✅ |
| Search (Table 17) | Typesense/Meilisearch/Elasticsearch | `source-typesense` | ✅ |

No drift from the decided stack. The only choices not pinned by the doc are the **unit-test
runner** (Vitest, for substrate consistency — flagged) and the precise per-source SDK among
the doc-listed equivalents (Drizzle vs Prisma vs Kysely), which the doc explicitly leaves
interchangeable.

---

## D11 — As-built package layout: per-host vendored core (no shared `@ever-zero/git-core` yet)

**Decision (as-built, additive to D1–D10).** The shipped MVP realizes the source layer as three
first-party Git host packages — `@ever-zero/git-github`, `@ever-zero/git-gitlab`, `@ever-zero/git-generic`
(under `packages/plugins/`) — each of which **vendors its own copy** of the shared data-plane,
`dataVersion`, capability gate, webhook-verify helper, auth-by-reference handle, error taxonomy,
and the source-layer type contract. The planned shared `@ever-zero/git-core` package (plan §Project
Structure, tasks T001/T007/T027–T034) and the dedicated `source-*` packages
(`source-core`/`source-postgres`/`source-contentful`/`source-keystatic`/`source-s3`/`source-typesense`,
tasks T002/T004/T008/T038–T042) **do not exist yet**. Every vendored module carries an explicit
`TODO(M3)` marking the migration to `@ever-zero/git-core`, and the local contract files carry a
`TODO(M0)` for when `@ever-zero/core`/`@ever-zero/plugin` widen the placeholder `GitProvider`/`DataSource`
interfaces to the full source-layer contract.

**Rationale.** Each host package must be a complete, compiling, independently testable provider
*before* the shared base lands; vendoring the ~7 shared modules per package buys that without a
build-time dependency cycle. The behavior is identical to the planned shape — the contract types
in `git-github/src/contract.ts`, `git-gitlab/src/contract.ts`, `git-generic/src/contract.ts`
are byte-aligned with `contracts/git-provider.ts`/`data-source.ts`. This is structural drift
from the *plan's package map*, not behavioral drift from the *spec's requirements*: every FR/NFR
is still satisfied, just realized in three packages instead of `git-core` + thin adapters.

**Consequences for the contract surface.** `@ever-zero/plugin` today exposes only a **minimal
structural placeholder** for `GitProvider` (an optional `resolveRef`) behind `GitProviderRef`
(`ever.git`) and for `DataSource` behind `DataSourceRef` (`ever.datasource`). Each provider
class therefore (a) implements its vendored `GitProviderContract` (the full data-plane +
capability-flagged control-plane) AND (b) stays structurally assignable to the placeholder by
adding `resolveRef(repo, ref) => Promise<string>` (returns the `dataVersion` hash), so it still
binds to the token. When core widens the placeholder, the providers register directly and the
adapters collapse — no impl change (the `TODO(M0)` seam).

**Alternatives considered.** Ship `@ever-zero/git-core` first (rejected for the MVP: would block all
three hosts on one package and a not-yet-final core contract). Put the DataSource adapters in
their own packages now (deferred: only the git-native `GitHubDataSource` reader ships in the MVP
— see D12). Neither alternative is foreclosed; both are the `TODO(M3)` follow-up.

---

## D12 — As-built DataSource: a git-native read-only `GitHubDataSource` ships; vendor sources deferred

**Decision (as-built, additive to D7).** The only `DataSource` shipped in the MVP is
`GitHubDataSource` (in `@ever-zero/git-github`, `src/data-source.ts`). It is a render-time **reader
over the data repo itself**: it advertises `operations = { 'query' }` only, lists a collection's
files at a ref via the universal data-plane reader, and returns one row per blob
(`{ path, type, oid, mode }`) to grounding — each row branded `Untrusted<>` (via
`@ever-zero/core`'s `brandUntrusted`) and accompanied by `Provenance` (`source`, `retrievedAt`,
`detail: { ref, dataVersion, collection }`). Rows are **never committed** (FR-012). It does NOT
advertise `import` or `subscribe`: GitHub-as-data-repo is git-native, so there is nothing to
import FROM (FR-016), and inbound repo push webhooks are the GitProvider's concern (FR-015).
`import?`/`subscribe?` are present only as typed stubs that **reject explicitly** (contract
totality — never a silent no-op). A convenience `readText(path, ref?)` helper returns a single
fact file's text, also branded `Untrusted<>`.

**Rationale.** This proves the `ever.datasource` token is distinct from `ever.git` (FR-017) and
that a render-time `query` returns provenance-bearing rows without writing to the repo (FR-012,
NFR-006, Principle 5) using only code already shipped for the GitProvider. The vendor sources
(SQL/CMS/object-store/search, FR-016) are still required by the spec and remain `TODO(M3)`
package work — see Known gaps below; nothing in the spec is dropped.

**Alternatives considered.** Ship `source-postgres`/`source-contentful` now (deferred: each
pulls a vendor SDK and a richer kernel wiring than the MVP needs to prove the token split). A
DataSource that re-syncs from an external upstream (the `subscribe` path) is the
`source-contentful` follow-up.

---

## Known gaps / follow-ups (recorded; NOT fixed in this docs-only pass)

These are honest deltas between the spec/plan/tasks and the **shipped code** as of this
alignment pass. None is a behavioral defect in shipped code; each is missing-work or a small
manifest discrepancy. No code or tests were changed to record them.

1. **`@ever-zero/git-core` not implemented (plan §Project Structure; tasks T001, T007, T027–T034).**
   The shared data-plane/`dataVersion`/capability/webhook/auth/errors live as **per-package
   vendored copies** in `git-github` / `git-gitlab` / `git-generic` instead. Each module is
   tagged `TODO(M3)`. Follow-up: extract `@ever-zero/git-core` and reduce the hosts to thin adapters
   (no behavior change). See D11.

2. **`source-*` packages not implemented (plan §Project Structure; tasks T002, T004, T008,
   T038–T042).** No `source-core`, `source-postgres`, `source-contentful`, `source-keystatic`,
   `source-s3`, `source-typesense`. The only DataSource shipped is the git-native read-only
   `GitHubDataSource` (query-only) inside `@ever-zero/git-github`. FR-016's first-party source kinds
   (SQL query-at-render, CMS import→repo + subscribe, object-store assets, search/vector query)
   and the `source-core` importer (`[[links]]`, asset fetch-vs-object-store, no-code-written
   guard) remain follow-up work. See D12.

3. **Manifest `needs` are broader than the plan's example.** `@ever-zero/git-github`'s shipped
   `package.json` `ever.needs` is `net: ["github.com","api.github.com","raw.githubusercontent.com"]`
   and `secrets: ["GITHUB_TOKEN","GITHUB_WEBHOOK_SECRET"]` — i.e. it additionally declares the
   raw-content host (for blob fetches) and the webhook signing secret (for `verifyWebhook`). The
   plan/tasks list only `github.com`/`api.github.com` + `GITHUB_TOKEN`. This is a *more accurate*
   least-privilege declaration, not a violation; the spec/plan examples are updated to match.

4. **Per-host `dataVersion` derivation differs in degree (both deterministic).** `git-github`
   derives `dataVersion.hash` from the resolved **commit OID** (`dataVersionFromOid`); `git-gitlab`
   derives it from the resolved **tree OID** under the commit (`dataVersionFromTreeOid`). Both are
   git content hashes, stable per ref and change-on-push (FR-008/NFR-007), but they are not the
   *same* hash for the same ref across the two hosts. D2 describes the identifier generically
   ("derived from the Git tree object identity"); a future `@ever-zero/git-core` should pick ONE
   derivation so the cache key is host-independent. Recorded; not changed.

5. **`simple-git` fast-path backend + `backend-parity` not shipped (tasks T012/T028; plan D1).**
   The data-plane is `isomorphic-git`-only today (edge-safe, the universal floor — NFR-002/NFR-003
   are satisfied). The `simple-git` opportunistic fast path and the parity assertion are
   `TODO(M3)`. The `EVER_GIT_BACKEND` switch (quickstart §10) is therefore not yet wired.

6. **Three governance clarifications still open (D3, D8).** Implemented MVP defaults match
   the provisional decisions: capability vocabulary is closed-with-extensibility (`Capability =
   union | (string & {})`); import `onConflict` defaults to `'skip'` (in the contract type;
   no importer ships yet); commit+push concurrency **fails** with an actionable conflict error
   (`PushConflict` in github, `PushRejected` in generic, an inline error in gitlab) rather than
   auto-rebasing. Still routed to Governance.

---

## D13 — Additive hardening seams shipped on the provider surface (additive to FR-002/FR-009)

**Decision (as-built).** Beyond the spec's named operations, the shipped providers expose a set
of **optional, backward-compatible seams**. Each defaults to the original behavior when omitted,
so callers and `ever.yml` that ignore them are unaffected. They are documented as new
clarifying notes / FR-025..FR-031 (spec) so the spec stays aligned/ahead, not behind:

- **`push(branch?, opts?: { force? })`** — the data-plane / provider `push` accepts an optional
  `{ force }`. Default is a safe non-force push (the original behavior, and the FR-009/D9
  fail-on-conflict path). A force push is an explicit escape hatch and is documented as
  "not reviewable" (Principle 10). (github `DataPlane.push`, gitlab `IsomorphicDataPlane.push`,
  generic `IsomorphicDataPlane.push`; provider `push`.)

- **Shallow / single-branch clone (`cloneDepth`, `singleBranch`)** — `@ever-zero/git-github`'s
  provider + data-plane accept `cloneDepth` (omit ⇒ full clone) and `singleBranch` (default
  `true`) to speed boot on large fact repos. Omitting both preserves current behavior.

- **GitHub Enterprise / custom transport (`octokit` extra options, `httpsUsername`)** —
  `@ever-zero/git-github` forwards an `octokit` option bag verbatim to the Octokit constructor
  (e.g. `baseUrl` for GHES, a custom `userAgent`/`request` transport); the resolved token always
  wins for `auth`. `httpsUsername` overrides the conventional `x-access-token` basic-auth
  username for the isomorphic-git HTTPS path. Omitted ⇒ public-GitHub defaults.

- **Expanded GitLab webhook event mapping** — `@ever-zero/git-gitlab`'s `manageWebhook` maps the
  generic `events: string[]` onto GitLab's hook flags (`push`, `merge_request`/`pull_request`,
  `tag_push`, `issues`/`issue`, `note`, `pipeline`, `release`/`releases`), each defaulting to
  `false` unless requested — so the one cross-host `events` field reaches the common GitLab
  surfaces without a host-specific call.

- **`resolveRef(repo, ref) => Promise<string>`** — every provider adds this method to satisfy
  the `@ever-zero/plugin` placeholder `GitProvider` token; it returns the `dataVersion` hash for the
  ref. It is the binding seam described in D11, additive to the source-layer contract.

- **`toCoreDataVersion(version)`** — `@ever-zero/git-github` exports a collapse from the contract's
  `{ ref, hash }` `DataVersion` to `@ever-zero/core`'s opaque `DataVersion` string (`= version.hash`),
  the form grounding stamps facts with (§75.3). Additive interop with `@ever-zero/core`.

- **`Untrusted<>`-branded DataSource rows + `readText` helper** — `GitHubDataSource.query` brands
  every row with `@ever-zero/core`'s `Untrusted<>` and `readText(path, ref?)` returns branded text, so
  repo content can never be treated as trusted/executable (FR-024, Principle 5). The brand is
  type-only (erased at runtime). Additive to FR-012/FR-023/FR-024.

- **Path-traversal hardening on commit** — github/generic data-planes route every committed path
  through `normalizeRepoPath`, which rejects absolute paths and any `..` segment that would escape
  the working dir, before any write. Additive safety on the FR-022 commit path.

**Rationale.** These are exactly the "recent hardening added ADDITIVE seams" the alignment pass
documents: each is an optional option / new export / capability guard, none removes or changes a
default. They are recorded as FR-025..FR-031 in the spec and as new tasks T054–T060 in tasks.md.
