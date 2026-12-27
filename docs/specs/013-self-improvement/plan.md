# Implementation Plan: Self-improvement loop, teaching journal & replay

**Spec**: ./spec.md · **Repo**: ever

> **Feature key**: `013-self-improvement` · **Product**: framework · **Status**: Draft
> **Grounding**: design doc §14 (the self-improvement loop — incl. "What the loop may propose — the flexible dimensions" and "Bounded autonomy over shape, not truth"), §8.1 (demand harvesting → new routes; the demand ledger), §38.1 (teaching journal as replayable history), §38.2 / Table 31 (`0 replay`, `0 loop`, `0 review`), §52 / Table 26 (what "improves itself" means — v2: "it tunes its delivery, grows its structure, and fills its gaps — never fabricates its truth"), §62 (environments, previews & the ops CLI), §76.4 (operating the loop safely), §76.5 (budgets / denial-of-wallet), §15.2 (observability / replayable traces), §13.1 / §45 (the `.ever/` layout, pp. 29 & 62), Appendix C.5 / Listing 9 (a self-improvement edit), Appendix L (the decided MVP stack), §28 / §44-M5 (autonomy bar "still genuinely open", pp. 47 & 61), Constitution Principles 10, 5, and 11. Every requirement below traces to one of these anchors; nothing is invented. Genuine gaps are carried as **[NEEDS CLARIFICATION]**.
>
> **v2 — self-building**: this plan now also covers the *gated shape-growth* arm of the loop (route synthesis, IA/internal-linking, page composition, island selection, render-tier reassignment, content-gap flagging). The route-synthesis & continuous-re-research **engine** itself is feature **028-self-building** (§8.1/§14); 013 consumes it and governs how its proposals pass the journal, gate, preview, autonomy, and rollback. Cross-referenced new-band specs: **028-self-building** (the engine), **012-traffic-prerender** (demand ledger / traffic rollup), **017-eval-harnesses** (the gate), **010-deploy-targets** (preview/promote/rollback + redirects), **004-render-ir** / **016-policy-gate** (the grown shape projects safely). The broader v2 spec band is **025–034**.

---

## Technical Context

