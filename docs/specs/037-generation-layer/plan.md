# Implementation Plan: Generation / materialization layer (`MaterializationProviderRef`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **one** proposed native seam `MaterializationProviderRef` (`defineToken<MaterializationProvider>('ever.materialize')`) plus the **one** generation engine behind it — the six-step pipeline (select target → gather facts → generate → eval-gate → cache → materialize/optionally commit) that compiles a code-free data repo into a selected runtime's required artifacts **on demand**: deterministic templating where a 1:1 map exists, constrained AI generation through the existing `AgentProviderRef` where not, Agent-Skills `SKILL.md` copied verbatim. The seam contract + `Untrusted` reuse land in `@ever-zero/core`; the pipeline (mirroring the render hot path) lands in `@ever-zero/runtime`; the token + `provides` plumbing extend `@ever-zero/plugin`/`@ever-zero/kernel`; the `materialize:`/`runtime:` selection and `0 why` surface extend `apps/cli`. Each guest runtime / export target **registers** an implementation from its own opt-in plugin (`packages/plugins/plugin-runtime-*`, `packages/plugins/export-*`) — out of scope here beyond the seam they share. The engine **consumes, never re-implements**: the policy gate + sandbox, the `AgentProvider`/`AgentRuntime` engine the artifacts feed, `ProjectLayoutRef` + `GroundingProviderRef`, `CacheProviderRef`, and each runtime's own validator command (invoked via its public surface). Everything is **proposed**, **native-phrased** (no external runtime/framework/vendor product named or credited), **additive** (nothing removed), and **OSS-default-preserving** (the engine lies dormant unless a code-shaped guest is opted in). All claims trace to the design / Appendix F and Constitution Principles 1/3/4/5/6/10.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pnpm 9, Turborepo** | The whole monorepo is one TS ecosystem (Principle 12); the seam, engine, and CLI surface are part of it. Matches `tsconfig.base.json` (ES2023 / NodeNext / strict ESM) every package extends. |
| Where the seam lives | **`packages/core` (contract + `Untrusted` reuse), `packages/plugin` (the token)** | The seam is minted exactly like every existing ref — `defineToken<T>(id)` in `@ever-zero/plugin` — and its interface + the reused `Untrusted<T>` brand are `@ever-zero/core` (§3.1; `core/src/agent/output.ts`). Beside the existing seams, never inside the fixed substrate. |
| Where the engine lives | **`packages/runtime` (the generation pipeline)** | The engine is the web-render pipeline pointed at code — `route → ground → constrain → project` lives in `@ever-zero/runtime`; materialization reuses it stage-for-stage and the `if (!ctx.hit)` cache short-circuit (`runtime/src/handle.ts:127-128`). It is a miss-path mechanism (NFR-003), so it belongs with the runtime, not the kernel. |
| Manifest source | **The target's own `requiredArtifacts(target)`, dispatched by the seam** | The manifest is the *target's*, not Ever Zero's — that is what lets one seam serve every guest/export target; core just dispatches to the registered impl (§3.4). |
| Generate split | **Deterministic templating (no model call) where a 1:1 map exists; constrained AI generation via `AgentProviderRef` where not; `SKILL.md` copied verbatim** | The keystone idea. The AI path is the same constrained-decoding engine that renders HTML (`core/src/agent/agent-provider.ts`, whose header documents that any agent-framework adapter implements the same contract) — never a parallel engine. |
| Trust brand | **`materialize(...)` returns `Untrusted<T>`; only the policy gate strips it** | The exact brand `AgentProvider.generate` returns (`core/src/agent/output.ts`, "never execute without the policy gate"); reused verbatim so the type system refuses to run/commit ungated generated code (Principle 6). |
| Eval-gate | **L1 typecheck (always) + L2 the runtime's own validator (always, via its public CLI) + L3 golden (before commit)**, then the policy gate | Layered, ordered, cheapest-first, fail-fast. L2 invokes the runtime's real upstream validator — Ever Zero owns only the wiring, never the validity rules (NFR-007). |
| Cache | **`(target, dataVersion, seed)` over the existing two-layer `CacheProviderRef`** | Not a new cache — the render cache machinery with `target` added so targets coexist; the hot path never regenerates on a hit (Principle 4). |
| `dataVersion` | **Content hash of the gathered fact subset, per artifact (not a git SHA)** | A cosmetic fact edit that leaves canonical bytes unchanged stays a hit; editing one fact regenerates only the artifacts it feeds (Principle 4). |
| Default write | **An `ever.output/`-class, gitignored, configurable build cache — never `.ever/`** | `.ever/` is the fact namespace; generated code is a build artifact like rendered HTML in `ever.output/`. The configurable `materialize.output` key keeps P1 safe by construction. |
| Commit | **`commit: false` default; `commit: true` opt-in → marked artifact, golden-required, reviewable like a lockfile** | Cache-only is the OSS/P1-safe default; committing is a stronger promise that earns a stronger gate and a clearly-marked, reversible artifact (Principle 10). |
| Regenerate | **`dataVersion`-drift loop = the render invalidation loop applied to source artifacts** | A fact edit bumps a per-artifact content version → cache miss → generate + gate → cache → (commit). No new subsystem (Principle 4). |
| Provenance | **A record per artifact (target, strategy, source facts, seed, dataVersion, model, gate verdict, status); `0 why <artifact>`** | A reviewable artifact-history; proves a shipped artifact trusted after the fact, not merely enforced (Principle 10). |
| Selection | **Declarative `ever.yml` `materialize:` block (all keys optional, secrets by name); host parses, kernel reads a `DeclarativeSelection`** | The kernel never opens `ever.yml`; the CLI/host parses and passes selection in (`kernel/src/config/select.ts`). Declarative YAML, never an `ever.config.ts` (Principle 1). |
| Testing | **Vitest** (unit on the driver/strategy/gate/cache/outcome modules with scripted seam fakes; golden fixtures for the deterministic path) + the e2e harness for a real cache-only materialization | Vitest is the monorepo runner; tests run creds-free (deterministic/offline AgentProvider answers with no model key) so the AI path is exercised without live credentials (`CLAUDE.md` "Creds-free by design"). |
| Observability | **Reuse `ObservabilityPoint` (`{name, emit}`) for per-step + per-attempt events** | Each step and each bounded retry is an observable event so heal/fallback rates and the correction trail are first-class, not silent (`plugin/src/points.ts`). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — home of the `MaterializationProvider` interface + `ArtifactSpec`/`MaterializedArtifact`/provenance types, and the **reused** `Untrusted<T>` brand + `Output` (`core/src/agent/output.ts`), the `AgentProvider` contract (`core/src/agent/agent-provider.ts`) the AI path calls, and the policy gate (`core/src/policy/gate.ts`, `FiveModeGate`) the eval-gate composes with. Imported as types/interfaces so the engine carries no guest-runtime vendor (NFR-007).
- `@ever-zero/plugin` (workspace) — `defineToken<T>(id)` mints `MaterializationProviderRef`; the `provides: [{ ref, impl }]` shape lets a guest plugin register; the `ObservabilityPoint` carries step/attempt events (`plugin/src/{tokens,points,types}.ts`).
- `@ever-zero/kernel` (workspace) — resolves the seam **once at boot** at the `resolve` phase and freezes it after `[boot complete]`; matches the selected `ever.yml` `materialize:`/`runtime:` token against the registering plugin's name-tokens (`kernel/src/config/select.ts`, `kernel/src/lifecycle/phases.ts`).
- `@ever-zero/runtime` (workspace) — the render hot path the engine mirrors stage-for-stage (`runtime/src/handle.ts`, `runtime/src/providers.ts`); the `CacheProviderRef` two-layer cache reused for the materialization cache.
- `ever-zero-cli` (workspace) — parses the `ever.yml` `materialize:` block into the kernel's `DeclarativeSelection`, and adds the `0 why <artifact>` provenance verb to the command surface.

