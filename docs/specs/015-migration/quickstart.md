# Quickstart: Migration & CMS import

**Spec**: ./spec.md · **Plan**: ./plan.md · **Contract**: ./contracts/migration.contract.ts · **Repo**: ever

How a developer exercises and verifies feature **015-migration** once built. The scenario mirrors the design doc's narrated braid (§71.2, lines 4862–4945): a production Next.js careers site backed by Postgres and a Contentful CMS, converted to a code-free Ever Zero data repo and parity-checked route by route.

> Everything below runs at **authoring time on Node >= 24** (Appendix L.1). The migrated repo deploys on any Nitro preset (Node/Bun/Deno/edge).

> **Implementation status (read first):** As of this revision the **CLI surface is shipped** — `0 migrate [<section>]` (with `--import`/`--retain`), `0 eval --migration`, the no-model framework-detection gate, and the bare-`0` detected-app branch all exist and run. The **deep pipeline they drive** (the `MigrationOrchestrator`, per-framework readers, per-CMS importers, parity scorer, cut-over controller) and the **`next-careers` corpus fixture** below are **contracted but `TODO(M2)`** — see plan.md "Implementation Status" and research.md R8 / Known gaps. So today `0 migrate` returns a typed `MigrationSummary` with `appCodeLines: 0` and an empty `produced` tally (it never falsely claims a completed migration), and the expected console transcripts / `ls` / `curl` outputs below describe the **target** end-to-end behavior once M2 lands. The acceptance table at the end stays valid as the verification contract for that milestone.

---

## 0. Prerequisites

- A source app Ever Zero can read — use the bundled fixture or your own:
  - `packages/runtime/src/migration/test/eval-corpus/next-careers/` — a tiny Next.js app: `app/jobs/`, `app/about/`, a `DATABASE_URL` (points at a local Postgres / SQLite shim), and a Contentful client with `CONTENTFUL_SPACE_ID` + `CONTENTFUL_TOKEN` in `.env`.
  - A fake Contentful endpoint (the corpus harness ships one) so `import` runs offline.
- Use the `0` CLI from the [source build](../../getting-started.md).
- `AGENT_*` / AI Gateway env for the default `AgentProvider` (AI SDK 6 + Gateway). All model work routes through it.

---

## 1. Detect (bare `0`)

From inside the source app:

```bash
cd packages/runtime/src/migration/test/eval-corpus/next-careers
0
```

Expected (the detected-app branch, §71.2 line 4870):

```
· detected Next.js (next.config.mjs) · Contentful SDK · DATABASE_URL in env
? Ever Zero found an app here. (a) init in place  (b) full source migration  (c) just observe traffic
```

**Verify**: the framework, the Contentful SDK, and `DATABASE_URL` are all detected. (Choosing `(a)` is feature `011`; `(c)` is feature `014`. Here we drive `(b)` via the explicit verb below.)

---

## 2. Migrate a section (source → data + schemas + skills + tools)

```bash
0 migrate "the careers section"
```

Expected (§71.2 lines 4884–4887):

```
· read app/jobs/ · app/about/ — extracted component SCHEMAS (JobsBoard, …)  ← shapes, not markup
· DATABASE_URL → wrote .ever/skills/query-postgres.md + understand-schema.md ← skills, not code
· carried over env vars → available to tools at run time
✓ migrated 3 routes — design & React discarded; intent + data kept
```

**Verify (facts, never code):**

```bash
ls .ever/kit/                 # JobsBoard.* and friends — schemas only (FR-003)
ls .ever/skills/              # query-postgres.md + understand-schema.md (FR-005)
cat .ever/skills/query-postgres.md   # GUIDANCE prose — no executable SQL/JS (NFR-001)
grep -R "DATABASE_URL" ever.yml      # appears only as a NAME/ref, never the literal value (NFR-002)
```

- A `.ever/kit/` schema MUST NOT contain HTML/CSS/React (`containsMarkup: false`).
- A `.ever/skills/*.md` file MUST read as how-to guidance, not runnable query code (`isExecutableCode: false`).
- A third-party service call from the source MUST appear as a `.ever/tools/` declaration, not reused code (FR-006).
- A **mutation** endpoint (e.g. an apply/login POST) MUST surface as an author-confirmed tool, **not** a renderable route (research R1; spec Out-of-Scope).

---

## 3. CMS import (Contentful → files)

Migration then notices the Contentful client and offers the choice (§71.2 lines 4891–4897):

