---
title: How to Read the Design Document
sidebar_position: 3
description: "A map of the design document: what each part covers, and which parts to read first."
format: md
---

# How to read this document

Twenty-four parts and nine appendices (lettered A–L; B, D and K are not used); read in any order. Parts I–VI explain the idea, its limits and its budgets; Parts VII–XXIV are the build — the modular architecture, the swappable layers, the CLI, the user journeys, the reference stack, configuration & extension authoring, the render layer, and the platform. Four paths are common:

- **Overview** — the Executive Summary, §5 (what the framework adds), §6 (objections), and §27 (when to use it).
- **Architecture** — Part III (architecture), Part IV (TypeScript-first), and Appendices C and E (a worked app and the protocol sketch).
- **Building and extending** — Parts VII–XI: the modular core (§30–§33), the swappable layers (§34–§37), the `0` CLI (§38–§40), the user journeys (§41–§42), the reference stack (§43–§44), and the minimal set (§65–§66).
- **Limits and risks** — §6 (objections), §25 (latency and cost), §26 (risk register), Appendix F (security), and Appendix G (the FAQ).

| Part | Covers |
| --- | --- |
| I — The thesis | The page→response inversion; what changes for a web project; the bi-modal web |
| II — Building blocks | The libraries and standards it builds on; what the framework adds; technical objections |
| III — Architecture | Lifecycle, render tiers, determinism, caching, links, model boundary, grounding, self-improvement, internals |
| IV — Three languages | Spec-first, then TypeScript, Python, Rust over their native ecosystems |
| V — Product | Anatomy of an app; the managed platform; scope; adoption and migration |
| VI — Budgets & risks | Latency and cost budgets, risk register, when to use it, design decisions |
| VII — Modularity | The small core; the plugin kernel; providers vs contributions; plugin safety |
| VIII — Swappable layers | Model & agent · Git & data sources · API protocols · deploy & cross-cutting |
| IX — The 0 CLI | The conventional verbs + the AI-first agentic console; CLI extensibility |
| X — End to end | Five user journeys; how a request flows through the layers |
| XI — Reference stack | The TypeScript reference stack & repo layout; the milestone ids |
| XII — Config & extending | The data repo in full; ever.yml; authoring a plugin; the extension catalog |
| XIII — Operating & deciding | Architecture at a glance; provider decision guides; operating; self-improvement; migration |
| XIV — What Ever Zero can do | Capabilities you build; the request lifecycle; personalization & i18n; non-goals |
| XV — The render layer | The render kit (build on json-render: Zod catalog + JSON IR + Solid/React renderers; A2UI at the interop boundary); BYO CSS/JS; data modeling; streaming; output modes |
| XVI — Platform & ecosystem | Environments and previews; one-line integrations as Skills; Ever Zero inside Claude Code / Codex |
| XVII — Minimal scope | The minimal feature and plugin set; what it gives a developer |
| XVIII — Workspace & dashboard | The ever-workspace repo + the 0 ui dashboard; the hosted platform one-app.ever.co |
| XIX — The CLI in depth | The full 0 command surface; the agentic console; CLI extensibility |
| XX — User flows in depth | Narrated end-to-end walkthroughs: greenfield, migration, in-place, shadow, authoring, the dashboard, the hosted flow |
| XXI — Extending Ever Zero | The extension catalog by category; the plugin SDK; worked extensions (GraphQL, analytics-as-Skill, a data source) |
| XXII — The whole machine | How it all connects: build vs request vs deploy time; one request traced through every layer and plugin |
| XXIII — Eval & operations | The two eval surfaces (render faithfulness vs CLI trajectory); observability; operating the self-improvement loop |
| XXIV — Tuning seams | Optional tuning parameters; rendering without a model |
| Appendices | Glossary · a worked app · the protocol · threat model · FAQ · a console session · config reference · a worked extension · the stack, library by library |

*Table — A map of the document.*
