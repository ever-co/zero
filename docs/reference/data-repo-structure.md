---
title: The Data Repo Structure
sidebar_position: 2
description: "Complete reference for the layout, zero-config inference rules, marker files, use: modes, and framework-owned .ever/ folder that constitute an Ever Zero data repo."
---

# The Data Repo Structure

The data repo is where Ever Zero's core bet lives: you commit a Git repository of content and a little intent, and the framework grounds on it, generates the initial components, writes them back, indexes it for retrieval, and serves humans and agents from it. **Convention over code.** (See also [The Data Repo concept page](../concepts/the-data-repo.md) and the [ever.yml reference](../reference/ever-yml.md).)

:::note
The repo *is* the site. There is no `src/` of application code and no wrapper `data/` folder — content folders sit at the repo root. Marker files are optional overrides, never required boilerplate.
:::

---

## Annotated repo tree (§13.1)

The canonical example. ACME's careers site — the smallest end-to-end Zero app:

```
acme-careers/              # the repo IS the site — content + intent, no app code
  ever.yml                 # root config (also .ever.yml | ever.json | .ever.json | ever)
  jobs/                    # a content folder...
    ever.yml               #   ...optional marker: use=collection, route=/jobs
    senior-rust.md         #   one entity per file (front-matter + body)
    designer.md
  docs/                    # prose/PDFs -> inferred as a RAG corpus (no marker needed)
  media/                   # images    -> inferred as assets
  .ever/                   # framework-managed (committed) — NOT your data
    instructions.md        #   agent's standing instructions (self-improvement writes here)
    state.json             #   learned preferences, A/B outcomes
    kit/JobsBoard.ts       #   the component kit Ever Zero generated (see §9.2)
    evals/                 #   golden snapshots + rubrics
```

*Figure 6 — A Zero repo. Domain folders at the root; a `.ever/` folder for everything the framework owns and writes back.*

A fuller listing that surfaces all subdirectories (§45):

```
acme/                     the data repo (Git - any host)
  ever.yml                site meta · provider + extension selections · render policy
  content/                the site's data — Markdown / YAML / JSON, by convention
    home.md  about.md  jobs/*.md  team/*.yml
  assets/                 media (or referenced from an object store)
  .ever/
    instructions.md       durable guidance the model always reads
    kit/                  component schemas — the shapes it may render (§9.2)
    skills/               how-to files: query-postgres.md, understand-schema.md
    tools/                capability declarations — "call this service"
    evals/                golden (intent, data, seed) -> expected output (§9.1)
    traffic/              rolled-up demand signal for prebake (§8.1)
    demand/               unmet-demand ledger (404s, search misses, absent resources) (§8.1)
    journal/              ordered teaching prompts — replayable over a new model (§38.1)
    memory/               the Agent's durable recall (memory-tool interface, §16b)
    state.json            promotion state · data/model/kit versions · cache hints
```

*Listing 16 — the data repo. Code: 0 files. Everything is data, guidance, or config.*

:::note
`demand/` (§8.1) and `memory/` (§16b) were introduced after the §45 canonical listing in [§45 · The data repo, in full](../design/12-configuration-and-extending.md). The listing above is authoritative; the §45 reference omits those two subdirectories but is otherwise equivalent.
:::

:::info
**The data repo holds facts, never generated artifacts.** Component *schemas* (`.ever/kit/`) and other guidance are committed facts — typed definitions that describe what can be rendered. What is never committed is rendered *output*: the HTML/JS instances the Agent produces per request are cached outside the repo, not written back to it. A Zero repo you open should read like a description of the business, not a codebase — and that is exactly what keeps it portable, reviewable, and durable across model and kit changes. (Constitution P1.)
:::

---

## Zero-config inference rules

Zero infers a folder's role from its contents. Most folders need no marker at all.

| Folder contents | Inferred `use:` | Notes |
|---|---|---|
| Front-matter `.md` files | `collection` | Routed; each file becomes `/route/:slug` |
| Prose documents, PDFs | `rag` | Indexed for retrieval, not routed — **unless** an item schema is present or inferable (e.g. a folder of job PDFs becomes a routed collection via schema-first extraction, §24.3) |
| Images / binary media | `assets` | Served statically; no route generated |

Inference runs at warm time. Markers override it at any granularity.

---

## Marker files and precedence

Any of the following names inside a folder (or at the repo root) is recognized as a marker:

