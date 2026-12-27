# Implementation Plan: Shadow-mode adoption

**Spec**: ./spec.md · **Repo**: ever

Shadow mode is a third on-ramp into Ever Zero (beside source migration §24.1 and in-place init §24.7). Ever Zero sits in front of a live origin as a transparent reverse proxy, serves real traffic unchanged, privately learns an Ever Zero copy from the request/response traffic, shadow-renders it on an owner-only domain, continuously diffs each render against the origin to score per-route parity (a running §24.2), and lets the owner cut routes over one by one with the origin kept as fallback (design doc §24.6; §71.3 pp. 91–92; `0 shadow` command table p. 87).

This plan covers HOW. The five-step loop — **proxy & observe → learn → shadow-render → continuously evaluate → cut over** — is "the framework's own learning loop (§14 / §8.1) pointed at an incumbent site" (§24.6, line 2185), so it reuses existing seams rather than inventing a parallel runtime.

## Technical Context

**Language / runtime**: TypeScript on Node >= 24 (Active LTS), per Appendix L.1 (Table 34). Develop on Node; deploy on Node/Bun/Deno/edge via Nitro presets (Appendix L.5 — "Develop on Node, ship on any of the three").

**Server / proxy substrate**: **Nitro v3 (h3 v2 / Rolldown)** — the fixed server substrate (Constitution Principle 8; Appendix L.1). The transparent reverse proxy is implemented as an h3 route handler / Nitro middleware using web-standard `Request`/`Response`, so the proxy is "deploy-agnostic … behind any reverse proxy" (lines 2872, 5416). **WHY**: the substrate is already the request path for every Ever Zero render; fronting an origin is a Nitro handler that proxies on the miss path and serves an Ever Zero render on a promoted route — no second server. The proxy never forks into a separate process.

**Build / dev**: Vite 8 (Rolldown + Oxc) — fixed substrate (Appendix L.1). `0 dev` runs the renderer with the shadow preview URL (command table p. 87).

**Agent**: reached only through **`AgentProvider`** (Constitution Principle 8; spec NFR-008). Default backend is **AI SDK 6 + AI Gateway (hosted-first)** with `Output.object` + Zod for structured output (Appendix L.2, Table 35). **WHY**: learning routes/data/shapes/call-graph from the corpus and proposing kit schemas is model work, and it must go through the same hosted-first adapter the rest of Ever Zero uses — the Gateway gives routing, failover, and per-request observability. Constrained decoding (XGrammar/llguidance) is only relevant on a self-hosted tier and is **not** in scope here (Appendix L.2/L.5: "the hosted path needs neither").

**Render**: shadow renders go through the existing render path — **json-render (Apache-2.0)** IR behind a `RenderEngine` provider, **Zod via Standard Schema** kit catalogs, **Solid** default renderer (Appendix L.3, Table 36). Inferred component shapes are proposed as kit schemas (§9.2; spec FR-007). **WHY**: a shadow render must be the *same* deterministic projection a cut-over route will serve (Constitution Principle 3; spec NFR-003), so parity scores compare what visitors will actually get.

**Storage**: the learning corpus, parity time-series, and route catalog are runtime artifacts, not data-repo facts. Persisted through **unstorage (Nitro drivers)** — one KV API across memory / FS / Redis / CF-KV (Appendix L.4, Table 37; line 2872). **WHY**: corpora can be large and high-churn; they belong in the runtime cache/storage tier, never in the data repo (Constitution Principle 1; spec NFR-002). Only *facts* the loop confirms (routes as config, bound data-source references, kit schema *facts*) flow into the data repo's `.ever/` via a reviewable commit (Constitution Principle 10).

**Diff / parity**: per-route parity reuses the §24.2 migration benchmark — content parity (content diff + coverage) and latency relative to origin (lines 2031–2036, 4906). Run continuously as a live instance, not a one-shot corpus (spec FR-010). Implemented as a `ParityScorer` interface so the diff algorithm is swappable.

**CLI**: **oclif + Ink** (Appendix L.4). Surface is `0 shadow <url>` and `0 shadow promote <route>` (command table p. 87, lines 4449–4452; §71.3 lines 4957, 4970). Progress (learned routes, per-route parity + latency, mutation exclusions) reported in the console (spec FR-018; §71.3 lines 4964–4968).

**Telemetry**: OpenTelemetry (Appendix L.4) — Nitro and AI SDK both emit OTel; proxy hop latency and parity scoring are traced.

**Auth / tenancy**: visitor-class bucketing (§56) and PII/secret stripping (Appendix F) gate everything before the corpus is persisted (spec FR-015, NFR-005). Default auth provider is Better Auth (Appendix L.4) where the shadow domain needs owner-only gating.

