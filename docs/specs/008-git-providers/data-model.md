# Data Model: Git providers & data sources

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Entities of §35 / §72.1 / §45 / Appendix J as TS-ish interfaces. These are the **logical**
shapes the contracts formalize (see `contracts/`); field names are illustrative. Every entity
traces to a spec Key Entity and to a design-doc section. Validation rules are stated under
each.

---

## Capability (control-plane token)

A named control-plane ability a `GitProvider` advertises so callers test support before
invoking (§35; §72.1 control-plane-caps column; spec Key Entity "Capability flag").

```ts
type Capability =
  | 'pr'           // open a pull / merge request
  | 'webhooks'     // manage + verify webhooks
  | 'checks'       // report / verify status checks
  | 'releases'     // manage releases
  | 'repo:create'  // create a repository
  // [NEEDS CLARIFICATION: closed enum vs open-per-host — D3]
  | (string & {}); // MVP: closed-with-extensibility (unknown tokens allowed, core ignores)

type CapabilitySet = ReadonlySet<Capability>;
```

**Validation.** The data-plane has no capability flag — it is the universal floor and always
present (FR-002). Only control-plane ops are flagged (FR-003). `git-generic.capabilities` MUST
be empty (FR-006). A caller MUST check membership before a control-plane op; the provider MUST
also enforce it (defense in depth, FR-005).

---

## DataVersion

The deterministic content hash identifying the data repo tree at a revision (§75.4; §8.1;
spec Key Entity "dataVersion").

```ts
interface DataVersion {
  readonly ref: string;     // the resolved ref (e.g. 'refs/heads/main' or a SHA)
  readonly hash: string;    // deterministic content hash of the tree@ref
}
```

**Validation.** For a fixed ref the `hash` MUST be stable across reads and across clones
(determinism, FR-008/NFR-007). A commit/push that changes the repo's facts MUST yield a
different `hash` so downstream caches invalidate (§8.1). The `hash` MUST NOT depend on
non-content metadata (clone path, mtime).

