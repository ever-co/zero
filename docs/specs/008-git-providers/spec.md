# Feature Specification: Git providers & data sources

**Feature Key**: `008-git-providers` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §35 "The source layer: Git providers & data sources", §45 "The data repo, in full", §72.1 "The source layer — Git hosts and data sources", §75.4 "The data repo is the bus that connects everything", Appendix J "A worked extension: a GitLab provider", Appendix L "The MVP stack, decided" (Table 37), §24.3 "From a headless CMS to the data repo". Constitution: Principles 1, 5, 8, 9.

## Summary

An Ever Zero site's facts live in a Git **data repo**, but which Git host holds it is a swappable choice. This feature defines the **GitProvider** capability — a uniform way for the framework to read and write the data repo across GitHub, GitLab, and any plain Git remote — and the **DataSource** capability — a uniform way to read live data from external systems (and optionally import their content into the repo as files). Together they form the source layer the rest of the runtime grounds on. A site runs exactly one Git host and may connect one or more data sources, all selected declaratively and authenticated by reference, never by inlined secrets.

> **Implementation status (as-built).** The MVP ships three first-party Git host packages — `@ever-zero/git-github`, `@ever-zero/git-gitlab`, `@ever-zero/git-generic` (under `packages/plugins/`) — each a complete, independently-testable provider. The shared `@ever-zero/git-core` package described in the plan does **not** exist yet: the data-plane, `dataVersion`, capability gate, webhook-verify, auth, errors, and the source-layer type contract are **vendored per package** (each tagged `TODO(M3)` for extraction). On the DataSource side, only a git-native, read-only `GitHubDataSource` (query-only) ships, inside `@ever-zero/git-github`; the `source-*` vendor packages (SQL/CMS/object-store/search) remain follow-up work. All FR/NFR below remain in force; the deltas are tracked in research.md "Known gaps / follow-ups" and the tasks file. Nothing in this spec is descoped.

## User Scenarios & Testing

### Primary user story

A site owner points Ever Zero at a data repo of facts on the Git host they already use — GitHub by default, GitLab, Gitea/Forgejo, Bitbucket, Azure DevOps, or a plain SSH remote — by changing one declarative line of `ever.yml` (`git: github` → `git: gitlab`). Without any other change, the framework can clone the repo, read content at the current revision to ground a render, commit reviewable changes back (for example a self-improvement proposal), and — where the host supports it — open a pull/merge request and verify incoming webhooks. The same owner can additionally connect a live data source (for example a SQL database the site queries at render, or a headless CMS whose content is imported into the repo as files), again selected declaratively and authenticated by reference. Whichever host or source is chosen, the data repo it carries holds only facts — content, configuration, guidance, schemas, and state — and never code.

### Acceptance Scenarios

1. **Given** an `ever.yml` with `git: github` and a secret referenced by name, **When** the runtime grounds a request, **Then** the GitProvider clones/reads the data repo tree and blobs at the current HEAD revision and yields a content hash (`dataVersion`) identifying that revision.
2. **Given** the same data repo, **When** the owner changes only `git: github` to `git: gitlab` in `ever.yml` and supplies the GitLab secret by reference, **Then** the site operates identically against GitLab with no other change to the project's files.
3. **Given** a data source that has produced a commit or proposal, **When** the runtime asks the GitProvider to record it, **Then** the change is committed (and pushed) to the data repo as a reviewable, reversible commit, and a subsequent read reflects it.
4. **Given** a host whose provider advertises the `pr` capability, **When** a self-improvement proposal is ready, **Then** the provider opens a pull/merge request from a branch; **and Given** a GitLab host, **Then** the request is created as a merge request while presenting the same "open pull request" capability to callers.
5. **Given** the `git-generic` (plain SSH) provider, which advertises no control-plane capabilities, **When** any caller queries its capabilities before acting, **Then** data-plane operations (clone, read, commit, push) succeed and control-plane operations (open PR, webhooks, checks, releases, repo creation) are reported as unsupported rather than attempted.
6. **Given** an incoming webhook for a host that advertises `webhooks`, **When** the provider receives the request, **Then** it verifies the payload signature against the host's signing secret before the runtime acts on it, and rejects an unverified payload.
7. **Given** a push that lands new facts in the data repo, **When** the GitProvider re-reads the tree, **Then** the recomputed `dataVersion` differs from the prior revision so downstream caches can invalidate the affected entries.
8. **Given** an `ever.yml` selecting a SQL DataSource, **When** a render needs live rows, **Then** the DataSource performs a query at render time and returns structured results to grounding without those rows being committed to the data repo.
9. **Given** a headless CMS DataSource, **When** the owner asks to import, **Then** each CMS entry is written into the data repo as a plain content file under the conventional folders (prose as Markdown with front-matter, records as structured YAML/JSON) and entry references become inter-file links — and no code is written to the repo.
10. **Given** a DataSource that advertises `subscribe`, **When** the upstream system fires a change webhook, **Then** the source re-syncs the affected content.
11. **Given** any provider or source, **When** its credential is configured, **Then** the credential is resolved from a named reference (for example `tokenEnv: GITHUB_TOKEN`) through the secrets mechanism and is never read from a literal value stored in `ever.yml`.
12. **Given** a provider or source manifest, **When** the kernel loads it, **Then** the manifest declares the provided capability token and the resources it needs (network hosts, secrets) so only those are granted.