The engine deliberately does **not** depend on any guest runtime's package, SDK, or internals, nor on a specific model SDK; it depends only on the seam interfaces above and invokes each runtime's validator through its **public surface only**.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The native runtime needs zero generated code and the engine never runs on the default path (FR-023); generated artifacts are build artifacts in a gitignored `ever.output/`-class cache, never `.ever/` (FR-017, FR-024); committed artifacts are clearly-marked, regenerable, never the source of truth (FR-019/FR-020); the `materialize:` surface is declarative YAML (FR-027). The data repo keeps reading "like a description of the business, not a codebase." |
| 2 | Agent is the request handler | **PASS (boundary)** | The AI generate path **is** the Agent re-handling a generation request through the same `AgentProviderRef` (`generate`/`stream` → `Output`) that handles web requests (FR-007); materialization is the step *before* the engine runs and *feeds* the `AgentProvider`/`AgentRuntime`, never replaces the request-time handler. Code generation is a *different materialization of the same fact-compilation discipline*, not a build-time codegen step that supplants the Agent. |
| 3 | Probabilistic planning, deterministic output | **PASS** | The AI path is probabilistic *planning*; the *output* is pinned deterministic by `(target, dataVersion, seed)` and eval-gated (FR-007, NFR-002); the deterministic special case is byte-for-byte by construction (FR-026); the same facts yield the same bytes — the render determinism recipe reused. |
| 4 | Cache-first; inference is the exception | **PASS** | The engine is a miss-path mechanism: the cache probe precedes generate **and** eval-gate; a hit runs zero generation (FR-016, NFR-003); keyed `(target, dataVersion, seed)` over the existing two-layer cache (FR-013); generate once per data-version, serve forever, regenerate only the one artifact whose facts changed (FR-015, FR-021). The block does nothing on the native default path. |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS** | Facts are gathered with provenance via the same `GroundingProviderRef` the web render uses (FR-006); every artifact carries a provenance record (FR-022); the gate is over the **artifact**, not the **method**, so a prompt-injected fact cannot smuggle an unsafe artifact through even the deterministic path (NFR-004); the bounded retry feeds the validator's error, never untrusted instructions (FR-011). |
| 6 | Sandboxed execution; no iframes ever; policy gate before anything executes | **PASS** | Output is born `Untrusted<T>` and only the policy gate strips the brand, on top of the eval-gate (FR-004, FR-010); both deterministic and AI paths clear the identical two gates — no exemption (FR-026); even L1/L2 build steps run behind the `ever.yml` sandbox (`node:vm` default, `egress: deny`), so generated code is never executed un-gated, build graph included (NFR-005). No iframe is introduced. |
| 7 | One source, every audience | **NA (supportive)** | A projection concern; the engine produces a runtime's source tree, then *feeds* the engine whose output the existing `RenderEngineRef` + `proto-*` project bi-modally. Materialization neither adds nor removes an audience surface. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The seam is minted like every existing ref and lives beside them, never inside Vite/Nitro/h3/the kernel (FR-001, CON-001); the engine depends only on interfaces and invokes each runtime's validator through its public surface, never vendoring or reimplementing it (NFR-007); each guest/export target is a swappable opt-in plugin registering against the one seam. |
| 9 | Plugins install at runtime, least privilege; secrets by name | **PASS (boundary)** | The seam is resolved once at boot by the kernel like every provider; each guest/export plugin installs at runtime and declares its least-privilege manifest; the `materialize:`/`runtime:` selection and every secret (e.g. the model credential for the AI path, channel tokens) are referenced **by name** in `ever.yml`, never inlined, and a raw secret is never written into a generated artifact (FR-027; Appendix F §F.8 I7). This feature defines the seam they plug into; the plugins themselves are CON-001 out-of-scope. |
| 10 | Self-improvement lands as reviewable, reversible, eval-gated commits | **PASS** | Generation always passes the eval-gate (FR-009); a committed artifact is reviewable like a lockfile — `git diff`/`revert`/`blame`, a drift-checkable `@generated`/`dataVersion` banner, golden-required (FR-019, NFR-006); provenance + the bounded-retry correction trail are recorded so a shipped artifact is *provably* trusted, not merely enforced (FR-012, FR-022); regenerate-on-change is the same promote-on-change loop as pages + cache (FR-021). |
| 11 | Stable, crawlable URLs | **NA** | A routing concern; materialization produces a runtime's source tree, not a URL space. The artifacts the engine feeds are served behind the existing stable-URL machinery, unchanged. |
| 12 | TypeScript first; one spec across languages; no agent-orchestration scope it cannot ground | **PASS** | The seam, engine, and CLI surface are part of the single TypeScript runtime; the `MaterializationProvider` contract is authoritative and not forked by later Python/Rust runtimes. The engine grounds every generation in facts with provenance and eval-gates it — it does not take on ungroundable agent-orchestration scope; it compiles grounded facts into a guest's artifacts. |

