# Implementation Plan: Self-building site — demand-driven route synthesis

**Spec**: ./spec.md · **Repo**: ever

> Scope: the genesis pass (seed → initial route manifest), the unmet-demand harvest +
> rollup into a versioned `.ever/demand/` ledger, and the offline synthesis pipeline that
> grows the route set from demand (harvest → cluster → grounding-check → propose →
> preview + eval-gate → commit). It also covers the route-manifest growth/retire side of the
> continuous loop. It does NOT re-specify the prebaker (`012-traffic-prerender`), the eval
> harness (`017-eval-harnesses`), the render runtime (`004-render-ir`), the preview/env
> machinery, the policy gate (`016-policy-gate`), or the self-improvement commit scaffolding
> (`013-self-improvement`) — it integrates with each. Everything traces to the design doc
> (Exec contrast box; §8.1; §14; §52) and the constitution;
> nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L.1) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS; one ecosystem for Agent + web + CLI (§43). Constitution Principle 12: the MVP ships a single complete TypeScript runtime. The genesis/harvest/synthesis passes are offline Node code; the synthesized output is data, not a language runtime. |
| Where it lives | **`packages/runtime/src/demand` (serve-time harvest + the shared shapes) + `packages/plugins/self-building` (`@ever-zero/plugin-self-building`, the offline synthesis pipeline)**; the loop scaffolding is `013-self-improvement` | §8.1: harvesting is a side-effect of the request path (runtime); synthesis is an *offline* pass (§8.1 "An offline synthesis pass runs a short pipeline"). §14: genesis is the first turn of the self-improvement loop. Constitution Principle 8: everything but the fixed substrate is a plugin. **AS SHIPPED**: the offline pass lives under `packages/plugins/self-building/` (not `packages/self-building/`); the shared harvest/synthesis shapes are OWNED by `@ever-zero/runtime` and re-exported by the plugin (NFR-008, M0 seam). |
| Demand artifact | **A versioned, diffable rollup committed under `.ever/demand/`** (the unmet-demand ledger) alongside `.ever/traffic/` | §8.1: "the unmet-demand stream rolled into a `.ever/demand/` ledger alongside the traffic rollup (§13)." §52 Table 26 cites `.ever/demand/`. Constitution `.ever/` is committed, reviewable repo data. |
| Route manifest | **The authoritative route set committed to `.ever/` as data** (URL/pattern + intent + grounding query + kit/island layout per entry) | §14 genesis: "committed to `.ever/` as a route manifest." §8.1: synthesis "commits it to the route manifest in `.ever/`." §11 ("A route manifest. The framework maintains the authoritative set of valid routes"). Principle 1: facts not code, Principle 11: stable URLs. |
| Harvest signals | **404/route-miss · no-result internal search · agent (MCP) request for an absent resource · low-faithfulness render** | §8.1 opening: these four are the unmet-demand signals named verbatim. Low-faithfulness comes from the eval scores (§9.1); MCP requests from the protocol layer (`009-interface-protocols`). |
| Demand source | **Own request log by default; OPTIONAL host analytics (zone analytics / VPS access logs) normalized to one in-repo summary** | §8.1: "The runtime's own request log is the default source … normalised into the same in-repo summary, so the prebake logic is identical on every target (§15.3)." NFR-007. |
| Clustering | **Semantic clustering of demand entries (embedding/similarity over normalized intents)** — backend swappable | §8.1: "clusters semantically related misses." The embedding/similarity backend is a HOW (deferred to Phase 0); it MUST be deterministic-enough for a reproducible offline pass. [NEEDS CLARIFICATION: the doc names no specific clustering/embedding method.] |
| Grounding check | **Run the cluster's candidate intent against the actual grounding data via the existing grounding/retrieval path; faithfulness-judge decides yes/no** | §8.1: "can the real grounding data answer this faithfully?" Reuses grounding (§5/Principle 5) + the faithfulness judge (§9.1 / `017-eval-harnesses`); this feature consumes them, does not reimplement. |
| Gate | **Per-proposal immutable preview render + eval scores (faithfulness, policy, a11y, link integrity); reviewed-PR by default, autonomous where evals trusted** | §8.1: "eval-gate + preview → commit." §14 Gate: "golden-snapshot evals + A/B; reject regressions; safety invariants hold." §52: gated, preview-rendered, reversible. Principle 10. Synthesis gets a *stricter* gate than prebake (FR-011). |
| Schema | **Standard Schema (Zod default)** for the ledger entry, route-manifest entry, route proposal, and content gap | Constitution baseline (Standard Schema / Zod). The data shapes are validated; the descriptors are declarative data, not executable config. |
| Storage | **None of its own beyond committed files.** The request path *appends* raw demand events to a spool; an offline rollup folds them into `.ever/demand/`. Synthesis reads committed demand + committed data and writes a proposed manifest diff. | §8.1: "It writes a rolled-up summary back into the data repo on a schedule." NFR-006: offline passes never reach a production DB; reproducible from the repo (Principle 4). |
| Scheduling | **Offline: at build/warm time and on a schedule** (genesis is eager-on-bootstrap; harvest rollup + synthesis are scheduled, traffic-driven thereafter) | §8.1: "eager-on-bootstrap, traffic-driven thereafter"; "writes a rolled-up summary … on a schedule." §41/§60 background tail-build is the same machinery. |
| Testing | **Vitest** (unit over genesis/clustering/grounding-check/gate-routing; golden fixtures for the harvest→cluster→propose pipeline and the viable/unviable branch) | Vite-native runner consistent with the substrate (Appendix L.1). The "demand creates a grounded route, never a thin page" claim is what these tests must prove. [NEEDS CLARIFICATION: the doc names no specific unit-test runner; Vitest chosen for substrate consistency.] |
| Performance & constraints | The request path only **appends** a demand event (cheap, fire-and-forget — like `observe`, §73.1 parallel); all clustering/grounding/synthesis is **offline**, never per-request. Synthesis is **anomaly/rate-gated** so manufactured demand can't trigger creation. | §8.1: harvesting is a serve-time side-effect; synthesis is an offline pass. Research-brief abuse note → FR-016. Constitution Principle 4 (cache-first; inference is the exception — synthesis is not on the request path). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the grounding/retrieval interface and the route-manifest type are core contracts the genesis/synthesis passes read against; imported as **types** (the synthesis plugin carries no vendor dependency). (§65.3; Principle 8.)
- The **eval harness** (`017-eval-harnesses`, a resolved provider) — synthesis *calls* it to score a proposal (faithfulness/policy/a11y/link integrity) and as the grounding-check's faithfulness judge. This feature consumes it; it does not implement it.
- The **preview/environment** capability — synthesis requests one immutable preview render per proposal as the gate surface. Integration point, not owned here.
- The **traffic/demand rollup** path (§8.1/§13) — the demand ledger is committed alongside the traffic rollup; the rollup machinery is shared.
- A Standard-Schema validator (Zod default) — validates the ledger entry, manifest entry, proposal, and gap shapes.