| Aspect | Choice | Why (traced to Appendix L / constitution) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1: latest LTS, above Vite 8's floor. Constitution §12: a single, complete TS runtime end-to-end; Python/Rust deferred and must not fork the contract. The loop, journal, and replay are all TS. |
| **Build / dev (fixed substrate)** | **Vite 8** (Rolldown + Oxc) | Appendix L.1 + constitution §8. Replay re-renders through the same build/dev tool the runtime uses; no separate codegen step (constitution §2). |
| **Server substrate (fixed)** | **Nitro v3 / h3 v2** | Appendix L.1 + constitution §8. The offline loop and replay run as Nitro tasks / CLI processes; preview environments are Nitro deployments at unique URLs (§62). |
| **Agent / model + routing** | **AI SDK 6 + AI Gateway** behind `AgentProvider` | Appendix L.2 (hosted-first). Replay re-runs journalled intents through the same `AgentProvider`; `0 replay --model` swaps the model field of the Agent (constitution §2: the model is one swappable field). Gateway gives routing/failover/observability per request. |
| **Structured output** | **AI SDK 6 `Output.object` + Zod** | Appendix L.2: the v6 path; journal entries, proposals, and eval justifications are produced and validated as structured objects, never free-form. |
| **Journal / artifact validation** | **Zod via Standard Schema** | Appendix L.3. The journal entry, replay run, and improvement-proposal artifacts are diffable JSON validated by a Zod/Standard-Schema sketch (this plan's contracts). Standard Schema keeps the validator swappable (Valibot/ArkType). |
| **Storage of journal & learned state** | The **data repo** under `.ever/journal/`, `.ever/instructions.md`, `.ever/state.json` — committed via the **`GitProvider`** (`isomorphic-git` + Octokit) | Constitution §1 + FR-001/029, §13.1 / Appendix C.1. The journal and learned state are *facts about how the site was taught* — data, never code. `isomorphic-git` is pure-JS, runs in Node and at the edge (Appendix L.4); Octokit opens the loop's PR on hosted GitHub. |
| **Traffic / eval / trace signals** | Read from `.ever/traffic/` (feature 012), `.ever/evals/` (feature 017), and generation traces (§15.2) — **consumed, not defined here** | FR-014 / §52 Table 26: the loop observes only signals already recorded in the repo and traces. This feature is a *consumer* of those subsystems. |
| **Demand signal (self-building)** | Read the unmet-demand ledger from `.ever/demand/` (route-misses, no-result searches, agent requests for absent resources, low-faithfulness renders) — **consumed from features 012-traffic-prerender / 028-self-building** | FR-031/032/033 / §8.1 Table 26 (v2 row "what was wanted but missing"). The loop's `observe` stage adds the demand ledger and the link-graph/IA analysis to its read-only signal set. |
| **Route-synthesis & re-research engine (self-building)** | The harvest → cluster → ground-check → propose → preview/gate → commit pipeline and the continuous re-research scan — **defined in feature 028-self-building, consumed here as a `ShapeProposer` seam** | FR-031–034 / §8.1/§14. 013 does not implement the harvesting/clustering/IA-derivation; it governs the engine's emitted proposals through the journal, gate, autonomy, and rollback. |
| **Route manifest / IA (grown shape)** | Written into the data repo under `.ever/` (route definitions + grounding query per route + link-graph/IA description) — **data, never code** | FR-038 / Constitution Principle 1. Grown shape is a diffable, reviewable, reversible repo artifact like the journal; validated by a Zod/Standard-Schema shape (this plan's contracts). |
| **Stable-URL contract through restructure** | Redirects / canonicals emitted via the deploy/alias layer (feature **010-deploy-targets**) when an IA restructure changes an indexed URL | FR-036 / Constitution Principle 11. A restructure that would orphan/break a crawlable URL is blocked at the gate; surviving URLs keep meaning across shape growth. |
| **Eval gate** | The **render-quality harness** (golden-snapshot diffs + faithfulness + policy invariants; LLM judge advisory) from feature **017** | FR-022 / §76.4: "the eval gate is the render-quality harness (§76.1), not the trajectory one." An LLM judge MAY advise but MUST NOT be the sole gate. Defined elsewhere; invoked here as the gate. |
| **Previews / promote / rollback** | **`0 deploy` / `0 promote` / `0 rollback` / `0 alias`** + immutable `ever.output/` from feature **010** | FR-019/025/026 / §62: promotion and rollback are alias re-points at an already-rendered immutable artifact — no rebuild, no code redeploy. Consumed here as the review/promote/rollback mechanism. |
| **Autonomy budget / ceilings** | Per-client & per-route **budget caps** + the same **tool-call / file-touch ceilings** that bound any agent run (§76.5, §38.2) | FR-028 / NFR-008. On a cap breach the runtime degrades to the cheap-tier default and emits a traced anomaly event — never a silent failure. The loop is "an agent run" so it inherits the agent ceilings. |
| **CLI** | **oclif + Ink** | Appendix L.4. `0 replay`, `0 loop`, `0 review` are oclif verbs (§38.2 / Table 31); their in-session equivalents are slash commands in the Ink console (feature 006, §39.1). |
| **Observability** | **OpenTelemetry** | Appendix L.4. Each generation already records full provenance (resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — §15.2); the loop reads those traces and a proposal/landed change is reproducible & replayable (NFR-007). |
| **Testing** | **Vitest** (Vite-native) for unit/contract; golden-fixture data repos for replay determinism | Vite 8 substrate → Vitest is native. Replay determinism is asserted by replaying the same journal twice and on two models and comparing resolved end state + reported eval scores. |
| **Target / runtime** | Portable across Nitro presets (Node, Bun, Deno, Workers, edge); Apache-2.0 framework only | NFR-010 / §15.3: lives in `packages/runtime` + `apps/cli`; MUST NOT depend on the hosted platform, though the hosted target wires the loop on by default (§15.3a). |
| **Performance & constraints** | The loop runs **offline** (the slowest loop, "hours to days" — §75.1); it never sits in the request path and never blocks serving. Replay is a bounded batch over N journal entries. Budget- and ceiling-bounded so it "cannot run away" (§38.2). | §75.1 / §76.5: improvement is an across-deploys cadence, gated and committed; it is not a hot-path concern. |

**Non-goals carried from spec** (consumed here, defined elsewhere): the teaching verbs / agentic console that *issue* and *interpret* teaching commands (feature 006, §24.4/§39); the traffic-rollup & prebake/promotion machinery and the demand ledger (feature 012, §8.1); the **demand-driven route-synthesis & continuous-re-research engine** — harvest → cluster → ground-check → IA-derivation (feature **028-self-building**, §8.1/§14), consumed here via a `ShapeProposer` seam; the eval harness internals — how golden snapshots, rubrics, faithfulness & LLM-judge evaluators are built (feature 017, §9.1/§76.1); the environments / ops CLI & preview infra `0 deploy/promote/rollback/alias`, redirect/canonical handling, and immutable `ever.output/` (feature 010, §62); the `AgentProvider`/`RenderEngine` provider contracts replay swaps across (features 002/004/007, §34); scheduling/headless invocation cadence (`0 schedule`, the automation feature, §38.2); general agent-orchestration scope (forbidden by constitution §12).

---

## Constitution Check

One row per core principle. **PASS** = the design honours it; **NA** = not exercised by this feature; no **FAIL** is permitted to ship un-justified.

| # | Principle | Verdict | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The journal records *intents* — facts about how the site was taught — and never code (FR-003, NFR-004, §38.1). Learned state the loop writes back (`.ever/instructions.md`, `.ever/state.json`) is guidance/config, not code (FR-029, §13.1). **Grown shape is data too:** the route manifest + IA the self-building arm writes under `.ever/` is route definitions, grounding queries, and link-graph descriptions — facts about the site's structure, never code (FR-038, §8.1). Rendered artifacts live in `ever.output/` **outside** the repo (FR-025, §62). `.ever/journal/`, `.ever/demand/`, and the route manifest are committed, reviewable framework data — exactly the "instructions, state, evals, rolled-up traffic" the constitution lists for `.ever/`. |
| 2 | Agent is the request handler, not a codegen step | **PASS** | Replay re-runs the journalled *intents through the Agent* to reconstruct learned behaviour — it is not a static codegen/export. The loop tunes *how the Agent generates* (instructions, templates, cache policy, model), never replacing the Agent with build-time output. The model is a swappable field (`--model`), not the handler (FR-007). |
| 3 | Probabilistic planning, deterministic output | **PASS** | Replay reconstructs behaviour and reports **golden-eval scores** (FR-009); the gate requires golden-snapshot diffs not to regress (FR-022). The loop **MUST NEVER override the determinism layer** (NFR-002, Principle 10). For a fixed `(intent, data-version, seed)` the output stays pinnable; replay over a *new model* is judged precisely by re-running golden evals. |
| 4 | Cache-first; inference is the exception | **PASS** | The loop's allowed actions make responses cheaper/faster (promotion, prebake, distil a recurring generation into a Tier-2 template / promote toward Tier-0), safer (block a regression), **or grow the site's shape** (a demand-synthesised route, an IA restructure, a tier reassignment) — all **offline**, never in the request path (FR-018/031, §52 Table 26, §8.1). A newly-synthesised route enters the same render-tier ladder as any route; route synthesis is itself an offline synthesis pass (§8.1), so growth obeys cache-first rather than fronting the hot path with inference. |
| 5 | No hallucinated facts — everything grounded | **PASS** | The v2 line is "it tunes its delivery, **grows its structure, and fills its gaps — never fabricates its truth**" (§52). The loop MUST NOT change the facts the site asserts (FR-017/034); changing what the site *says* is always a human/agent through the console as a reviewable data diff (FR-018). **Grounded growth, not fabrication:** a demand-synthesised route is proposed *only* when the real grounding data can answer it faithfully, carrying the backing grounding query (FR-032); an unanswerable demand cluster is logged as a **content gap**, never emitted as a thin generated page (FR-033, §8.1 — Ever Zero synthesises rich-dataset routes, not template-injection). Replay/teaching keep content grounded in the repo/source/retrieval (NFR-005). |
| 6 | Sandboxed execution — no iFrames, ever | **PASS** | Every proposal renders into its own preview at a unique URL **opened as a link, never an iframe** (FR-019/020, NFR-006, §76.4). Nothing a proposal generates bypasses the policy gate before it can execute (NFR-006). |
| 7 | One source, every audience — bi-modal | **PASS** | A proposal is reviewable both as **rendered HTML for humans** and as a **Markdown/JSON projection for agents** — the same artifact, two projections (FR-021, §76.4). Human and agent review surfaces do not diverge into separate artifacts. |
| 8 | Everything swappable except fixed substrate | **PASS** | Fixed substrate (Vite/Nitro/kernel) honoured. Replay & the loop swap across `AgentProvider` (model) and `RenderEngine` (kit) behind typed interfaces (FR-007/010); `GitProvider`, the eval harness, and the deploy/preview layer are all seams the loop consumes, not hard-wires (NFR-010). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The loop selects model/kit/git/deploy providers by token in `ever.yml` (`improve:` block, §43 Listing 4) — never hard-wired into the build graph. The loop is bounded by least-privilege agent ceilings (file-touch, tool-call) like any agent run (FR-028, §76.4). |
| 10 | Self-improvement lands as reviewable, reversible commits | **PASS — this is the feature** | Opt-in (FR-012), eval-gated (FR-022/023), versioned for instant rollback (FR-026), ships first as a reviewed-PR flow ("propose, never push" — FR-016), autonomous commit earned only per-route where evals are trusted (FR-027). It MUST NEVER touch the determinism/safety layer (NFR-002). Learned state lives in the data repo for portability (FR-029, NFR-003). |
| 11 | Stable, crawlable URLs | **PASS** | Promotion re-points the production alias; the URL space is unchanged whether a route is freshly promoted or rolled back (FR-025/026). Preview environments are addressable links at unique URLs (FR-019). **Shape growth keeps the address bar meaningful:** a demand-synthesised route is an addressable, shareable, indexable URL (FR-032), and an IA/internal-linking restructure that would change or remove an existing indexed URL MUST emit a redirect/canonical rather than break it — a proposal that orphans a crawlable URL is blocked at the gate (FR-036, NFR-011). The address bar keeps meaning across improvements *and* across growth. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS runtime (`packages/runtime` + `apps/cli`, NFR-010). The loop is bounded to **serving the web** (tuning delivery) and explicitly excludes general agent-orchestration scope (spec Out-of-Scope, constitution §12). |

**Violations**: none. No principle is violated or requires written justification. The feature *is* the concrete realisation of Principle 10, and the v2 self-building broadening is the concrete realisation of the §52 reframe — it sharpens (not loosens) the safety line by gating *shape* growth while keeping *truth* a reviewed data diff, and it actively exercises Principles 5 (grounded growth) and 11 (stable URLs through restructure).

---

## Project Structure

This feature lands as a new sub-area of the existing `packages/runtime` (the design assigns "self-improvement" to `runtime` — §43 Listing 15), plus new CLI verbs in `apps/cli`, and a committed journal + grown-shape layout the data repo grows under `.ever/`. The **v2 self-building** pieces add a `shape/` subtree that *governs* shape-growth proposals locally and consumes the route-synthesis/re-research **engine** from feature **028-self-building** through a `ShapeProposer` seam (the engine's own harvesting/clustering/IA-derivation modules live in 028, not here). Real paths under the open-core `ever` repo (`apps/` + `packages/`):

```
ever/
├─ packages/
│  └─ runtime/                                  # EXISTING — "request lifecycle · tiers · cache · grounding · self-improvement" (§43)
│     ├─ src/
│     │  ├─ improve/                             # NEW — the self-improvement subsystem
│     │  │  ├─ index.ts                          # public exports
│     │  │  ├─ journal/
│     │  │  │  ├─ journal.ts                     # FR-001/002: append-only, ordered teaching journal
│     │  │  │  ├─ append.ts                      # FR-001/004: append entry + commit via GitProvider
│     │  │  │  ├─ entry.ts                       # FR-003: journal entry = intent (facts), never code
│     │  │  │  └─ resolve.ts                     # supersede/conflict resolution (research D4)
│     │  │  ├─ replay/
│     │  │  │  ├─ replay.ts                      # FR-006: re-run intents in order over current model+kit
│     │  │  │  ├─ since.ts                        # FR-008: --since <tag> subset selection
│     │  │  │  ├─ target.ts                       # FR-007/010: re-target model/kit/fork
│     │  │  │  ├─ side-effect-filter.ts           # FR-011: never re-run mutations/POSTs
│     │  │  │  └─ report.ts                       # FR-009: report golden-eval scores
│     │  │  ├─ loop/
│     │  │  │  ├─ pipeline.ts                     # FR-013: observe→review→propose→preview→gate→promote→rollback
│     │  │  │  ├─ observe.ts                      # FR-014: read .ever/traffic, .ever/evals, traces only
│     │  │  │  ├─ review.ts                       # FR-015: offline agent compares outputs to goals/best practice
│     │  │  │  ├─ propose.ts                      # FR-016/017/018: emit a PR (delivery OR gated shape growth, via shape/); never change facts
│     │  │  │  ├─ gate.ts                         # FR-022/023/035: invoke eval harness (017); block regressions (delivery + shape)
│     │  │  │  ├─ promote.ts                      # FR-024/025: land commit + alias re-point (via feature 010)
│     │  │  │  ├─ rollback.ts                     # FR-026: pin prior data/model/kit triple
│     │  │  │  └─ autonomy.ts                     # FR-027/037: graduated per-route autonomy gate (delivery + shape)
│     │  │  ├─ shape/                             # NEW (v2 self-building) — govern gated shape-growth proposals
│     │  │  │  ├─ shape-proposer.ts               # FR-031: ShapeProposer seam onto feature 028's route-synthesis/re-research engine
│     │  │  │  ├─ grounded-route.ts               # FR-032/033: accept a synthesised route only if grounding answers it; else flag a content gap
│     │  │  │  ├─ ia-restructure.ts               # FR-034: IA/internal-linking/composition/island/tier restructure proposals
│     │  │  │  ├─ url-stability.ts                # FR-036/NFR-011: emit redirect/canonical; block a proposal that orphans a crawlable URL
│     │  │  │  └─ route-manifest.ts               # FR-038: read/write the grown route manifest + IA in .ever/ as data, never code
│     │  │  ├─ budget/
│     │  │  │  └─ guard.ts                        # FR-028/NFR-008: eval bar + budget + tool/file ceilings; cheap-tier degrade
│     │  │  ├─ state/
│     │  │  │  └─ writeback.ts                    # FR-029: write instructions/state back into .ever/
│     │  │  ├─ schema/
│     │  │  │  ├─ journal-entry.schema.ts         # Zod/Standard-Schema for a journal entry
│     │  │  │  ├─ replay-run.schema.ts            # Zod/Standard-Schema for a replay run result
│     │  │  │  ├─ proposal.schema.ts              # Zod/Standard-Schema for an improvement proposal
│     │  │  │  ├─ config.schema.ts                # ever.yml `improve:` block (incl. `selfBuild:` toggle, FR-039)
│     │  │  │  └─ shape-proposal.schema.ts        # Zod/Standard-Schema for a shape-growth proposal + route-manifest entry (FR-031/032/038)
│     │  │  └─ types.ts
│     │  └─ pipeline/persist.ts                   # EXISTING — minimal touch: emit the generation trace the loop reads (§15.2)
│     └─ test/
│        ├─ journal.test.ts                       # ordered, append-only, code-free (FR-001/002/003)
│        ├─ replay-determinism.test.ts            # NFR-007: same journal → same resolved end state, twice & cross-model
│        ├─ supersede.test.ts                      # research D4: corrected fact resolves to same end state
│        ├─ propose-never-push.test.ts             # FR-016: no code path mutates production directly
│        ├─ gate-blocks-regression.test.ts         # FR-023: a golden/faithfulness/policy regression blocks the PR
│        ├─ side-effect-exclusion.test.ts          # FR-011: mutations are never replayed
│        ├─ budget-degrade.test.ts                 # NFR-008: cap breach → cheap-tier + traced anomaly
│        ├─ grounded-route.test.ts                 # FR-032/033: synthesise only when grounding answers; else content gap (v2)
│        ├─ shape-gate-rollback.test.ts            # FR-035: shape change passes same gate + preview + is reversible (v2)
│        ├─ url-stability.test.ts                  # FR-036/NFR-011: restructure emits redirect; orphaning a crawlable URL is blocked (v2)
│        └─ fixtures/                              # golden data repos w/ committed journals + a .ever/demand/ ledger
├─ apps/
│  └─ cli/
│     └─ src/commands/                            # EXISTING — new oclif verbs (§38.2 Table 31)
│        ├─ replay.ts                             # FR-006/007/008/009: `0 replay [--since <tag>] [--model <m>] [--kit <k>]`
│        ├─ loop.ts                               # FR-030: `0 loop "<goal>"` — bounded autonomous run
│        └─ review.ts                             # FR-030: `0 review` — run the review pass (propose stage only)
└─ docs/specs/013-self-improvement/                    # THIS feature's design artifacts
   ├─ spec.md
   ├─ plan.md
   ├─ research.md
   ├─ data-model.md
   ├─ quickstart.md
   └─ contracts/
      ├─ journal-entry.schema.ts                  # Zod/Standard-Schema: the committed journal entry + improve: config
      ├─ replay.contract.ts                       # `0 replay` CLI surface + ReplayRun + Replayer interface
      └─ improvement-loop.contract.ts             # the loop pipeline interfaces (Observer/Reviewer/Proposer/ShapeProposer/Gate/Promoter/Autonomy) — ShapeProposer + ShapeGrowthProposal added in v2 (FR-031–039)
```

**In the *data* repo (not the framework repo).** What a user's data repo grows is purely *data*:

```
<user-data-repo>/
└─ .ever/                                         # committed, reviewable — NOT user data, framework-managed (§13.1)
   ├─ journal/                                    # NEW — the ordered, append-only teaching journal (FR-001)
   │  ├─ 0001-fact-team-locations.json            # one entry per teaching command, in issue order (FR-002)
   │  ├─ 0002-correct-pricing.json
   │  └─ ...
   ├─ instructions.md                             # standing instructions (loop writes back — FR-029, §C.1)
   ├─ state.json                                  # learned preferences, A/B outcomes (FR-029)
   ├─ routes/                                     # NEW (v2) — the grown route manifest + IA: route defs + grounding query + link-graph, as data (FR-038)
   │  └─ ...                                      #   written by the self-building arm; one diffable, reversible entry per grown route
   ├─ demand/                                     # consumed signal (v2) — the unmet-demand ledger (features 012 / 028-self-building)
   ├─ traffic/                                    # consumed signal (feature 012)
   └─ evals/                                       # consumed gate (feature 017)
```
> **Boundary with feature 028-self-building:** the `.ever/demand/` ledger and the harvest → cluster → ground-check → IA-derivation **engine** that decides *what* to grow are owned by **028-self-building**; the `.ever/routes/` manifest is written through 013's reviewed-commit loop (gate → preview → promote → rollback), so *what* lands is governed here. The `shape/` subtree above is the seam, not the engine.

**Out-of-repo invariant (NFR-003/010 / constitution §1)**: the framework code above lives in the `ever` repo (`apps/`/`packages/`), never in any user's *data* repo. The journal and learned state are the only things written into the data repo, and they are **data**. The rendered immutable preview/production artifact is `ever.output/`, never committed (§62). The loop opens a **PR**, it does not push code.

---

### Project Structure — as-built note (added during the docs↔code alignment pass)

> The tree above was the Phase-1 *design sketch* (a single `packages/runtime/src/improve/` subsystem). It is retained verbatim as the design intent. The **shipped** open-core layout distributes the same responsibilities across the packages that already own the surrounding concerns rather than one new runtime sub-tree — see **research.md D15 (as-built implementation map)** for the full per-FR table. Summary of where each arm actually lives (nothing removed; the `improve/` responsibilities exist, relocated by concern):
>
> - **Teaching journal + every teaching verb + `0 replay`/`0 loop`/`0 review`/`0 goal`** → `apps/cli/src/` — `journal.ts` (`TeachingJournalStore`), `base-command.ts` (`appendJournal`/`teach`), `author.ts` (`resolveAuthor`), `loop-budget.ts` (`parseLoopBudget`), `contracts.ts` (`JournalEntry`/`LoopBudget`/`LoopStop`), and `commands/{replay,loop,review,goal}.ts`. The journal and the teaching surface live together in the CLI (the surface that *issues* teachings), so the plan's `journal/`, `replay/`, `loop/` (the delivery arm), `budget/`, and the `apps/cli/src/commands/*` verbs map here.
> - **Serve-time demand harvest + traffic rollup + generation-trace provenance** → `packages/runtime/src/{demand,traffic,trace}/**` — the runtime owns only the cheap fire-and-forget harvest, the rollup, and the trace/replay provenance the loop's `observe` reads (FR-014, NFR-007). These supply `LoopSignals`; the plan's `loop/observe.ts` reads them.
> - **The v2 self-building (shape-growth) engine** → `packages/plugins/self-building/**` (`@ever-zero/plugin-self-building`, feature **028**), surfaced as `0 synthesize`. This is exactly the `ShapeProposer`-seam-onto-028 boundary the plan anticipated (Technical Context "Route-synthesis & re-research engine"; D-v2-12): the plan's `shape/` subtree (`shape-proposer`, `grounded-route`, `ia-restructure`, `url-stability`, `route-manifest`) is realised by the plugin's `shape/propose-shape.ts`, `synthesis/{ground-check,propose}.ts`, `gate/{gate,autonomy,commit}.ts`, and `manifest/route-manifest.ts`. The shared `.ever/demand/`, `.ever/routes/`, `ContentGap`, and `RouteManifest(Entry)` shapes are owned by `@ever-zero/runtime` and re-exported by the plugin.
> - **The §14 distil-to-Tier-2 self-improvement loop seam** is exercised in the example app at `ever/examples/jobs-site.test/src/seams/self-improvement.ts` (`SelfImprovementSeam`) as the injectable fake that mirrors this contract (CON-001), pending the M2 runtime drive.
>
> The `schema/` shapes the plan listed under `improve/schema/` are the typed `JournalEntry`/`ReplayRun`/`LoopBudget` in `apps/cli/src/contracts.ts` and the plugin's `config.ts`/`contracts.ts`, plus the design `contracts/` in this dir. Behavioural status of the CLI verbs is **surface-complete, drive-pending (`TODO(M2)`)** — recorded in research.md G2, not a removal.

---

## Phase 0 — Research → `research.md`

Open questions resolved as **Decision / Rationale / Alternatives**, each grounded in the doc. Key decisions to settle before design:

1. **Journal on-disk shape & ordering (FR-001/002)** — one diffable JSON file per teaching command under `.ever/journal/`, named with a monotonically increasing zero-padded ordinal so the issue order is the filename order and each entry is an isolated, reviewable Git diff. (vs. one rolling append file — rejected: harder to diff a single teaching.)
2. **What a journal entry records (FR-003)** — the *verb* (fact/correct/prefer/always/never/tone/goal/learn/connect — §39.1), the natural-language intent, a timestamp, the author, and the resulting repo diff *reference* (commit SHA), but **never code**. The entry is a description of the teaching, not a patch.
3. **Literal `content update` escape-hatch entries** — **[NEEDS CLARIFICATION]** (spec Edge case / §24.4): whether the rare literal content edit is journalled identically to interpreted verbs or as a distinct `kind: literal` entry. Decision proposal: record it as a distinct kind so replay can skip re-interpreting it, but keep it in-order so history stays complete.
4. **Conflict / supersession semantics (FR-002, spec Clarification)** — **[NEEDS CLARIFICATION]**: replay-in-order must yield the *same resolved end state* as the original teaching sequence. Decision proposal: replay applies entries in order and lets later intents supersede earlier ones (a corrected fact wins), exactly as the original live sequence did — last-writer-wins per addressed fact, not a merge.
5. **`--since <tag>` selector grammar (FR-008)** — **[NEEDS CLARIFICATION]**: Git tag only, or any commit-ish / journal ordinal marker. Decision proposal: accept a Git tag or a journal ordinal; both map to "entries after this point."
6. **Does `0 replay` ever auto-promote? (spec Clarification)** — **[NEEDS CLARIFICATION]**: Decision proposal: **no** — replay only *reconstructs + reports eval scores* (FR-009); adopting the new target is a separate, owner-driven promote (FR-024/025), so a worse new model is simply declined.
7. **Side-effect exclusion (FR-011)** — a side-effecting action (mutation / POST, a capability/tool call, §13 "capabilities become actions") is tagged at journal time and never re-run by replay or the loop; it stays on the origin.
8. **Loop trigger / cadence (spec Clarification)** — **[NEEDS CLARIFICATION]**: scheduled vs manual `0 review` vs continuous. Decision proposal for *this* feature: provide the *invokable* surfaces (`0 review`, `0 loop`) and read-only `observe`; the *scheduling* (`0 schedule`, nightly) is the automation feature's concern (§38.2), out of scope here.
9. **The auto-promote eval bar (FR-027, §28/§44-M5)** — **[NEEDS CLARIFICATION — explicitly open in the design]**: the exact eval bar at which a self-improvement auto-promotes without a human is "still genuinely open" (§28). Decision proposal: ship a conservative per-route default (human-approved everywhere) and a per-route `autonomy:` dial keyed on faithfulness history (§76.3), so the threshold is operator-set, not hard-coded, until the design closes it.
10. **Proposal scope enforcement (FR-017/018)** — how the proposer is *mechanically prevented* from changing facts. Decision: the proposer's allowed write-set is restricted to delivery paths (`.ever/instructions.md`, `.ever/kit/`, `.ever/state.json`, `improve:`/`cache:` config, model token), and content folders are read-only to the loop; a content-touching diff is rejected pre-PR.
11. **Budget / ceiling enforcement (FR-028, NFR-008)** — the loop is "an agent run," so it inherits the per-run tool-call & file-touch ceilings (§76.4) plus per-client/per-route budget caps (§76.5); on breach it degrades to the cheap-tier default and emits a traced anomaly event.

**Self-building decisions (v2):**

12. **013 ↔ 028 boundary (FR-031, spec Clarification)** — **[NEEDS CLARIFICATION]** where the seam sits between this feature (the reviewed-commit *governance* of shape-growth proposals) and feature **028-self-building** (the harvest → cluster → ground-check → IA-derivation *engine*). Decision proposal: 028 owns the engine and emits a candidate `ShapeGrowthProposal`; 013 owns the `ShapeProposer` seam, the gate/preview/autonomy/rollback governance, and writing the accepted result to `.ever/routes/`. The loop's `propose` stage delegates shape candidates to 028 and treats them like any other proposal thereafter.
13. **Groundability threshold for route synthesis (FR-032/033, §8.1)** — **[NEEDS CLARIFICATION — owned by 028]** the faithfulness/coverage bar above which a demand cluster is "answerable" enough to become a route vs. a logged content gap. Decision proposal: 013 consumes a boolean `grounded` verdict + score from 028's ground-check and applies the conservative default (only clearly-answerable clusters synthesise; marginal ⇒ content gap), with the exact bar operator-set until 028 closes it.
14. **URL-stability through restructure (FR-036, NFR-011)** — **[NEEDS CLARIFICATION]** ownership of redirect/canonical emission when an IA restructure changes an indexed URL. Decision proposal: 013's `shape/url-stability.ts` *detects* a URL-breaking restructure and requires a redirect/alias in the proposal; the redirect is *served* by the deploy/alias layer (feature **010-deploy-targets**); a proposal lacking a redirect for a broken crawlable URL is blocked at the gate.
15. **Route retirement & one-way-growth guard (spec Edge case)** — a demand-synthesised route that goes cold or loses its backing data must be retire-able as a reviewed, reversible diff to `.ever/routes/`. Decision: retirement is a shape-growth proposal like synthesis (gated, previewed, reversible), so growth is not one-way.
16. **Independent opt-in for self-building (FR-039)** — the `selfBuild:` toggle is separate from the delivery-tuning `improve:` enablement, so a site can run delivery tuning with shape-growth off (or vice-versa), and both default **off**.

---

## Phase 1 — Design → `data-model.md`, `contracts/`, `quickstart.md`

- **`data-model.md`** — the spec entities as TS-ish interfaces with fields/validation: `TeachingCommand`/`JournalEntry`, `TeachingJournal`, `ReplayRun`, `ImprovementProposal` (with the v2 `ShapeGrowthProposal` subtype), `SelfImprovementLoop` (pipeline state), `LoopSignals` (now incl. the demand ledger + link-graph/IA analysis), `EvalGate` (consumed), `PreviewEnvironment` (consumed), `DataModelKitTriple`, `StandingInstructions`/`LearnedState`, plus the v2 entities `DemandLedger` (consumed from 012/028), `RouteManifestEntry` (route def + grounding query, written to `.ever/routes/`), and `ContentGap` (an unanswerable demand cluster flagged to the operator). Relationships: many `JournalEntry` (ordered) → one `TeachingJournal`; a `ReplayRun` reads the `TeachingJournal` (optionally since a tag) and a `DataModelKitTriple`, producing eval scores; the `SelfImprovementLoop` reads `LoopSignals` → emits an `ImprovementProposal` (delivery) **or a `ShapeGrowthProposal` (a grounded route / IA restructure, sourced via the `ShapeProposer` seam onto 028)** → through the `EvalGate` → lands a commit + alias re-point on a new `DataModelKitTriple` (a route lands in `.ever/routes/`); `rollback` pins the prior triple. An unanswerable demand cluster yields a `ContentGap`, never a route.
- **`contracts/journal-entry.schema.ts`** — Zod/Standard-Schema for the committed `.ever/journal/NNNN-*.json` entry (verb, intent, kind, timestamp, author, commitRef, side-effecting flag) and the `ever.yml` `improve:` block (`mode: reviewed-pr | auto`, `evals:` path, per-route `autonomy:`, and the v2 `selfBuild:` toggle defaulting off — FR-039). The diffable, code-free artifact's validated shape (constitution §1).
- **`contracts/shape-proposal.schema.ts`** *(v2)* — Zod/Standard-Schema for a `ShapeGrowthProposal` (kind: `synthesise-route | retire-route | restructure-ia | recompose | reselect-island | reassign-tier`) and a `RouteManifestEntry` written to `.ever/routes/` (url, intent, **backing grounding query**, kit/island layout, optional redirect-from). Enforces: a `synthesise-route` carries a grounding query and a `grounded` verdict (FR-032); a restructure that changes an indexed url carries a redirect (FR-036); the write-set stays in `.ever/routes/` — data, never code (FR-038).
- **`contracts/replay.contract.ts`** — the `0 replay` CLI surface (`--since`, `--model`, `--kit`, `--fork`), the `ReplayRun` result (reconstructed-from, target triple, per-scenario eval scores, decline/adopt is caller's), and the `Replayer` + `SideEffectFilter` interfaces (FR-006–011).
- **`contracts/improvement-loop.contract.ts`** — the pipeline interfaces: `Observer` (read-only signals, now incl. the demand ledger + IA analysis), `Reviewer` (offline agent), `Proposer` (delivery write-set; emits a PR), **`ShapeProposer` *(v2)*** (the seam onto feature 028-self-building's route-synthesis/re-research engine; emits a `ShapeGrowthProposal`, with `groundedRouteCheck` and `urlStabilityCheck` guards), `EvalGate` (consumed from 017; gates delivery **and** shape, FR-035), `Promoter`/`Rollback` (alias re-point + redirect serving, consumed from 010), `AutonomyPolicy` (per-route, governs shape growth too — FR-037), `BudgetGuard` (ceilings + caps) — plus the `0 loop` / `0 review` CLI surfaces (FR-013–039).
- **`quickstart.md`** — how a developer exercises the feature end-to-end on a fixture repo: (1) teach a few facts/corrections and watch ordered entries land in `.ever/journal/` as Git diffs; (2) `0 replay` and read the reported golden-eval scores; (3) `0 replay --model <new>` and compare scores to decide; (4) `0 replay --since <tag>`; (5) enable `improve: reviewed-pr`, accumulate signals, run `0 review`, open the per-PR preview **link** (not iframe), see HTML-for-humans + Markdown/JSON-for-agents diffs; (6) pass/fail the eval gate; (7) `0 promote` then `0 rollback` and confirm both are alias re-points with no rebuild; **(8, v2) enable `selfBuild:`, seed the `.ever/demand/` ledger with unmet-demand misses, run `0 review` and watch a *groundable* cluster propose a new route (URL + grounding query) committed to `.ever/routes/` after gate+preview, while an *ungroundable* cluster is logged as a content gap — never a thin page; (9, v2) trigger an IA restructure that would change an indexed URL and confirm it carries a redirect (else it is blocked at the gate), then `0 rollback` the grown route and confirm shape growth is as reversible as a delivery tune.**

---

## Complexity & Risks

- **Replay non-determinism across models (NFR-007)** — a new model may resolve the same intents differently. *Mitigation*: replay reports golden-eval scores per scenario (FR-009) and never auto-adopts (research D6); the owner declines a worse target. The contract is "reconstruct + report," not "guarantee identical pixels."
- **Conflict resolution drift (FR-002 / research D4)** — replaying superseded intents must reach the original resolved end state. *Mitigation*: last-writer-wins per addressed fact, asserted by `supersede.test.ts`. **[NEEDS CLARIFICATION]** until the spec closes the exact semantics.
- **Loop changing what the site *says* (FR-017/018)** — the gravest failure mode. *Mitigation*: a mechanically restricted write-set (research D10) — content folders are read-only to the loop; a content-touching proposal is rejected before a PR is opened, enforced by `propose-never-push.test.ts`.
- **Denial-of-wallet via autonomous loop / replay (NFR-008, §76.5)** — an unbounded run burns budget. *Mitigation*: per-client/per-route caps + per-run tool-call/file-touch ceilings; breach → cheap-tier degrade + traced anomaly (`budget-degrade.test.ts`).
- **Side-effect replay (FR-011)** — re-running a mutation during replay would double-fire a POST. *Mitigation*: side-effecting entries are tagged at journal time and excluded by `SideEffectFilter` (`side-effect-exclusion.test.ts`).
- **Determinism/safety-layer bleed (NFR-002, Principle 10)** — a proposal that touches the projection/policy gate. *Mitigation*: the gate (017) is invoked, never modified, by the loop; the loop's write-set excludes the determinism/safety layer by construction.
- **Coupling to unbuilt subsystems (012/017/010/028)** — this feature consumes traffic, evals, the deploy/preview layer, and (v2) the route-synthesis/re-research engine. *Mitigation*: depend only on their seams (`LoopSignals` reader, `EvalGate`, `Promoter`, `ShapeProposer`); fixtures stub them — including a `.ever/demand/` ledger and a fake `ShapeProposer` — so 013 is testable independently of feature 028.
- **Thin/ungrounded synthesised routes (FR-032/033, §8.1)** — the self-building failure mode that would breach Principle 5: emitting a route the data can't answer. *Mitigation*: a `synthesise-route` proposal requires a `grounded` verdict + backing grounding query; a marginal/ungroundable cluster becomes a `ContentGap`, never a route (`grounded-route.test.ts`). Ever Zero synthesises rich-dataset routes, not template-injection (§8.1).
- **Broken/orphaned URLs through IA restructure (FR-036, NFR-011, Principle 11)** — a restructure that silently changes an indexed URL. *Mitigation*: `shape/url-stability.ts` requires a redirect/canonical for any changed indexed URL and the gate blocks a proposal that orphans a crawlable URL (`url-stability.test.ts`); the deploy layer serves the redirect.
- **Loop changing what the site *asserts* under cover of "shape" (FR-017/034)** — a restructure that quietly edits a fact. *Mitigation*: the shape write-set is restricted to `.ever/routes/` + delivery paths; content folders stay read-only to the loop (the same guard as delivery proposals), so a fact change still requires a reviewed data diff through the console.
- **One-way growth / shape bloat (spec Edge case)** — synthesised routes accreting without retirement. *Mitigation*: route retirement is itself a gated, reversible shape-growth proposal, so dead shape can be reclaimed.
- **json-render / Nitro v3 churn (Appendix L.5)** — pre-1.0 deps in the render/preview path. *Accepted/scoped*: the loop touches them only through seams; replay re-renders through the same adapter the runtime uses.
- **[NEEDS CLARIFICATION — open in the design]** the auto-promote eval bar (FR-027, §28/§44-M5). Not blocking MVP: default is human-approved everywhere with a per-route operator dial (research D9).

---

## Progress

- [ ] **Gate A — Spec read & grounded**: every FR/NFR traces to a doc anchor (§8.1/§14/§38.1/§38.2/§52/§62/§76.4-.5/§15.2/§13/Appendix C.5/Appendix L) or Principle 10/5/11; no invention. The v2 self-building FRs (FR-031–039, NFR-011) trace to §8.1 + §14 ("flexible dimensions" / "bounded autonomy over shape, not truth") + §52 (v2 reframe). *(done in this plan)*
- [ ] **Gate B — Constitution Check**: all 12 principles PASS/NA, zero un-justified FAIL; Principle 10 is the feature itself, and the v2 broadening actively exercises Principles 5 (grounded growth) and 11 (stable URLs through restructure). *(done above)*
- [ ] **Gate C — Phase 0 research**: all 16 decisions resolved in `research.md`; the `[NEEDS CLARIFICATION]` items closed or explicitly deferred (the auto-promote bar deferred per §28; the 013↔028 boundary, groundability bar, and redirect ownership deferred to / shared with feature 028-self-building).
- [ ] **Gate D — Phase 1 design**: `data-model.md`, three `contracts/`, `quickstart.md` written and internally consistent with the schemas.
- [ ] **Gate E — Journal invariants**: ordered, append-only, code-free, one-commit-per-teaching, proven by `journal.test.ts`.
- [ ] **Gate F — Replay portability**: same journal reconstructs the same resolved end state twice and across two models, with eval scores reported and side-effects excluded (NFR-007, FR-007/009/010/011).
- [ ] **Gate G — Propose-never-push**: no code path mutates production directly; a content-touching proposal is rejected pre-PR; the gate blocks a golden/faithfulness/policy regression (FR-016/017/022/023).
- [ ] **Gate H — Reversibility & budget**: promote and rollback are alias re-points with no rebuild (FR-025/026); a cap breach degrades to cheap-tier + emits a traced anomaly (NFR-008).
- [ ] **Gate I — Self-building grows shape, not truth (v2)**: a demand-synthesised route is proposed only when grounding answers it (else a content gap, never a thin page — FR-032/033); a shape change passes the same gate + preview and is instantly reversible (FR-035); an IA restructure preserves stable/crawlable URLs via redirects (FR-036/NFR-011); shape growth never edits an asserted fact (FR-034) and is independently opt-in (FR-039) — proven by `grounded-route.test.ts`, `shape-gate-rollback.test.ts`, `url-stability.test.ts`. The route-synthesis/re-research engine is consumed from feature 028-self-building via the `ShapeProposer` seam, not reimplemented here.