**Violations / gates:** none. No principle is violated. The genuine open items are clarifications (no-facts-to-derive-from skeleton-vs-error; missing-L2-validator fail-closed-vs-degrade; final `runtime:`/`providers:` spelling; L2-semantic-layer in v1; build-cache eviction) — not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The seam contract + `Untrusted` reuse land in `@ever-zero/core`; the token in `@ever-zero/plugin`; the boot-time resolution in `@ever-zero/kernel`; the six-step engine in `@ever-zero/runtime` (mirroring the render hot path); the selection + `0 why` surface in `apps/cli`. Each guest/export target's **registration** lives in its own opt-in plugin under `packages/plugins/` (CON-001, out of scope beyond the shared seam). Everything is additive — no existing file is removed.

```
packages/
  core/                                  # @ever-zero/core — seam contracts, Output plan, Untrusted<T> (002)
    src/
      materialize/                       # PROPOSED — the generation-layer seam contract (THIS FEATURE)
        provider.ts                      # MaterializationProvider interface: requiredArtifacts / materialize -> Untrusted / cacheKey
        artifact.ts                      # ArtifactSpec (path, kind, strategy, sourceFacts) + MaterializedArtifact (bytes, generated:true)
        manifest.ts                      # required-artifacts manifest shape the target declares (FR-002, FR-003)
        provenance.ts                    # Provenance record (target, strategy, source facts, seed, dataVersion, model?, gateResult, status)
        eval-gate.ts                     # EvalVerdict / EvalPass / EvalReject / EvalLayer + EvalProvenance (the gate's contract; FR-009)
        index.ts                         # barrel re-export of the materialize/ surface
      agent/output.ts                    # REUSED (no change) — Untrusted<T> + Output the brand rides on (FR-004)
      agent/agent-provider.ts            # REUSED (no change) — AgentProvider.generate the AI path calls (FR-007)
      policy/gate.ts                     # REUSED (no change) — the policy gate the eval-gate composes with (FR-010)
      index.ts                           # TOUCHED — re-export the new materialize/ contracts

  plugin/                                # @ever-zero/plugin — EverPlugin contract, phantom-typed tokens (002)
    src/
      tokens.ts                          # TOUCHED — mint MaterializationProviderRef = defineToken<MaterializationProvider>('ever.materialize') (FR-001)
      points.ts # REUSED — ObservabilityPoint carries per-step / per-attempt events

  kernel/                                # @ever-zero/kernel — plugin loader, lifecycle bus, config waterfall (001)
    src/
      config/select.ts                   # TOUCHED — recognize the materialize:/runtime: selection in DeclarativeSelection (host-parsed)
      lifecycle/phases.ts                # REUSED — resolve the seam once at boot; freeze after [boot complete]

  runtime/                               # @ever-zero/runtime — route -> ground -> constrain -> project; tiers + two-layer cache (003)
    src/
      materialize/                       # PROPOSED — the six-step generation engine (THIS FEATURE)
        driver.ts                        # the top-level materialize() driver: sequence steps; cache-probe-FIRST short-circuit
        gather.ts                        # step 2 — gather facts via ProjectLayoutRef + GroundingProviderRef; dataVersionFor() content hash (FR-006, FR-014)
        strategy.ts                      # step 3a — decideStrategy(spec, facts): copy | deterministic | ai (FR-007, FR-008)
        generate-deterministic.ts        # step 3b — 1:1 templating, no model call (FR-007 deterministic)
        generate-ai.ts                   # step 3c — constrained AI generation via AgentProviderRef; seed-pinned (FR-007 ai)
        copy-skill.ts                    # step 3d — Agent-Skills SKILL.md verbatim copy (FR-008)
        eval-gate.ts                     # step 4 — L1 typecheck + L2 runtime-validate + L3 golden; bounded retry w/ diagnostics-as-grounding (FR-009, FR-011, FR-012)
        runtime-validator.ts             # L2 per-target validator wiring — invoke the runtime's OWN validator via its public surface (NFR-007)
        cache.ts                         # step 5 — cacheKey(target,dataVersion,seed) over CacheProviderRef; hit skips generate+gate (FR-013, FR-016)
        materialize-write.ts             # step 6 — write to the gitignored build cache (default) / commit marked artifact (opt-in) (FR-017, FR-019)
        regenerate.ts                    # the regenerate-on-change loop: per-artifact dataVersion drift -> re-run (FR-015, FR-021)
        provenance.ts                    # build + record the Provenance per artifact; assertInvariants() dev/test checks (FR-022)
        index.ts                         # barrel re-export of the engine surface
      handle.ts # REUSED (no change) — the `if (!ctx.hit) generate` probe the driver mirrors
      providers.ts                       # REUSED (no change) — collectAgentStream the AI path drains
    test/
      materialize-driver.test.ts         # six-step sequencing; cache-probe-first short-circuit (acceptance #5, #9)
      materialize-native-noop.test.ts    # engine NEVER entered when no code-shaped guest selected (acceptance #1, FR-023)
      strategy.test.ts                   # deterministic vs ai vs copy decision (acceptance #3, #4, #5)
      generate-deterministic.test.ts     # 1:1 templating is byte-stable, no model call (acceptance #3)
      generate-ai.test.ts                # constrained AI path via a scripted offline AgentProvider; seed-pinned reproducible (acceptance #4)
      copy-skill.test.ts                 # SKILL.md copied verbatim, never transformed (acceptance #5)
      eval-gate.test.ts                  # L1/L2/L3 order + Untrusted-until-both-gates + no-silent-materialize fallback (acceptance #6, #7, #8, #15)
      cache-key.test.ts                  # (target,dataVersion,seed) keying; target disambiguation; hit skips gen+gate (acceptance #9, edge: two targets)
      data-version.test.ts               # content-hash (not SHA); cosmetic edit stays hot; per-artifact invalidation (acceptance #10, #11, FR-014, FR-015)
      materialize-write.test.ts          # cache-only default -> gitignored build cache, never .ever/; commit opt-in -> marked artifact (acceptance #12, #13)
      bring-your-own-code.test.ts        # user-authored artifact used as-is; only gaps generated; never clobbered (acceptance #14, FR-025)
      provenance.test.ts                 # provenance recorded; 0 why answer; invariant assertions hold (acceptance #16, FR-022)

  plugins/                               # @ever-zero plugins — each guest/export target REGISTERS against the seam (CON-001; OUT OF SCOPE beyond the seam)
    plugin-runtime-*/                    # a code-shaped guest runtime plugin: provides:[{ ref: MaterializationProviderRef, impl }] + its manifest
    export-*/                            # an export-adapter plugin: deterministic special case — one framework artifact, no `ai` entry (FR-026)

apps/
  cli/                                   # ever-zero-cli — the `0` binary (005/034)
    src/
      commands/why.ts                    # PROPOSED — `0 why <artifact>` reads + renders the provenance record (FR-022)
      command-surface.ts                 # TOUCHED — register the `why` verb
      config/materialize.ts             # PROPOSED — parse the ever.yml materialize:/runtime: block into the kernel DeclarativeSelection (FR-027)

docs/specs/037-generation-layer/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    materialization.ts                   # MaterializationProvider + ArtifactSpec + MaterializedArtifact + EvalVerdict + Provenance (illustrative TS)
    required-artifacts.schema.json       # the required-artifacts manifest JSON Schema (FR-002, FR-003)
    materialize-config.schema.json       # the ever.yml materialize: block JSON Schema (output/seed/commit/eval/regenerate) (FR-027)
```

