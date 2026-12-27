# Phase 0 — Research: Shadow-mode adoption

**Feature**: `014-shadow-mode` · **Spec**: ./spec.md · **Plan**: ./plan.md

Every decision below traces to the design doc (§24.6 pp. 41–43 / lines 2159–2210; §71.3 pp. 91–92 / lines 4946–4978; command table p. 87 / lines 4449–4452; adoption-path table p. 42 / lines 2211–2234; Appendix L pp. 127–129 / lines 7017–7245) and the constitution. Where the doc fixes no answer, the gap is marked **[NEEDS CLARIFICATION]** and a default is proposed for implementation to proceed.

---

## R1 — Proxy delivery shape: core capability vs runtime-installed plugin

**Decision**: Deliver the reverse-proxy front + observer + learner + parity scorer + cut-over controller as a **runtime-installed plugin** `@ever-zero/shadow` (token `shadow`), with only the *interfaces* living in `@ever-zero/core`. The plugin declares its required capabilities under least privilege — network access to exactly the one origin host, secrets referenced by name — and is selected by token in `ever.yml`.

**Rationale**: Constitution Principle 8 fixes only three things in the core (Vite, Nitro/h3, the kernel) and requires everything else behind a typed interface; Principle 9 requires plugins to install at runtime via the kernel's typed lifecycle and capability registry, never build-wired. Shadow mode is plainly "everything else." The doc lists the "shadow-mode proxy (§24.6)" as a deliverable of milestone M4 (line 3291) and repeatedly frames Ever Zero as runnable "behind any reverse proxy … your infra" (lines 2872, 3533, 5416), i.e. the proxy is a deployable capability, not a substrate change. Keeping interfaces in core lets the eval harness (§24.2) and the other on-ramps consume `ParityScorer`/`LearnedRoute` without depending on the plugin.

**Alternatives considered**: (a) Build the proxy into `@ever-zero/runtime` as a core capability — rejected: bakes a non-substrate choice into the core, violating Principle 8, and prevents capability-scoping the origin-host grant. (b) A standalone sidecar process — rejected: the doc says shadow mode "is not a new mechanism, it is the self-improvement loop … pointed at an incumbent" (lines 2185, 4962); a second process forks the request path the constitution wants unified on Nitro/h3.

**Resolves**: spec NFR-008 [NEEDS CLARIFICATION] (core vs plugin). Residual: *where the shadow domain is hosted* (owner infra vs hosted) is still open — see R8.

---

## R2 — The cut-over bar (parity threshold)

**Decision**: The cut-over bar is **per-route, owner-set, and eval-gated**, surfaced via `0 shadow promote <route>` which is an explicit owner action. The system ships a conservative default and **never auto-promotes**; promotion is allowed only when the live parity eval for that route is at or above the bar.

**Rationale**: The doc *illustrates* parity scores ("/products 0.96  /product/:id 0.94  /search 0.71", line 4968) and says "When a route's parity clears a bar, flip it" (line 2180) and "When a route clears the bar she cuts it over" (line 4969) — promotion is always a human verb (`0 shadow promote`, lines 4451, 4970). Constitution Principle 10 requires self-improvement to be opt-in, eval-gated, reviewable, and reversible; spec NFR-004 restates this. So the *mechanism* (owner-driven, eval-gated, reversible) is fully grounded.

**Alternatives considered**: A single global auto-promote threshold — rejected: contradicts the human-in-the-loop framing and Principle 10 (no autonomous commit until evals are trusted).

**[NEEDS CLARIFICATION]**: The doc fixes **no numeric default** for the bar — 0.96/0.94/0.71 are illustrative, not a decided threshold. The default value (and whether it is global or per-route-kind) must be confirmed by Governance before GA. Proposed interim default for implementation: a high bar (e.g. content parity ≥ 0.95 AND warm latency ≤ origin) so the safe failure mode is "route stays on origin."

---

## R3 — Fresh-not-frozen: when learned content must be replaced by a bound data source

**Decision**: Treat learned content strictly as a **bootstrap**. A data-backed route SHOULD be **bound to a real data source (§35) before it is eligible for cut-over** ("bind-before-promote"), so the served copy stays fresh rather than serving frozen, memorised responses.

**Rationale**: The doc is explicit on the principle: "Learned content is a bootstrap, not the goal. Memorising rendered responses would bake in stale data; the aim is to discover the real data sources behind the responses and bind to them (§35), so the copy stays fresh — not frozen" (lines 2204–2206; restated line 4977). Spec FR-017 and NFR-001 carry this. Constitution Principle 5 (no hallucinated/ungrounded facts) makes binding the correctness requirement, not a nicety.

