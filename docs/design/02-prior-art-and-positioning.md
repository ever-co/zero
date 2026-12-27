---
title: Part II · Building Blocks & Objections
sidebar_position: 11
description: "The open standards and libraries Ever Zero builds on, what the framework adds around them, and the technical objections it has to answer."
format: md
---

# Part II · Building Blocks & Objections

## 4. The building blocks

Ever Zero integrates existing open libraries and standards rather than reinventing them. Each solves one part of the problem; the framework is the runtime around them.

- **json-render** — a catalog of permitted components and actions defined by schemas, filled by a constrained JSON spec that renders progressively as it streams. It is the default `RenderEngine` behind the Tier-2 template-fill path (§58).
- **AI SDK** — model access, structured output and the tool loop behind the default `AgentProvider` (§34).
- **MCP Apps** — a standard for servers to return interactive, sandboxed UI to agent hosts. Ever Zero follows its trust boundary (never trust returned UI) and — for the agent projection only — its iframe delivery: the no-iframe rule (§9.4) governs human output, while agent hosts receive the standard sandboxed `ui://` app (§36). For humans, Ever Zero serves inert HTML + Worker-sandboxed islands.
- **llms.txt** — a Markdown index of the site for agents, emitted as an output mode.
- **Client-side execution** is supported as a governed, policy-gated tier (§9.4, §12.1). The server stays the default. Transpiling in the browser and resolving npm packages at run time are not supported: generated code is compiled on the server with Oxc (§9.3).


## 5. What the framework adds

Ever Zero is the framework and runtime that turns a model + data + components + policies into a fast, cacheable, bi-modal site or app. It combines five things:

- **A render contract** — the model emits a typed component DSL / constrained HTML as the framework's native output.
- **Performance tiers** — static / cached / template-fill / synthesis, with promotion.
- **A grounding system** (data repo / DB / RAG) so output is correct, not hallucinated.
- **Bi-modal projection** — humans and agents from one core.
- **A self-improvement loop** — the agent reviews and improves its own generation, with its state in the data repo.


## 6. Objections, and the design's answers

These are the technical objections most likely to matter. Where an answer is only partial, that is said plainly.


#### "You don't need a framework — let the AI just write the code."

This conflates *design-time codegen* with *runtime synthesis*. Code written once and deployed is a static page-tree: it does not adapt per request, per visitor or per agent, and does not improve without another codegen cycle.

Ever Zero's value is not helping humans organize code. It is the *runtime*: caching, tiering, constrained decoding, sandboxing, grounding, eval gates, observability, and self-improvement. A smart model still needs those *around* it to be fast, safe, and cheap in production.


#### "It will be too slow and too expensive."

A model call per request is ~100–2000 ms and costs real money; the web budgets tens of milliseconds and fractions of a cent. At batch size 1 — the per-request reality — GPU cost-per-token can be 50–100× worse than batched serving.

> **[RISK] Answer (partial)**
> 
> The only viable answer is architectural: the common case must not call a large model. Part III's tiers are designed so that >90% of requests are served from cache or deterministic template-fill, full synthesis is rare/streamed/promoted, and a small local model handles cheap classification. If those hit-rates don't materialize for a given app, Ever Zero is the wrong tool for that app — and the framework should *say so* via its cost/latency budget tooling (§25).


#### "Non-determinism makes it untestable and untrustworthy."

Constrained decoding (§9) collapses the output space to a validated grammar/schema; seeding + caching makes a given (intent, data-version) reproducible; eval gates and golden snapshots catch regressions; and a human-approved component kit bounds what can ever appear. Determinism is recovered at the *projection* layer even though *planning* is probabilistic.


#### "SEO, accessibility, and trust break in a generated web."

> **[WARN] Answer (partial)**
> 
> Cacheable, deterministic HTML projections with structured data keep pages indexable; the component kit can enforce accessibility by construction. Trust in *content* (no hallucinated facts, no injected instructions from data) is harder and is treated as a primary risk in §26 — grounding + validation + provenance, never raw model assertion.


#### "Security: generating and running code per request is dangerous."

Generated UI runs in a sandboxed Worker/WASM boundary with no ambient authority; the model emits into a DSL, not arbitrary privileged code; data is treated as untrusted input (prompt-injection defense). The framework owns the trust boundary so the generation never does (§9, §26, Appendix F).