Notes:
- The seam contract is **`@ever-zero/core`** (interfaces + the reused `Untrusted<T>`); the token is **`@ever-zero/plugin`**; the engine is **`@ever-zero/runtime`** (a miss-path mechanism mirroring the render hot path) — never the kernel, never a plugin. Each guest/export target's registration is its own opt-in plugin under `packages/plugins/` (CON-001).
- Every seam the engine touches (`GroundingProviderRef`, `CacheProviderRef`, `AgentProviderRef`, the policy gate, `ProjectLayoutRef`, each runtime's validator) is owned elsewhere and imported as an **interface** / invoked via a **public surface**; the engine adds no guest-runtime vendor edge (NFR-007).
- `ever.yml` `materialize:`/`runtime:` is **declarative** selection (Principle 1); the kernel never opens `ever.yml` — the CLI/host parses it and passes a `DeclarativeSelection` in (`kernel/src/config/select.ts`).
- **Spec contracts are vendored, not imported** (repo rule): `apps/cli` and the engine must copy the relevant `contracts/*.ts` shapes verbatim rather than reach into `docs/specs/`; update both the spec contract and its vendored copy when a contract changes.

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in Appendix F + Principles 1/3/4/5/6/10), each written **Decision / Rationale / Alternatives considered**:

1. **One seam, one engine, two modes** — confirm a single `MaterializationProviderRef` with deterministic + AI generation as two modes on one seam, not a separate deterministic-adapter subsystem (invariant 4). Alternatives: a parallel "adapter" engine (rejected — duplicates gather/gate/cache).
2. **The six-step pipeline = the render pipeline** — establish the one-to-one mapping (select≈route, gather≈ground, generate≈constrain/project, eval-gate≈Output gate, cache≈tiers, materialize≈deploy/promotion) so the engine reuses `@ever-zero/runtime`, not a new one.
3. **The deterministic-vs-AI decision procedure** — where the 1:1 map exists (model/instructions/MCP/sandbox derivation, agent scaffold, export render) vs where it does not (a `tools/*.yaml` or a `0`-chat-learned tool → a typed module); skills always `copy`.
4. **The `Untrusted` brand reuse + the two-gate sequence** — eval-gate (correctness) then policy gate (safety); only the conjunction clears the brand; no per-strategy exemption.
5. **The eval-gate layering + strictness default** — L1 typecheck always, L2 the runtime's own validator always (via its public surface), L3 golden before commit; risk tier can raise the floor (consumed, not defined here).
6. **Failure handling — never silently materialize** — bounded retry with diagnostics-as-grounding → gated deterministic skeleton → hard error, always logged.
7. **Cache key + `dataVersion` semantics** — `(target, dataVersion, seed)`, content-hash per artifact (not a git SHA), two-layer reuse, L2-semantic re-gated.
8. **Default cache-only + the configurable build cache + commit policy** — gitignored `ever.output/`-class dir (never `.ever/`), `materialize.output` configurable, `commit: true` opt-in → marked artifact, golden-required.
9. **Regenerate-on-change loop** — per-artifact `dataVersion` drift = the render invalidation loop; the local loop now, the hosted Platform wiring deferred to the hosted-execution feature.
10. **Provenance + `0 why`** — the record's fields, where it is written (cache sidecar + `.ever/state.json` + committed-artifact header), and the `0 why <artifact>` read path.
11. **The four invariants as runtime assertions** — code-never-required, P1-holds, bring-your-own-code, export-target-deterministic — encoded as dev/test assertions in `assertInvariants`.
12. **Vendor-free seam boundaries** — what the engine owns vs consumes (CON-002); each runtime's validator invoked via its public surface only (NFR-007).

