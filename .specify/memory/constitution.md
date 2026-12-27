# Ever Zero Constitution

Ever Zero is a framework and runtime for the AI-native web: an **Agent** renders a web
response on demand from a Git **data repo of facts**, grounded in live data, and wraps
that generation in a runtime that makes it fast, safe, deterministic at the edge, and
self-improving. These principles are the fixed contract beneath every spec, plan, and
plugin. They are NON-NEGOTIABLE. Where a feature appears to require violating one, the
feature is wrong, not the principle — escalate via Governance instead.

## Core Principles

### 1. The Data Repo Is Facts, Never Code

The data repo MUST store only what is true about the project — content, configuration,
guidance, schemas, and state. It MUST NEVER store code. Components, styles, and anything
the Agent generates are technology, not facts: they are built and cached **outside** the
repo and MUST NOT be committed to it. Configuration MUST be declarative YAML (`ever.yml`),
never an `ever.config.ts`. An Ever Zero repo a person opens MUST read like a description of the
business, not a codebase.

*Rationale:* This is the load-bearing inversion of the whole framework. A facts-only,
code-free repo is portable and durable across model and kit changes, reviewable by
non-engineers, and serves as the integration bus every other subsystem reads from and
writes to. Admit code into the repo and you lose all four properties at once.

### 2. The Agent Is the Request Handler, Not a Codegen Step

The handler of a request MUST be the **Agent** — generation happens at request time,
grounded in live data. Ever Zero MUST NOT be a build-time codegen step that emits a static app
you then deploy. A "model" is one swappable field of the Agent (the `AgentProvider`), not
the handler itself; the runtime around it — grounding, constraining, caching, projecting —
is what serves the request.

*Rationale:* The page is no longer the authoring or caching unit. The defensible value is
the runtime discipline that lets a smart model be fast, safe, and cheap in production —
not "AI makes UI." Conflating the model with the handler erases that runtime and reduces
Ever Zero to a prompt wrapper.

### 3. Probabilistic Planning, Deterministic Output

Probabilistic planning is acceptable; probabilistic output is NOT. Every response that
reaches a client MUST be recovered to determinism at the projection layer. The model MUST
emit into a typed render kit via **constrained decoding** (token-level masking to a
Zod/Standard-Schema grammar), never free-form markup. Structural validity MUST be
guaranteed by construction, not hoped for. For a fixed `(intent, data-version, seed)` the
projected output MUST be reproducible and pinnable as a golden snapshot.

*Rationale:* Without constrained decoding Ever Zero is a science experiment; with it, Ever Zero is a
runtime. Determinism at projection is what makes a generative site cacheable, diffable,
testable, accessible, and on-brand even though a model produced it.

### 4. Cache-First: Inference Is the Exception

The fixed request pipeline MUST consult the cache and the cheap, deterministic tiers
**before** any large model is touched. Most requests MUST be served without inference at
all. Full per-request synthesis is the exception you earn your way down to, not the
default; render tiers (static, cached, template-fill, synthesis) and the promotion loop
are first-class from day one, not a later optimization. Builds MUST be reproducible from
the repo alone and MUST NOT reach into a production database at build time.

*Rationale:* Per-request generation is only viable if architected cache-first. Order of
operations — cheap paths first — is the single most important design decision; it is what
makes the economics and latency work at the tail.

### 5. No Hallucinated Facts — Everything Grounded

Content MUST be grounded in the data repo, a connected data source, or retrieval — never a
raw model assertion. Output MUST carry provenance; the system MUST NOT present an
ungrounded model claim as fact, and MUST NOT execute instructions injected through data.
Grounding + validation + provenance is the standing requirement for trust in content.

*Rationale:* Correctness, not plausibility, is the bar. A generative web that invents facts
or obeys injected instructions is untrustworthy and unsafe; grounding is what separates
Ever Zero from ungrounded page generators.

### 6. Sandboxed Execution — No iFrames, Ever

