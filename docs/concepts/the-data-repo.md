---
title: The Data Repo
sidebar_position: 2
---

# The Data Repo

The data repo is the unit you maintain. It is the load-bearing inversion of the whole framework (Constitution [Principle 1](./the-constitution.md)): **facts, never code.**

## What goes in it

| Goes in | Does **not** go in |
|---------|--------------------|
| Content (markdown / yaml / json records) | Components, templates, styles |
| `ever.yml` (declarative config) | An `ever.config.ts` or any code |
| `.ever/` guidance, journal, skills, evals | Generated artifacts (cached **outside** the repo) |
| Schemas and state | `node_modules`, build output |

Review the files in the data repo with `git ls-files`. The repo describes the business and the Agent renders the site. The data repo should contain no application code.

## Why code-free is the point

Keeping code out is not minimalism for its own sake — it buys four concrete properties:

1. **Portable across model and kit changes.** Nothing in the repo is coupled to a model version, a component library, or a render engine. Swap any of them in `ever.yml`; the facts are untouched.
2. **Reviewable by non-engineers.** A diff to the repo is a diff to *what the site says*, in plain content and YAML — not a code review.
3. **A single integration bus.** Every subsystem reads facts from and writes facts to the same repo, so there is one source of truth, in Git.
4. **Auditable and reversible.** Because teaching and self-improvement land as commits ([Principle 10](./the-constitution.md)), every change to the site's knowledge is a reviewable, revertible diff.

## Anatomy

```
my-site/
  ever.yml              # the one global config — selection by token (see Configuration)
  jobs/                 # a content collection: a folder of fact records
    senior-backend.md
    staff-designer.md
  .ever/                # framework-owned, committed, reviewable
    instructions.md     # durable guidance (0 prefer/always/never/tone)
    journal/            # the ordered teaching journal (0 replay re-applies it)
    skills/             # installed agent skills (0 add <skill>)
    memory/             # agent durable recall (§16b)
    evals/              # golden snapshots for eval-gated improvement
    traffic/            # rolled-up demand + promotions from the loop
```

The data repo *proper* (your content + `ever.yml`) stays code-free. The `.ever/` folder is framework-owned: its kit assets are build inputs versioned with the kit, and its journal/instructions are reviewable history.

## The `.ever/` subfolders in full

The `.ever/` directory is committed, reviewable, and clearly distinct from your content. Each subfolder has a precise role (§13.1, §45):

| Subfolder | What lives there | Who writes it |
|-----------|-----------------|---------------|
| `instructions.md` | Standing brief: tone, audience, do's and don'ts. Teaching commands append here; guidance compounds. | You (via `0 prefer` / `0 always` / `0 never` / `0 tone` / console) |
| `kit/` | Component schemas — the constrained vocabulary the model may render into (§9.2). Swap the kit, swap the design system. Optionally holds design tokens / CSS / JS for fine styling control. | Framework + reviewed model proposals |
| `skills/` | `SKILL.md` recipes — how-to knowledge the render Agent consults (query Postgres, understand a schema, etc.). Committed facts, not runtime code. | `0 add <skill>`, `0 learn` |
| `memory/` | The Agent's durable recall (memory-tool interface, §16b). Portable across runtimes. | Self-improvement loop |
| `tools/` | Capability declarations — "call this service". Migrated data sources that can't move into `content/` survive here as typed tool definitions. | You + `0 add` |
| `evals/` | Golden `(intent, data, seed) → expected output` snapshots (§9.1). Guard quality, gate self-improvement. | Framework + eval runs |
| `traffic/` | Rolled-up demand signal for prebake (§8.1). Contains a `demand/` sub-ledger (`.ever/traffic/demand/`) — the unmet-demand ledger of 404s, route-misses, and low-faithfulness renders that feeds the demand-harvesting pass. | Runtime (written back on schedule) |
| `journal/` | Every teaching command in order — a replayable history. `0 replay` re-derives learned behaviour over a new model or kit. | `0` CLI (append-only) |
| `state.json` | Promotion state, data/model/kit versions, cache hints, learned A/B outcomes. | Framework |

:::note
**Two naming rules.** Where `.ever/` is a *folder* at the repo root, the root config must use a non-colliding name — `ever.yml` is canonical; bare `.ever` as a *file* is only valid inside subfolders. If two accepted config names appear in one folder, Ever Zero fails fast rather than guessing.
:::

## Zero-config inference vs. marker overrides

Ever Zero infers a folder's role from its contents — you rarely need a marker file at all (§13.1):

- Front-matter `.md` files → a routed **collection** (e.g. `jobs/` becomes `/jobs/:id`)
- Prose, PDFs, or unstructured text → a **rag** corpus, indexed for retrieval
- A folder of images → **assets**