**Target / runtime**: Nitro presets (Node/Bun/Deno/edge); the proxy must front live production traffic (spec NFR-007).

**Performance & constraints**: the proxy MUST NOT visibly degrade the user-facing site (spec NFR-007). Observation (recording the pair, queuing for learning) is off the hot path — the response is streamed straight from origin to visitor; corpus capture is async/best-effort. Parity scoring runs out-of-band against the shadow domain, never in the visitor request path. Mutations (side-effecting POSTs) are never replayed, never inferred, never auto-promoted (spec FR-013).

## Constitution Check

| # | Principle | Verdict | Note |
|---|-----------|---------|------|
| 1 | Data repo is facts, never code | **PASS** | Corpus, renders, parity series live in runtime storage (unstorage), never the repo. Only confirmed facts (routes as config, kit *schemas*, bound data-source refs) enter `.ever/` via reviewable commit. Inferred component shapes/tools are technology built outside the repo (spec NFR-002). |
| 2 | Agent is the request handler, not codegen | **PASS** | Shadow render is the Agent rendering on demand from learned facts; cut-over routes are served by the Agent in front of origin, not a built static app. Learning is not a build-time emit. |
| 3 | Probabilistic planning, deterministic output | **PASS** | Every shadow render and every cut-over response is recovered to determinism at projection (json-render + constrained kit), so parity compares stable, reproducible output (spec NFR-003). |
| 4 | Cache-first; inference is the exception | **PASS** | Proxy sits in the request path before inference; promoted routes serve from render tiers/cache, origin proxy is the miss/fallback path. Cold routes warm from traffic (§8.1) rather than forcing synthesis. |
| 5 | No hallucinated facts — everything grounded | **PASS** | Learned content is grounded in observed origin responses, then bound to real data sources (§35); never a raw model assertion (spec NFR-001, FR-017). The origin is the ground truth. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Shadow renders ship as inert HTML + islands through the standard render path; the shadow domain is a normal Ever Zero render, not an iframe of the origin. No origin script is re-hosted. |
| 7 | One source, every audience — bi-modal | **PASS** | Learned routes project to HTML/Markdown/JSON/MCP like any Ever Zero route; shadow mode adds an on-ramp, not a separate human/agent artifact. |
| 8 | Everything swappable except fixed substrate | **PASS (1 flag)** | Built on Vite + Nitro/h3 + kernel; Agent via `AgentProvider`, diff via `ParityScorer`, storage via unstorage drivers — all swappable. **FLAG**: spec NFR-008 leaves open whether the proxy front is a core capability or a runtime-installed plugin — resolved in Phase 0 (default: plugin). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | If delivered as a plugin (Phase-0 decision), it is selected by token in `ever.yml`, declares its capabilities (network host = the origin, secrets by name) under least privilege, loaded by the kernel — not build-wired (Constitution Principle 9). |
| 10 | Self-improvement: reviewable, reversible, opt-in | **PASS** | Shadow mode *is* the §14 loop pointed at an incumbent. Cut-over is owner-driven (`0 shadow promote`), reversible (origin fallback retained; flip back), and gated on the parity eval clearing its bar (spec NFR-004). No autonomous promotion. |
| 11 | Stable, crawlable URLs | **PASS** | Cut-over preserves the origin's URL space; a flipped route stays addressable/crawlable at the same URL (spec NFR-006). |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS MVP runtime (milestone M4 — Interfaces & migration, lists shadow-mode proxy §24.6, line 3291). Python/Rust deferred, no contract fork (spec NFR-009). |

No unjustified violations. The single open item (proxy-as-core vs plugin) is a delivery-shape question, not a principle conflict, and is resolved in research.md with a default that satisfies Principles 8–9.

## Project Structure

Shadow mode is delivered as a **runtime-installed plugin** (default decision, see research.md R1), with thin contracts in `@ever-zero/core` so other on-ramps and the eval harness can consume the same types.

> **Implementation status:** Of the structure below, only the **CLI verb surface has shipped** — `apps/cli/src/commands/shadow/index.ts` (`0 shadow <url>`) and `apps/cli/src/commands/shadow/promote.ts` (`0 shadow promote <route...>`), registered as the oclif `shadow` topic in `apps/cli/package.json`, with the unit test `apps/cli/test/commands/shadow-promote.test.ts`. The verbs are M2 surface stubs (see `apps/cli/src/commands/shadow/index.ts` `TODO(M2)`). The `@ever-zero/core` shadow contracts (`packages/core/src/shadow/*`), the `@ever-zero/shadow` plugin (`packages/plugins/shadow/*`), the runtime branch in `packages/runtime`, and the `0 shadow progress`/`demote` verbs are **planned/target paths, not yet present in the tree**. They are listed below as the destination of Phase B–E in `tasks.md`. Note `0 shadow promote` ships as the oclif sub-command file `commands/shadow/promote.ts` (invoked `0 shadow promote …`); feature 005's command-surface registers it under the canonical id `shadow:promote`.

