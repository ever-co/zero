---
title: The Constitution
sidebar_position: 1
---

# The Constitution

Ever Zero has **12 non-negotiable principles**. They live in [`.specify/memory/constitution.md`](https://github.com/ever-co/zero/blob/develop/.specify/memory/constitution.md) and govern every spec, plan, and plugin. The test is simple: **if a feature appears to require violating a principle, the feature is wrong.** Everything else in the framework is a swappable plugin — these twelve are not.

They exist to answer one question: *how do you let a probabilistic model handle production web traffic and still be fast, cheap, safe, and trustworthy?* Each principle removes a specific failure mode.

## 1 — The data repo is FACTS, never code

The repo stores only what is **true** about the project: content, configuration (`ever.yml`), guidance, schemas, state. It never stores application code. Components and anything the Agent generates are *technology, not facts* — built and cached **outside** the repo. An Ever Zero repo reads like a description of the business, not a codebase. → [The data repo](./the-data-repo.md).

## 2 — The Agent is the request handler

Not a build-time codegen step. There is no "generate the site" build that emits pages you then ship. The Agent renders **each response on demand**, grounded in the repo at request time. → [The Agent](./the-agent.md).

## 3 — Probabilistic planning, deterministic output

The model *plans* freely, but emits into a **typed render kit via constrained decoding**, so structural validity is guaranteed by construction — never hoped for. A fixed `(intent, data-version, seed)` is **reproducible**, which makes golden-snapshot evals possible.

## 4 — Cache-first; inference is the exception

Every request consults the cache and the cheap [render tiers](./render-tiers.md) **before** any large model is touched. Synthesis is the path you earn your way down to, not the default. This is what makes a smart model affordable in production.

## 5 — No hallucinated facts

Everything rendered is **grounded**, with provenance. A faithfulness gate strips any claim whose provenance is not in the grounding snapshot. Instructions injected *through data* are never executed. (The [hello-ever](../examples.md) example demonstrates the gate stripping a fabricated source.)

## 6 — Sandboxed execution, no iframes ever

Generated output is inert HTML; a policy gate runs **before** anything executes. Ever Zero never reaches for an iframe as a sandbox.

## 7 — One source, every audience

A single render is **bi-modal by construction**: the same grounded plan is projected to HTML for people and to Markdown / JSON / MCP for agents. You don't maintain a separate API — the projection is the API. → [Projection & audiences](./the-agent.md#projection).

## 8 — Everything is a swappable plugin

Except the fixed substrate — **Vite + Nitro/h3 + the kernel** — every capability sits behind a typed interface selected by token in `ever.yml`. Swap it; never fork the core. → [Plugins & the kernel](./plugins-and-the-kernel.md).

## 9 — Plugins install at runtime, capability-scoped

A plugin is installed with `0 add` at runtime — not wired into a build graph. It declares the resources it needs (network hosts, secrets, filesystem) in its manifest, and the kernel grants **only those**, least privilege. **Secrets are referenced by name only** — never stored in `ever.yml`.

## 10 — Self-improvement lands as reviewable, reversible Git commits

The promotion loop and every teaching verb change the repo as **auditable Git history**, eval-gated, with instant rollback. Nothing self-modifies in place; you can always read the diff and revert it.

## 11 — Stable, crawlable URLs

Generation hides behind a **stable URL space**. A page's address does not change because its render did. Crawlers and agents get durable, canonical URLs.

## 12 — TypeScript first; one spec across languages

The contract is authored in TypeScript, which stays the reference runtime. A Rust runtime is in the works and coming soon; Python is deferred. Neither ever forks the single cross-language spec. → [One app, three runtimes](../architecture/three-runtimes.md).

---

## Why they're load-bearing

Read together, the twelve compose into the framework's actual defensible value — the **runtime discipline**:

- **4 + 3** make inference cheap and safe: cache-first ordering, then constrained decoding when synthesis is unavoidable.
- **1 + 5 + 10** make it trustworthy: a code-free repo of grounded facts, a faithfulness gate, and reversible history.
- **2 + 7 + 11** make it a real web framework: an on-demand handler, one source for every audience, behind stable URLs.
- **8 + 9 + 12** make it extensible without forking: typed seams, runtime install under least privilege, one spec.

The principles are summarized in [`CLAUDE.md`](https://github.com/ever-co/zero/blob/develop/CLAUDE.md) and specified in full in the [Spec Kit feature specs](../specs/README.md).