**Alternatives considered**: Promote on parity alone and bind later — rejected: a route that parity-passes purely on memorised snapshots would serve stale data after cut-over, violating the fresh-not-frozen intent and Principle 5.

**[NEEDS CLARIFICATION]**: The doc states the *aim* but **no threshold or hard rule** for when binding is mandatory before a route may be promoted (e.g. all data-backed routes vs only those whose data changes within N). Proposed interim policy: static/marketing routes may promote on parity alone; routes whose extracted data is identified as backed by an upstream source (R-FR-008 call graph) must be bound first.

---

## R4 — Origin-down fallback for a cut-over route

**Decision** (proposed, not in doc): When a cut-over route is served by Ever Zero and the origin fallback is needed but unreachable, **serve the last-good shadow/Ever Zero render with provenance** rather than erroring, and surface the origin-down condition to the owner. Cut-over routes are served by Ever Zero *first* anyway (origin is the fallback path), so the common case is unaffected.

**Rationale**: The doc states cut-over keeps "origin as fallback" (lines 2181, 4969, 4971) but never describes the origin-also-down case. Cache-first (Principle 4) and stable URLs (Principle 11) argue against returning an error at a URL that must "still mean something."

**Alternatives considered**: Hard 502 on origin-down — rejected: breaks the stable-URL contract for a route Ever Zero can already render. Always-Ever Zero-never-fallback — rejected: contradicts the doc's explicit "origin as fallback" for routes still validating.

**[NEEDS CLARIFICATION]**: Fallback behaviour when the origin is unreachable is **not described in the doc** (spec Clarification 3); the above is a proposed default pending Governance.

---

## R5 — Cold-route warming threshold

**Decision**: Reuse the existing **§8.1 traffic-aware signal** rather than introducing a new counter. A route leaves "cold" status when the same traffic signal that drives prebake (§8.1) marks it as having enough observations to learn and evaluate; until then it simply waits on the origin and does **not** block promotion of cleared routes.

**Rationale**: The doc says "Cold routes simply wait until traffic teaches them (§8.1)" (lines 2181–2182) and "cold routes wait for traffic (§8.1)" (line 4971), explicitly pointing at §8.1 as the mechanism. Spec FR-014 requires cold routes not to block cut-over of cleared routes. Reusing the §8.1 signal honours "shadow mode is not a new mechanism" (line 2185).

**Alternatives considered**: A bespoke per-route hit counter inside the shadow plugin — rejected: duplicates §8.1, and the doc deliberately reuses the existing loop.

**[NEEDS CLARIFICATION]**: The exact traffic volume that constitutes "enough" is **not fixed in the doc** (spec Clarification 5); deferred to the §8.1 signal's own configuration.

---

## R6 — Parity scorer = a live §24.2 migration benchmark

**Decision**: Implement parity as a **live, continuous instance of the §24.2 migration benchmark** behind a swappable `ParityScorer` interface. Score per route over time on **content parity** (content diff + coverage) and **latency relative to origin** (warm latency vs origin SSR).

**Rationale**: The doc defines exactly this: "Every shadow render is diffed against the real origin response: a live version of the migration benchmark (§24.2) that scores per-route parity over time, rather than a one-shot corpus" (lines 2177–2178) and "live parity eval, per route, vs origin (a running §24.2)" (line 4967). §24.2 names the metrics: "Content parity … Measured by content diff and coverage" (lines 2031–2032), "warm latency 0.4× origin" (line 4906), and per-route, route-by-route comparison (lines 2021, 4905). Spec FR-010/FR-018 and NFR-007 carry this.

**Alternatives considered**: A novel structural DOM-tree diff — kept as a swappable alternative behind `ParityScorer`, but the §24.2 content-diff + coverage + latency triple is the default because the doc names it as the standing harness.

---

## R7 — Observation must be off the hot path

**Decision**: On every proxied request, **stream the origin response to the visitor first**; capture the request/response pair and upstream calls **asynchronously / best-effort** after (or in parallel with) the response. Parity scoring runs **out-of-band** against the shadow domain, never inside a visitor request.

**Rationale**: Spec NFR-007: "serving the origin while observing MUST not visibly degrade the user-facing site." The doc's first principle of the loop is "Ever Zero passes every request through to the origin and records the pair" (line 2166) — pass-through is the contract; recording is the side effect. Cache-first (Principle 4) keeps inference and scoring off the synchronous path.

**Alternatives considered**: Synchronous capture-then-forward — rejected: adds latency to live production traffic, violating NFR-007.

---

## R8 — Shadow domain hosting & owner-only access

**Decision** (proposed): The shadow domain is a **separate, owner-only origin** served by the same Ever Zero runtime (e.g. `…-shadow.<host>`, cf. `https://shop-shadow.ever.internal`, line 4960), gated so ordinary visitors cannot reach it. Owner-only gating uses the default auth provider (Better Auth, Appendix L.4) or host-level access control; the shadow renders never appear on the public origin URL space until cut-over.