**As-built.** `@ever-zero/git-github` sets `hash` from the resolved **commit OID**
(`dataVersionFromOid(ref, commitOid)`); `@ever-zero/git-gitlab` sets it from the resolved **tree
OID** under the commit (`dataVersionFromTreeOid(ref, treeOid)`); `@ever-zero/git-generic` uses
`makeDataVersion`. All three are git content hashes (stable per ref, change-on-push), but the
github vs gitlab derivations are not the *same* string for the same logical content — a future
`@ever-zero/git-core` should unify on one derivation so the cache key is host-independent
(research.md Known gaps #4). `@ever-zero/git-github` also exports `toCoreDataVersion(version) =
version.hash` to collapse `{ ref, hash }` to `@ever-zero/core`'s opaque `DataVersion` string (FR-030).

---

## GitAuth (auth-by-reference credential)

A named pointer to a secret, resolved through the secrets provider — never an inline literal
(§35; §33; spec Key Entity "Auth-by-reference credential").

```ts
interface GitAuthRef {
  readonly tokenEnv?: string;        // e.g. 'GITHUB_TOKEN' — resolved via the secrets provider
  readonly webhookSecretEnv?: string;
  readonly sshKeyRef?: string;       // for the generic SSH floor
}

interface GitAuth {                  // the resolved handle handed to a provider at boot
  token(): string;                   // throws MissingSecret if unresolved (no fallback)
  webhookSecret(): string;
  https(): { username: string; password: string }; // for isomorphic-git http auth
}
```

**Validation.** No credential value is stored in `ever.yml` (FR-020). A missing/invalid
reference MUST fail with an actionable error and MUST NOT fall back to an unauthenticated or
inline credential (Edge Case; FR-020). Short-lived scoped tokens are preferred (NFR-004).

---

## RepoTree / Blob / Commit (data-plane values)

The values the universal data-plane reads and writes (§35; FR-002).

```ts
interface TreeEntry { path: string; type: 'blob' | 'tree'; oid: string; mode: string }
interface RepoTree  { ref: string; entries: ReadonlyArray<TreeEntry>; dataVersion: DataVersion }
interface Blob      { path: string; bytes: Uint8Array }
interface CommitInput {
  files: ReadonlyArray<{ path: string; bytes: Uint8Array } | { path: string; delete: true }>;
  message: string;
  author: { name: string; email: string };
  branch?: string;                   // omit → default branch
}
interface CommitResult { sha: string; dataVersion: DataVersion }
```

**Validation.** `files` MUST contain only facts — content, declarative config, guidance,
schemas, state — and MUST NOT contain application code or generated components/styles (FR-022,
NFR-005, Principle 1). A commit is a discrete, reviewable, reversible unit (FR-009).

---

## GitProvider

The capability representing a Git host for the data repo; exactly one active per environment
(§35; §72.1; Appendix J Listing 22; spec Key Entity "GitProvider").

```ts
interface GitProvider {
  readonly id: string;                 // 'github' | 'gitlab' | 'generic' | …
  readonly capabilities: CapabilitySet;

  // ── data-plane: works on ANY remote, incl. raw SSH (FR-002) ──
  clone(url: string, ref?: string): Promise<void>;
  pull(ref?: string): Promise<void>;
  readTree(ref: string, path?: string): Promise<RepoTree>;
  readBlob(ref: string, path: string): Promise<Blob>;
  branch(name: string, from?: string): Promise<void>;
  commit(input: CommitInput): Promise<CommitResult>;
  push(branch?: string): Promise<void>;
  dataVersion(ref: string): Promise<DataVersion>;

  // ── control-plane: capability-flagged (FR-003/FR-005) ──
  // each MUST refuse with UnsupportedCapability if the flag is absent
  openPullRequest(input: PullRequestInput): Promise<PullRequestRef>; // 'pr'  (MR on GitLab, FR-007)
  manageWebhook(input: WebhookInput): Promise<WebhookRef>;           // 'webhooks'
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean; // 'webhooks' (FR-010)
  reportCheck(input: CheckInput): Promise<void>;                     // 'checks'
  manageRelease(input: ReleaseInput): Promise<ReleaseRef>;           // 'releases'
  createRepo(input: RepoInput): Promise<RepoRef>;                    // 'repo:create'
}

interface PullRequestInput { from: string; to: string; title: string; body?: string }
interface PullRequestRef   { id: string; url: string; kind: 'pull-request' | 'merge-request' }
```

**Validation / invariants.**
- The data-plane MUST succeed on a plain SSH remote with no host API (FR-002, NFR-003).
- A control-plane method whose capability is not advertised MUST throw `UnsupportedCapability`
  — never silently no-op or partially perform (FR-005, Edge Case).
- `openPullRequest` exposes one operation regardless of host; GitLab maps it to a merge
  request while callers do not branch on host identity (FR-007).
- `verifyWebhook` MUST return `false` (→ reject) for any payload whose signature/secret does
  not verify (FR-010, NFR-008).
- Reads ground content; the provider never fabricates a value for an unreachable remote — it
  errors (NFR-006).

**As-built additive seams (FR-025–FR-031, NFR-009; research.md D13).** The shipped provider
classes (`GitHubProvider`, `GitLabProvider`, `GenericProvider`) implement the contract above and
add the following optional, backward-compatible surface (defaults preserve original behavior):

```ts
// data-plane / provider — optional force flag (FR-025); default is a safe non-force push (D9)
push(branch?: string, opts?: { force?: boolean }): Promise<void>;

// every data-plane / provider — concurrency policy on a non-fast-forward push (D9)
type ConcurrencyPolicy = 'auto-rebase' | 'fail-safe';
// options carry: concurrencyPolicy?: ConcurrencyPolicy (default 'auto-rebase'); maxRebaseRetries?: number (default 3)
//   'auto-rebase' (default) → re-read remote head, replay the commit onto it, retry (bounded);
//                              a REAL same-fact conflict falls back to the typed conflict error (never force).
//   'fail-safe'             → the prior behavior: refuse the non-fast-forward + re-read; never rebase.

// github only — optional clone-performance + enterprise transport options (FR-026, FR-027)
interface GitHubProviderOptions {
  // …repo, auth, secrets, dir, fs, defaultBranch…
  cloneDepth?: number;        // omit ⇒ full clone
  singleBranch?: boolean;     // default true
  octokit?: OctokitExtraOptions; // baseUrl (GHES) / userAgent / request; token still wins for auth
  concurrencyPolicy?: ConcurrencyPolicy; // default 'auto-rebase' (D9); maxRebaseRetries? default 3
}
// github auth ref also accepts `httpsUsername` (default 'x-access-token').

// every provider — binds to the @ever-zero/plugin placeholder GitProvider token (FR-029, D11)
resolveRef(repo: string, ref: string): Promise<string>; // returns dataVersion hash
```

Each provider routes every control-plane method through a single capability guard
(`assertCapable`/`requireCapability`) so an absent flag throws `UnsupportedCapability` — defense
in depth (FR-005). Commit paths are normalized + contained via `normalizeRepoPath` (NFR-009).
GitLab's `manageWebhook` maps `events: string[]` onto native hook flags (FR-028).

**Error taxonomy (as-built).** Each package vendors its own (TODO(M3): unify in `@ever-zero/git-core`):
- `UnsupportedCapability(capability, host)` — control-plane op on a host lacking the flag (FR-005).
- `MissingSecret(name)` — a by-reference credential cannot be resolved; NO inline/unauthenticated
  fallback (FR-020, NFR-004).
- `PushConflict(branch)` (github) / `PushRejected(branch)` (generic) / inline error (gitlab) —
  a non-fast-forward push that could NOT be safely resolved (D9). Under the ratified `'auto-rebase'`
  default this is the conflict FALLBACK (a real same-fact conflict, or retries exhausted) — never a
  force-push; under `'fail-safe'` it is the always-path.
- `FactsOnlyViolation(path)` (generic) — a commit would write a code path (FR-022, Principle 1);
  github/gitlab enforce the same via a code-extension guard (`isCodePath`/`assertFactsOnly`).

---

## DataSourceOperation + DataSource

The capability representing an external data system; zero or more active; a different token
from `GitProvider` (§35 Table 17; §72.1; §24.3; spec Key Entity "DataSource").

```ts
type DataSourceOperation = 'query' | 'import' | 'subscribe';

interface DataSource {
  readonly id: string;                              // 'postgres' | 'contentful' | 's3' | …
  readonly operations: ReadonlySet<DataSourceOperation>;

  // live read at render time — results go to grounding, NEVER committed (FR-012)
  query?(q: QueryRequest): Promise<QueryResult>;

  // pull external content into the data repo as files — facts only, never code (FR-013/FR-014)
  import?(opts: ImportOptions): Promise<ImportResult>;

  // re-sync affected content on an upstream change webhook (FR-015)
  subscribe?(event: UpstreamEvent): Promise<ImportResult>;
}

interface QueryResult { rows: ReadonlyArray<Record<string, unknown>>; provenance: Provenance }

interface ImportOptions {
  assets: 'fetch-into-repo' | { objectStore: string }; // explicit per config (FR-014, Edge Case)
  // [NEEDS CLARIFICATION: onConflict 'overwrite'|'merge'|'skip'|'pr' — D8]
  onConflict?: 'skip' | 'overwrite' | 'merge' | 'pr';
}

interface ImportedFile { path: string; kind: 'markdown' | 'yaml' | 'json' | 'asset' }
interface ImportResult { files: ReadonlyArray<ImportedFile>; links: ReadonlyArray<[string, string]> }
```

**Validation / invariants.**
- `query` results MUST reach grounding WITHOUT being written to the repo (FR-012).
- `import` MUST write prose as Markdown+front-matter, records as YAML/JSON, turn entry
  references into inter-file `[[links]]`, and MUST write **only facts, never code** (FR-013,
  Principle 1, NFR-005).
- On import, media MUST be either fetched into the repo or referenced from a configured object
  store, and the choice MUST be explicit (FR-014, Edge Case).
- A git-native CMS (Keystatic/Tina) requires no separate `import` step (FR-016, §72.1).
- An unreachable/rate-limited source MUST surface an unavailable/ungrounded result, never a
  fabricated value (NFR-006, Edge Case). Injected instructions in data MUST NOT be executed
  (FR-024, Principle 5).

**As-built.** The only DataSource shipped is `GitHubDataSource` (in `@ever-zero/git-github`,
`src/data-source.ts`) — a render-time reader over the data repo itself, distinct token
(`ever.datasource`) from the GitProvider (`ever.git`, FR-017). It advertises
`operations = new Set(['query'])` only. `query(request)` reads via a minimal `RepoReader`
(`readTree`/`readBlob`) — typically the resolved GitProvider — lists a collection (a repo path
prefix) at a ref, and returns one row per blob `{ path, type, oid, mode }`, each branded
`@ever-zero/core`'s `Untrusted<>` (FR-031) and carrying `Provenance { source, retrievedAt,
detail: { ref, dataVersion, collection } }`; rows are never committed (FR-012). It does NOT
advertise `import`/`subscribe` (git-native, FR-016; repo webhooks are the GitProvider's job,
FR-015) — both are present only as typed stubs that **reject explicitly** for contract totality.
A `readText(path, ref?)` helper returns a single fact file's text, also `Untrusted<>`. The
vendor `source-*` kinds (FR-016) remain follow-up work (research.md Known gaps #2, D12).

---

## ProviderManifest (the kernel-/model-read declaration)

The `package.json` `ever` field the kernel and the model read before install (Appendix J
Listing 21; §31/§73.2; spec Key Entity "Provider/source manifest").

```ts
interface ProviderManifest {
  provides: ['ever.git'] | ['ever.datasource'];     // one token kind per package (FR-017)
  needs: {
    net: string[];        // network hosts allowed (e.g. ['gitlab.com'])
    secrets: string[];    // secret NAMES needed (e.g. ['GITLAB_TOKEN']) — never values
  };
  configSchema?: unknown; // Standard Schema (Zod) of this provider/source's options
}
```

**Validation.** The kernel grants only the declared `net`/`secrets` (least privilege, FR-021,
NFR-004, Principle 9). `secrets` are names, never values. A package MUST declare exactly one
token kind so a Git host and a data source never collide on one socket (FR-017).

**As-built manifests (`package.json` `ever` field).**
- `@ever-zero/git-github`: `provides: ["ever.git"]`, `needs.net:
  ["github.com","api.github.com","raw.githubusercontent.com"]`, `needs.secrets:
  ["GITHUB_TOKEN","GITHUB_WEBHOOK_SECRET"]` — additionally declares the raw-content host (blob
  fetches) and the webhook signing secret (`verifyWebhook`); a *more accurate* least-privilege
  set than the plan's two-host example (research.md Known gaps #3).
- `@ever-zero/git-gitlab`: `provides: ["ever.git"]`, `needs.net: ["gitlab.com"]`, `needs.secrets:
  ["GITLAB_TOKEN"]`.
- `@ever-zero/git-generic`: `provides: ["ever.git"]`, `needs.net: []`, `needs.secrets: []` — the
  universal floor needs no fixed host or mandatory secret (FR-006); a private remote's token is
  resolved by reference at op time.

The vendored contract files also export `GitProviderFactory`/`DataSourceFactory` type aliases
mirroring Appendix J Listing 22 (`(ctx: { auth }) => GitProvider` /
`(ctx: { secret }) => DataSource`).

---

## Relationships

```
ever.yml
  ├─ git: <id>                    → resolves exactly ONE GitProvider (FR-018, D10)
  │     └─ tokenEnv: GITHUB_TOKEN → GitAuthRef → (secrets provider) → GitAuth
  └─ sources: [ <id>, … ]         → resolves ZERO-OR-MORE DataSource (FR-017)
        └─ tokenEnv: …            → by-reference credential each

GitProvider ──reads──▶ RepoTree / Blob ──produces──▶ DataVersion ──keys──▶ Cache (other feature)
GitProvider ──writes─▶ Commit (facts only) ──optionally──▶ PullRequest (if 'pr')
DataSource.query  ──▶ QueryResult ──▶ grounding (NOT committed)
DataSource.import ──▶ ImportedFile[] (facts only) ──▶ the data repo (via GitProvider)
ProviderManifest (provides/needs) ──read by──▶ kernel (least-privilege grant) + model (pre-install reasoning)
```

**Cardinality invariants:** exactly one `GitProvider` per environment (FR-018); zero-or-more
`DataSource` (FR-017); `GitProvider` and `DataSource` are distinct capability tokens
(`ever.git` ≠ `ever.datasource`).