Marker files (`ever.yml` / `.ever.yml` / `.ever.json` / `ever` / `.ever`, all equivalent) inside a subfolder are **optional overrides**, not required boilerplate. They declare:

```yaml
# jobs/ever.yml — optional marker, overrides inference
use: collection          # collection | rag | assets | singleton | ignore
route: /jobs
schema: ./job-schema.yml
describe: "Open engineering and design roles at Acme."
```

:::tip
A folder of job PDFs can become a routed collection automatically via schema-first extraction (§24.3) — the inference is smarter than a simple file-type check. Reach for a marker only when inference gets it wrong.
:::

## `dataVersion` as cache truth

Every cache key in Ever Zero includes `dataVersion` — a content hash of the grounding data (§10, §13.1):

```
cacheKey = hash(
  route,
  resolvedIntent,
  audience,
  visitorClass,
  dataVersion,      # ← a push to the data repo refreshes the site; no redeploy
  modelVersion,
  kitVersion,
)
```

A `git push` recomputes `dataVersion` and invalidates only the affected cache keys (tag-based, like ISR's `revalidateTag`). The deployed target watches the data repo's `push` webhook and chooses the cheapest re-render path per change — content-only changes trigger on-demand revalidation (Tier 1); structural changes (new routes, kit changes, `ever.yml` edits) trigger a build-step re-bake (Tier 0). No full rebuild is needed for a content edit.

## Capabilities as actions

A folder or marker can declare **capabilities** — an owner's WhatsApp, a booking integration, a Postgres connection (§13.1, §45). The model surfaces these as typed **actions** (tools) the framework executes under controlled auth, not just static UI. The capability declaration lives in `.ever/tools/` as data; the implementation is resolved through the plugin registry at boot, never re-resolved on the hot path.

## Skills and memory as committed facts

`SKILL.md` recipes (`.ever/skills/`) and the memory directory (`.ever/memory/`) are committed under `.ever/`, so the Agent's know-how and recall **travel with the repo** — portable, like all state (§16b):

- `0 learn ./company-handbook.pdf` distils the document into a reusable skill committed under `.ever/skills/`
- The memory-tool interface writes durable recall entries that any runtime picking up the repo can continue from
- Skills and memory are contributions in the extension catalog — `0 add <skill>` installs a first-party or ecosystem skill, which appends an entry under `.ever/skills/` and updates `skills-lock.json`

## Warm vs. request-time

Not everything in the data repo is loaded on every request. Ever Zero splits the work across two phases (§13.1):

| Phase | What happens |
|-------|-------------|
| **Warm (build/deploy)** | Embeddings and retrieval indices are built from `rag` folders. The Tier-0 prebake set is generated from the demand head (`.ever/traffic/`). The component kit is compiled and versioned. |
| **Request-time** | The grounding provider retrieves relevant fact records within a token budget. Context-loaded collections (small, hot, structural) go directly into the model's context; large corpora are served via RAG. The `dataVersion` hash is computed and the cache is checked before any model call. |

This split is declared by a folder's `use:` — `collection` data is context-loaded for routing and rendering; `rag` data is indexed and retrieved on demand.

## How facts get in

You rarely edit raw files. The [`0` CLI](../cli.md) teaching commands change facts and guidance for you, and each lands as a Git diff:

```bash
0 fact "Acme Robotics was founded in 2019 in Portland."   # → content/, a commit
0 always "Cite a source URL for every factual claim."      # → .ever/instructions.md, a commit
0 correct "We ship to 200+ warehouses, not 150."           # → fixes the relevant content
0 learn ./company-handbook.pdf                              # → distilled content + a reusable skill
```

The model files each fact **where it belongs**. You review the diff like any other commit.

## Grounding reads from it

At request time the [Agent](./the-agent.md) is **grounded** in this repo: the grounding provider retrieves the relevant fact records, and the faithfulness gate keeps only claims whose provenance is actually in that snapshot ([Principle 5](./the-constitution.md)). The repo is therefore not just storage — it is the evidence base every render is held to.

:::note Full structure reference
For the complete, annotated data repo layout including all marker variants and `ever.yml` options, see the [Data Repo Structure reference](../reference/data-repo-structure.md).
:::

## Learn more

- [Architecture deep-dive (§13, §13.1)](../design/03-architecture.md) — data grounding, the request lifecycle, `dataVersion` as cache key, warm vs. request-time, capabilities-as-actions
- [Data Repo Structure reference](../reference/data-repo-structure.md) — complete annotated layout, all `.ever/` subfolders, marker file variants, `ever.yml` schema
