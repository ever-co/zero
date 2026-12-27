# Contract: the `ever.yml` source-layer surface

**Spec**: ../spec.md (FR-017, FR-018, FR-019, FR-020) · **Design**: §35, §46, §72.1, Appendix J

The source layer is selected **declaratively** in `ever.yml`. There are exactly two top-level
surfaces it owns: `git:` (the one Git host) and `sources:` (zero or more data sources). Every
credential is a **named reference**, never an inline literal. This file is the authoritative
shape of that surface; `ever.yml`'s full schema is owned by the data-repo feature.

> `ever.yml` is declarative YAML — non-executable, diff-friendly, Agent-editable (Appendix L.1
> Table 34; Constitution Principle 1). Never an `ever.config.ts`.

---

## The Git host — `git:` (exactly one)

```yaml
# The whole swap is ONE line. Nothing else in the project changes (FR-019, Appendix J).
git: github                 # one of: github | gitlab | gitea | bitbucket | azure | generic

# Per-host config carries the data-repo location and a credential BY REFERENCE (FR-020).
github:
  repo: ever-co/acme-facts  # the data repo (facts only — §45)
  tokenEnv: GITHUB_TOKEN    # resolved through the secrets provider; never an inline value
  webhookSecretEnv: GITHUB_WEBHOOK_SECRET
```

Swapping host = change one line + supply the new secret reference (acceptance scenario 2):

```yaml
git: gitlab
gitlab:
  repo: acme/acme-facts
  tokenEnv: GITLAB_TOKEN
  webhookSecretEnv: GITLAB_WEBHOOK_SECRET
```

The universal floor — a plain SSH remote with no host API (FR-006, NFR-003):

```yaml
git: generic
generic:
  url: git@example.com:acme/acme-facts.git
  sshKeyRef: ACME_DEPLOY_KEY        # by reference
  # no control-plane: open-PR / webhooks / checks / releases / repo:create are unsupported
```

**Rules.**
- Exactly **one** `git:` value resolves; an ambiguous/duplicate selection MUST be rejected
  (FR-018, Edge Case).
- A credential MUST be a `*Env` / `*Ref` name; a literal token in `ever.yml` is invalid
  (FR-020).
- Control-plane keys are only honored where the chosen host advertises the capability; on
  `generic` they are unsupported, not silently ignored (FR-005).

---

## Data sources — `sources:` (zero or more)

```yaml
# A list — distinct token from `git:`, so one Git host + N sources coexist (FR-017, §72.1).
sources:
  - kind: postgres                  # SQL: query at render (FR-012, FR-016)
    urlEnv: DATABASE_URL            # by reference
    # rows returned to grounding are NEVER committed to the repo

  - kind: contentful                # CMS: import → repo + subscribe (FR-013, FR-015)
    spaceId: 5xab...
    tokenEnv: CONTENTFUL_TOKEN
    import:
      assets: fetch-into-repo       # or: { objectStore: s3-main }  (explicit, FR-014)
      onConflict: skip              # [NEEDS CLARIFICATION: D8 — overwrite|merge|skip|pr]
    subscribe: true

  - kind: keystatic                 # git-native CMS — NO import step needed (FR-016)

  - kind: s3                        # object store: read/write assets (FR-016)
    bucket: acme-media
    endpointEnv: S3_ENDPOINT
    credsRef: S3_CREDS

  - kind: typesense                 # search / vector query (FR-016)
    hostEnv: TYPESENSE_HOST
    apiKeyEnv: TYPESENSE_KEY
```

**Rules.**
- Each source advertises only the operations it supports; the runtime calls only advertised
  ops (`query` / `import` / `subscribe`) (FR-011).
- `import` writes **facts only** — Markdown+front-matter / YAML / JSON / assets — never code
  (FR-013, Principle 1).
- `query` is a render-time read; its rows reach grounding without a commit (FR-012).
- Every credential is by reference (FR-020); the source's `needs.secrets` in its manifest must
  name each one (least privilege, FR-021).

---

## What this surface guarantees

| Guarantee | Enforced by | Spec |
|---|---|---|
| One Git host wins per environment | single `git:` value; kernel `:resolve` first/bail | FR-018 |
| Host swap is one declarative line, no code change | `git: <id>` + per-host block | FR-019 |
| Zero-or-more data sources, distinct token | `sources:` list on `ever.datasource` | FR-017 |
| No inline secrets | only `*Env` / `*Ref` names accepted | FR-020 |
| Least privilege | matched against the manifest `needs` | FR-021 |
| Facts-only repo | `import` writes content kinds only | FR-013, FR-022 |

---

## As-built notes (additive — this surface is the target; see ../research.md D11–D13)

- **`git:` selection is shipped for `github` | `gitlab` | `generic`.** The `gitea`/`bitbucket`/`azure`
  ids remain ecosystem fill-ins (out of the first-party set, FR-006) and are not implemented yet.
- **Shipped `github:` block.** Matches `GitHubConfig`: `repo`, `tokenEnv` (default `GITHUB_TOKEN`),
  `webhookSecretEnv` (default `GITHUB_WEBHOOK_SECRET`), `defaultBranch` (default `main`), `dir`.
  Additive optional keys (defaults preserve current behavior, research.md D13 / spec FR-026/FR-027):
  `cloneDepth`, `singleBranch`, `httpsUsername`, and an `octokit` block (`baseUrl` for GitHub
  Enterprise, `userAgent`, custom `request`) — the resolved token always wins for `auth` (FR-020).
- **Shipped `generic:` block.** Matches the floor: `url` + a by-reference `sshKeyRef`; `capabilities = ∅`,
  so every control-plane key is unsupported (FR-005/FR-006), exactly as documented above.
- **`sources:` — partially shipped.** The only DataSource shipped is the git-native, read-only
  `GitHubDataSource` (query-only over the data repo; `Untrusted<>` rows + provenance, never committed).
  The `postgres` / `contentful` / `keystatic` / `s3` / `typesense` entries above describe `source-*`
  packages that are **follow-up work** (research.md Known gaps #2) — the YAML shapes remain the target.
  The `import.onConflict` default is `'skip'` (D8); these `[NEEDS CLARIFICATION]` markers stay open.