```
· found Contentful (space cy8…, token in env)
? import its content into the data repo, or keep it as a live tool?
> import
+ walked CMS over its API · 142 entries → files under content/
+ assets fetched · entry references → [[links]] · fields reconciled to schemas
✓ Contentful now redundant — dropped from deps
```

**Verify:**

```bash
ls content/                   # 142 entries as files (FR-011)
head content/jobs/*.md        # prose → Markdown + YAML front-matter; records → .yml/.json
grep -R "\[\[" content/       # entry references became [[links]] (FR-012)
ls assets/                    # media fetched in-repo (or referenced in a blob store) (FR-012, research R2)
grep -i contentful package.json  # CMS dropped from deps after import (FR-014)
```

- Field **names and types are preserved** (FR-013); the run prints a **reconciliation report** with `unmatchedCmsFields` / `unmetSchemaFields` (research R4).
- A reference to a **non-imported / retained** target becomes an `ExternalRef` pointing at the retained tool, never a dangling `[[link]]` (research R3).
- To exercise **retain-as-tool** instead, re-run with `0 migrate --retain contentful` and confirm the CMS becomes a `.ever/tools/` declaration with no `content/` import (FR-015; AS-12).

---

## 4. Verify it is code-free

Run this in the output repository immediately after migration.

```bash
git show --stat HEAD
```

Inspect the files changed by the migration commit. Confirm that the migration wrote facts and
declarative configuration without introducing application code (NFR-001). The CLI reports
`appCodeLines: 0` in its migration summary. The checks in `apps/cli/test/commands/migrate.test.ts`
and `apps/e2e/test/e-f36-migrate-source-app.e2e.test.ts` exercise this requirement.

---

## 5. Parity benchmark (route by route)

```bash
0 eval --migration
```

Expected (§71.2 lines 4904–4906):

```
· route-by-route vs the original Next.js output (the §24.2 corpus harness)
✓ content parity 0.97 · warm latency 0.4× origin   ← Ever Zero wins where it should: warm
```

**Verify:**

- Each route reports a **content-parity** score (content diff + coverage) and a **latency** comparison: cold first-request vs the original's SSR, and warm once cached + promoted (FR-017).
- The expectation is **parity on content, win on warm latency** (NFR-007) — Ever Zero matches the facts and beats the origin once the cache/promotion loop (§8.1) is warm.
- The eval is a **standing harness** over a corpus of real Next/Astro projects, not a one-shot (FR-018) — run it repeatedly as you iterate.

---

## 6. Iterate to parity (not one-shot)

For any route below the bar:

```bash
0 migrate "the careers section" --section /jobs    # extract a bit more, regenerate
0 eval --migration                                 # re-check parity
```

Repeat — extract more → regenerate → re-check — until parity holds (FR-008; §24.1 lines 2012–2013). A route only **cuts over** (Ever Zero in front, original as fallback) once its parity clears the owner-set bar; until then the original stays authoritative at the same URL (NFR-006; research R5).

---

## 7. Confirm bi-modal grounding (content is data, not a service)

```bash
curl http://localhost:3000/jobs                 # human HTML
curl -H 'Accept: text/markdown' http://localhost:3000/jobs   # agent Markdown
curl -H 'Accept: application/json' http://localhost:3000/jobs # agent JSON
```

**Verify:** the same imported content feeds the human HTML and the agent Markdown/JSON/MCP from the single data repo, with **no separate content API** to expose or keep in sync (FR-016, NFR-004; §24.3 lines 2069–2071).

---

## Acceptance summary

| Check | Requirement | Command |
|-------|-------------|---------|
| Framework + CMS detected | FR-002, FR-009 | `0` (detected-app branch) |
| Markup-free schemas in `.ever/kit/` | FR-003, NFR-001 | `ls .ever/kit/` |
| Skills are guidance, not query code | FR-005, NFR-001 | `cat .ever/skills/*.md` |
| Third-party + mutation → tools | FR-006, R1 | `ls .ever/tools/` |
| Env by reference, never literal | FR-007, NFR-002 | `grep DATABASE_URL ever.yml` |
| CMS imported as files + media + `[[links]]` | FR-011, FR-012 | `ls content/ assets/` |
| Fields preserved + reconciliation report | FR-013, R4 | migrate output |
| CMS retired from deps | FR-014 | `grep contentful package.json` |
| 0 lines of application code | NFR-001 | Inspect the files in the migration commit |
| Route-by-route parity + latency | FR-017, FR-018 | `0 eval --migration` |
| Iterative until parity; URL preserved | FR-008, NFR-006 | repeat 6 |
| Bi-modal, no separate content API | FR-016, NFR-004 | step 7 |