**Rationale**: The doc shows the shadow domain as explicitly owner-only ("▲ shadow (owner-only) → https://shop-shadow.ever.internal", line 4960; "a private, owner-only domain that ordinary visitors cannot reach", spec FR-009). Spec NFR-005 makes owner-only access non-negotiable.

**[NEEDS CLARIFICATION]**: Whether the shadow domain runs on owner infra vs an Ever Zero-hosted domain is **not fixed** (spec Clarification 4 / NFR-008); the example `*.ever.internal` suggests a hosted convenience but the doc also stresses "any reverse proxy; your infra" (line 3533). Proposed default: owner-infra-first, hosted optional.

---

## R9 — Privacy gate before persistence (visitor class §56 + PII strip Appendix F)

**Decision**: A **PrivacyGate runs before anything is persisted** to the corpus: bucket personalised/authenticated responses by visitor class (§56), strip PII and secrets (Appendix F), and scope every observation per request and per tenant. Raw un-stripped responses are never written to durable storage.

**Rationale**: The doc: "Personalised and authenticated responses are bucketed by visitor class (§56) and stripped of PII and secrets before anything enters the repo; learning is scoped per request and never crosses tenants (Appendix F)" (lines 2208–2210; restated line 4976). Spec FR-015, NFR-005. This is a hard gate, not post-hoc cleanup.

**Alternatives considered**: Persist raw, strip at learn time — rejected: leaves PII at rest in the corpus, violating NFR-005 and the "before anything enters the repo" wording.

---

## R10 — Mutations are default-deny and never replayed

**Decision**: Classify route kind as `read | mutation | unknown`. Only clearly idempotent GET/read surfaces are `read` and learnable. Side-effecting requests (checkout, login, form posts) are `mutation`: **never replayed against the origin, never inferred from observation, never auto-promoted** — they stay on the origin or are surfaced for the owner to author as explicit tools (§24.1). Ambiguous routes default to `unknown` (excluded from replay/promotion until disambiguated).

**Rationale**: The doc is emphatic: "Reads, yes; writes, no. GET surfaces are learnable; mutations … must never be replayed against the origin, and cannot be inferred from watching — they stay on the origin or become explicit tools (§24.1)" (lines 2196–2198); "/cart is a mutation — a side-effecting POST — so it is never learned by replay and never flipped" (lines 4972–4973). Spec FR-013, AS-7, Edge Cases.

**Alternatives considered**: Infer mutation behaviour from observed responses — rejected outright by the doc; replaying a checkout would cause real side effects.

---

## R11 — Invisible call graph → response-diff fallback, combinable with source path