Generated output MUST run server/edge-side and ship as inert HTML hydrated by
signal-driven islands; generated code MUST NOT reach the client as script on the default
path. The rare dynamic client logic MUST run in a CSP-locked Web Worker (no DOM, no
cookies), hardened by strict CSP + Trusted Types and Shadow-DOM encapsulation. iframes
MUST NOT be used for isolation — ever. Regardless of tier, **nothing executes until the
policy gate clears**: banned-pattern analysis (no `eval`, no `new Function`, no raw fetch,
no cookie/storage/process access), module and network allowlists, and budgets, with
dependencies pinned by subresource-integrity hashes.

*Rationale:* A framework that runs model-written code in production must be hardened by
construction. iframes are a leaky, slow, SEO-hostile isolation boundary; inert HTML +
sandboxed islands + a policy-before-execution gate give safety without surrendering
performance or crawlability.

### 7. One Source, Every Audience — Bi-Modal by Construction

A single definition (data + kit + route) MUST project to every audience: rendered UI for
humans, and Markdown to read, JSON, or MCP to act for agents. Planning (expensive,
model-driven, cached) MUST be separated from projection (cheap, deterministic, per-format)
so one app serves a browser and an agent without doubling cost. Human and agent surfaces
MUST NOT diverge into separately authored artifacts.

*Rationale:* A rising share of traffic is agents, making the bi-modal core a requirement,
not a nicety. The plan/projection split is the structural reason the bi-modal web is
natural in Ever Zero and awkward in a page-tree framework.

### 8. Everything Is a Swappable Plugin Except the Fixed Substrate

The fixed substrate is exactly three things: the build/dev tool (**Vite**), the server
substrate (**Nitro / h3**), and the **plugin kernel** itself. Everything else — the Git
host, the model vendor, the agent framework, the render kit, the API protocols, the data
sources, the transformer, and the deploy target — MUST sit behind a typed interface and be
swappable without touching the core. "The Ever Zero way" is the interfaces, not a vendor list;
the core owns interfaces, plugins own choices.

*Rationale:* A small core of interfaces with swappable providers is what makes Ever Zero modular
and portable and prevents lock-in to any one model, host, or UI library. Baking a vendor
into the core where an interface belongs is an architecture defect.

### 9. Plugins Install at Runtime, Never Build-Wired

Plugins MUST be loaded and resolved by the kernel through a typed lifecycle, a capability
registry, and config-by-deep-merge waterfall — selected by token in `ever.yml` (or by the
model). They MUST NOT be hard-wired into the build graph. Each plugin MUST declare its
provided tokens and the resources it needs (network hosts, secrets, filesystem) under
least privilege; the kernel grants only those. Secrets MUST be referenced by name and
resolved through a secrets provider — never stored in `ever.yml`.

*Rationale:* Runtime, capability-scoped plugin loading keeps the core stable while the
ecosystem grows, lets the Agent itself add a protocol or integration without a build
rewire, and contains the blast radius of third-party code.

### 10. Self-Improvement Lands as Reviewable, Reversible Commits

The self-improvement loop (observe → review → propose → gate → commit) MUST be opt-in,
eval-gated, and fully versioned for instant rollback. Every proposed change MUST pass
golden-snapshot evals and safety invariants before it lands and MUST ship first as a
reviewed pull-request flow; autonomous commit is earned only where evals are trusted.
Improvement MUST NEVER override the determinism or safety layer. The agent's evolving
instructions and state MUST live in the data repo so improvement is durable and portable.

*Rationale:* A built-in improvement loop is real differentiation, but auto-modifying a
production site is hazardous. Reviewable git commits, eval gates, and instant rollback are
what make compounding self-improvement safe instead of reckless.

### 11. Stable, Crawlable URLs — The Address Bar Still Means Something

Generation MUST happen **behind** a stable URL space, not instead of one. URLs MUST remain
addressable, shareable, bookmarkable, and crawlable; the HTML projection MUST be indexable
with structured data, and accessibility MUST be enforceable by the component kit. A
generated web MUST NOT break the contract that a URL identifies a stable resource.

*Rationale:* SEO, accessibility, and shareability are existential for a web framework. The
whole value of generating behind stable URLs is lost if the address bar stops meaning
something.

### 12. TypeScript First; One Spec Across Languages