This feature deliberately does **not** depend on: a specific embedding/clustering vendor (a swappable Phase-0 choice), the prebaker, the renderer, the deploy target, or the console UI. It emits **data** (a ledger, a manifest diff, gap logs) the rest of the system consumes.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The route manifest, demand ledger, and synthesized-route descriptors are declarative `.ever/` data (URL + intent + grounding query + layout reference). No generated component code is committed; the kit/island assets the layout references are kit-layer build inputs, not facts (NFR-001). |
| 2 | Agent is the request handler | **PASS** | Synthesized routes are served by the same Agent/render runtime (the descriptor gives it an intent + grounding query); synthesis adds *what intents exist*, never a static-codegen path. Harvest is a serve-time side-effect, not a parallel handler (NFR-005). |
| 3 | Probabilistic planning, deterministic output | **PASS** (boundary) | Clustering/proposal are probabilistic planning; the *output* (a route descriptor + its render) passes the same constrained-decoding/projection gate as any render. Synthesis introduces no new probabilistic-output path; the gate is reused (FR-009). |
| 4 | Cache-first; inference is the exception | **PASS** | All clustering/grounding/synthesis is **offline**, never per-request; the request path only appends a cheap demand event. Synthesis reads committed demand + committed data, never a production DB (NFR-006). |
| 5 | No hallucinated facts — grounded | **PASS** | A route is synthesized ONLY when the real grounding data can answer its intent faithfully; unbacked demand → a content gap, never a page (FR-005, FR-007, NFR-002). The loop never fabricates what a page asserts; provenance = the grounding query (FR-013). |
| 6 | Sandboxed execution — no iframes | **NA** (boundary) | A synthesized route's render is held to the same policy/sandbox gate as model output (`016-policy-gate`); this feature opens no bypass and introduces no iframe. |
| 7 | One source, every audience | **PASS** | Unmet demand includes **agent (MCP) requests for absent resources** — synthesis grows the route set for agents and humans alike from one manifest; a synthesized route projects bi-modally like any route (FR-002, FR-006). |
| 8 | Everything swappable except the fixed substrate | **PASS** | Harvest + synthesis ship as kernel plugins; the clustering/embedding backend and the demand source are swappable behind interfaces. No vendor is baked in. |
| 9 | Plugins install at runtime, never build-wired | **NA** | Inherited from the kernel (`001-plugin-kernel`); this feature's plugins follow it. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | Every shape change is opt-in, eval-gated (faithfulness + policy + a11y + link integrity), preview-rendered, versioned, reversible, reviewed-PR-first; autonomous only where evals trusted. Route synthesis is held to a *stricter* gate (FR-010, FR-011, NFR-003). |
| 11 | Stable, crawlable URLs | **PASS** | Generation happens behind a stable URL space; a synthesized route is a real addressable/crawlable URL in the manifest. Indexing/sitemap promotion is gated (NFR-004; FR-012 clarification). |
| 12 | TypeScript first; one spec | **PASS** | Genesis/harvest/synthesis ship as part of the single TypeScript runtime; the ledger/manifest/proposal contracts are authoritative and MUST NOT be forked by later language runtimes. |

