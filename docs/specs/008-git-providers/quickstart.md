# Quickstart: exercising Git providers & data sources

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

How a developer verifies the source layer once built. Each step maps to a spec acceptance
scenario / FR and is the manual analogue of the contract tests in
`packages/plugins/git-*/test` and `source-*/test`. The data repo here is a **facts-only** repo
(content + `ever.yml` + `.ever/`, no code — §45, Principle 1).

> Prerequisites: Node ≥ 24 (Appendix L.1). The data-plane runs with **no `git` binary** —
> isomorphic-git is pure-JS (NFR-002). A `GITHUB_TOKEN` (or a scoped GitHub App token) in your
> environment; the secrets provider resolves it by name (FR-020).

> **As-built status (what this quickstart exercises today).** The `git:` steps (§1–§6, §10's
> isomorphic path) map to the shipped `@ever-zero/git-github` / `@ever-zero/git-gitlab` / `@ever-zero/git-generic`
> packages and their tests — you can drive them directly via the named exports
> (`createGitHubProvider`, `GitLabProvider`, `createGenericProvider`) where the `0 source …` CLI
> verbs (feature 005) are not yet wired. §7 (SQL `query`) and §8–§9 (CMS `import`/`subscribe`)
> describe the `source-*` packages that **do not ship yet** (research.md Known gaps #2) — today the
> only DataSource is the git-native, read-only `GitHubDataSource` (`query`-only over the data repo:
> list a collection at a ref → `Untrusted<>` rows + provenance, never committed). §10's
> `EVER_GIT_BACKEND=simple-git` path is **deferred** (data-plane is isomorphic-git-only, Known
> gaps #5). The steps below remain the acceptance target; the deltas are tracked, none descoped.

---

## 1. Select a Git host and read the data repo → `dataVersion`  (AC-1, FR-008)

```yaml
# ever.yml  (declarative — never an ever.config.ts)
git: github
github:
  repo: ever-co/acme-facts
  tokenEnv: GITHUB_TOKEN          # by reference; no literal token in ever.yml (FR-020)
```

```bash
0 source read                     # CLI verb (feature 005) drives the resolved GitProvider
```

**Expect.** The provider clones/reads the tree at HEAD and prints a `dataVersion` hash
(FR-008). Re-running yields the **same** hash for the same ref (determinism, NFR-007).

---

## 2. Commit a fact and confirm the read reflects it + `dataVersion` changed  (AC-3, AC-7)

```bash
0 content update "raise the SF office headcount to 240 on the About page"
```

**Expect.** A discrete, reviewable, reversible commit lands in the data repo (FR-009). A
fresh `0 source read` reflects the new fact and reports a **different** `dataVersion` — so
downstream caches invalidate (FR-008, §8.1). No code file was written (FR-022).

---

## 3. Swap the host to GitLab — one line, no other change  (AC-2, FR-019)

```yaml
git: gitlab                       # the ONLY change
gitlab:
  repo: acme/acme-facts
  tokenEnv: GITLAB_TOKEN
```

```bash
0 source read
```

**Expect.** The site operates identically against GitLab; no project file other than
`ever.yml` changed (FR-019, Appendix J Listing 22).

---

## 4. Open a review request — same call, PR on GitHub / MR on GitLab  (AC-4, FR-007)

```bash
0 source propose --branch self-improve/headcount --title "Update SF headcount"
```

**Expect.** On `git: github` a **pull request** opens; on `git: gitlab` the identical call
opens a **merge request** (Gitbeaker `MergeRequests.create`) — the caller did not branch on
host identity (FR-007). The returned ref's `kind` reflects the native mapping but callers do
not depend on it.

---

## 5. Drop to the universal floor — generic SSH refuses the control-plane  (AC-5, FR-005/FR-006)

```yaml
git: generic
generic:
  url: git@example.com:acme/acme-facts.git
  sshKeyRef: ACME_DEPLOY_KEY
```

```bash
0 source read                     # data-plane: SUCCEEDS (clone/read/commit/push)
0 source propose --title "x"      # control-plane: REFUSES
```

**Expect.** Clone/read/commit/push all work (FR-002). Every control-plane op
(`openPullRequest`, webhooks, checks, releases, repo:create) refuses with a clear
"unsupported by this host" outcome — never a silent no-op (FR-005). `git-generic.capabilities`
is empty (FR-006).

---

## 6. Reject an unverified webhook  (AC-6, FR-010, NFR-008)

```bash
# replay a webhook with a tampered signature against the GitHub provider
0 source webhook --replay ./fixtures/tampered.json
```

**Expect.** `verifyWebhook(headers, body)` returns false and the payload is **rejected** before
the runtime acts; a known-good fixture is accepted (FR-010, NFR-008).

---

## 7. Connect a SQL data source — query at render, never committed  (AC-8, FR-012)

```yaml
sources:
  - kind: postgres
    urlEnv: DATABASE_URL          # by reference (FR-020)
```

```bash
0 source query postgres "select title, team from jobs where team = 'robotics'"
```

**Expect.** Structured rows return to grounding with provenance (NFR-006). A subsequent
`0 source read` shows the repo tree **unchanged** — query rows are not committed (FR-012). If
the database is unreachable, the result is reported as unavailable/ungrounded, never a
fabricated value (Edge Case, NFR-006).

> **As-built.** `source-postgres` is not shipped yet (research.md Known gaps #2). The same
> query-returns-rows-with-provenance-and-never-commits invariant is proven today by the git-native
> `GitHubDataSource` (`git-github/test/data-source.test.ts`): `query({ select: 'jobs/2026' })` lists
> a collection at a ref and returns one `Untrusted<>` row per file with `Provenance` — the repo tree
> is unchanged afterward.

---

## 8. Import a headless CMS into the repo — content files, no code  (AC-9, FR-013/FR-014)

```yaml
sources:
  - kind: contentful
    spaceId: 5xab...
    tokenEnv: CONTENTFUL_TOKEN
    import:
      assets: fetch-into-repo     # explicit choice (FR-014)
      onConflict: skip            # [NEEDS CLARIFICATION: D8]
```

```bash
0 source import contentful
```

**Expect.** Each CMS entry becomes a plain file under the conventional folders — prose as
Markdown+front-matter, records as YAML/JSON — with entry references rewritten to inter-file
`[[links]]` and media fetched into the repo (§24.3, FR-013). A grep of the import shows **no**
`.ts`/`.tsx`/code files — facts only (FR-022, Principle 1, the `no-code-written` test).

> **As-built.** `source-contentful` + the `source-core` importer are not shipped yet (research.md
> Known gaps #2); §8–§9 are the acceptance target. The facts-only invariant on the COMMIT side is
> shipped and tested today (`git-generic` facts-only gate / `assertFactsOnly` / `normalizeRepoPath`),
> so any import built on top will inherit the no-code guarantee.

---

## 9. Subscribe — upstream change triggers a re-sync  (AC-10, FR-015)

```yaml
sources:
  - kind: contentful
    # …as above…
    subscribe: true
```

**Expect.** When the CMS fires a verified change webhook, the source re-syncs only the
affected content into the repo (FR-015) — landing as a reviewable commit (FR-009).

---

## 10. Backend parity — git binary vs pure-JS  (Edge Case, NFR-002)

```bash
EVER_GIT_BACKEND=isomorphic 0 source read   # pure-JS path (edge/serverless-safe)
EVER_GIT_BACKEND=simple-git 0 source read   # git-binary fast path where available
```

**Expect.** Both backends yield **identical logical results** for clone/read/commit/push and
the same `dataVersion` for the same ref (Edge Case). The pure-JS path is what lets the
data-plane run at the edge with no binary (NFR-002, NFR-003).

---

## What "done" looks like

- [ ] `0 source read` prints a deterministic `dataVersion`; a push changes it.
- [ ] A one-line `git:` swap (GitHub ↔ GitLab) needs no other file change.
- [ ] One `propose` call opens a PR on GitHub and an MR on GitLab.
- [ ] `git: generic` serves the data-plane and refuses every control-plane op cleanly.
- [ ] Tampered webhooks are rejected; valid ones accepted.
- [ ] A SQL `query` returns rows to grounding and commits nothing.
- [ ] A CMS `import` writes only content/asset files — never code.
- [ ] All credentials are by reference; no inline secret appears in `ever.yml`.