```
ever.yml      .ever.yml      ever.json      .ever.json      ever      .ever
```

All six forms are equivalent: with or without the leading dot, with or without an extension. The extensionless forms (`ever`, `.ever`) are parsed as YAML — and since YAML is a JSON superset, one parser handles every variant.

:::warning
**Two naming rules worth pinning down.**

**Collision:** a file and a directory cannot share a name. Where the `.ever/` *folder* lives (the repo root), the root config must use a non-colliding name — `ever.yml` is canonical; bare `.ever` as a *file* is only used inside subfolders.

**Duplicates:** if two accepted config names appear in one folder, Zero fails fast rather than guessing which takes precedence.
:::

### Marker key reference

A per-folder marker supports four keys:

| Key | Type | Purpose |
|---|---|---|
| `use:` | `collection \| rag \| assets \| singleton \| ignore` | Declares the folder's role; overrides inference |
| `route:` | string path or `none` | The base URL; items resolve to `route/:slug`. Set `none` to keep the folder unrouted |
| `schema:` | schema name | The item type used for constrained extraction and the component kit |
| `describe:` | natural-language string | Guidance the model reads when generating for this folder |

Example — the jobs folder from ACME:

```yaml
# jobs/ever.yml — optional; overrides what Ever Zero would otherwise infer
use: collection            # collection | rag | assets | singleton | ignore
route: /jobs               # each item -> /jobs/:slug   (or 'none' to keep unrouted)
item: { schema: JobPosting, slug: filename }
describe: Open roles at the company; lead with team and location.
```

*Listing 5b — A per-folder marker. Zero-config folders need none; this pins the role, route, item schema, and a natural-language `describe:` the model reads.*

### `use:` modes