**Violations / gates:** none. No principle is violated. The genuine open items are clarifications (synthesis-gate strictness; indexing of new routes; PII/abuse policy; near-duplicate handling; terminology), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo (per §43/§65.3; §8.1 `.ever/demand/`; §14 route manifest). Harvest lives in the runtime (serve-time); the offline synthesis pipeline is its own plugin.

The tree below is the AS-SHIPPED layout (it supersedes an earlier draft that placed the plugin at `packages/self-building/` and split `ledger/ledger.ts` + `synthesis/gap.ts`). The shipped reality: the plugin is under `packages/plugins/self-building/`, the unviable→gap branch lives in `synthesis/propose.ts` (not a separate `gap.ts`), the `.ever/` read/write is a `store.ts` `EverStore` seam (not `ledger/ledger.ts`), and three modules the draft omitted now exist (`pipeline.ts`, `config.ts`, `seams.ts`).

```
packages/
  runtime/                              # @ever-zero/runtime — request path; harvest is a serve-time side-effect
    src/
      demand/
        harvest.ts                      # DemandHarvester + module-level harvest(); append-only, fire-and-forget
        signals.ts                      # the 4 unmet-demand signals + normalizeIntent + resolved-hit (§8.1)
        spool.ts                        # DemandSpool (optionally bounded ring); cheap append, no per-request work
        contracts.ts                    # the SHARED shapes (DemandEvent, ..., RouteManifestEntry) + guards (NFR-008)
        index.ts                        # demand barrel (re-exported from the @ever-zero/runtime top-level barrel)
    test/
      demand-harvest.test.ts            # (shipped name; the plan draft called this harvest.test.ts)
      demand-traffic-improvements.test.ts

  plugins/
    self-building/                      # @ever-zero/plugin-self-building — the offline genesis + synthesis pipeline
      package.json                      # deps: @ever-zero/core, @ever-zero/plugin, @ever-zero/runtime; ever.{provides:[],needs:{net,secrets}}
      src/
        index.ts                        # plugin entry (definePlugin): registers the `0 synthesize` CommandContribution
        pipeline.ts                     # SelfBuildingPipeline (the assembled SynthesisPipeline) + PipelineDeps + assertPipelineDeps
        config.ts                       # tunable policy thresholds + named defaults + resolveConfig/validateConfig (FR-019)
        seams.ts                        # the 5 typed swap-points + deterministic defaults + DEFAULT_SEAMS/resolveSeams (FR-020)
        store.ts                        # the EverStore seam + InMemoryEverStore default (FR-023)
        contracts.ts                    # re-export of runtime shapes + offline-only shapes (SeedData, GateResult, seams)
        genesis/
          genesis.ts                    # seed data -> seed IA -> initial route manifest (§14 genesis; FR-001)
          seed-ia.ts                    # derive the routes the seed data obviously implies (SeedIaOptions overrides)
        ledger/
          rollup.ts                     # fold spooled demand events into the versioned .ever/demand/ ledger (§8.1)
          scrub.ts                      # PII-scrub before commit ([NEEDS CLARIFICATION] classifier -> security pass)
        synthesis/
          cluster.ts                    # semantic (token-Jaccard default) clustering of related demand misses (§8.1)
          ground-check.ts               # "can the grounding data answer this faithfully?" (fail-closed; §8.1)
          propose.ts                    # proposeOrGap: viable -> RouteProposal; unviable/below-floor -> ContentGap (FR-006/007/017)
          anomaly.ts                    # rate/anomaly-gate vs manufactured demand (FR-016; [NEEDS CLARIFICATION])
        gate/
          gate.ts                       # per-proposal: immutable preview + eval scores; admit/reject; fail-closed (FR-008/009)
          autonomy.ts                   # stricter bar for route CREATION vs prebake/IA tweak (FR-011)
          commit.ts                     # accepted -> reviewable route-manifest data diff (reviewed-PR default) (FR-010)
        manifest/
          route-manifest.ts             # the authoritative .ever/ route set: find/grow/retire helpers (data) (§11, §14)
        shape/
          propose-shape.ts              # continuous loop: route set / IA / composition / island / rendering (FR-012)
      test/
        genesis.test.ts
        cluster.test.ts
        grounding-and-propose.test.ts   # the viable->route / unviable->gap branch (the core guardrail)
        gate-commit.test.ts
        rollup.test.ts
        seams.test.ts
        shape-and-todos.test.ts
        hardening.test.ts               # fail-closed + anomaly + adversarial coverage
        pipeline-e2e.test.ts
        helpers.ts

# Data-repo artifacts this feature reads/writes (committed; NOT code) — via the EverStore seam (FR-023):
.ever/
  demand/                               # the unmet-demand ledger (versioned, diffable) (§8.1, §52)
  routes/                               # the route manifest (URL + intent + grounding query + layout) (§11, §14)
  gaps/                                 # logged content gaps for the operator (FR-007)
# (the git-backed EverStore that physically writes these is TODO(M2); the in-memory default backs tests + the offline pass today)

apps/e2e/
  test/self-building.e2e.test.ts        # cross-package e2e exercising @ever-zero/plugin-self-building end-to-end

docs/specs/028-self-building-routes/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    self-building.ts                    # TS interfaces: DemandEvent, DemandLedger, RouteProposal, RouteManifestEntry,
                                        #   ContentGap, GroundingCheck, SynthesisPipeline (the public shapes)
    demand-ledger.schema.json           # JSON Schema for a .ever/demand/ ledger entry (data, reviewable)
    synthesis-gate.policy.md            # the gate/autonomy policy shape: stricter gate for route CREATION
```

