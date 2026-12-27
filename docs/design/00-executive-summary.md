---
title: Executive Summary
sidebar_position: 2
description: "Ever Zero is a web framework whose core is not a tree of authored pages but an AI agent that synthesizes each response on demand, grounded in real data."
format: md
---

# Executive summary

Ever Zero is a web framework whose core is not a tree of authored pages but an AI agent that synthesizes each response on demand — HTML/CSS/JS for a human browser, Markdown, JSON, or MCP for another agent — grounded in real data, and wrapped in a runtime that makes it fast, safe, and self-improving.

For three decades the web's unit has been the *page*: authored at build time, optionally personalized at request time by fetching data into a fixed template. Ever Zero starts from a different premise: if a model can generate a correct, on-brand interface from data and intent in milliseconds-to-seconds, then the response itself can be produced per request, and the *route set* can grow from demand rather than being authored up front. The framework's job shifts from *compiling source* to *governing generation* — routing intent, retrieving grounding data, constraining output, caching aggressively, streaming early, and improving itself over time.


### What Ever Zero does

- **The Agent is the request handler**, not a codegen step that emits an app you then deploy. Generation happens at request time, grounded in live data.
- **The web becomes bi-modal**: the same core serves humans (rendered UI) and agents (Markdown to read, JSON, or MCP to act) from one definition.
- **Performance is a first-class runtime concern** — render *tiers* (static, cached, template-fill, full synthesis), plus semantic caching and constrained decoding.
- **The site builds itself**: from minimal seed data Ever Zero derives an initial route set, then grows and restructures the site from real demand. Every change is grounded, eval-gated, versioned, and committed to the data repo.
- **Everything is modular**: a small core defines the interfaces, and the Git host, the model vendor, the agent framework, the API protocols, the data sources, and the deploy target are all swappable plugins (Parts VII–VIII).
- **The CLI is AI-first**: the `0` binary is both a conventional framework CLI and an agentic console — you *teach* the site by conversation and watch it render live (Part IX).
- **One spec, TypeScript first**: the TypeScript runtime is the reference; other runtimes follow the *same protocol* (Part IV).

The site also keeps its context. Data, demand, traffic, evals and the teaching journal all live, versioned, in the data repo, so routes accrete as demand reveals them and existing answers are re-researched as the data changes.


### The hard part

Models are slow and non-deterministic; the web demands fast and stable. A naive "call the model on every request" framework would be unusably slow, expensive, and unpredictable. Ever Zero is only viable if the *common case never touches a large model* — if hot paths are served from cache or cheap template-fill, and full synthesis is the rare, streamed, then-promoted exception. The entire architecture in Part III is built around that constraint, and Part VI covers the budgets, the risks, and when not to use it.