| Mode | Behavior |
|---|---|
| `collection` | Items context-loaded for routing and rendering. Each file maps to a routed page (`/route/:slug`). Used for hot, structural content like job listings, team members, or product pages. |
| `rag` | Folder indexed at warm time; content retrieved per-request via RAG within a token budget. Used for large corpora (handbooks, docs) where direct context-loading is impractical. |
| `assets` | Files served as static assets. No routes generated. |
| `singleton` | The folder represents a single entity (e.g. the site's home page config). Loaded directly into context. |
| `ignore` | Zero excludes the folder entirely from grounding and routing. |

:::tip
Do not treat everything as RAG. A small, hot, structural slice (site config, navigation, a collection's items) is **loaded directly into context**; a large corpus is **served via retrieval** only when its size demands it. That split is simply a folder's declared `use:`.
:::

---

## The root `ever.yml`

The root marker (canonical name: `ever.yml`) holds global settings — it is the former `everfile`, renamed. It selects providers, render policy, deploy target, extensions, and secrets references.

```yaml
# ever.yml — declarative facts about the project (YAML, never code, §45)
site:   { name: acme, locales: [en] }
output: site                       # 'app' | 'mobile' — the renderer (§61)
git:    github                     # gitlab | gitea | generic            (§35)
model:  { provider: aisdk, route: [anthropic, openai] }   # gateway fallback (§34)
deploy: vercel                     # cloudflare | node | docker          (§37)
extensions: [mcp, rest, auth]      # 0 add ... appends here              (§40)
secrets: { github: env:GITHUB_TOKEN, db: env:DATABASE_URL }  # by reference (§33)
render: { tiers: auto, budget: { tier3PerMin: 30 } }         # §8, §25
```

*Listing 17 — `ever.yml` selects the Git host, the Agent + model + fallback, the deploy target, and the enabled extensions. Swapping any line swaps a vendor; no code moves.*

Secrets are always referenced by name (`env:VAR_NAME`), never stored inline. The `0 add` command appends to `extensions:` automatically.

---

## The `.ever/` directory (framework-owned)

`.ever/` is committed, reviewable, and versioned alongside your content — but it is the framework's folder, not yours. Its contents are written by the runtime, the self-improvement loop, and teaching commands (`0 fact`, `0 correct`, `0 prefer`, …). You may edit them manually; the framework treats your edits as ground truth.

| Path | Written by | Purpose |
|---|---|---|
| `instructions.md` | Self-improvement loop; `0 teach` / `0 prefer` | Standing brief the Agent always reads: tone, audience, dos and don'ts. Teaching the site in the console appends here, so guidance compounds. |
| `state.json` | Runtime | Learned preferences, A/B outcomes, promotion state, data/model/kit versions, cache hints. |
| `skills/` | `0 add`; self-improvement | `SKILL.md` how-to files the Agent consults (e.g. `query-postgres.md`, `understand-schema.md`). Contributed as plugins (§48). |
| `memory/` | Agent memory-tool | Durable recall the Agent persists across requests (memory-tool interface, §16b). |
| `kit/` | Build-time generation; self-improvement (§9.2) | Component schemas the model may render into — the constrained vocabulary. Swap the kit, swap the design system. |
| `tools/` | `0 add`; operator | Capability declarations ("call this service") — AI-SDK `tool()` or MCP servers joined to the render tool loop (§16b). |
| `journal/` | Teaching commands (§38.1) | Ordered log of every teaching prompt. `0 replay` re-derives learned behaviour over a new model or kit — the education is portable, not trapped in one model. |
| `evals/` | Self-improvement; `0 eval` (§9.1) | Golden `(intent, data, seed) → expected output` snapshots and rubrics. Gate releases; feed the improvement loop. |
| `traffic/` | Runtime (§8.1) | Rolled-up demand signal: per-route request counts, recency, tier hit/miss, generation cost. Drives the prebake head on every deploy. |
| `demand/` | Runtime (§8.1) | Unmet-demand ledger: 404s / route-misses, no-result searches, agent requests for absent resources, low-faithfulness renders. The signal that grows the route set. |

### `instructions.md`

The standing brief the Agent reads on every request. Self-improvement proposes diffs here (eval-gated, committed as reviewable history):

```markdown
# .ever/instructions.md — edit proposed by the loop, eval-gated, committed to the repo
  When rendering JobsBoard:
+ - lead with team + location; candidates scan these first (A/B: +6% apply-clicks)
+ - emit JobPosting structured data for SEO
- - (removed) generic 'Join us' hero above the list
```

### `state.json`

Machine-written. Records promotion state, A/B outcomes, the current `dataVersion`/`modelVersion`/`kitVersion` tuple, and cache hints. Do not edit by hand unless you know what you are doing; prefer `0 prefer` / `0 always` / `0 never` for policy changes.

### `skills/` and `tools/`

Skills teach the model how to do things (query a database, read a schema); tools let it call external services under controlled auth. Both travel with the repo so the Agent's capabilities are portable:

- **Skills** — `SKILL.md` files; contributed as plugins (§48 Skills row in the extension catalog).
- **Tools** — AI-SDK `tool()` definitions or MCP server declarations; contributed as plugins (§48 Tools row).

### `kit/`

Component schemas the model emits into (constrained decoding, §9). Each entry is a typed, validated definition — not the model's per-request *instance*, but the frozen *shape* the model fills:

```typescript
// .ever/kit/JobsBoard.ts — Ever Zero-generated (§9.2); the model emits INTO it, not raw markup
export const JobsBoard = component({
  name: 'JobsBoard',
  props: z.object({
    heading: z.string().max(80),
    jobs: z.array(z.object({
      title: z.string(), location: z.string(),
      team: z.string().optional(), href: route(),   // must resolve in the manifest
    })).max(50),
    cta: z.object({ label: z.string(), href: route() }).optional(),
  }),
  a11y: 'list',           // enforced: renders as an accessible list
})
```

### `journal/`

Every teaching command is appended here in order. `0 replay` re-runs the entire sequence over a new model or kit, so behavioural refinements are not lost when you upgrade.

### `evals/`

Golden snapshots for a fixed `(intent, data-version, seed)` triple. Diffs are reviewed like code. Used as the release gate for self-improvement proposals (§9.1).

### `traffic/` and `demand/`

`traffic/` holds the rolled-up demand summary (per-route counts, recency, tier hits). At build/warm time the prebaker reads it and bakes only the head of the demand curve — typically ~50–200 routes that carry ~90% of traffic (§8.1).

`demand/` holds the unmet-demand ledger: requests the site could not serve. An offline synthesis pass clusters these, checks backing data coverage, and proposes new routes where real grounding exists — never thin generated pages (§8.1).

Because both live in the repo, traffic-aware prebake is portable across deploy targets and traffic is Git history — demand shifts are diffable, and a bad prebake set is a revert.

---

## `dataVersion` = cache truth

A content hash of the grounding data is computed at warm time and becomes the `dataVersion` component of every cache key (§10):

```
cacheKey = hash(
  route,                # /jobs
  resolvedIntent,       # normalized intent + filters
  audience,             # human-html | agent-md | agent-json | mcp | crawler
  visitorClass,         # anon | segment; NEVER raw PII in shared cache
  dataVersion,          # content hash of the grounding data  ← this
  modelVersion,         # invalidates on model/prompt change
  kitVersion,           # invalidates on component-kit change
)
```

A `git push` recomputes `dataVersion` and invalidates affected cache keys — no redeploy needed for content changes. The runtime subscribes to the data repo's `push` webhook and re-renders the routes the diff touched (§15.4).

:::tip
**Content changes are ISR-style invalidations, not rebuilds.** A structural change (new routes, modified `ever.yml`, updated `kit/`, or a hot-set shift in `traffic/`) triggers a new build. A content-only change to existing routes triggers an on-demand revalidation — only the affected routes are re-rendered on next request.
:::

---

## Agent state portability

Because `instructions.md`, `state.json`, `skills/`, and `memory/` are all versioned with the repo, any runtime can clone the repo and continue where another left off. Self-improvement is portable — it is not locked to a particular deploy target or inference endpoint.

---

## A single job entity (example)

```markdown
# jobs/senior-rust.md
---
title: Senior Rust Engineer
location: Remote (EU)
team: Platform
open: true
apply: https://acme.com/apply/senior-rust
---
We are building the Ever Zero host in Rust. You will own the streaming and caching layers...
```

Adding or removing a `.md` file changes the content hash, invalidates the relevant cache keys, and re-renders the affected routes on next request — no code changes, no redeploy.

---

## Three projections, one repo

The same data repo, one plan, three wire formats (§C.4):

```html
<!-- human: HTML projection (excerpt) -->
<section aria-label="Open roles">
  <h2>Open roles at ACME</h2>
  <ul>
    <li><a href="/jobs/senior-rust">Senior Rust Engineer — Remote (EU)</a></li>
    <li><a href="/jobs/designer">Product Designer — Remote (EU)</a></li>
  </ul>
</section>
```

```json
// agent: JSON projection (GET /jobs, Accept: application/json)
{ "type": "JobsBoard", "heading": "Open roles at ACME",
  "jobs": [
    {"title":"Senior Rust Engineer","location":"Remote (EU)","href":"/jobs/senior-rust"},
    {"title":"Product Designer","location":"Remote (EU)","href":"/jobs/designer"} ] }
```

```markdown
# reading agent: Markdown projection (GET /jobs, Accept: text/markdown)
## Open roles at ACME

- [Senior Rust Engineer](/jobs/senior-rust) - Remote (EU)
- [Product Designer](/jobs/designer) - Remote (EU)
```

A fourth projection — an MCP-Apps `ui://` resource (`text/html;profile=mcp-app`, SEP-1865) — is also generated from the same plan for agent hosts (§36). One repo, four audiences, no second codebase.

---

## Quick-reference checklist

| You want to… | What to do |
|---|---|
| Add a collection of entities | Create a folder of `.md` files with front-matter; optionally add `ever.yml` with `use: collection` and `route:` |
| Add a large prose corpus for RAG | Create a folder of `.md` / PDF files; optionally add `ever.yml` with `use: rag` |
| Suppress a folder from grounding | Add `ever.yml` with `use: ignore` |
| Override the inferred route base | Add `ever.yml` with `route: /your-path` |
| Give the Agent rendering guidance | Append to `.ever/instructions.md`; or use `0 prefer` / `0 always` / `0 never` |
| Add a capability (database, service) | Run `0 add <plugin-name>`; it appends to `extensions:` and may add to `.ever/skills/` or `.ever/tools/` |
| Invalidate the cache after a content push | Just `git push` — `dataVersion` recomputes automatically |
| Add a new site-wide config setting | Edit `ever.yml` in the repo root |

---

## Learn more

- [§13 · Data grounding and the data repo](../design/03-architecture.md) — the architectural rationale, the fast path, and why the data repo is the correctness contract
- [§45 · The data repo, in full](../design/12-configuration-and-extending.md) — the complete listing with all subdirectories and the config + provider selection reference
- [Appendix C · A complete Ever Zero app, annotated](../design/appendix-c-complete-app.md) — end-to-end walkthrough: the ACME careers site, component kit, cold request trace, three projections, and a self-improvement diff