Target paths (✅ = shipped; ▢ = planned, not yet in tree):

```
packages/
  core/
    src/
      shadow/
        index.ts                 # re-exports the shadow contracts
        proxy.ts                 # ReverseProxyFront, ProxyObservation interfaces
        corpus.ts                # RequestResponsePair, UpstreamCall, LearningCorpus
        learn.ts                 # LearnedRoute, RouteKind (read|mutation|unknown), Learner
        parity.ts                # ParityScore, ParityScorer, CutoverBar interfaces
        cutover.ts               # RouteState, CutoverController, fallback policy
        privacy.ts               # VisitorClass binding + PiiStripper contract (Appendix F)
  plugins/
    shadow/                      # @ever-zero/shadow — the runtime-installed plugin (token: "shadow")
      package.json               #   peer: @ever-zero/core, @ever-zero/plugin
      src/
        index.ts                 # plugin manifest: provided tokens + required capabilities
        proxy-handler.ts         # Nitro/h3 handler: pass-through to origin, async capture
        observer.ts              # records pairs + upstream calls off the hot path
        privacy-gate.ts          # visitor-class bucketing + PII/secret strip before persist
        learner.ts               # corpus → routes/data/shapes/call-graph via AgentProvider
        shadow-renderer.ts       # renders learned routes on the owner-only shadow domain
        parity-scorer.ts         # default ParityScorer: content diff + coverage + latency
        cutover-controller.ts    # promote/demote a route; origin-as-fallback wiring
        storage.ts               # unstorage-backed corpus + parity time-series
  runtime/
    src/
      index.ts                   # (existing) request lifecycle; gains a shadow-aware
                                 #   branch so a promoted route serves Ever Zero, miss → origin
  plugin/                        # (existing) @ever-zero/plugin kernel SDK — unchanged, consumed
apps/
  cli/                           # (existing 0 CLI):
    src/commands/shadow/
      index.ts                   # ✅ `0 shadow <url>`            (shipped; M2 surface stub)
      promote.ts                 # ✅ `0 shadow promote <route…>` (shipped; M2 surface stub;
                                 #     exports isMutationRoute + Cutover)
    test/commands/shadow-promote.test.ts  # ✅ shipped (isMutationRoute heuristic)
    # ▢ planned: `0 shadow progress` and `0 shadow demote` verbs (quickstart §2–6)
docs/specs/014-shadow-mode/
  plan.md research.md data-model.md quickstart.md
  contracts/shadow.contract.ts   # the TS interface + Zod-sketch contract surface
```

The `.ever/` data-repo writes shadow mode performs (route config, confirmed kit schemas, bound data-source references) reuse the existing data-repo writer; **no executable file** and **no code** is ever written to the repo (Constitution Principle 1; spec NFR-002).

## Phase 0 — Research

Resolve open questions and decided defaults into `research.md` (Decision / Rationale / Alternatives). Key decisions:

- **R1 — Proxy delivery shape** (resolves spec NFR-008 [NEEDS CLARIFICATION]): core capability vs runtime-installed plugin. Default → **plugin** (token `shadow`, capability-scoped to the one origin host), satisfying Principles 8–9; core holds only the interfaces.
- **R2 — Cut-over bar** (resolves spec Clarification 1): who sets the parity threshold and its default. Grounded: doc *illustrates* 0.96 / 0.94 / 0.71 (line 4968) but fixes no number → owner-set per route with a conservative default, eval-gated (NFR-004). Mark residual as [NEEDS CLARIFICATION] if no default is decidable from the doc.
- **R3 — Fresh-not-frozen threshold** (resolves spec Clarification 2): when learned content must be replaced by a bound data source (§35) before a route is cut-over eligible. Doc states the *principle* (line 2204) but no threshold → [NEEDS CLARIFICATION], default policy proposed (bind-before-promote for data-backed routes).
- **R4 — Origin-down fallback** (resolves spec Clarification 3): behaviour when a cut-over route's origin fallback is itself unreachable — not in doc → [NEEDS CLARIFICATION], propose serve-last-good-render with provenance.
- **R5 — Cold-route warming threshold** (resolves spec Clarification 5): how much traffic leaves cold-route status, grounded in §8.1 traffic-aware prebake → [NEEDS CLARIFICATION], propose reuse of the §8.1 traffic signal rather than a new counter.
- **R6 — Parity scorer**: reuse the §24.2 benchmark (content diff + coverage + warm latency vs origin) as a live `ParityScorer`; alternative DOM-tree diff considered.
- **R7 — Observation off the hot path**: stream origin→visitor first, capture async, so NFR-007 holds.