Notes:
- **Harvest (serve-time) and synthesis (offline) are deliberately split.** §8.1 makes harvesting a side-effect of the normal request path and synthesis "an offline synthesis pass" — the request path must stay cache-first (Principle 4), so it only appends a demand event.
- The route descriptor is **data**: `{ url, intent, groundingQuery, layout }`. The `layout` is a *reference* to a kit/island composition (§9.2), not committed component code (Principle 1, NFR-001).
- Genesis and steady-state synthesis are the **same loop**; `genesis/` is just the no-traffic entry point (FR-018, §14).
- **Registration as shipped**: the offline pass is now a REALIZED, creds-free self-improvement **loop stage** — `synthesisLoopStage(deps)` (`pipeline.ts`, name `self-building:synthesis`) returns a concrete `LoopStage` (`{ name, run() }`) whose idempotent `run()` drives the full pass (`runSynthesis`), exported so a kernel/scheduler can register and drive it directly. The plugin's `index.ts` ALSO contributes the pass as the **`0 synthesize` `CommandContribution`** on `CommandPoint`, now a thin MANUAL TRIGGER that builds the same `LoopStage` and runs one turn. What is still deferred is ONLY the migration to a *typed kernel loop-stage registration point* (`013`); the typed `LoopStage` shape lives in `seams.ts`, and the migration is a registration change only, with no change to the stage, pipeline, or its seams (FR-024, TODO(M1) — registration-point only).
- **The shared shapes are owned by `@ever-zero/runtime`** so the serve-time harvest compiles standalone; `@ever-zero/plugin-self-building` re-exports them and adds the offline-only shapes. When `@ever-zero/core` publishes the shared 028 contract, both the runtime mirror and the plugin re-export collapse to one `@ever-zero/core` import (TODO(M0), NFR-008).
- **`.ever/` is reached through the `EverStore` seam** (`store.ts`), with `InMemoryEverStore` the default. The PR-vs-direct write decision is now REALIZED at the filesystem/git level creds-free: `createFsManifestWriter` (`seams.ts`, `id: 'fs'`, injectable `FsLike`/`nodeFs`) writes `.ever/routes/manifest.json` directly in `autonomous` mode and stages an un-merged `.ever/proposals/<slug>.json` in `reviewed-pr` mode (the data diff IS the review surface) — no live Git creds. Only the live-Git-creds, PR-OPENING writer (`id: 'git-pull-request'`) and a fully git-backed `EverStore` that commits these paths as Git diffs remain TODO(M2) behind the same interfaces (FR-023, FR-020).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §8.1/§14/§52):

