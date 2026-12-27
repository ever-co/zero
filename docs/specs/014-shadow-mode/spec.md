# Feature Specification: Shadow-mode adoption

**Feature Key**: `014-shadow-mode` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §24.6, §24.7 adoption-path table, §71.3 narrated walkthrough, `0 shadow` command (p. 87 command table), §43 / Appendix L (MVP stack), self-improvement loop §14 / cold-route warming §8.1, visitor class §56, PII handling Appendix F, source migration §24.1, migration benchmark §24.2.

## Summary

Shadow mode is a third on-ramp into Ever Zero, beside source-based migration (§24.1) and in-place init (§24.7), for sites Ever Zero cannot read the source of — a closed PHP/.NET monolith, a polyglot stack, or a black-box SaaS. The owner puts Ever Zero in front of a live site as a transparent reverse proxy: every request still serves the real origin unchanged, while Ever Zero privately learns an Ever Zero copy from the actual request/response traffic and shadow-renders it on an owner-only domain. Each shadow render is continuously diffed against the real origin response (a live version of the migration benchmark of §24.2), scoring per-route parity over time. When a route's parity clears a bar, the owner cuts that route over to being served by Ever Zero — route by route, with the origin as fallback — until Ever Zero can replace the incumbent.

## Implementation Status (as shipped)

> This note records what is *currently shipped in code* versus what remains scheduled, so the spec stays aligned with reality. It removes nothing from the requirements below — the full five-step loop remains the target. Verified against the ever monorepo (worktree), current tree.
>
> **Shipped — the `@ever-zero/shadow` runtime loop + core contracts + CLI verb surface** (the proxy/parity/learning substance of the FRs/NFRs, realized end-to-end and tested):
> - `packages/core/src/shadow/*` — the shadow seam contracts and building blocks: `proxy.ts`, `learn.ts`, `parity.ts`, `privacy.ts`, `cutover.ts`, `corpus.ts` (exported via `index.ts`).
> - `packages/plugins/shadow/src/*` — the `@ever-zero/shadow` plugin: `proxy-handler.ts`, `observer.ts`, `privacy-gate.ts`, `learner.ts`, `shadow-renderer.ts`, `parity-scorer.ts`, `cutover-controller.ts`, `storage.ts` (unstorage-backed), `schemas.ts`, and the assembled bootable loop in `runtime-bundle.ts`. The `CutoverController.isEligible` promotion gate is WIRED (true only for a `read` route whose latest `ParityScore` meets the configured `CutoverBar`). Least-privilege manifest per `declaredCapabilities(...)` (origin host(s) only, secrets by name, `unstorage` storage). **17 tests** including `test/loop-e2e.test.ts` (the full observe → learn → shadow-render → score → cut-over loop).
> - `packages/runtime/src/shadow/branch.ts` — the shadow-aware runtime branch.
> - `apps/cli/src/commands/shadow/index.ts` — `0 shadow <url>`: validates the origin, derives the owner-only shadow-domain URL, and stands up the observation front. Requires an Ever Zero repo (`ctx.isEverRepo`, else exits `2`).
> - `apps/cli/src/commands/shadow/promote.ts` — `0 shadow promote <route...>`: variadic route patterns (globs), classified via `isMutationRoute(route)`, each non-mutation route yielding a reversible `Cutover` (origin fallback) gated on `CutoverController.isEligible`.
> - `apps/cli/src/commands/shadow/progress.ts` — `0 shadow progress`: reports per-route parity progress against the cut-over bar.
> - `apps/cli/src/commands/shadow/demote.ts` — `0 shadow demote <route...>`: reverses a cut-over back to the origin (the reversible half of promote).
> - `apps/cli/test/commands/shadow-promote.test.ts` and the `@ever-zero/shadow` suite pin the behaviour above.
>
> **Deferred / follow-on** (genuinely creds-/infra-gated, NOT yet realized): the production reverse-proxy front deployment against a live origin at scale (the in-tree loop runs over an in-process/fixture front), and the sample fixtures under `docs/specs/014-shadow-mode/fixtures/`. These are the remaining infra-gated targets; the proxy/parity/learning behaviour in the FRs below is realized in code and tested.

## User Scenarios & Testing

### Primary user story

As the owner of a live site whose source she cannot or will not convert (e.g. a closed PHP monolith), Priya wants to adopt Ever Zero without rewriting anything. She points Ever Zero at her site's URL; Ever Zero fronts the origin as a transparent reverse proxy so visitors keep seeing the real site exactly as before. From the live traffic alone, Ever Zero learns the site's routes, the data behind each, the repeated component shapes, and the upstream API call graph, then shadow-renders the whole site on a private domain only she can see. She lets real traffic teach the copy, watches per-route parity scores climb against the real origin, and — when a route is good enough — cuts that route over to Ever Zero with the origin kept as a fallback, repeating route by route until the migration is complete.