## Phase 1 — Design

- **`data-model.md`** — entities, fields, relationships, validation: `OriginSite`, `ReverseProxyFront`, `RequestResponsePair`, `UpstreamCall`, `LearningCorpus`, `LearnedRoute` (+ `RouteKind`), `ShadowRender`, `ShadowDomain`, `ParityScore` (time-series), `CutoverBar`, `RouteState` (cut-over state machine), `MutationRoute`, `ColdRoute`, `VisitorClass`. TS interfaces with validation notes (mutation routes excluded from replay/inference/promotion; corpus persisted only post-PII-strip; learning scoped per request/tenant).
- **`contracts/shadow.contract.ts`** — the public TS interface surface plus Zod sketches: `ReverseProxyFront`, `Observer`, `Learner`, `ShadowRenderer`, `ParityScorer`, `CutoverController`, `PrivacyGate`, and the CLI surface (`0 shadow`, `0 shadow promote`). All Agent calls go through `AgentProvider`; all storage through unstorage.
- **`quickstart.md`** — how a developer exercises the feature end-to-end against a local fake origin: start shadow, drive traffic, watch learning + parity climb, attempt to promote a cleared route, confirm a mutation route is refused, confirm origin-as-fallback.

## Complexity & Risks

- **Live-traffic safety (highest)**: the proxy fronts production. A bug that degrades, drops, or rewrites origin traffic breaks NFR-007. Mitigation: pass-through is byte-faithful and on the synchronous path; all learning/scoring is async/best-effort and isolated; promoted routes have an origin fallback by construction.
- **Privacy blast radius**: persisting raw authenticated/personalised responses would leak PII across tenants. Mitigation: PII/secret strip + visitor-class bucketing is a *gate before persist* (FR-015, NFR-005), not a later cleanup; per-request, per-tenant scoping enforced in the observer.
- **Mutation misclassification**: wrongly treating a side-effecting route as a read could replay it against the origin. Mitigation: default-deny — only clearly idempotent GET/read surfaces are learnable; anything ambiguous is `unknown` and excluded from replay/promotion (FR-013).
- **Stale-copy trap**: memorising rendered responses bakes in stale data (line 2204). Mitigation: learned content is a bootstrap; bind-to-source (§35) gated before promotion (R3).
- **json-render pre-1.0 churn** (Appendix L.5): shadow renders depend on the render path. Mitigation: pin versions, wrap behind the existing `RenderEngine` adapter — shadow mode does not touch json-render directly.
- **Nitro v3 beta churn** (Appendix L.5): proxy handler rides h3 v2. Accepted, scoped risk; isolate proxy code behind the `ReverseProxyFront` interface.
- **Invisible call graph**: a monolith's in-process queries are unobservable (line 2200). Mitigation: documented fallback to response-diff inference + optional combine with source path §24.1 (FR-016) — not a defect, a stated limit.

## Progress

- [x] Phase 0 complete — `research.md` written; R1–R11 decided; residual gaps marked [NEEDS CLARIFICATION]
- [x] Phase 1 complete — `data-model.md`, `contracts/shadow.contract.ts`, `quickstart.md` written
- [x] Constitution Check passed (table above; one flag resolved by R1, no unjustified violations)
- [x] All five loop steps (proxy & observe → learn → shadow-render → evaluate → cut over) covered by contracts
- [x] Mutations excluded from replay/inference/auto-promotion in the model + contract
- [x] PII strip + visitor-class bucketing gated before any persist; per-tenant scoping enforced (in contract + data-model)
- [x] Cut-over keeps origin as fallback and preserves URLs (in contract + data-model)
- [x] Every requirement traces to the design doc; nothing invented
- [x] Ready for `/tasks` — tasks.md authored (T001–T052)

**Code realization status:**

- [x] CLI verb surface shipped — `0 shadow <url>` + `0 shadow promote <route…>` (`apps/cli/src/commands/shadow/*`) with `isMutationRoute` unit test (feature 005 FR-023/FR-024; this feature's FR-020–FR-022)
- [ ] Feature-014 runtime NOT yet realized — `packages/core/src/shadow/*`, `@ever-zero/shadow` plugin, runtime branch, `0 shadow progress`/`demote`, fixtures (tasks Phase A–E open; see tasks.md "Status" + research.md "Known gaps / follow-ups")