1. **Harvest signal taxonomy** — the exact four unmet-demand signals and where each is captured (404/route-miss at routing; no-result search at the search path; agent-absent-resource at the protocol/MCP layer; low-faithfulness from eval scores). (§8.1.)
2. **Ledger shape & rollup cadence** — what a `.ever/demand/` entry records (normalized intent, signal kind, count, recency, exemplars), how the request-path spool folds into it offline, and the commit cadence. (§8.1; §13.)
3. **Clustering method** — semantic clustering of normalized demand intents; deterministic-enough for a reproducible offline pass; backend swappable. [Decision + the embedding/similarity choice; the doc names none.]
4. **Grounding check** — how a cluster's candidate intent is run against the real grounding data and judged faithful (reusing grounding + the faithfulness judge); the yes/no boundary that routes to a proposal vs a gap. (§8.1; §9.1.)
5. **Proposal shape** — a route proposal = URL + intent + grounding query + kit/island layout; how the layout references §9.2 kit/islands without committing code. (§8.1; Principle 1.)
6. **Gate & autonomy** — per-proposal immutable preview + eval scores; the *stricter* gate for route CREATION vs prebake/IA tweak; reviewed-PR-first then autonomous. (§8.1; §14; §52; FR-011.)
7. **Genesis** — deriving the seed IA from minimal seed data as the loop's first turn; what "the routes the data obviously implies" means concretely. (§14; §8.1 bootstrap.)
8. **Abuse & privacy posture** — anomaly/rate-gating against manufactured demand and PII-scrubbing before commit; what is decided here vs deferred to the security pass. (Research-brief open questions; §24/§56.)
9. **Demand-source normalization** — own request log vs host analytics, normalized to one in-repo summary so synthesis is target-identical. (§8.1; §15.3.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §8.1/§14/§52 as TS-ish interfaces: `SeedData`, `RouteManifest` + `RouteManifestEntry`, `DemandEvent` (+ the four signal kinds), `DemandLedger`, `DemandCluster`, `GroundingCheck`, `RouteProposal`, `ContentGap`, `ShapeChange`, `GateResult` — plus validation rules (viable→route / unviable→gap; shape grows under a gate / content changes under review; manifest/ledger are `.ever/` data; anomaly-gating; PII-scrub).
- **`contracts/`**:
  - `self-building.ts` — the typed `SynthesisPipeline` surface (`harvest`, `rollup`, `cluster`, `groundCheck`, `propose`, `gate`, `commit`) + the data shapes (`DemandEvent`, `DemandLedger`, `RouteProposal`, `RouteManifestEntry`, `ContentGap`).
  - `demand-ledger.schema.json` — JSON Schema for a `.ever/demand/` ledger entry (data, reviewable, PII-scrubbed), with the four signal kinds enumerated.
  - `synthesis-gate.policy.md` — the gate/autonomy policy shape: the eval bar a proposal must clear, the per-proposal preview requirement, and the *stricter* gate for route CREATION vs prebake/IA tweak (reviewed-PR-first).
- **`quickstart.md`** — how a developer exercises the feature once built: seed a minimal repo → run genesis → see the initial route manifest in `.ever/` → replay unmet-demand events → roll up the `.ever/demand/` ledger → run synthesis → assert a viable cluster yields a grounded route (preview + evals + manifest diff) and an unviable cluster yields a content gap (no page) → verify a manufactured spike does not create a route.

## Complexity & Risks

- **The viable/unviable boundary is the load-bearing guardrail.** FR-005/FR-007 demand that a cluster the data *cannot* back becomes a logged content gap, never a page — this is the anti-thin-content (anti-programmatic-SEO-penalty) invariant. A weak grounding check that admits unbacked routes silently turns Ever Zero into the very template-injection pattern §8.1 forbids. Mitigation: golden fixtures with deliberately unbacked clusters that MUST route to a gap, and a faithfulness floor on the proposal eval.
- **"Shape, not truth" is a subtle line.** FR-013 lets the loop grow routes/IA autonomously (under a gate) but forbids it from changing what a page *asserts* unreviewed. Conflating a route descriptor (shape, gateable) with a content edit (truth, reviewed) would let the loop quietly change claims. Mitigation: a route proposal carries only `{url, intent, groundingQuery, layout}` — no asserted facts; the *facts* come from the grounding query at render time, never baked into the descriptor.
- **Request-path cost.** Harvesting must not slow the cache-first request path (Principle 4). Mitigation: the request path only appends a demand event (fire-and-forget, like `observe`); all clustering/grounding/synthesis is offline.
- **Manufactured demand → forced creation.** An attacker spamming fake demand could push a cluster over a naive threshold and force a malicious-looking route. Mitigation: anomaly/rate-gating (FR-016) plus the *stricter* route-creation gate (FR-011) plus PII-scrubbing — but the exact thresholds/classifier are a `[NEEDS CLARIFICATION]` deferred to the security pass.
- **Five genuine clarifications (doc/brief gaps):**
  - *Indexing of new routes* — `noindex`-until-threshold then sitemap promotion is an open design question (research brief).
  - *Synthesis-gate strictness* — stricter gate for route CREATION is recommended by the brief but not fixed by the design text.
  - *PII/abuse policy* — flagged for the security pass (§24/§56), not designed here.
  - *Near-duplicate synthesized routes* — collision/merge/IA-restructure handling not pinned by the doc.
  - *Terminology* — "self-building" umbrella vs headline; this plan assumes §14-as-umbrella (option (a)).

## Progress

- [x] Spec read; all FR/NFR/CON traced to §8.1 / §14 / §52 / Exec contrast box or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 9 decisions recorded with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 5, 10, 11, 2 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Genesis proven: minimal seed → initial route manifest committed via the `EverStore` seam (no human page tree) — `genesis/*` + `genesis.test.ts`
- [x] Four unmet-demand signals harvested into a versioned `.ever/demand/` ledger — `runtime/src/demand/*` + `rollup.ts` + `demand-harvest.test.ts`/`rollup.test.ts`
- [x] Viable cluster → grounded route (preview + evals + manifest diff); unviable cluster → content gap (no page) — `synthesis/*` + `gate/*` + `grounding-and-propose.test.ts`/`gate-commit.test.ts`
- [x] A synthesized route carries exactly URL + intent + grounding query + kit/island layout — `propose.ts`/`commit.ts` (asserts no facts)
- [x] Shape grows under a gate; content/claims change only under review (the §52 invariant proven) — `shape/propose-shape.ts` + `shape-and-todos.test.ts`
- [x] Route CREATION held to a stricter gate than prebake/IA tweak — `gate/autonomy.ts` (`routeCreationFaithfulnessBar` >= floor, reviewed-PR default)
- [x] Manufactured-demand spike does NOT trigger route creation; ledger PII-scrubbed before commit — `synthesis/anomaly.ts` + `ledger/scrub.ts` + `hardening.test.ts`
- [x] No generated component code committed to the data repo (`.ever/` stays facts/descriptors only) — descriptors + `LayoutRef` references only
- [x] **(additive)** Policy thresholds named + validated + overridable (`config.ts`, FR-019)
- [x] **(additive)** Five spec-open decisions realized as typed swap-points with deterministic defaults (`seams.ts`, FR-020)
- [x] **(additive)** Fail-closed grounding/gate hardening (`ground-check.ts`/`gate.ts`, FR-021)
- [x] **(additive)** `EverStore` seam + in-memory default; creds-free filesystem PR-vs-direct `ManifestWriter` (`createFsManifestWriter`) realized; live-Git-creds writer + git-backed store TODO(M2) (FR-023, FR-020)
- [x] **(additive)** Offline pass realized as a creds-free `LoopStage` (`synthesisLoopStage`/`SYNTHESIS_LOOP_STAGE_NAME`) AND surfaced as the `0 synthesize` command (a manual trigger over the same stage); only the typed kernel loop-stage *registration point* is TODO(M1) (FR-024)
- [x] **(additive)** Engagement-driven indexing promotion realized creds-free (`engagementThresholdPolicy`/`createEngagementThresholdPolicy`/`promoteManifestIndexing`); noindex-until-threshold-then-promote loop step is now real (FR-020 seam 3)
- [ ] Five `[NEEDS CLARIFICATION]` items routed to Governance / the security pass — the SHAPES are pinned by `seams.ts`/`config.ts` and three now have a working creds-free DEFAULT backend (indexing promotion, fs PR-vs-direct write, loop stage); the VALUES/classifiers (anomaly threshold + classifier, route-creation higher bar, indexing threshold, near-duplicate reject-vs-merge, terminology) remain open — see research.md "Open items" and "Known gaps / follow-ups"
- [ ] Creds/embedder-GATED remainders only: the live-Git-creds PR-OPENING `ManifestWriter` + fully git-backed `EverStore` (M2), the kernel loop-stage typed *registration point* (M1), and the embedding-cosine clustering / semantic-overlap near-duplicate backends (M1, each needs an injected embedder, CON-001) — deferred, documented as TODOs at their seam sites
