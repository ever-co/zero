---
title: "Importing Content: CMS, Markdown & PDFs"
sidebar_position: 7
description: How to bring existing content — from a headless CMS, Markdown files, or PDF documents — into the Ever Zero data repo as versioned, first-class grounding data.
---

# Importing Content: CMS, Markdown & PDFs

Most real-world sites already have content somewhere: a headless CMS, a `docs/` tree of Markdown, a folder of PDFs. Ever Zero's importer moves that material into the [data repo](../reference/data-repo-structure.md) as plain, versioned files — the same files the Agent uses for grounding on every request.

This page covers §24.3 of the design doc: what the importer does, how each content source is handled, and why collapsing a CMS into the data repo is an improvement rather than a downgrade.

## Why import at all?

A headless CMS exists to solve two problems Ever Zero already solves better:

- **An editing surface for non-engineers.** Ever Zero replaces this with the `0` CLI and its teaching commands (`0 fact`, `0 correct`, `0 learn` — see §24.4).
- **Content decoupled from deploys.** In Ever Zero content is data rendered on demand; there was never a deploy to decouple from.

What falls away with the CMS is substantial: a second bespoke schema to keep in sync, per-seat and per-API-call pricing, webhook-and-rebuild plumbing, preview environments, and an availability dependency on someone else's dashboard.

There is also a grounding dividend. Once content lives in the data repo it is first-class grounding data (§12) for every mode — the same facts feed the human-facing HTML and the agent-facing Markdown/JSON/MCP responses (§9), with no separate content API to expose or keep consistent.

:::info Content is data, not a service
A headless CMS is, in the end, a database with an editor bolted on and an API in front. The Ever Zero data repo *is* that database — version-controlled, diffable, reviewable — and the model plus the CLI are the editor. Importing the CMS does not lose a capability; it removes a moving part.
:::

## Importing from a headless CMS

Ever Zero detects CMS usage during migration (§24.1): the CMS client appears in the dependency tree, its API token sits in the environment, and its space/project ID is in config. Rather than wiring the model up to keep calling that CMS indefinitely, Ever Zero offers to import the content itself into the data repo.

The importer follows a three-step flow:

### 1 · Detect

Identify the CMS from SDK imports, env vars, and config. Supported headless CMSes include Contentful, Sanity, Strapi, Hygraph, and WordPress. The importer reads the CMS's content model so the import preserves field names and types.

### 2 · Import

The CMS content model is reconciled against the component schemas already extracted from the old app (§24.1) so the Agent knows which fields each surface needs. The importer then walks the CMS over its API and writes each entry out as a plain file under the conventional folders (§13):

- **Prose entries** → Markdown with YAML front-matter
- **Structured records** → YAML or JSON
- **Media assets** → fetched into the repo, or referenced to a blob store
- **Entry relations** → `[[links]]` between files

What was a remote, paginated, rate-limited API becomes a tree of versioned files sitting next to the rest of your data.

### 3 · Retire (or retain)

In the common case the CMS is now redundant and is dropped. If some content must keep flowing from it — a feed you do not own — the connection is kept as a **tool** instead, exactly like any other external service in §24.1. The model calls the tool when it needs that data; nothing else in the system changes.

## Importing Markdown

Front-matter Markdown already handled: it is a routed collection (§13.1) with zero configuration. Drop a `docs/` tree into the data repo root and Ever Zero indexes it immediately. Each `.md` file becomes a grounding document; YAML front-matter fields become queryable metadata. No importer step is required — Markdown is the native format.

```
data-repo/
  docs/
    getting-started.md      # front-matter + prose → grounding document
    api/
      reference.md
  jobs/
    senior-engineer.md      # structured record with YAML front-matter
```

If your existing app already has a `docs/` or `content/` tree, autodiscovery (§24.7) picks it up the first time you run `0` in the repo — you begin grounded in your existing material from the first render.

## Importing PDFs and prose documents