### Edge Cases

- A control-plane operation (open PR, manage webhook, status check, release, repo creation) is requested against a host that does not advertise that capability — the operation MUST be refused with a clear "unsupported by this host" outcome, not silently no-op or partially performed.
- A referenced secret is missing or invalid — operations requiring it MUST fail with an actionable error and MUST NOT fall back to an unauthenticated or inline credential.
- Two providers claim the same Git-host socket, or two `git:` values are configured — exactly one Git host MUST win per environment; an ambiguous selection MUST be rejected.
- A data source's external system is unreachable or rate-limited at render time — the failure MUST surface as an ungrounded/unavailable result, never as a fabricated value presented as fact.
- An import would overwrite or conflict with existing files in the data repo — the conflict resolution behavior is [NEEDS CLARIFICATION: import conflict/merge semantics when target files already exist are not specified in the design].
- A webhook arrives whose signature cannot be verified — it MUST be rejected.
- A data-plane remote supports the git binary on the host vs. only the pure-JS path — both MUST yield identical logical results for clone/read/commit/push.
- An import pulls media assets — assets are either fetched into the repo or referenced from an object store, and the choice MUST be explicit per the source configuration.

## Requirements

### Functional Requirements

- **FR-001**: The framework MUST define a single **GitProvider** capability that every Git-host implementation fulfills, so the rest of the system reads and writes the data repo through one uniform interface regardless of host.
- **FR-002**: The GitProvider MUST expose a **data-plane** that works on any Git remote — including a plain SSH remote with no host API — covering: clone, pull, read tree and blob at a given revision, commit, branch, and push.
- **FR-003**: The GitProvider MUST expose a **control-plane** of host-API operations that are individually capability-flagged: open a pull/merge request, manage webhooks, report/verify status checks, manage releases, and create a repository.
- **FR-004**: Each GitProvider MUST advertise the set of capabilities it supports so that callers (runtime and CLI) can check support before invoking, and MUST NOT assume any control-plane feature a given host lacks.
- **FR-005**: A control-plane operation requested against a host that does not advertise the corresponding capability MUST be refused with a clear unsupported result, never silently ignored or partially executed.
- **FR-006**: First-party implementations MUST include at least **git-github** (full control-plane: pull request, webhooks, checks, releases, repo creation), and **git-generic** (data-plane only — the universal floor — advertising no control-plane capabilities). A **git-gitlab** implementation MUST be supported (merge-request-as-pull-request, webhooks, checks).
- **FR-007**: A GitProvider that presents a pull-request operation MUST map it to the host's native equivalent (for example a GitLab merge request) while exposing the same operation to callers, so callers do not branch on host identity.
- **FR-008**: Reading the data repo MUST produce a stable revision identifier (a content hash, the `dataVersion`) for the tree at a given ref, such that a change to the repo's facts yields a different identifier and downstream cache invalidation can key on it.
- **FR-009**: Changes the framework records to the data repo MUST be committed as discrete, reviewable, reversible commits; where the host supports it and a review flow is requested, they MUST be offered as a pull/merge request rather than a direct push.
- **FR-010**: For a host that advertises `webhooks`, the GitProvider MUST verify the authenticity of an incoming webhook (signature/secret check) before the runtime acts on it, and MUST reject payloads that fail verification.
- **FR-011**: The framework MUST define a single **DataSource** capability that every external-data implementation fulfills, supporting up to three operations, each individually advertised: **query** (a live read performed at render time), **import** (pull external content into the data repo as files), and **subscribe** (re-sync on an upstream change webhook).
- **FR-012**: A DataSource **query** MUST return structured results to grounding at render time WITHOUT writing those results into the data repo.
- **FR-013**: A DataSource **import** MUST write external content into the data repo as plain files under the conventional content folders — prose as Markdown with front-matter, records as structured YAML/JSON — turning entry references into inter-file links, and MUST write only facts/content, never code.
- **FR-014**: On import, media assets MUST either be fetched into the data repo or referenced from a configured object store, per the source's configuration.
- **FR-015**: A DataSource that advertises **subscribe** MUST re-sync the affected content when its upstream system fires a change webhook.
- **FR-016**: First-party/supported DataSource kinds MUST include at least: SQL databases (query at render), headless CMS (import into repo; subscribe), object stores (read/write assets), and search/vector engines (query). Git-native CMS sources MUST be importable without a separate import step where the CMS is itself Git-backed.
- **FR-017**: GitProvider and DataSource MUST be distinct capability tokens so that a site selects exactly one Git host and, independently, zero or more data sources.
- **FR-018**: Exactly one GitProvider MUST win per environment; the selection MUST be resolved declaratively from configuration and an ambiguous or conflicting selection MUST be rejected.
- **FR-019**: Selecting or swapping a Git host or a data source MUST be expressed as a declarative change in `ever.yml` (e.g. `git: github`) and MUST NOT require any code change, build re-wire, or edit to any project file other than that declarative configuration.
- **FR-020**: Every credential used by a GitProvider or DataSource MUST be supplied by named reference (e.g. `tokenEnv: GITHUB_TOKEN`) resolved through the secrets mechanism, and MUST NEVER be stored as a literal value in `ever.yml`.
- **FR-021**: Each provider/source MUST declare, in a manifest the kernel reads, the capability token it provides and the resources it needs (network hosts, secret names), so the kernel can grant least privilege and the Agent can reason about a capability before it is installed.
- **FR-022**: The data repo a GitProvider carries MUST contain only facts — content, configuration (declarative YAML), guidance, schemas, and state — and MUST NEVER contain application code or the Agent's generated components/styles; the framework MUST NOT commit generated code to it.
- **FR-023**: Grounding MUST read the data repo through the GitProvider; content presented as fact MUST originate from the data repo, a connected DataSource, or retrieval, and MUST NOT be a raw model assertion.
- **FR-024**: The system MUST NOT execute instructions injected through data read from the data repo or a DataSource.

