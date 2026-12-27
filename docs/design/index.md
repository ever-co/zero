---
title: Design
sidebar_position: 1
description: "The Ever Zero design document — the thesis, the architecture, the swappable layers, the CLI, and how the pieces work together."
format: md
---

# Design

This section is the **Ever Zero design document**: why the framework exists, the complete architecture, the swappable
layers, the CLI, and how to extend and operate it. Sections are numbered (§1–§77); code comments and specs cite these
numbers.

> **Status: a Rust backend is in the works and coming soon**
>
> TypeScript is the reference runtime. A Rust runtime is being built next to it. See [One App, Three Runtimes](../architecture/three-runtimes.md).

:::tip Where to start
If you want to **use** Ever Zero, start with [Getting Started](../getting-started.md) and the
[Concepts](../concepts/the-constitution.md). The guides and concept pages link back here for the detail behind each
decision.
:::

## How to read it

See [How to Read the Design Document](./00b-how-to-read.md). Common paths:

- **Overview** — the [Executive Summary](./00-executive-summary.md) and
  [when to use it](./06-risks-economics-roadmap.md).
- **Architecture** — [Architecture](./03-architecture.md),
  [TypeScript-first](./04-implementation-typescript-first.md), and the worked app + protocol appendices.
- **Building and extending** — the [modular core](./07-modular-architecture.md), the
  [swappable layers](./08-swappable-layers.md), the [`0` CLI](./09-the-0-cli.md), and the
  [reference stack](./11-building-the-mvp.md).
- **Limits and risks** — [budgets & risks](./06-risks-economics-roadmap.md),
  [the threat model](./appendix-f-threat-model.md), and [the FAQ](./appendix-g-faq.md).

## Front matter

- [Executive Summary](./00-executive-summary.md)
- [How to Read the Design Document](./00b-how-to-read.md)

## Parts

| Part | Covers |
|------|--------|
| [I · The Thesis](./01-the-thesis.md) | The page→response inversion; what changes for a web project; the bi-modal web |
| [II · Building Blocks & Objections](./02-prior-art-and-positioning.md) | The libraries and standards it builds on; what the framework adds; technical objections |
| [III · Architecture](./03-architecture.md) | Lifecycle, render tiers, determinism, caching, links, model boundary, grounding, self-improvement, internals |
| [IV · Implementation — TypeScript First](./04-implementation-typescript-first.md) | Spec-first, then TypeScript, Python, Rust over their native ecosystems |
| [V · Product & Platform](./05-product-and-platform.md) | Anatomy of an app; the managed platform; scope; adoption and migration |
| [VI · Budgets, Risks, Decisions](./06-risks-economics-roadmap.md) | Latency and cost budgets, risk register, when to use it, design decisions |
| [VII · The Modular Architecture](./07-modular-architecture.md) | The small core; the plugin kernel; providers vs contributions; plugin safety |
| [VIII · The Swappable Layers](./08-swappable-layers.md) | Model & agent · Git & data sources · API protocols · deploy & cross-cutting |
| [IX · The 0 CLI](./09-the-0-cli.md) | The conventional verbs + the AI-first agentic console; CLI extensibility |
| [X · End to End](./10-end-to-end.md) | Five user journeys; how a request flows through the layers |
| [XI · The TypeScript Reference Stack](./11-building-the-mvp.md) | The reference stack & repo layout; the milestone ids |
| [XII · Configuration & Extending](./12-configuration-and-extending.md) | The data repo in full; ever.yml; authoring a plugin; the extension catalog |
| [XIII · Operating & Deciding](./13-operating-and-deciding.md) | Architecture at a glance; provider decision guides; operating; self-improvement; migration |
| [XIV · What Ever Zero Can Do](./14-what-ever-zero-can-do.md) | Capabilities you build; the request lifecycle; personalization & i18n; non-goals |
| [XV · The Render Layer](./15-render-layer.md) | The render kit (Zod catalog + JSON IR + renderers); BYO CSS/JS; data modeling; streaming; output modes |
| [XVI · Platform & Ecosystem](./16-platform-and-ecosystem.md) | Environments and previews; one-line integrations as Skills; Ever Zero inside Claude Code / Codex |
| [XVII · Minimal Scope, Whole Architecture](./17-mvp-concretely.md) | The minimal feature and plugin set; what it gives a developer |
| [XVIII · Workspace & Dashboard](./18-ever-zero-as-a-product.md) | The ever-workspace repo + the 0 ui dashboard; the hosted platform |
| [XIX · The CLI in Depth](./19-cli-in-depth.md) | The full 0 command surface; the agentic console; CLI extensibility |
| [XX · User Flows in Depth](./20-user-flows-in-depth.md) | Narrated walkthroughs: greenfield, migration, in-place, shadow, authoring, dashboard, hosted |
| [XXI · Extending Ever Zero](./21-extending-ever-zero.md) | The extension catalog by category; the plugin SDK; worked extensions |
| [XXII · The Whole Machine](./22-the-whole-machine.md) | How it all connects: build vs request vs deploy time; one request traced through every layer |
| [XXIII · Eval & Operations](./23-eval-and-operations.md) | The two eval surfaces; observability; operating the self-improvement loop |
| [XXIV · Tuning Seams & Offline Rendering](./24-hardening-and-mvp-readiness.md) | Optional tuning parameters; rendering without a model |

## Appendices

- [A · Glossary](./appendix-a-glossary.md)
- [C · A Complete Ever Zero App, Annotated](./appendix-c-complete-app.md)
- [E · The Ever Zero Protocol (Sketch)](./appendix-e-the-protocol.md)
- [F · Threat Model and Security](./appendix-f-threat-model.md)
- [G · FAQ](./appendix-g-faq.md)
- [H · A Working Console Session](./appendix-h-console-session.md)
- [I · ever.yml Field Reference](./appendix-i-ever-yml-reference.md)
- [J · A Worked Extension: a GitLab Provider](./appendix-j-gitlab-provider.md)
- [L · The Stack, Library by Library](./appendix-l-mvp-stack.md)