For PDFs and unstructured prose, Ever Zero runs **schema-first extraction**:

1. The target collection's item schema is the JSON extraction target (e.g. the `jobs/` collection schema).
2. The model extracts one record per document.
3. Fields are **confidence-gated**: high-confidence values are written automatically; low-confidence values are flagged in the diff for human review before committing.
4. Media is pulled in; cross-references become `[[links]]`.

The result is the same structure as a hand-authored or CMS-imported collection — versioned files under a conventional folder, invalidatable by tag (§8.1).

### Example: a folder of job PDFs becomes a `jobs/` collection

```
# Before: a pile of documents
hiring/
  senior-engineer-2026.pdf
  product-designer-2026.pdf
  …

# After: schema-first extraction into the data repo
jobs/
  senior-engineer.md       # extracted + confidence-gated fields
  product-designer.md
  …
```

A later push to the `jobs/` folder invalidates the relevant cache entries by tag (§8.1) — no rebuild, no redeploy.

:::note Confidence gating and the review diff
Low-confidence fields do not block the import; they are written with a `# REVIEW:` marker in the diff. A human approves or corrects them before the commit lands. High-confidence fields are written directly. This means the first pass of a large PDF corpus can be fully automated while still ensuring factual accuracy.
:::

## The grounding dividend

Once any content — CMS entries, Markdown, extracted PDFs — lives in the data repo, it is immediately available as grounding context for **every** response mode:

| Mode | Content source |
|------|---------------|
| Human HTML (browser) | same data repo files |
| Agent Markdown | same data repo files |
| Agent JSON | same data repo files |
| Agent MCP | same data repo files |

There is no separate content API to build, version, or keep consistent with the rendered output. The same `/jobs` route that serves a candidate's HTML page (§21) serves an agent's JSON or MCP response from the same grounded plan — one source, every audience (Constitution P7).

## Adoption table

The import paths compose with the broader migration on-ramps:

| Adoption path | Needs | Best for |
|--------------|-------|---------|
| New repo (onboarding) | nothing — start fresh | greenfield sites; the default `create-ever-zero` flow |
| In-place init (§24.7) | your existing app repo | Next.js / Astro / any app you keep — Ever Zero moves in beside it |
| Autodiscovery (§24.7) | a repo with content | docs / Markdown / JSON you already have |
| Source-based (§24.1) | the codebase | apps you own and want to fully convert |
| Shadow / proxy (§24.6) | only traffic | closed, legacy, or polyglot sites (PHP / .NET / SaaS) |
| Combined | code + traffic | structure from source; priorities + behaviour from traffic |

*You can start from nothing, from your existing repo (in place), from content you already have, from source, or from live traffic — and the paths co-exist.*

## After import: editing content

Once content is in the data repo, changes go through teaching commands — not a CMS dashboard, not a React component:

```bash
# change a single fact
0 fact "the SF office headcount is now 240"

# bring in a folder of new material (e.g. new job PDFs)
0 learn ./new-jobs/

# fix a name change everywhere it appears
0 correct "the 'Starter' plan is now called 'Basic' — update every reference"

# verify the data repo is consistent with its schemas
0 validate
```

The unit of change is a prompt about what to change, plus optional new source material. The CLI hands that to the model, which proposes a concrete diff to the data and writes it as a Git commit (or opens a PR for review). Every content edit is therefore reviewable, reversible, and attributable by default — the audit trail a CMS charges extra for. See [§24.4 of the design doc](../design/05-product-and-platform.md) for the full content-operations model.

## Learn more

- [Part V · Product & Platform](../design/05-product-and-platform.md) — §24.3 (CMS/Markdown/PDF importing), §24.1 (source-based migration), §24.4 (content operations), §24.7 (in-place init and autodiscovery)
- [Data repo structure](../reference/data-repo-structure.md) — conventional folder layout, collection markers, and the `.ever/` state directory