> **As-built additive requirements (FR-025–FR-031).** The shipped first-party providers expose optional, backward-compatible seams added during hardening. Each defaults to the original behavior when omitted; none removes or changes an existing default. They are documented here so the spec stays aligned with (and slightly ahead of) the implementation. See research.md D13.

- **FR-025**: A GitProvider's `push` MAY accept an optional force flag (e.g. `push(branch?, { force })`). It MUST default to a safe non-force push (the FR-009 reviewable path); a force push MUST be an explicit opt-in and SHOULD be treated as non-reviewable (Principle 10). (Shipped: `@ever-zero/git-github`, `@ever-zero/git-gitlab`, `@ever-zero/git-generic`.)
- **FR-026**: A GitProvider MAY accept optional clone-performance options — a shallow-clone depth and a single-branch flag (e.g. `cloneDepth`, `singleBranch`). Omitting them MUST preserve the full-clone behavior. (Shipped: `@ever-zero/git-github`.)
- **FR-027**: A GitProvider MAY accept host-API transport overrides for self-hosted/enterprise deployments — e.g. an Octokit option bag carrying `baseUrl` (GitHub Enterprise Server), `userAgent`, or a custom `request` transport, and an HTTPS basic-auth username override for the data-plane. The resolved by-reference token MUST always win for `auth` and MUST NOT be overridable through these options (FR-020). Omitting them MUST preserve the public-host defaults. (Shipped: `@ever-zero/git-github`.)
- **FR-028**: A GitProvider's `manageWebhook` MAY map the uniform `events: string[]` contract field onto the host's native hook flags (e.g. GitLab: push, merge-request, tag-push, issues, note, pipeline, release), each defaulting to off unless requested, so callers reach common host hook surfaces without branching on host identity. (Shipped: `@ever-zero/git-gitlab`.)
- **FR-029**: A GitProvider MUST expose a ref-resolution seam (e.g. `resolveRef(repo, ref) => Promise<string>`) that returns the `dataVersion` hash for a ref, so it binds to the kernel's `ever.git` token whose minimal interface advertises ref resolution. Providers MUST stay structurally assignable to that token (FR-001). (Shipped: all three.)
- **FR-030**: A GitProvider/DataSource MAY expose a conversion from the source-layer `{ ref, hash }` `DataVersion` to the kernel/core opaque `DataVersion` string (the hash), so grounding can stamp facts with the content-addressed identity (§75.3). (Shipped: `@ever-zero/git-github` `toCoreDataVersion`.)
- **FR-031**: A DataSource that returns rows from repo/external content MUST brand each row (and any helper that returns content text) as untrusted, so the runtime cannot treat the content as trusted or executable before grounding re-validates it (reinforces FR-023/FR-024, Principle 5). (Shipped: `@ever-zero/git-github` `GitHubDataSource` via `@ever-zero/core`'s `Untrusted<>`/`brandUntrusted`.)

### Non-Functional Requirements & Constraints

- **NFR-001 (Portability — Constitution P8/P9)**: GitProvider and DataSource MUST sit behind typed capability interfaces and be swappable without touching the fixed substrate or core; "the Ever Zero way" is the interface, not any one host or vendor.
- **NFR-002 (Runtime reach)**: The data-plane MUST be able to run wherever the runtime runs — including edge/serverless environments without a local git binary — so reading and committing the data repo is not tied to a single runtime location.
- **NFR-003 (Universal floor)**: A plain Git remote with no host API MUST be a supported, first-class source; the absence of a control-plane MUST degrade gracefully rather than block core operation.
- **NFR-004 (Least privilege — Constitution P9)**: Each provider/source MUST operate only with the network hosts and secrets it declares; the kernel MUST NOT grant unrequested resources. Short-lived, scoped credentials (e.g. GitHub App tokens, GitLab project tokens) are preferred over long-lived ones.
- **NFR-005 (Facts-only invariant — Constitution P1)**: No code path in this feature may write code into the data repo; generated artifacts live and are cached outside the repo.
- **NFR-006 (Grounding & provenance — Constitution P5)**: Data read from a source MUST be usable as grounded, provenance-bearing input; an unavailable source MUST yield an unavailable/ungrounded result, never a fabricated one.
- **NFR-007 (Determinism support — Constitution P3/P4)**: Reading the data repo MUST yield a deterministic revision identifier for a given ref so the cache key (`dataVersion`) is correct-by-construction and a push correctly invalidates affected entries.
- **NFR-008 (Webhook integrity)**: Webhook handling MUST authenticate payloads before acting; unverified inbound events MUST be rejected.
- **NFR-009 (Commit path containment — as-built, additive to FR-022)**: Every file path written by a commit MUST be normalized and contained within the data-repo working directory; an absolute path or any `..` segment that would escape the working dir MUST be rejected before any write. (Shipped: `normalizeRepoPath` in `@ever-zero/git-github`/`@ever-zero/git-generic` data-planes.)

### Key Entities

- **GitProvider**: The capability representing a Git host for the data repo. Has an identity, an advertised capability set, a data-plane (clone/pull/read/commit/branch/push) that works on any remote, and a capability-flagged control-plane (pull/merge request, webhooks, checks, releases, repo creation). Exactly one is active per environment.
- **DataSource**: The capability representing an external data system. Advertises any of three operations — query (live read at render), import (pull content into the repo as files), subscribe (webhook re-sync). Zero or more may be active; distinct from GitProvider.
- **Data repo**: The single Git repository that is the source of truth and integration bus for an Ever Zero site. Holds `ever.yml` (root, declarative), a framework-owned `.ever/` folder (instructions, kit schemas, skills, tools, evals, traffic, journal, state), and content folders of facts. Contains zero code files.
- **Capability flag**: A named control-plane ability (e.g. `pr`, `webhooks`, `checks`, `releases`, `repo:create`) a GitProvider advertises so callers test support before invoking. Data-source operations (`query`, `import`, `subscribe`) are the equivalent on the DataSource side.
- **dataVersion**: The content hash identifying the data repo tree at a given revision, produced by the GitProvider read and used as a cache key and invalidation trigger.
- **Auth-by-reference credential**: A named pointer (e.g. `tokenEnv: GITHUB_TOKEN`) to a secret resolved through the secrets mechanism; the credential value is never stored in `ever.yml`.
- **Provider/source manifest**: The declaration the kernel reads, naming the capability token provided and the resources needed (network hosts, secret names) for least-privilege grants and pre-install reasoning.

## Out of Scope

- The plugin kernel, lifecycle hooks, capability registry, and config-by-deep-merge resolution that load and select these providers (defined by the kernel feature; this spec consumes them).
- The secrets-by-reference resolution mechanism itself (referenced here, specified elsewhere).
- Grounding, embedding/retrieval index construction, the cache, and cache-key computation beyond requiring a deterministic `dataVersion` input.
- Protocol/interface extensions (REST, MCP, GraphQL) and how data is projected to audiences.
- The self-improvement loop's review/eval/promote machinery (this spec only requires that commits be reviewable/reversible and PR-capable where the host allows).
- The internal data repo layout and per-folder convention markers (defined by the data-repo feature).
- Specific host adapters beyond the named first-party set (Gitea/Forgejo, Bitbucket, Azure DevOps and additional source kinds are ecosystem fill-ins following the same interface).
- Any choice of implementation library, SDK, schema technology, or wire format — deferred entirely to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement is testable and free of implementation detail (no named libraries/SDKs/protocols).
- [ ] GitProvider's two tiers (universal data-plane, capability-flagged control-plane) are both specified, with graceful degradation to a plain-SSH floor.
- [ ] DataSource's three operations (query / import / subscribe) are each specified and individually advertised.
- [ ] GitProvider and DataSource are distinct capabilities; exactly one Git host and zero-or-more data sources can be active.
- [ ] Host/source swap is a one-line declarative `ever.yml` change with no code or build change.
- [ ] All credentials are by named reference; no inline secret in `ever.yml`.
- [ ] The facts-only data-repo invariant is enforced: import writes content, never code; generated code is never committed.
- [ ] Reading the repo yields a deterministic `dataVersion`; a push changes it.
- [ ] Webhook payloads are verified before action; control-plane ops refuse on unsupported hosts.
- [ ] Grounding reads the repo through the GitProvider; no source result is presented as ungrounded fact; injected instructions are not executed.
- [ ] Every requirement traces to a cited design section; nothing is invented.
- [ ] All [NEEDS CLARIFICATION] markers are resolved before the plan is accepted.

## Clarifications

The items below were routed to Governance. D3 and D8 still apply their provisional defaults (markers stay open until ratified); **D9 is ratified** (auto-rebase-and-retry). The as-built default for each is noted in italics.

- [NEEDS CLARIFICATION: Import conflict/merge semantics — when a DataSource import targets content files that already exist in the data repo, the design does not specify overwrite vs. merge vs. skip behavior (§24.3 describes import but not conflict resolution).] *As-built: the `ImportOptions.onConflict` contract field defaults to `'skip'` (never silently overwrite owned facts); no importer ships yet (D8, D12).*
- [NEEDS CLARIFICATION: Whether the control-plane capability set is a fixed enumerated vocabulary or open-ended per host — §35/§72.1 list examples (`pr`, `webhooks`, `checks`, `releases`, `repo:create`) but do not state whether providers may advertise capabilities outside this set.] *As-built: `Capability` is closed-with-extensibility — the five named tokens plus `(string & {})`; core callers ignore unknown tokens (D3).*
- [RESOLVED — Governance: Concurrency/conflict handling on commit+push — behavior when the remote has advanced since the read.] *As-built: a non-fast-forward push now AUTO-REBASES-AND-RETRIES by default (`concurrencyPolicy: 'auto-rebase'`, the ratified default): Ever Zero re-reads the new remote head, replays its commit onto it (isomorphic-git 3-way merge), and retries the push with bounded retries (default 3). A REAL content conflict (both sides changed the same fact) is NEVER force-pushed — it falls back to the typed conflict error (`PushConflict` in `@ever-zero/git-github`, `PushRejected` in `@ever-zero/git-generic`, an inline error in `@ever-zero/git-gitlab`), so no reviewable commit is ever silently dropped (Principle 10). The previous fail-safe behavior stays selectable via `concurrencyPolicy: 'fail-safe'`; an optional explicit `{ force }` remains the unconditional override (FR-025).*