**Decision**: When the upstream call graph is not observable (a monolith's in-process queries), fall back to **response-diff inference**, and allow shadow mode to **combine with the source-based path (§24.1)** when source is available (the "Combined: code + traffic" adoption row).

**Rationale**: The doc: "An edge proxy sees a SPA's API calls but not a monolith's in-process database queries. Where the call graph is invisible, Ever Zero falls back to response-diff inference and the source-based path (§24.1) — the two modes combine" (lines 2200–2202; restated lines 4974–4975); adoption table "Combined: code + traffic — structure from source; priorities + behaviour from traffic" (lines 2230–2232). Spec FR-016.

**Alternatives considered**: Require an observable call graph — rejected: would exclude exactly the closed-monolith case shadow mode exists to serve.

---

## Decided-default cross-check against Appendix L (the MVP stack)

| Concern | Shadow-mode choice | Appendix L row (grounding) |
|---|---|---|
| Language/runtime | TypeScript on Node >= 24 | L.1 — "TypeScript on Node 24 (Active LTS)" |
| Server / proxy substrate | Nitro v3 (h3 v2 / Rolldown) handler | L.1 — "Nitro v3 (h3 v2 / Rolldown)"; substrate is fixed (Principle 8) |
| Build/dev | Vite 8 (Rolldown + Oxc) | L.1 |
| Agent (learning) | `AgentProvider` → AI SDK 6 + AI Gateway, `Output.object` + Zod | L.2 — hosted-first |
| Constrained decode | Not in scope (hosted path) | L.2/L.5 — "the hosted path needs neither" |
| Kit schema | Zod via Standard Schema | L.3 |
| Render / IR | json-render behind `RenderEngine`; Solid default | L.3 |
| Corpus + parity storage | unstorage (Nitro drivers) | L.4 — "One KV API across memory/FS/Redis/CF-KV" |
| Git writes (facts to `.ever/`) | isomorphic-git + Octokit | L.4 |
| CLI | oclif + Ink (`0 shadow`, `0 shadow promote`) | L.4; command table p. 87 |
| MCP surface | @modelcontextprotocol/sdk | L.4 |
| Auth (shadow-domain gating) | Better Auth | L.4 |
| Telemetry | OpenTelemetry | L.4 |
| Config | `ever.yml` (declarative, non-executable) | L.1 — "never code (§45)" |

Watch items inherited from Appendix L.5: json-render is pre-1.0 (pin + wrap behind `RenderEngine`); Nitro v3 is beta (isolate proxy behind `ReverseProxyFront`); develop on Node, deploy on Node/Bun/Deno/edge.

---

## Open clarifications carried into Phase 1 (defaults proposed, Governance to confirm)

1. **Cut-over bar default value** (R2) — doc fixes no number.
2. **Bind-before-promote threshold** (R3) — doc states the aim, no hard rule.
3. **Origin-down fallback behaviour** (R4) — not in doc.
4. **Shadow-domain hosting (owner infra vs hosted)** (R8) — not fixed.
5. **Cold-route "enough traffic" volume** (R5) — deferred to the §8.1 signal.

---

## Known gaps / follow-ups (spec ↔ code)

> Recorded here per the docs-only rule (no code/tests changed in this pass). These are the deltas between this feature's contracts and what is realized in the ever monorepo.

**G1 — Only the CLI verb surface is shipped; the feature-014 runtime is not.** The whole proxy/observe/learn/render/evaluate/cut-over loop (FR-002–FR-018) is contracted in `contracts/shadow.contract.ts` and modeled in `data-model.md`, but **none of `packages/core/src/shadow/*` or `packages/plugins/shadow/*` exists in the tree**, nor the runtime branch in `packages/runtime`. What exists is the `0` CLI verb surface (feature `005-cli-verbs`, which delivers this loop's *entry points* as FR-023/FR-024):
   - `apps/cli/src/commands/shadow/index.ts` — `0 shadow <url>` (M2 surface stub: URL validation + shadow-domain derivation; `TODO(M2)` for the `ReverseProxyFront` standup).
   - `apps/cli/src/commands/shadow/promote.ts` — `0 shadow promote <route…>` (M2 surface stub: variadic + `isMutationRoute` exclusion + `Cutover` record; `TODO(M2)` for the `CutoverController.isEligible` gate).
   - `apps/cli/test/commands/shadow-promote.test.ts` — unit test for `isMutationRoute`.
   - oclif `shadow` topic declared in `apps/cli/package.json`.
   This is a *staging* gap (the runtime is scheduled at M2), not a defect — but the spec/plan/data-model/quickstart previously read as though the runtime existed. They now carry an "Implementation Status" note; this is the source of truth for the gap.

**G2 — Verb layout is a topic, not a single file.** The plan's original structure block named `apps/cli/src/commands/shadow.ts`; the code ships an oclif **topic** directory `apps/cli/src/commands/shadow/{index,promote}.ts`. The canonical command id for promote is `shadow:promote` (feature 005 `command-surface.ts`), invoked as `0 shadow promote …`. Fixed additively in plan.md and tasks.md (T044 note).

**G3 — `0 shadow progress` and `0 shadow demote` are referenced but not built.** `quickstart.md` §2–§6 drive `0 shadow progress` (with `--parity` / `--dump-corpus`) and `0 shadow demote`; neither verb exists in `apps/cli/src/commands/shadow/`. The quickstart now flags these as "planned verb"; new tasks T055/T056 track building them. Follow-up: implement once the runtime supplies progress/cut-over state.

**G4 — Shipped mutation guard is a path heuristic, weaker than the contracted classifier.** The contract's `Learner.classifyKind` is **default-deny** (anything ambiguous → `unknown`, excluded). The shipped `isMutationRoute` only flags a fixed keyword set (`cart|checkout|login|logout|signup|account|order|payment`); a side-effecting POST on an unlisted path (e.g. `/subscribe`, `/vote`) would NOT be flagged by the surface today. This is acceptable as an interim guard *because* the surface stub does not yet replay anything, but it MUST be superseded by `classifyKind` before any real cut-over wiring lands (R10, FR-013, FR-022). Documented as FR-022; tracked at T036/T044. **Do not ship real promotion wiring on the keyword heuristic alone.**

**G5 — Fixtures path in quickstart does not exist yet.** `quickstart.md` invokes `docs/specs/014-shadow-mode/fixtures/fake-origin.mjs` and `drive-traffic.mjs`; these are created by task T008 and are not in the tree. The quickstart already annotates them "(fixture added with the impl)"; left as-is and cross-referenced to T008.

**No code or tests were modified in this pass.** All of the above are documentation alignments plus follow-up tasks.
