---
title: Appendix C · A Complete Ever Zero App, Annotated
sidebar_position: 42
description: "The smallest end-to-end example: ACME's careers site. It shows every artifact you author and the full trace of one /jobs request — the concrete version of"
format: md
---

# Appendix C. A complete Ever Zero app, annotated

The smallest end-to-end example: ACME's careers site. It shows every artifact you author and the full trace of one `/jobs` request — the concrete version of everything in Parts III–V.


### C.1 The data repo

```
acme-careers/              # the repo IS the site — content + intent, no app code
  ever.yml                 # root config (also .ever.yml | ever.json | .ever.json | ever)
  jobs/                    # a content folder...
    ever.yml               #   ...optional marker (below)
    senior-rust.md         #   one entity per file (front-matter + body)
    designer.md
  docs/                    # prose/PDFs -> inferred as a RAG corpus (no marker needed)
  media/                   # images    -> inferred as assets
  .ever/                   # framework-managed (committed) — NOT your data
    instructions.md        #   agent's standing instructions (self-improvement writes here)
    state.json             #   learned preferences, A/B outcomes
    kit/JobsBoard.ts       #   the component kit Ever Zero generated (see 9.2)
    evals/                 #   golden snapshots + rubrics
```
*Listing 5 — The repo IS the site: content folders at the root, Zero's own state in `.ever/`. No `data/` wrapper, no `src/` of app code.*

```
# jobs/ever.yml — optional; overrides what Ever Zero would otherwise infer
use: collection            # collection | rag | assets | singleton | ignore
route: /jobs               # each item -> /jobs/:slug   (or 'none' to keep unrouted)
item: { schema: JobPosting, slug: filename }
describe: Open roles at the company; lead with team and location.
```
*Listing 5b — A per-folder marker. Zero-config folders need none; this pins the role, route, item schema, and a natural-language `describe:` the model reads.*

```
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
*Listing 6 — A single job. Adding/removing a file changes content; its hash drives cache invalidation — no redeploy.*


### C.2 A component-kit entry

```
// .ever/kit/JobsBoard.ts — Ever Zero-generated (9.2); the model emits INTO it, not raw markup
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
*Listing 7 — A typed, accessible component. Constrained decoding guarantees the model's output matches this schema or is repaired/rejected.*


### C.3 The request trace for GET /jobs (cold)

| # | Stage | What happens | ~Time |
| --- | --- | --- | --- |
| 1 | Ingress | TLS + parse; keep-alive connection | ~1 ms |
| 2 | Resolve | audience=human-html, intent=list-jobs | ~0.5 ms |
| 3 | Ground | load ever.yml + 2 jobs from jobs/; dataVersion=ab12 | ~3 ms |
| 4 | Cache | L1 miss; L2 miss (first ever) | ~2 ms |
| 5 | Generate | Tier-2 fill JobsBoard via local 8B + constrained decode | ~180 ms |
| 6 | Validate | schema OK; all links resolve in manifest | ~1 ms |
| 7 | Project | plan -> HTML; stream first bytes | TTFB ~190 ms |
| 8 | Persist | write L1+L2 keyed on (intent, ab12, ...); telemetry | async |

*Table 11 — The first (cold) /jobs request. Every later identical request returns at step 4 in ~20–40 ms with no model call.*


### C.4 Three projections from one plan

```
<!-- human: HTML projection (excerpt) -->
<section aria-label="Open roles">
  <h2>Open roles at ACME</h2>
  <ul>
    <li><a href="/jobs/senior-rust">Senior Rust Engineer — Remote (EU)</a></li>
    <li><a href="/jobs/designer">Product Designer — Remote (EU)</a></li>
  </ul>
</section>
```
*Listing 8a — Human projection (HTML).*

```
// agent: JSON projection of the SAME plan (GET /jobs, Accept: application/json)
{ "type": "JobsBoard", "heading": "Open roles at ACME",
  "jobs": [
    {"title":"Senior Rust Engineer","location":"Remote (EU)","href":"/jobs/senior-rust"},
    {"title":"Product Designer","location":"Remote (EU)","href":"/jobs/designer"} ] }
```
*Listing 8b — Programmatic-agent projection (JSON / MCP) from the same plan — no second codebase.*

```
# reading agent: Markdown projection of the SAME plan (GET /jobs, Accept: text/markdown)
## Open roles at ACME

- [Senior Rust Engineer](/jobs/senior-rust) - Remote (EU)
- [Product Designer](/jobs/designer) - Remote (EU)
```
*Listing 8c — Reading-agent projection (Markdown): what an LLM consumes most cheaply — the same plan once more, no third codebase.*

These three are the *content-negotiation* projections of one plan. A fourth, *interactive* projection exists for agent hosts: the same plan also lowers to an **MCP-Apps `ui://` resource** (`text/html;profile=mcp-app`, SEP-1865) that a host like Claude frames and sandboxes — Zero's own components handed to an agent as a sandboxed app, generated from the same plan (§36).


### C.5 What the self-improvement loop changed

```
# .ever/instructions.md — edit proposed by the loop, eval-gated, committed to the repo
  When rendering JobsBoard:
+ - lead with team + location; candidates scan these first (A/B: +6% apply-clicks)
+ - emit JobPosting structured data for SEO
- - (removed) generic 'Join us' hero above the list
```
*Listing 9 — A self-improvement edit: versioned, reversible, eval-justified. The data did not change; the generation did.*

> **[KEY] What this example proves**
> 
> One definition (data + an `ever.yml`) produced a fast human page, a Markdown read for LLMs, an agent API, and an SEO surface — then improved itself — with the model touched once, behind a cache. That is the whole thesis on a single page.