## Phase 1 — Design

- **`data-model.md`** — the entities/types/config shapes this feature introduces, as TS-ish interfaces + short prose referencing the contracts: `MaterializationProvider` (`requiredArtifacts`/`materialize`→`Untrusted`/`cacheKey`), `ArtifactSpec` (path/kind/strategy/sourceFacts), `MaterializedArtifact` (bytes/`generated:true`), the required-artifacts manifest, `EvalVerdict`/`EvalPass`/`EvalReject`/`EvalLayer`, the `MaterializeKey` (`target`/`dataVersion`/`seed`/`artifactPath`/`kitVersion?`), the `Provenance` record, and the `materialize:` config block — plus validation rules (cache-probe-precedes-generate-and-gate; both-gates-before-run/cache/commit; per-artifact `dataVersion`; never-overwrite-user-code; no-silent-materialize; native-default-short-circuit).
- **`contracts/`**:
  - `materialization.ts` — ILLUSTRATIVE TypeScript: the `MaterializationProvider` seam surface, `ArtifactSpec`/`MaterializedArtifact`, the consumed-seam edges (grounding/cache/agent/policy-gate/layout/runtime-validator) shown as the interfaces the engine touches, the `EvalVerdict` union, and the `Provenance` record — opening with a `/** … */` header citing Feature/refs/Constitution and a `LOAD-BEARING INVARIANT:` line ("`materialize` returns `Untrusted<T>`; only the policy gate strips the brand — no generated artifact runs/caches/commits ungated"). Marked "Illustrative TypeScript, not an implementation."
  - `required-artifacts.schema.json` — the required-artifacts manifest schema (`$id` under `https://zero.ever.co/schemas/037/`), descriptions citing FR-002/FR-003, a closing `$comment` tying to invariant 1 (the manifest is the target's, the engine only runs when a code-shaped guest is selected).
  - `materialize-config.schema.json` — the `ever.yml` `materialize:` block schema (`output`/`seed`/`commit`/`eval.{typecheck,runtime_validate,golden}`/`regenerate`), all keys optional with defaults, secrets by name, a closing `$comment` tying to Principles 1/4/10.
- **`quickstart.md`** — a creds-free walkthrough: a code-free `ever.yml` that opts a code-shaped guest in by one token; boot/build and watch the engine materialize the manifest's artifacts into the gitignored build cache (default); force the deterministic path (a 1:1 fact) and confirm byte-stability + no model call; force the AI path (a `tools/x.yaml`) under the offline/deterministic AgentProvider and confirm a gate-cleared, cached typed module; edit one fact and watch only that artifact regenerate; flip `commit: true` and inspect the marked artifact + its `@generated` banner; run `0 why <artifact>` and read the provenance; confirm that with **no** guest selected the engine never runs and the repo stays code-free.

## Complexity & Risks

- **The deterministic-vs-AI boundary leaking into "two engines."** The single biggest design risk is implementing a separate deterministic-adapter subsystem beside the AI engine — invariant 4 forbids it. Mitigation: `strategy.ts` is a *decision*, not a second engine; `generate-deterministic.ts`/`generate-ai.ts`/`copy-skill.ts` are three branches of one `generate` step sharing the same gather, eval-gate, cache, and materialize steps (invariant 4). Test: an export target (deterministic) and an AI-path tool both flow through the identical driver, gate, and cache.

- **Generated code must never look like a fact.** Putting generated `.ts` under `.ever/` would make a build artifact look like a fact to the Platform watcher, risk an author committing it, and blur P1. Mitigation: the default write target is an `ever.output/`-class **gitignored** build cache, never `.ever/`; the output folder is configurable but defaults safe; a committed artifact carries three redundant generated markers (FR-017–FR-020). Test: `materialize-write.test.ts` asserts no artifact path is under `.ever/`.

- **The brand must be unforgeable.** If anything other than the policy gate could strip `Untrusted`, ungated generated code could run. Mitigation: reuse the exact `Untrusted<T>` from `core/src/agent/output.ts`; the only value any run/cache/commit path may be constructed over is a policy-gate pass; even the typecheck/validate build steps run behind the sandbox (NFR-005). Test: `eval-gate.test.ts` proves an eval pass alone does not strip the brand.

- **Re-materializing on cosmetic edits.** Keying on the git SHA would regenerate on every commit, including comment-only edits — a cost and latency amplifier. Mitigation: `dataVersion` is a content hash of the gathered fact subset, per artifact; a cosmetic edit yields the same hash and stays hot; the watcher *nominates*, the per-artifact hash makes the *final* call (FR-014). Test: `data-version.test.ts` (cosmetic edit stays a hit).

- **Clobbering a user's brought code.** An imported real project may hand-author some artifacts; overwriting them would violate invariant 3. Mitigation: the engine fills only absent slots and treats any file without a generated marker as user-authored and off-limits (FR-025; Appendix F §F.8 I5). Test: `bring-your-own-code.test.ts`.

- **Vendoring a runtime's validity rules.** Reimplementing a guest runtime's own validity check would couple the core to that guest. Mitigation: L2 invokes each runtime's **real upstream** validator through its **public surface only** and normalizes the verdict; Ever Zero owns the wiring, not the rules (NFR-007). Test: `runtime-validator.ts` is a thin per-target adapter behind an interface.

- **Open clarifications (genuine doc gaps):** no-facts-to-derive-from skeleton-vs-error; missing-L2-validator fail-closed-vs-degrade; the final `runtime:` vs granular `providers:` spelling; whether the L2 semantic cache layer ships in v1; the build-cache eviction policy. Each is recorded at its decision site and in `research.md`; none blocks the seam's core shape.

## Progress

```
- [ ] Spec drafted; every FR/NFR/CON traced to the design / Appendix F or a Constitution principle (1/3/4/5/6/10)
- [ ] Phase 0 research complete (`research.md`) — 12 decisions recorded with rationale + alternatives
- [ ] Plan reviewed; Constitution Check passed (all 12 rows; Principles 1/3/4/5/6/10 explicitly honored; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] One seam (`MaterializationProviderRef`) minted like every existing ref; engine = the render pipeline pointed at code
- [ ] Deterministic templating (no model call) + constrained AI generation (via AgentProviderRef) + SKILL.md verbatim copy — three branches of one generate step
- [ ] `Untrusted` reused verbatim; eval-gate (typecheck+validate always; golden before commit) THEN policy gate; both modes clear identical gates; no-silent-materialize fallback
- [ ] Cache `(target, dataVersion, seed)` over the existing two-layer cache; `dataVersion` content-hash per artifact; hit skips generate+gate; per-artifact regeneration
- [ ] Default cache-only in a configurable gitignored build cache (never `.ever/`); `commit: true` opt-in -> marked, golden-required, reviewable-like-a-lockfile artifact
- [ ] Four invariants proven (code never required / P1 holds / bring-your-own-code / export target = deterministic special case) — encoded as runtime assertions
- [ ] Provenance recorded per artifact; `0 why <artifact>` surfaces it
- [ ] Scope held: policy gate, sandbox, the fed engine, ProjectLayoutRef, grounding, cache machinery, and each runtime's validator are CONSUMED, not re-implemented
- [ ] OSS-only / additive verified: native default path unchanged; engine dormant unless a code-shaped guest is opted in; nothing removed
```
