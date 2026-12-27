# Tasks: Generation / materialization layer (`MaterializationProviderRef`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: the **one** proposed native seam `MaterializationProviderRef` (`defineToken<MaterializationProvider>('ever.materialize')`) and the **one** generation engine behind it — the six-step pipeline (select target → gather facts → generate → eval-gate → cache → materialize/optionally commit) that compiles a code-free data repo into a selected runtime's required artifacts on demand: deterministic templating where a 1:1 map exists, constrained AI generation via the existing `AgentProviderRef` where not, Agent-Skills `SKILL.md` copied verbatim. The seam contract + `Untrusted` reuse land in `@ever-zero/core`; the token in `@ever-zero/plugin`; boot-time resolution in `@ever-zero/kernel`; the engine in `@ever-zero/runtime` (mirroring the render hot path); the `materialize:`/`runtime:` selection + `0 why` in `apps/cli`. Each guest/export target's **registration** is its own opt-in plugin under `packages/plugins/` — out of scope here beyond the shared seam (CON-001). The engine **consumes, never re-implements**: the policy gate + sandbox, the `AgentProvider`/`AgentRuntime` engine the artifacts feed, `ProjectLayoutRef` + `GroundingProviderRef`, `CacheProviderRef`, and each runtime's own validator command (via its public surface). Everything is proposed, native-phrased (no external runtime/framework/vendor product named or credited), additive (nothing removed), OSS-default-preserving (the engine lies dormant unless a code-shaped guest is opted in). All claims trace to the design / Appendix F and Constitution Principles 1/3/4/5/6/10.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel (different files, no shared state); every task names the concrete file path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins.

## Phase A — Setup

- **T001** Add the seam-contract source tree to `@ever-zero/core` — create empty typed stubs at `packages/core/src/materialize/{provider,artifact,manifest,provenance,eval-gate,index}.ts` (each exporting an `interface`/`type` placeholder or `throw new Error('not implemented')`) so Phase B tests compile and fail; assert NO guest-runtime package / model SDK dependency is added — the seam carries no vendor (FR-001, CON-001, NFR-007).

- **T002** [P] Mint the token in `@ever-zero/plugin` — add `MaterializationProviderRef = defineToken<MaterializationProvider>('ever.materialize')` to `packages/plugin/src/tokens.ts`, importing the `MaterializationProvider` type from `@ever-zero/core`, minted identically to every existing ref; re-export from `packages/plugin/src/index.ts` (FR-001, Principle 8).

- **T003** [P] Add the engine source tree to `@ever-zero/runtime` — create empty typed stubs at `packages/runtime/src/materialize/{driver,gather,strategy,generate-deterministic,generate-ai,copy-skill,eval-gate,runtime-validator,cache,materialize-write,regenerate,provenance,index}.ts` so Phase B tests compile and fail; confirm `packages/runtime/package.json` has `type: module`, a `vitest` devDep, a `@ever-zero/core` + `@ever-zero/plugin` workspace dependency, and a `typecheck` script (`tsc --noEmit`) (plan "Project Structure", FR-005).

- **T004** [P] Vendor the spec contracts into the engine + CLI — copy `contracts/materialization.ts` verbatim to `packages/runtime/src/materialize/contracts.ts` (the repo rule: source never reaches into `docs/specs/`); note in a header comment that the spec `contracts/materialization.ts` is authoritative and both copies move together (plan "Spec contracts are vendored, not imported").

- **T005** [P] Add the shared scripted-seam test fakes at `packages/runtime/test/fixtures/materialize-fakes.ts` — scripted `GroundingProvider`, `CacheProvider`, an offline/deterministic `AgentProvider` (creds-free, returns a schema-valid DEV plan), a `PolicyGate`, a `ProjectLayout` resolver, and a per-target `RuntimeValidator`, plus a default fact-set + `ArtifactSpec` factory and an `emit` spy — so every Phase B suite drives the engine with no live credentials (`CLAUDE.md` "Creds-free by design"). Depends on T003 stubs being import-resolvable.

- **T006** [P] Add manifest + config fixtures at `packages/runtime/test/fixtures/materialize/` — a valid required-artifacts manifest (an `agent`/`tool`/`channel`/`skill` mix) and invalid variants, plus a valid `ever.yml materialize:` block (`output`, `seed`, `commit: false`, `eval.{typecheck:true,runtime_validate:true,golden:required-on-commit}`, `regenerate: on-fact-change`) and invalid variants — to validate against `contracts/required-artifacts.schema.json` and `contracts/materialize-config.schema.json` (FR-002, FR-003, FR-027).