The MVP MUST ship a single, complete TypeScript runtime end-to-end. TypeScript ships first
and stays the **reference** runtime. A Rust runtime is **in the works**; Python stays
**deferred**. Both MUST follow the same spec/protocol over their native ecosystems — they
MUST NOT fork the contract or block the TypeScript milestone. Ever Zero reuses language
ecosystems rather than rebuilding them, and MUST NOT take on agent-orchestration scope:
its job is serving the web — routing, rendering, caching, projecting.

*Rationale:* One spec, TypeScript first, keeps the surface shippable and the protocol
authoritative. Premature multi-language or orchestration scope dilutes focus and fractures
the contract the other runtimes must conform to.

## Additional Constraints / Tech Baseline

- **Fixed substrate:** Vite (build/dev) + Nitro v3 / h3 v2 (server, portable across Node,
  Bun, Deno, edge) + the plugin kernel. One commitment; everything else is a provider.
- **Transformer:** Oxc (`oxc-transform`) behind a `Transformer` provider — the same
  toolchain compiles Ever Zero's own build and the model's generated code; swappable for SWC or
  esbuild.
- **Render layer:** Build on Vercel `json-render` (Zod catalog + streamable JSON IR +
  renderers) behind a `RenderEngine` provider. Solid is the MVP default renderer; React is
  the ecosystem renderer; Lit is the framework-neutral / A2UI interop option. Ever Zero is never
  React-locked. A2UI is exposed only at the interop boundary as a translator plugin, never
  the core IR.
- **Inference:** Hosted-first — Ever Zero MUST NOT assume the model is local. One adapter
  contract (`AgentProvider` over `DecodeBackend`) routes to local, network-hosted, or
  in-browser backends and picks the cheapest capable model, with gateway-style fallback.
- **Constrained decoding:** XGrammar / Outlines / llguidance class backends; guaranteed
  structurally valid output is mandatory, not optional.
- **Data repo layout:** `ever.yml` at root (declarative) + a framework-owned `.ever/`
  folder (committed, reviewable — instructions, state, kit, evals, rolled-up traffic) +
  facts in content folders shaped by per-folder convention markers. The `.ever/kit/` assets
  are kit-layer build inputs versioned with the kit, not project facts; the data repo proper
  stays code-free.
- **Caching & keys:** Two-layer edge cache (L1/L2) sits in the request path before
  inference; `kitVersion`, intent, data-version, and seed are cache keys. Traffic is treated
  as data and written back to the repo as a diffable artifact.
- **Open core:** The framework and its dashboard live in `ever-co/zero` under Apache-2.0.
  They run independently of the hosted platform. That platform has its own repository.

## Governance

This constitution supersedes ad-hoc practice. Every spec, plan, and plugin proposal MUST
demonstrate compliance with the Core Principles before it is accepted; a "Constitution
Check" gate is part of every plan, and unjustified violations block the plan.

- **Authority:** Where any other document, convention, or convenience conflicts with these
  principles, this constitution wins. Resolve the conflict by changing the feature, or by
  amending the constitution — never by silently violating it.
- **Amendment:** Amendments MUST be proposed as a reviewable change to this file, with an
  explicit rationale and a migration note for any spec or plugin the change affects.
- **Versioning:** This document follows semantic versioning. MAJOR = a principle removed or
  redefined in a backward-incompatible way; MINOR = a new principle or materially expanded
  guidance added; PATCH = clarifications and wording that do not change meaning. The footer
  version MUST be bumped in the same change that amends the text.
- **Compliance & review:** Reviewers MUST reject specs/plans that admit code into the data
  repo, ship probabilistic output, bypass the policy/eval gate, hard-wire a swappable
  provider, introduce an iframe for isolation, or let self-improvement touch the
  safety/determinism layer. Complexity that violates a principle MUST be justified in
  writing or removed.

**Clarification in 1.2.2.** The open-core constraint describes the scope of this
repository. A separate service's distribution terms can change independently.
No migration is needed for existing specs, plugins or deployments.

**Version**: 1.2.2 | **Ratified**: TODO | **Last Amended**: 2026-12-26