### Acceptance Scenarios

1. **Given** a live origin site reachable at a URL, **When** the owner starts shadow mode against that URL, **Then** Ever Zero sits in front of the origin as a transparent reverse proxy and every visitor request is served by the real origin, unchanged, with no visible difference to end users.

2. **Given** Ever Zero is fronting the origin, **When** requests and responses flow through, **Then** Ever Zero records each request/response pair — request URL, params, headers, and visitor class (§56); response body (HTML or JSON) and status — together with any upstream API calls (a SPA's XHR/fetch traffic, a headless back-end) that flow through the proxy.

3. **Given** an accumulating corpus of recorded pairs, **When** Ever Zero learns from it, **Then** Ever Zero infers the site's routes, the data behind each route (extracted from the responses), the repeated component shapes (proposed as kit schemas, §9.2), and the endpoint→route call graph (proposed as candidate skills/tools, §24.1).

4. **Given** learned routes, **When** Ever Zero shadow-renders, **Then** each learned route is rendered by Ever Zero on a private, owner-only domain that ordinary visitors cannot reach, producing a living preview of the migrated site built from behaviour rather than code.

5. **Given** a shadow render exists for a route, **When** Ever Zero evaluates it, **Then** the shadow render is diffed against the real origin response for that route and a per-route parity score is produced and tracked over time (a running instance of the migration benchmark, §24.2).

6. **Given** a route whose parity score has cleared the cut-over bar, **When** the owner promotes that route, **Then** that route flips from shadow to being served by Ever Zero in front of the origin, with the origin retained as a fallback for that route, and visitors begin receiving the Ever Zero-rendered response.

7. **Given** a route that is a mutation (a side-effecting POST such as checkout, login, or a form post), **When** shadow mode runs, **Then** that route is never replayed against the origin, never inferred from observation, and never auto-promoted — it stays on the origin or is surfaced for the owner to author as an explicit tool (§24.1).

8. **Given** routes that have received little or no traffic, **When** the owner reviews shadow-mode progress, **Then** those cold routes are not blocked — they remain on the origin and wait until traffic teaches them (§8.1), without preventing cut-over of the routes that have cleared the bar.

9. **Given** authenticated or personalised responses pass through the proxy, **When** anything is written into the data repo, **Then** the responses are bucketed by visitor class (§56) and stripped of PII and secrets first (Appendix F), and learning is scoped per request and never crosses tenants.

### Edge Cases

- **Mutations and side-effecting routes:** GET/read surfaces are learnable; mutations must never be replayed and cannot be inferred from watching. The system must clearly mark such routes as non-learnable and exclude them from auto-promotion.
- **Invisible call graph (monolith):** An edge proxy sees a SPA's outbound API calls but not a monolith's in-process database queries. Where the call graph is invisible, Ever Zero must fall back to response-diff inference and may be combined with the source-based path (§24.1) — the two modes co-exist.
- **Stale learned content:** Memorising rendered responses would bake in stale data. Learned content is a bootstrap, not the goal; the system must aim to discover and bind to the real data sources behind the responses (§35) so the copy stays fresh, not frozen. [NEEDS CLARIFICATION: the threshold/criteria at which learned content must be replaced by a bound data source before a route is eligible for cut-over is not specified in the design doc.]
- **Parity never clears the bar:** A route whose parity never reaches the cut-over bar must remain on the origin indefinitely with no degradation to the served site.
- **Cut-over bar value:** The numeric parity threshold that defines "good enough to cut over" is illustrated (e.g. /products 0.96, /product/:id 0.94) but not fixed. [NEEDS CLARIFICATION: who sets the cut-over bar and what its default value is.]
- **Origin unavailable for a fallback route:** Behaviour when a cut-over route falls back to an origin that is itself down is not described. [NEEDS CLARIFICATION: fallback behaviour when the origin is unreachable.]

## Requirements

### Functional Requirements

- **FR-001:** Ever Zero MUST provide a shadow-mode on-ramp that adopts an existing site from its live request/response traffic alone, requiring no access to the site's source code, so it works for sites built on any stack (e.g. Next.js, Astro, PHP, .NET, Rails) and for closed SaaS sites.

- **FR-002:** When shadow mode is active, Ever Zero MUST front the origin as a transparent reverse proxy and serve every visitor request from the real origin unchanged, such that end users see no difference.

- **FR-003:** Ever Zero MUST record each request/response pair passing through the proxy, capturing for the request the URL, params, headers, and visitor class (§56), and for the response the body (HTML or JSON) and status.

- **FR-004:** Ever Zero MUST also record upstream API calls that flow through the proxy (a SPA's XHR/fetch traffic and headless back-end calls) and associate them with the requests they serve.

- **FR-005:** From the recorded corpus, Ever Zero MUST infer the site's routes.

- **FR-006:** From the recorded corpus, Ever Zero MUST infer the data behind each route, extracted from the responses.

- **FR-007:** From the recorded corpus, Ever Zero MUST infer repeated component shapes and propose them as kit schemas (§9.2).

- **FR-008:** From the recorded corpus, Ever Zero MUST infer the endpoint→route call graph and propose the backing endpoints as candidate skills and tools (§24.1).

- **FR-009:** Ever Zero MUST shadow-render the learned routes on a private, owner-only domain that is not reachable by ordinary visitors, producing a living preview of the migrated site.

- **FR-010:** Ever Zero MUST continuously diff each shadow render against the real origin response for the same route and produce a per-route parity score that is tracked over time (a running instance of the migration benchmark, §24.2).

- **FR-011:** Ever Zero MUST allow the owner to cut over (promote) an individual route, route by route, flipping it from shadow to being served by Ever Zero in front of the origin.

- **FR-012:** When a route is cut over, Ever Zero MUST retain the origin as a fallback for that route.

- **FR-013:** Ever Zero MUST never replay mutations (side-effecting requests such as checkout, login, or form posts) against the origin, MUST NOT infer mutation behaviour from observation, and MUST NOT auto-promote mutation routes; such routes MUST stay on the origin or be surfaced for the owner to author as explicit tools.

- **FR-014:** Ever Zero MUST leave cold routes (routes with little or no traffic) on the origin until traffic teaches them, without blocking cut-over of routes that have cleared the bar (§8.1).

- **FR-015:** Before any learned material enters the data repo, Ever Zero MUST bucket personalised and authenticated responses by visitor class (§56) and strip PII and secrets (Appendix F); learning MUST be scoped per request and MUST never cross tenants.

- **FR-016:** Where the upstream call graph is not observable (e.g. a monolith's in-process queries), Ever Zero MUST fall back to response-diff inference, and MUST be able to combine shadow mode with the source-based path (§24.1) when source is available.

- **FR-017:** Ever Zero MUST treat learned content as a bootstrap rather than the goal, working toward binding to the real data sources behind the responses (§35) so the adopted copy stays fresh rather than frozen.

- **FR-018:** Ever Zero MUST present shadow-mode progress to the owner, including which routes were learned, the per-route parity (and latency) scores versus the origin, and which routes are mutations excluded from promotion.

- **FR-019:** Shadow mode MUST co-exist with the other on-ramps (in-place init §24.7, source migration §24.1) as one of several documented paths into Ever Zero, selectable by the owner per their situation.

> The following requirements document the **shipped CLI verb surface** (feature `005-cli-verbs`, which mirrors this feature's FR-023/FR-024) and additive seams confirmed in code. They are additive clarifications of the on-ramp surface; they do not narrow any FR above.

- **FR-020 (shipped — `0 shadow <url>` surface):** Ever Zero MUST expose a `0 shadow <url>` verb that starts a shadow session against a live origin. As shipped, the verb MUST validate that the origin is an absolute `http(s)` URL (rejecting non-HTTP schemes and malformed URLs with a `bad-url` error and exit code `2`), MUST require an initialized Ever Zero repo (else `not-an-ever-repo`, exit `2`), and MUST return the derived owner-only shadow-domain URL so the owner can review it. (Maps to feature 005 FR-023; the proxy/observe loop it fronts is FR-002–FR-004.)

- **FR-021 (shipped — `0 shadow promote <route...>` surface):** Ever Zero MUST expose a `0 shadow promote <route...>` verb that accepts one or more route patterns (variadic; globs allowed) and, for each non-mutation route, records a cut-over with the origin retained as fallback (`originFallback: true`) and marked reversible (`reversible: true`), attributing it to the resolved author. Mutation routes MUST be excluded from promotion and reported separately (`excludedMutations`). (Maps to feature 005 FR-024; refines FR-011/FR-012/FR-013.)

- **FR-022 (shipped — conventional mutation heuristic):** The `0 shadow promote` surface MUST apply a conventional-path mutation heuristic — exported as `isMutationRoute(route)` — that flags side-effecting routes by path keyword (`cart`, `checkout`, `login`, `logout`, `signup`, `account`, `order`, `payment`), case-insensitively, so a mutation route is never cut over by the surface. This heuristic is the fast first guard; the authoritative classifier is the default-deny `Learner.classifyKind` (FR-013, R10) in the shipped `@ever-zero/shadow` runtime. The heuristic MUST default to "not a mutation" only for clearly idempotent read paths.

- **FR-023 (shipped — promotion eligibility gate):** `0 shadow promote` gates every promotion on `CutoverController.isEligible` (latest parity ≥ bar AND, where required, bound to a data source) before recording a cut-over, refusing below-bar routes. As shipped, `apps/cli/src/commands/shadow/promote.ts` constructs a real `CutoverController` (`createCutoverController` over `createShadowStorage`) and runs the mutation heuristic FIRST, then the `isEligible` gate as the additive second guard, so a non-mutation route below its parity bar is NOT cut over. (Realizes FR-011 + R2/R3 at the CLI; verified by the promote suite.)

### Non-Functional Requirements & Constraints

- **NFR-001 (No hallucinated facts — Principle 5):** Learned content MUST be grounded in the observed origin responses or in a bound data source, never asserted by the model; the goal of binding to real data sources (FR-017) follows from this.

- **NFR-002 (Data repo is facts, never code — Principle 1):** Nothing Ever Zero learns from traffic may enter the data repo as code. Inferred component shapes, kit schemas, and tools are technology built outside the repo; only facts, configuration, and state enter it. The learned site MUST read as a description of the business, not a captured codebase.

- **NFR-003 (Deterministic output — Principle 3):** Every shadow render and every cut-over response that reaches a client MUST be recovered to determinism at the projection layer, so parity scoring compares stable, reproducible output against the origin.

- **NFR-004 (Self-improvement is reviewable, reversible, opt-in — Principle 10):** Shadow mode is the self-improvement loop (observe → learn → render → evaluate → promote) of §14 pointed at an incumbent site; cut-over MUST be owner-driven and reversible, and promotion MUST be gated on the parity eval clearing its bar.

- **NFR-005 (Privacy / tenant isolation):** PII and secret stripping (Appendix F) and per-request, per-tenant scoping (FR-015) are non-negotiable; the shadow domain MUST be owner-only and not exposed to ordinary visitors.

- **NFR-006 (Stable, crawlable URLs — Principle 11):** Cut-over MUST preserve the origin's URL space; a route flipped to Ever Zero MUST remain addressable, shareable, and crawlable at the same URL it had on the origin.

- **NFR-007 (Performance):** The proxy MUST front live production traffic; serving the origin while observing MUST not visibly degrade the user-facing site. Parity scoring is expected to track latency alongside content parity (per §24.2 / §71.3, e.g. warm latency reported relative to origin).

- **NFR-008 (Constitution — fixed substrate & swappability, Principles 8–9):** Shadow mode MUST be built on the fixed substrate (Vite + Nitro/h3 + the plugin kernel) with all other choices behind provider interfaces, per Appendix L: the proxy/server substrate is Nitro v3 (h3 v2), the Agent is reached via `AgentProvider` (AI SDK 6 + AI Gateway default), and the data repo configuration is declarative `ever.yml` (never executable). [NEEDS CLARIFICATION: whether the reverse-proxy front itself is delivered as a core capability or as a runtime-installed plugin.]

- **NFR-009 (Scope — TypeScript first, Principle 12):** Shadow mode ships as part of the single TypeScript MVP runtime (milestone M4 — Interfaces & migration, which lists the shadow-mode proxy §24.6); Python/Rust are deferred and MUST NOT fork the contract.

### Key Entities

- **Origin site:** The live, externally-owned site being adopted, reachable at a URL. The ground truth for parity. Ever Zero cannot read its source.

- **Reverse proxy front:** The transparent layer Ever Zero places in front of the origin that serves real traffic unchanged while observing it.

- **Request/response pair:** A single recorded observation — the request (URL, params, headers, visitor class) and the response (body, status) — the atomic unit of the learning corpus.

- **Upstream API call:** An outbound call (SPA XHR/fetch, headless back-end) observed flowing through the proxy, used to infer the endpoint→route call graph.

- **Learning corpus:** The accumulated set of recorded pairs and upstream calls from which routes, data, shapes, and the call graph are inferred.

- **Learned route:** A route inferred from the corpus, with its extracted data, repeated component shapes (candidate kit schemas), and backing endpoints (candidate skills/tools).

- **Shadow render:** An Ever Zero-rendered version of a learned route, published only on the owner-only shadow domain.

- **Shadow domain:** The private, owner-only domain where shadow renders are previewed; not reachable by ordinary visitors.

- **Parity score:** A per-route, over-time measure of how closely the shadow render matches the real origin response; the eval that gates cut-over (a running migration benchmark, §24.2).

- **Cut-over bar:** The parity threshold a route must clear to be eligible for promotion.

- **Cut-over (promotion):** The route-by-route flip from shadow to Ever Zero-served-in-front-of-origin, with the origin kept as fallback.

- **Mutation route:** A side-effecting route (checkout, login, form post) that is never replayed, never inferred, and never auto-promoted.

- **Cold route:** A route with little or no traffic, left on the origin until traffic teaches it.

- **Visitor class (§56):** The bucket assigned to a request used to segment personalised/authenticated traffic and to scope learning safely.

- **CLI cut-over record (shipped):** The `Cutover { routePattern, promotedAt, promotedBy, originFallback: true, reversible: true }` returned by the `0 shadow promote` verb (`apps/cli/src/commands/shadow/promote.ts`). The shipped surface emits this for each non-mutation route; the feature-014 runtime will additionally gate it on eligibility before emitting.

- **Conventional mutation heuristic (shipped):** `isMutationRoute(route)` — an exported, unit-tested path-keyword classifier on the CLI surface that flags side-effecting routes (interim guard; superseded by the default-deny `Learner.classifyKind`).

## Out of Scope

- Source-based migration that reads the site's codebase (§24.1) — a separate on-ramp, though it may combine with shadow mode where source is available.
- In-place init and autodiscovery for repos Ever Zero can see (§24.7) — separate on-ramps.
- Learning, inferring, or replaying mutations / side-effecting writes (checkout, login, form posts); these stay on the origin or are author-defined tools.
- Authoring the explicit tools that replace observed mutation endpoints (the owner authors these; §24.1).
- The internal mechanics of the projection/render tiers, caching, and constrained decoding — defined elsewhere and consumed here, not redefined.
- Binding implementation to specific discovered data sources (§35) beyond the requirement that the copy stays fresh rather than frozen.
- Any change to how end users experience the origin while it is still being served by the origin.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design doc (§24.6 pp. 41–43, §71.3 pp. 91–92, command table p. 87, adoption-path table p. 42) and invents nothing.
- [ ] No implementation detail (specific proxy tech, diff algorithm, storage) appears in the requirements; HOW is deferred to the plan.
- [ ] The transparent-proxy guarantee (visitors see the real site unchanged) is testable and stated (FR-002, AS-1).
- [ ] The five-step loop (proxy & observe → learn → shadow-render → continuously evaluate → cut over) is fully covered by requirements.
- [ ] Mutations are explicitly excluded from replay, inference, and auto-promotion (FR-013, AS-7, Edge Cases).
- [ ] Cold-route waiting (§8.1) does not block promotion of cleared routes (FR-014, AS-8).
- [ ] PII/secret stripping and per-tenant scoping (§56, Appendix F) are required before anything enters the repo (FR-015, AS-9, NFR-005).
- [ ] Cut-over keeps the origin as fallback and preserves URLs (FR-012, NFR-006).
- [ ] Constitution constraints (facts-not-code, deterministic output, grounded content, reviewable/reversible improvement, fixed substrate) are reflected in NFRs.
- [ ] All genuine gaps are marked [NEEDS CLARIFICATION] rather than guessed.

## Clarifications

- [NEEDS CLARIFICATION: the cut-over parity bar — who sets it and its default value. The doc illustrates scores (e.g. /products 0.96, /product/:id 0.94, /search 0.71) but does not fix the threshold.]
- [NEEDS CLARIFICATION: the criteria/threshold at which a route's learned content must be replaced by a bound real data source (§35) before that route is eligible for cut-over, so the copy is "fresh, not frozen."]
- [NEEDS CLARIFICATION: fallback behaviour when a cut-over route's origin fallback is itself unreachable.]
- [NEEDS CLARIFICATION: whether the reverse-proxy front is delivered as a core capability or as a runtime-installed plugin, and where the shadow domain is hosted (owner infra vs. hosted).]
- [NEEDS CLARIFICATION: how much traffic constitutes "enough" for a route to leave cold-route status and become a learning/evaluation candidate.]

- **Implementation note (not a gap):** Today only the `0 shadow` / `0 shadow promote` CLI verb surface is shipped (FR-020–FR-022); the proxy/observe/learn/render/evaluate runtime (FR-002–FR-018) and the `0 shadow progress` / `0 shadow demote` verbs are contracted but not yet realized in code. See "Implementation Status (as shipped)" above and `research.md` "Known gaps / follow-ups".