## Phase B — Tests first (TDD, written to FAIL)

### Seam-contract + native-default tests

- **T007** [P] Write `packages/runtime/test/materialize-native-noop.test.ts` — with NO code-shaped guest selected (default `runtime: native` / no `runtime:` key), the driver is NEVER entered: no gather, no generate, no cache write, the build cache untouched, the repo code-free (FR-023, NFR-001, NFR-003, acceptance #1). Must fail.

- **T008** [P] Write `packages/runtime/test/manifest.test.ts` against `contracts/required-artifacts.schema.json` — the seam asks the TARGET's `requiredArtifacts(target)` for the manifest (dispatched to the registered impl, not hard-coded in core); each `ArtifactSpec` carries `path` + `kind` + strategy default + `sourceFacts`; the valid fixture passes and the invalid variants fail (FR-002, FR-003, acceptance #2). Must fail.

### Generate-step tests (the deterministic-vs-AI split — three branches of one step)

- **T009** [P] Write `packages/runtime/test/strategy.test.ts` against `strategy.ts` — `decideStrategy(spec, facts)` returns `copy` for a skill, `deterministic` where a 1:1 map exists (export / agent scaffold / channel / a tool with a concrete impl), and `ai` where it does not (a YAML/learned tool with no body); the decision is one engine's mode selection, not a second engine (FR-007, FR-008, FR-026, acceptance #3/#4/#5, invariant 4). Must fail.

- **T010** [P] Write `packages/runtime/test/generate-deterministic.test.ts` against `generate-deterministic.ts` — a 1:1 fact (model id / instructions / sandbox choice / agent scaffold) templates to a byte-stable artifact with **no model call** (the scripted AgentProvider's `generate` is never invoked); same facts → identical bytes (FR-007, NFR-002, acceptance #3). Must fail.

- **T011** [P] Write `packages/runtime/test/generate-ai.test.ts` against `generate-ai.ts` — a `tools/x.yaml` (or a `0`-chat-learned tool) is generated to a typed module through the existing `AgentProviderRef` (the scripted offline AgentProvider), the output is pinned reproducible by `(target, dataVersion, seed)`, and the result rides out branded `Untrusted` (FR-007, FR-004, NFR-002, acceptance #4). Must fail.

- **T012** [P] Write `packages/runtime/test/copy-skill.test.ts` against `copy-skill.ts` — an Agent-Skills `SKILL.md` is copied byte-for-byte, never generated, never AI-touched, never schema-transformed; the AgentProvider is never called for a skill slot (FR-008, acceptance #5). Must fail.

### Eval-gate tests (Untrusted until BOTH gates; never silently materialize)

- **T013** [P] Write `packages/runtime/test/eval-gate.test.ts` against `eval-gate.ts` + `contracts/materialization.ts` — the gate runs L1 typecheck (always) → L2 the runtime's own validator (always, via the scripted `RuntimeValidator`) → L3 golden (only when `commit: true`), cheapest-first, a later layer skipped if an earlier failed; an `EvalPass` does NOT strip `Untrusted` (the policy gate must also pass); both the deterministic and AI artifacts clear the **identical** two gates (FR-009, FR-010, FR-026, acceptance #6/#7/#15). Must fail.

- **T014** [P] Write `packages/runtime/test/no-silent-materialize.test.ts` — a failing AI artifact triggers a **bounded** retry feeding the validator's verbatim diagnostics back as grounding; on exhaustion it falls back to a gated deterministic skeleton (which itself re-enters the gate) or a hard error; a failing artifact is NEVER cached/run/committed, and every outcome is logged (FR-011, FR-012, NFR-004, acceptance #8). Must fail.

### Cache + dataVersion tests (cache-first; per-artifact)

- **T015** [P] Write `packages/runtime/test/cache-key.test.ts` against `cache.ts` — the key is `(target, dataVersion, seed)` over the existing two-layer `CacheProviderRef`; a HIT returns the stored, already-gated bytes and skips generate (step 3) + eval-gate (step 4); `target` keeps two targets' artifacts in independent namespaces (no collision on `(dataVersion, seed)`); an L2 **semantic** recovery is re-eval-gated before use (FR-013, FR-016, NFR-003, acceptance #9, edge: two targets). Must fail.

- **T016** [P] Write `packages/runtime/test/data-version.test.ts` — `dataVersion` is a content hash of the gathered fact subset, NOT a git SHA; a cosmetic edit (reordered YAML key / reflowed comment) yields the same `dataVersion` and stays a hit; editing one fact invalidates ONLY the artifacts it feeds and every other artifact stays hot (FR-014, FR-015, acceptance #10/#11). Must fail.

### Materialize / commit / regenerate tests

- **T017** [P] Write `packages/runtime/test/materialize-write.test.ts` against `materialize-write.ts` — the default (`commit: false`) writes to an `ever.output/`-class **gitignored** build cache at the configurable `materialize.output` dir and points the runtime there; NO artifact path is under `.ever/`; `commit: true` additionally writes a marked artifact (a `@generated` banner + `linguist-generated` + a `dataVersion`/`seed` drift line) and a golden eval is required before that commit; writes are idempotent (FR-017, FR-018, FR-019, acceptance #12/#13). Must fail.

- **T018** [P] Write `packages/runtime/test/commit-not-source-of-truth.test.ts` — a hand-edited committed (`commit: true`) artifact is OVERWRITTEN by the next `dataVersion`-triggered regeneration (the `@generated DO NOT EDIT` banner says so); a file with NO generated marker is treated as user-authored and left untouched (FR-020, acceptance edge: hand-edit). Must fail.

- **T019** [P] Write `packages/runtime/test/regenerate.test.ts` against `regenerate.ts` — a per-artifact `dataVersion` drift misses the cache, re-runs generate + eval-gate for that one artifact, caches + (optionally) commits it, and leaves every unaffected artifact a hit — the render invalidation loop applied to source artifacts (FR-021, FR-015, acceptance #10). Must fail.

### Bring-your-own-code + invariants + provenance tests

- **T020** [P] Write `packages/runtime/test/bring-your-own-code.test.ts` — when an imported project hand-authored an artifact the target needs, the engine uses THEIRS as-is and generates only the missing artifacts; it never overwrites a user-authored file (FR-025, invariant 3, acceptance #14). Must fail.

- **T021** [P] Write `packages/runtime/test/invariants.test.ts` against the `assertInvariants` surface in `provenance.ts` — dev/test assertions hold: I1 the engine is entered only for a non-native target; I2 no artifact path is under `.ever/`; I3 a user-authored slot is never overwritten; I6 every emitted artifact is `Trusted` (the brand was stripped only by the policy gate); I7 no raw secret is inlined; and an export target emits only `deterministic`/`copy` (no `ai`) (FR-024, FR-026, NFR-001, NFR-005, invariants 1–4). Must fail.

- **T022** [P] Write `packages/runtime/test/provenance.test.ts` against `provenance.ts` + `contracts/materialization.ts` — every materialized artifact carries a `Provenance` record (target, strategy, source facts, `seed`, `dataVersion`, `model?` on the AI path, the per-layer gate verdict, `Untrusted`/`Trusted` status); it is recorded alongside the cache entry and to `.ever/state.json`; the record is the input `0 why <artifact>` renders (FR-022, acceptance #16). Must fail.

### Config + driver-API tests

- **T023** [P] Write `packages/runtime/test/materialize-config.test.ts` validating the T006 fixtures against `contracts/materialize-config.schema.json` — the valid default `materialize:` block passes; an invalid `eval` mode, a non-boolean `typecheck`, and a missing-default variant fail; secrets are referenced by NAME (no inline value) (FR-027, Principle 1, Principle 9). Must fail.

- **T024** Write `packages/runtime/test/materialize-driver.test.ts` end-to-end against the `driver.ts` surface — `materialize(target, layout, opts, deps)` sequences the six steps, probes the cache FIRST (a hit short-circuits before gather/generate/gate, mirroring `runtime/src/handle.ts:127-128`), runs the loop per-artifact, returns `Untrusted<…>`, and NEVER materializes a failing artifact; walks the quickstart across the scripted seams (native-noop → deterministic → ai → copy → gate → cache-hit → regenerate → provenance). Depends on the fakes (T005) and the unit suites (T007–T023) existing red (FR-005, acceptance #1/#9). Must fail.

## Phase C — Core implementation

- **T025** Implement the seam contract in `packages/core/src/materialize/` — `provider.ts` (`MaterializationProvider`: `requiredArtifacts(target)` / `materialize(facts, target) → Untrusted<…>` / `cacheKey(target, dataVersion, seed)`), `artifact.ts` (`ArtifactSpec` + `MaterializedArtifact { generated: true }`), `manifest.ts` (the required-artifacts manifest shape), `eval-gate.ts` (`EvalVerdict`/`EvalPass`/`EvalReject`/`EvalLayer` + `EvalProvenance`), `provenance.ts` (the `Provenance` record), and `index.ts`; reuse `Untrusted<T>`/`Output` from `core/src/agent/output.ts` (no change to that file); re-export from `packages/core/src/index.ts` (FR-001, FR-002, FR-004, FR-022). Makes T008 compile.

- **T026** Implement the strategy decision in `packages/runtime/src/materialize/strategy.ts` — `decideStrategy(spec, facts)`: `copy` for a skill, `deterministic` for export/agent/channel and a tool with a concrete impl, `ai` otherwise; one mode-selection, no second engine (FR-007, FR-008, FR-026). Makes T009 green.

- **T027** [P] Implement deterministic generation in `packages/runtime/src/materialize/generate-deterministic.ts` — template a 1:1 artifact from facts with NO model call; byte-stable for fixed facts (FR-007, NFR-002). Makes T010 green.

- **T028** [P] Implement AI generation in `packages/runtime/src/materialize/generate-ai.ts` — produce a typed module from a YAML/learned tool fact through the consumed `AgentProviderRef` (`generate` → `Output`), seed-pinned, branded `Untrusted`; depends only on the AgentProvider interface, no model SDK (FR-007, FR-004, NFR-002, NFR-007). Makes T011 green.

- **T029** [P] Implement verbatim skill copy in `packages/runtime/src/materialize/copy-skill.ts` — copy the Agent-Skills `SKILL.md` bytes unchanged into the target's skill slot; never call the AgentProvider (FR-008). Makes T012 green.

- **T030** Implement the gather step in `packages/runtime/src/materialize/gather.ts` — collect facts per artifact from the resolved `ProjectLayoutRef` locations, normalize dual-path concepts (e.g. memory), ground the AI path via the consumed `GroundingProviderRef`, and compute `dataVersionFor(spec, facts)` as a content hash of the canonicalized gathered subset (FR-006, FR-014, NFR-004). Makes T016 green.

- **T031** Implement the eval-gate in `packages/runtime/src/materialize/eval-gate.ts` + the L2 wiring in `runtime-validator.ts` — L1 typecheck (always) → L2 the runtime's OWN validator via its public surface (`runtime-validator.ts`, a thin per-target adapter behind an interface, never reimplementing the rules) → L3 golden (before `commit`); an `EvalPass` does not strip `Untrusted`; on failure run the bounded retry with diagnostics-as-grounding, then a gated deterministic skeleton, then a hard error, logging every outcome; NEVER materialize a failing artifact (FR-009, FR-010, FR-011, FR-012, NFR-005, NFR-007). Makes T013, T014 green.

- **T032** [P] Implement the cache in `packages/runtime/src/materialize/cache.ts` — `cacheKey(target, dataVersion, seed)` over the existing two-layer `CacheProviderRef`; L1 exact returns gated bytes directly; L2 semantic (AI-path only) is re-eval-gated before use; the probe is structured so the driver can short-circuit before gather/generate/gate; `target` disambiguates namespaces (FR-013, FR-016, NFR-003). Makes T015 green.

- **T033** [P] Implement materialize/commit in `packages/runtime/src/materialize/materialize-write.ts` — default (`commit: false`) writes to the configurable gitignored `materialize.output` build cache and points the runtime there (never `.ever/`); `commit: true` additionally writes a marked artifact (banner + `.gitattributes` `linguist-generated` + drift line) with a golden eval required; writes idempotent; refuse to write under `.ever/` or over a user-authored file (FR-017, FR-018, FR-019, FR-020, FR-025). Makes T017, T018 green.

- **T034** [P] Implement provenance in `packages/runtime/src/materialize/provenance.ts` — build + record the `Provenance` per artifact (cache sidecar + `.ever/state.json` + committed-artifact header), and `assertInvariants(target, layout, out, prov, opts)` encoding I1/I2/I3/I6/I7 + the export-no-ai check, run in dev/test before the `Untrusted<…>` is returned (FR-022, FR-024, FR-026, invariants 1–4). Makes T021, T022 green.

- **T035** Implement the regenerate loop in `packages/runtime/src/materialize/regenerate.ts` — on a per-artifact `dataVersion` drift, re-run generate + eval-gate for that one artifact, cache + (optionally) commit it, leave unaffected artifacts hot — the render invalidation loop applied to source artifacts (FR-021, FR-015). Makes T019 green.

- **T036** Implement the top-level driver in `packages/runtime/src/materialize/driver.ts` — `materialize(target, layout, opts, deps)`: read the target manifest (T025), then per artifact gather (T030) + compute `dataVersion`, **probe the cache FIRST** and short-circuit a hit before any work (mirroring `runtime/src/handle.ts:127-128`), else `decideStrategy` (T026) → generate (T027/T028/T029) → eval-gate (T031) → cache + materialize/commit (T032/T033) → record provenance (T034); run `assertInvariants`; return `Untrusted<…>`; NEVER throw past a fallback and NEVER materialize a failing artifact (FR-005, FR-016, FR-023, NFR-003). Makes T007, T024 green; export the whole surface from `packages/runtime/src/materialize/index.ts`.

## Phase D — Integration

- **T037** Wire the seam into the kernel boot + selection — extend `packages/kernel/src/config/select.ts` to recognize the `ever.yml` `materialize:`/`runtime:` selection inside the `DeclarativeSelection`, and confirm the seam resolves ONCE at the `resolve` phase and freezes after `[boot complete]` (`packages/kernel/src/lifecycle/phases.ts`), matching the selected token against a registering plugin's name-tokens — entered only for a code-shaped guest (FR-023, Principle 9). Touches `select.ts`.

- **T038** Add the `ever.yml materialize:` parser in `apps/cli/src/config/materialize.ts` — parse the `materialize:`/`runtime:` block (vendored from `contracts/materialize-config.schema.json`) into the kernel `DeclarativeSelection`, all keys optional with sane defaults, secrets by name; the host parses `ever.yml` (the kernel never opens it) (FR-027, Principle 1). Makes T023 green at the wiring level.

- **T039** Add the `0 why <artifact>` verb — `apps/cli/src/commands/why.ts` reads the `Provenance` record (committed-artifact header → `.ever/state.json` → cache sidecar) and renders it (target, strategy, source facts, seed, dataVersion, model, gate verdict, status); register it in `apps/cli/src/command-surface.ts` (FR-022, acceptance #16). Touches `why.ts` + `command-surface.ts`.

- **T040** Wire per-step + per-attempt observability — emit a step/attempt event through the `ObservabilityPoint` (`{name, emit}`, `packages/plugin/src/points.ts`) at each pipeline step and each bounded retry, so heal/fallback rates and the correction trail are first-class, not silent (FR-011, FR-012, plan "Observability"). Touches `packages/runtime/src/materialize/{driver,eval-gate}.ts`.

## Phase E — Polish

- **T041** [P] Author `packages/runtime/src/materialize/README.md` from `quickstart.md` — the seam + engine, the six steps, the deterministic-vs-AI split, the eval-gate + two gates, the cache key, default cache-only vs `commit: true`, the four invariants, and `0 why` — the creds-free walkthrough (plan Phase 1 quickstart). Docs-only.

- **T042** [P] Add the no-vendor-dependency audit at `packages/runtime/test/materialize-no-vendor.test.ts` (or a lint rule) — assert nothing under `packages/runtime/src/materialize/` imports a guest-runtime package, a specific model SDK, the policy-gate impl, or the cache impl directly — only the `@ever-zero/core` seam interfaces and `./contracts.js`; and the L2 `runtime-validator.ts` invokes each runtime's validator through its public surface only (CON-001, NFR-007, Principle 8). Edge case / guardrail.

- **T043** [P] Add the sandboxed-build-step guard at `packages/runtime/test/materialize-sandbox.test.ts` — assert the L1 typecheck + L2 validate build steps run behind the `ever.yml` sandbox boundary (default `node:vm`, `egress: deny`) so generated code is never executed un-gated, build graph included (NFR-005). Edge case / guardrail.

- **T044** [P] Add the latency/amplifier guard at `packages/runtime/test/materialize-cost.test.ts` — assert a cosmetic fact edit causes ZERO model calls (same `dataVersion` → hit) and editing one of N tools causes exactly one regeneration, not N — the cache makes generation a one-time, per-`dataVersion` charge (FR-014, FR-015, NFR-003, Complexity & Risks "re-materializing on cosmetic edits"). Edge case / perf.

- **T045** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked `TODO(NEEDS-CLARIFICATION, …)` comments at their decision sites — no-facts-to-derive-from skeleton-vs-error (`eval-gate.ts`), missing-L2-validator fail-closed-vs-degrade (`runtime-validator.ts`), final `runtime:`/`providers:` spelling (`apps/cli/src/config/materialize.ts`), L2-semantic-layer-in-v1 (`cache.ts`), build-cache eviction (`materialize-write.ts`) — each linked to the spec Clarifications. Docs/comments.

- **T046** [P] Update the touched packages' `README.md` (`packages/core`, `packages/runtime`, `packages/plugin`, `apps/cli`) to mention the new `MaterializationProviderRef` seam + engine surface + `0 why` verb (the repo rule: every package/app has a README updated in the same change as a surface change). Docs-only.
