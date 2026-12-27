# Implementation Plan: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: build **one opt-in integration plugin**, `@ever-zero/plugin-runtime-flue`,
> that runs a code-free Ever Zero data repo on the external OSS **Flue** agent-harness framework
> (`withastro/flue`, Apache-2.0, on `pi-ai`) through Flue's **public surface only** (`@flue/runtime`
> (+`/node`), the `flue` CLI, optionally `@flue/sdk`). A Flue agent IS a TS module, so the
> integration is **data → Flue-code transpile via the generation layer (037)**: register a
> `MaterializationProviderRef` target declaring Flue's required artifacts (`agents/*.ts`,
> `tools/*.ts`, copied `skills/*/SKILL.md`); deterministic templating for model/instructions/
> sandbox/MCP/agent-scaffold; constrained AI generation (via the existing `AgentProviderRef`)
> for YAML/`0`-learned tool bodies; skills + user TS tools copied verbatim. Provide the runtime
> behind `AgentProviderRef` (v1, no core change) → proposed `AgentRuntimeRef` (v2, 035), running
> the generated agent **in-process via `@flue/runtime` by default** (deploy/`route`/`@flue/sdk`
> opt-in). **Delta**: one new package under `packages/plugins/` + its registrations + an e2e
> sample; no `@ever-zero/*` package behavior changes. **Integration points**: 035 (the runtime seam it
> provides), 037 (the generation layer it registers against + consumes), 036 (`ProjectLayoutRef`
> for fact locations — consumed), 016 (`Untrusted` + policy gate + sandbox — consumed),
> `AgentProviderRef`/the AI render engine (the codegen path + the request-path facet contract),
> `CacheProviderRef`/`DeployTargetRef` (consumed). **Out of scope**: minting the seam (035),
> the generation engine itself (037), layout detection (036), the policy gate (016), native
> channels (`ChannelProviderRef`), the Eve/OpenGap features, compliance/SDK/verbs, and any
> `Ever Zero → Flue` exporter (a non-goal). Build order is OpenGap → Eve → **Flue**; Flue
> is the third, cleanest runtime plugin (no service supervision). Everything traces to the design, or a Constitution principle; Flue facts to
> The Flue docs/the architecture docs; nothing invented. Genuine gaps are `[NEEDS CLARIFICATION]` (spec CL-1…CL-5).

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM, pnpm 9, Turborepo** | Matches the monorepo (`tsconfig.base.json`, NodeNext, `"type":"module"`); the plugin is one more workspace package (Principle 12). Ever Zero's `>=24` satisfies Flue's `@flue/runtime` floor `>=22.19.0` (NFR-008). |
| Package location | **`packages/plugins/plugin-runtime-flue/` (`@ever-zero/plugin-runtime-flue`)**, private / `restricted` publish | Integration runtimes are separate opt-in plugins (CON-001; §8). Mirrors the existing `packages/plugins/*` layout and the `@ever-zero/deploy-vercel` precedent for a named-product integration plugin. |
| Plugin shape | **`definePlugin({ name, apply, provides, hooks })`** | The real `EverPlugin` contract (`packages/plugin/src/{types,define-plugin}.ts`): `name` is the only required field; `apply` makes it opt-in; `provides` registers seam impls; `hooks` participate in `select`/`render:setup`. FR-001/FR-003. |
| Opt-in predicate | **`apply: (cfg) => matchesFlueToken(cfg.providers?.agent)`** (`@ever-zero/plugin-runtime-flue` / `ever-plugin-runtime-flue` / `runtime-flue` / `flue`) | Active ONLY when the Flue token is selected (B.6 name-token matching); installing it never makes it a default. OSS-only rule: don't force `@flue/runtime` even though Flue is Apache-2.0. FR-002. |
| Seam attachment | **`AgentProviderRef` v1 (real, no core change) → proposed `AgentRuntimeRef` v2 (035), same `FlueRuntime` impl both** | The shipped `AgentProvider` (`generate`/`stream` → `Output`) is enough for the web render path on a cache miss; the richer lifecycle/sessions/channels need 035's `AgentRuntimeRef`, registered additively. `agent-provider.ts` header already names non-default adapters implementing the SAME contract. FR-003. |
| Integration mechanism | **data → Flue-code transpile via the generation layer (037)**; register a `MaterializationProviderRef` target | A Flue agent IS a TS module (`createAgent`), so the plugin cannot run facts directly — it materializes `agents/*.ts` + `tools/*.ts` and copies `skills/*/SKILL.md`. Not service-supervision (Eve) nor in-place recognition (OpenGap). FR-004. |
| Generate split | **Deterministic templating (no model call) for model/instructions/sandbox/MCP/agent-scaffold; constrained AI generation (via `AgentProviderRef`) for YAML/`0`-learned tool bodies; `SKILL.md` + user TS tools copied verbatim** | The keystone of 037 applied to Flue: only tool *bodies* with no 1:1 map need the AI path; everything else is `det`/`copy`. The AI path is the same constrained-decoding web-render engine, never a parallel one. FR-006/FR-007/FR-008. |
| Emitted module shape | **`createAgent(() => ({ model, tools, skills, sandbox, instructions }))` from `@flue/runtime`; `local()` from `@flue/runtime/node`; `import … with { type:'skill' }`; `import * as t from '../tools/t.ts'`** | The exact Flue authoring shape. `route` is emitted ONLY on deploy opt-in (FR-023). FR-005. |
| Substrate | **`pi-ai` (`@earendil-works/pi-ai`), HTTP via Hono — NOT the AI SDK** | `@flue/runtime` runs on `pi-ai`; model strings (`anthropic/claude-sonnet-4-6`) route via `pi-ai`, not an AI gateway. The plugin derives the `model` field as a `pi-ai` string and assumes no AI-SDK/AI-gateway semantics. FR-013. |
| Run mode | **In-process via `@flue/runtime` by default; deploy/`route`/`@flue/sdk` opt-in** | Flue is authored in-process (transpile then run is cleanest, no service to supervise) AND servable/deployable (Hono `route` + deploy targets + `@flue/sdk`) — the #66 "not a service" correction. One render = one Flue turn on a cache miss. FR-011/FR-012/FR-023. |
| Eval-gate | **L1 typecheck (always) + L2 `flue` build (the runtime's own validator, always, via the public `flue` CLI) + L3 golden (before commit)**, then the policy gate | 037's layered gate with Flue's L2 = a `flue` build. Ever Zero owns only the L2 invocation wiring, never Flue's validity rules (NFR-003). FR-009/FR-010. |
| Trust brand | **Generated TS born `Untrusted<…>`; only the §58 policy gate strips it** | Reuse `@ever-zero/core`'s `Untrusted<T>` (`core/src/agent/output.ts`); generated code never runs/commits ungated (build graph included). FR-009/FR-010; NFR-005; Principle 6. |
| Cache | **`(target, dataVersion, seed)` via 037 over the existing two-layer `CacheProviderRef`**, `target = "flue"` | Not a new cache — 037's machinery; the hot path never regenerates on a hit. FR-015/FR-017. |
| Materialize / commit | **Cache-only default → gitignored `ever.output/flue/**`; `commit: true` opt-in → marked, golden-required artifact** | `.ever/` is the fact namespace; generated code is a build artifact. Configurable codegen out-dir (`runtime.codegen.outDir`). FR-014/FR-016. |
| Sandbox | **`ever.yml` choice: Ever Zero `ServerSandbox` (`node:vm`, OSS default) OR Flue `local()`/`just-bash`/remote/container** | `core/src/policy/sandbox.ts` default; Flue backends are opt-in. Selecting Flue never silently changes the sandbox. FR-018. |
| MCP | **`ever.yml` choice: `@ever-zero/proto-mcp` / `0 connect` OR Flue `@modelcontextprotocol/sdk`** | Both speak the same MCP protocol; the bridge is a thin selector, not a translation. FR-020. |
| Secrets / least privilege | **Manifest: fs build-cache + fact read; empty default network; secrets by name; declared Flue packages only; Node `>=22.19.0` floor** | P9: the `pi-ai` model key + per-MCP tokens by name; network hosts (`pi-ai` endpoint + selected MCP) added only on deploy/remote opt-in; never an AI-gateway host. FR-019/FR-021/FR-022; NFR-002. |
| Selection plumbing | **`ever.yml` `providers.agent: flue` + optional `runtime.flue` block; host/CLI parses; kernel reads `DeclarativeSelection`** | The kernel never opens `ever.yml` (`kernel/src/config/select.ts`); the host parses and passes selection in. Declarative YAML, never `ever.config.ts` (Principle 1). FR-002; spec CL-4. |
| Testing | **Vitest** — unit (transpile templates, strategy decision, `flue`-build L2 wiring, the `runOnce`/`streamOnce` → `Output`/`Delta` mapping) with scripted seam fakes + golden fixtures for the deterministic tree; a **REAL** e2e (a sample repo: instructions + one `SKILL.md` + one `tools/search.yaml` → transpile → typecheck + `flue` build → in-process run) | COMPLETENESS-PROGRAM bar: REAL-tested (not mocks) + e2e. The AI tool-codegen path runs **creds-free** via a deterministic/offline `AgentProvider` honoring the typed-tool `outputSchema` (NFR-009). |
| Observability | **Reuse `ObservabilityPoint` (`{name, emit}`) for transpile/gate/run + per-retry events** | Heal/fallback/regenerate decisions are first-class, not silent (`plugin/src/points.ts`); composes with 037's provenance + the pipeline spans. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the `AgentProvider`/`Output`/`Delta`/`Prompt`/`GenOpts` contracts the request-path facet implements (`core/src/agent/{agent-provider,output}.ts`), the `Untrusted<T>` brand generated code carries, and the proposed `AgentRuntimeRef` (035) + `MaterializationProviderRef` (037) seam tokens the plugin provides/registers against once they land. Imported as vendor-agnostic interfaces (NFR-004).
- `@ever-zero/plugin` (workspace) — `definePlugin`, the `ProviderRegistration`/`PluginContext`/`needs` surface, the name-token matching for selection, and `ObservabilityPoint` for events (`plugin/src/{types,define-plugin,points,tokens}.ts`). 001-plugin-kernel.
- `@ever-zero/runtime` (workspace) — the render hot path that invokes the request-path facet **only on cache miss** (`runtime/src/handle.ts:127-128`, `runtime/src/providers.ts` `collectAgentStream`); the `CacheProviderRef` two-layer cache 037 reuses for the materialization cache. Consumed, not modified (NFR-001).
- **`@flue/runtime` (+`/node`)** (external, opt-in/peer) — Flue's public harness API: `createAgent`, `local()`, the in-process run host (the integration target). Pulled **only** when the Flue runtime is selected (FR-002); on `pi-ai` + Hono. Public surface only — never internals (NFR-003).
- **the `flue` CLI** (external, opt-in) — `@flue/cli` (Vite-based, `flue` bin); the plugin invokes **`flue build`** as the eval-gate's L2 validator, nothing else. `flue dev`/`flue init` are NOT Ever Zero's path (Ever Zero authors via `0`, serves via Nitro).
- **`@flue/sdk`** (external, opt-in) — the typed client for a **deployed** Flue agent; used only in the opt-in deploy/remote topology. Not on the default in-process path.

The plugin deliberately does **not** depend on: any other guest-runtime plugin; the Vercel AI SDK / an AI gateway (Flue is `pi-ai`, FR-013); `pi-ai` directly (FR-021 — only `@flue/runtime`); the generation engine's internals (it registers a target and consumes 037 through the seam); the policy gate's internals (only the `Untrusted` brand + `gate()` result); or layout detection (036 resolves fact locations). The Ever Zero core gains **no** Flue edge (NFR-004).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The data repo stays facts; the plugin generates `agents/*.ts` + AI tool bodies as **build artifacts** in a gitignored `ever.output/flue/**` cache (FR-014, FR-025), never `.ever/`; `commit: true` writes a clearly-marked, regenerable artifact, never the source of truth (FR-016); selection is a declarative `ever.yml` token + `runtime.flue` block, never `ever.config.ts` (FR-002). Code is NEVER required — the native runtime needs none; generation runs only because Flue was opted in (HARD RULE). |
| 2 | Agent is the request handler | **PASS (boundary)** | The request-path facet keeps the Agent the handler — on a render cache miss it runs ONE Flue turn and returns an `Output` (FR-011/FR-012); the model/runtime is a swappable field, not the handler. The AI tool-codegen path IS the Agent re-handling a generation request through the same `AgentProviderRef` (FR-008), not a build-time codegen step. The runtime is decided once at boot, not per request. |
| 3 | Probabilistic planning, deterministic output | **PASS** | Deterministic templating (no model call) for model/instructions/sandbox/MCP/agent-scaffold yields byte-identical output (FR-006); the AI tool path is probabilistic *planning* with the *output* pinned deterministic by `(target, dataVersion, seed)` and eval-gated (FR-008/FR-015); the render `Output` recovers determinism at the validate/repair boundary owned by the AI engine (consumed, unchanged). |
| 4 | Cache-first; inference is the exception | **PASS** | Generated artifacts are cached by `(target, dataVersion, seed)` over the existing two-layer cache; a hit runs zero transpile/codegen/gate (FR-015/FR-017); per-artifact, content-addressed regeneration means a cosmetic edit stays hot and one fact change regenerates only its artifact (FR-017). The request-path facet runs a Flue turn ONLY on a render cache miss (FR-012). With Flue unselected nothing runs (NFR-001). |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS (boundary)** | The AI tool body is grounded in the tool's YAML/learned spec + repo facts (no free invention) via the same `GroundingProviderRef` the web render uses (FR-008); the eval-gate is over the **artifact**, not the method, so an injected fact cannot smuggle an unsafe tool through; the bounded retry (owned by 037) feeds the validator's error, never untrusted instructions. Grounding/provenance machinery is consumed from 037, not redefined. |
| 6 | Sandboxed execution; no iframes ever; policy gate before anything executes | **PASS** | Generated Flue TS is born `Untrusted<…>` and only the §58 policy gate strips the brand, on top of the eval-gate (FR-009/FR-010); even the typecheck + `flue` build steps run behind the `ever.yml` sandbox (`node:vm` default, `egress: deny`), so generated code is never executed un-gated — build graph included (NFR-005). The runtime introduces no iframe and no trusted/bypass path; the execution boundary is an `ever.yml` choice (FR-018). |
| 7 | One source, every audience | **NA (supportive)** | A projection concern owned by the `RenderEngineRef`/`proto-*`. The Flue runtime produces an `Output` that the existing render machinery projects bi-modally; the plugin neither adds nor removes an audience surface. |
| 8 | Everything swappable except the fixed substrate | **PASS** | Flue is integrated as a token-selected opt-in plugin behind the runtime seam, never part of the fixed substrate (Vite, Nitro/h3, kernel) (FR-001/FR-002/FR-003); exactly one runtime wins per environment (035); the plugin uses Flue's **public surface only** and never vendors/forks it (NFR-003); no Flue edge leaks into the core (NFR-004). P8 already names "the agent framework" as a swappable interface — this is exactly that, additively. |
| 9 | Plugins install at runtime, least privilege; secrets by name | **PASS** | The plugin loads and resolves through the kernel by token at boot, never build-wired (FR-002/FR-003); it declares a least-privilege manifest (build-cache + fact-read fs; empty default network; the declared Flue packages only) and resolves every secret (the `pi-ai` model key, per-MCP tokens) **by name**, never in `ever.yml` or a generated artifact (FR-019/FR-021/NFR-002); `select` fails closed if the `@flue/runtime` dep or Node floor is unmet (FR-022). |
| 10 | Self-improvement lands as reviewable, reversible, eval-gated commits | **PASS** | Generation always passes the eval-gate (FR-009); a committed artifact is reviewable like a lockfile — `@generated` banner + `linguist-generated` + a `dataVersion`/`seed` drift line, golden-required, reversible by revert (FR-016); provenance + the bounded-retry trail are recorded by 037; selecting/configuring the runtime is a reviewable `ever.yml` diff (NFR-007). |
| 11 | Stable, crawlable URLs | **NA** | A routing concern; the Flue runtime produces an `Output` served behind the existing stable-URL machinery, unchanged. The plugin introduces no URL behavior. |
| 12 | TypeScript first; one spec across languages; no agent-orchestration scope it cannot ground | **PASS** | The plugin ships in the single TS runtime; it transpiles grounded facts into Flue's typed artifacts and runs them via Flue's public API — it does NOT take on ungroundable agent-orchestration scope (Principle 12). It integrates an existing framework behind a seam; it is not a new orchestration engine. |

**Violations / gates:** none. No principle is violated. The genuine open items (no-facts-to-derive-from skeleton-vs-error and missing-`flue`-build behavior — both owned by 037; dep-absent/Node-floor fail-vs-fallback; the run-mode `ever.yml` spelling; channels timing) are clarifications, not constitutional conflicts — see Complexity & Risks and the spec's Clarifications (CL-1…CL-5).

## Project Structure

Real paths this feature adds/touches in the `ever` monorepo. The feature is a **single opt-in plugin package** (CON-001): everything new lives under `packages/plugins/plugin-runtime-flue/`. The other `packages/*` / `apps/cli` entries are **registration/consumption seams owned by sibling features** (035 the runtime seam, 037 the generation layer, 036 layout, 016 the gate) — shown to fix where the plugin attaches; this feature does **not** modify their behavior (additive — FR-025). `[+]` new file, `[~]` additive edit/registration.

```
packages/
  core/                                  # @ever-zero/core — seam contracts (002); OWNED ELSEWHERE, consumed here
    src/
      agent/agent-provider.ts            # CONSUMED (no change) — AgentProvider/Prompt/GenOpts/Output/Delta the facet implements (FR-011)
      agent/output.ts                    # CONSUMED (no change) — Untrusted<T>/Output the brand rides on (FR-009)
      runtime/runtime-provider.ts        # CONSUMED (035, proposed) — AgentRuntimeRef the plugin provides v2 (FR-003)
      materialize/provider.ts            # CONSUMED (037, proposed) — MaterializationProviderRef the plugin registers against (FR-004)
      policy/gate.ts                     # CONSUMED (016) — the policy gate that strips Untrusted (FR-010)
      policy/sandbox.ts                  # CONSUMED (016) — ServerSandbox (node:vm default) the sandbox choice maps to (FR-018)

  plugin/                                # @ever-zero/plugin — EverPlugin contract, tokens, points (002); consumed here
    src/
      define-plugin.ts                   # CONSUMED (no change) — definePlugin the plugin uses (FR-001)
      tokens.ts                          # CONSUMED — AgentProviderRef (real) + the proposed runtime/materialize tokens for selection
      points.ts                          # CONSUMED — ObservabilityPoint for transpile/gate/run events

  runtime/                               # @ever-zero/runtime — route→ground→constrain→project (003); consumed here
    src/
      handle.ts                          # CONSUMED (no change) — the `if (!ctx.hit) generate` miss-path that calls the facet (FR-012)
      providers.ts                       # CONSUMED (no change) — collectAgentStream the stream facet drains

  plugins/
    plugin-runtime-flue/                 # [+] THE FEATURE — @ever-zero/plugin-runtime-flue (opt-in, private/restricted)
      package.json                       # [+] @ever-zero/plugin-runtime-flue; deps @ever-zero/core+@ever-zero/plugin; @flue/runtime peer/opt-in;
                                         #     flue (+@flue/sdk) optionalDeps; "type":"module"; build/typecheck/test scripts; engines node>=24
      tsconfig.json                      # [+] extends ../../../tsconfig.base.json
      README.md                          # [+] integration-plugin README (names Flue, Apache-2.0, public-surface-only, opt-in) — Phase E
      manifest.ts                        # [+] least-privilege P9 manifest: fs ever.output/flue/** + read facts; network [] default;
                                         #     secrets [MODEL_API_KEY,...] by name; packages [@flue/runtime,/node]; node ">=22.19.0" (FR-019/FR-021/FR-022)
      src/
        index.ts                         # [+] definePlugin: name, apply (opt-in token match), provides[AgentProviderRef (+AgentRuntimeRef),
                                         #     MaterializationProviderRef], hooks{select, render:setup} (FR-001/FR-002/FR-003)
        hooks/
          select.ts                      # [+] resolve runtime.flue opts; assert manifest; confirm @flue/runtime dep + Node floor; fail closed (FR-022)
          render-setup.ts                # [+] stage + validate the transpiled Flue source tree before serve
        materialize.ts                   # [+] FlueMaterializer: MaterializationProviderRef impl — declares requiredArtifacts; drives transpile (FR-004)
        transpile.ts                     # [+] transpile(facts) → FlueModuleSet (agents/tools/skills + manifest); the cold-path entry (FR-004/FR-005)
        gen/
          agent-skeleton.ts              # [+] renderFlueAgent(facts) → agents/<n>.ts (createAgent shape, deterministic) (FR-005/FR-006)
          field-maps.ts                  # [+] deterministic 1:1 maps: model(pi-ai string)/instructions/sandbox/MCP/route(opt-in) (FR-006/FR-013/FR-023)
          codegen-tool.ts                # [+] YAML/0-learned tool → typed tools/<n>.ts via AgentProviderRef (037 AI path), seed-pinned (FR-008)
          copy.ts                        # [+] copy SKILL.md verbatim + copy user-authored tools/*.ts as-is; never overwrite user files (FR-007)
        eval-gate-flue.ts                # [+] L2 wiring: invoke `flue build` (the runtime's own validator) via the public flue CLI (FR-009)
        provider.ts                      # [+] FlueRuntime (the request-path facet): import staged entry + @flue/runtime;
                                         #     generate→runOnce→Output, stream→streamOnce→Delta; one turn per cache miss (FR-011/FR-012)
        run/
          in-process.ts                  # [+] default run host: load the generated module via @flue/runtime; map pi-ai turn → Output/Delta (FR-011)
          deploy.ts                      # [+] OPT-IN: emit route + wire flue CLI deploy targets / @flue/sdk through DeployTargetRef (FR-023)
        bridge/
          sandbox.ts                     # [+] ever.yml choice: ServerSandbox (node:vm default) ↔ Flue local()/just-bash/remote (FR-018)
          mcp.ts                         # [+] ever.yml choice: @ever-zero/proto-mcp ↔ Flue @modelcontextprotocol/sdk (FR-020)
          channels.ts                    # [+] proposed: surface Flue Channels via ChannelProviderRef WHEN it lands (doc-reachable now) (FR-024)
        map.ts                           # [+] toPiInput(prompt,opts) + toOutputPayload(turn) + delta mapping helpers (FR-011)
        config.ts                        # [+] parse/validate the runtime.flue block (mode/deploy_target/sandbox/commit/mcp) — vendored from contracts (CL-4)
        contracts.ts                     # [+] VENDORED copy of docs/specs/044/contracts/*.ts (repo rule: src never reaches into docs/specs)
      test/
        fixtures/
          sample-repo/                   # [+] a code-free fact repo: .ever/instructions.md + skills/<n>/SKILL.md + tools/search.yaml + tools/x.ts
          flue-fakes.ts                  # [+] scripted seam fakes: offline AgentProvider (creds-free, schema-valid DEV tool), PolicyGate,
                                         #     CacheProvider, ProjectLayout resolver, a fake `flue build` runner (NFR-009)
        apply.test.ts                    # [+] opt-in: matches only the Flue token; contributes nothing when unselected (FR-002)
        transpile-deterministic.test.ts  # [+] renderFlueAgent byte-stable; model/instructions/sandbox/MCP 1:1; no model call (FR-006)
        copy.test.ts                     # [+] SKILL.md + user tools/*.ts copied verbatim; user file never overwritten (FR-007)
        codegen-tool.test.ts             # [+] YAML/learned tool → typed module via offline AgentProvider; seed-pinned; Untrusted (FR-008)
        eval-gate-flue.test.ts           # [+] typecheck + `flue build` L2 (via the fake runner); EvalPass alone doesn't strip Untrusted (FR-009/FR-010)
        provider-map.test.ts             # [+] generate→Output (Untrusted), stream→Delta mapping; one turn per call (FR-011/FR-012)
        substrate.test.ts                # [+] model derived as a pi-ai string; no AI-gateway/AI-SDK assumption (FR-013)
        cache-commit.test.ts            # [+] cache-only default → ever.output/flue/**, never .ever/; commit:true → marked artifact (FR-014/FR-015/FR-016)
        manifest.test.ts                 # [+] least-privilege manifest; secrets by name; declared packages only; Node floor recorded (FR-019/FR-021/FR-022)
        bridge.test.ts                   # [+] sandbox/MCP ever.yml choices default to node:vm / proto-mcp; Flue's are opt-in (FR-018/FR-020)
        no-vendor-leak.test.ts           # [+] only @flue/runtime(+/node)/@flue/sdk/flue CLI imported; no Flue internals, no pi-ai direct (NFR-003/NFR-004)

apps/
  cli/                                   # ever-zero-cli — the `0` binary (005/034); consumed here
    src/
      config/runtime.ts                  # [~] additive: recognize the ever.yml runtime.flue block into the kernel DeclarativeSelection (FR-002; CL-4)

apps/
  e2e/                                   # @ever-zero/e2e — REAL end-to-end harness
    flue-runtime.e2e.test.ts             # [+] sample repo (instructions + SKILL.md + tools/search.yaml) → transpile → typecheck + `flue build`
                                         #     → run in-process via @flue/runtime → Output clears the gate; cache hit on re-run; creds-free (NFR-009)

docs/specs/044-plugin-runtime-flue/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    flue-plugin.ts                       # [+] ILLUSTRATIVE TS: definePlugin shell + apply + provides + hooks; LOAD-BEARING INVARIANT line
    flue-materializer.ts                 # [+] ILLUSTRATIVE TS: FlueMaterializer (requiredArtifacts manifest) + FlueModuleSet + transpile signature
    flue-runtime.ts                      # [+] ILLUSTRATIVE TS: FlueRuntime request-path facet (generate→Output / stream→Delta) + pi-ai mapping
    flue-runtime-config.schema.json      # [+] the ever.yml runtime.flue block (mode/deploy_target/sandbox/commit/mcp; secrets by name)
    flue-manifest.schema.json            # [+] the least-privilege manifest (fs/network/secrets/packages/node-floor) JSON Schema
```

> **Legend:** `[+]` new file (this feature), `[~]` additive edit/registration (nothing removed — FR-025).
> The ONLY behavior this feature owns lives under `packages/plugins/plugin-runtime-flue/` + the
> spec dir + the e2e test. Every `packages/core|plugin|runtime` and `apps/cli` line is a seam
> **consumed** (owned by 002/035/037/036/016/005) — listed to pin attachment, not to change it.

Notes:
- The plugin carries **all** Flue specifics; `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` gain **no** Flue edge (NFR-004). The seams it touches are vendor-agnostic interfaces consumed through public surfaces.
- The integration is **transpile, not vendor-copy**: the plugin imports `@flue/runtime` / `@flue/sdk` / the `flue` CLI through their public surface only; it never reaches into Flue internals or reimplements Flue's validity rules (the L2 gate runs the real `flue build`) (NFR-003).
- Generated `.ts` is a **build artifact** under `ever.output/flue/**` (gitignored), never `.ever/`; `commit: true` writes a clearly-marked, reviewable artifact (FR-014/FR-016; Principle 1/10).
- **Spec contracts are vendored, not imported** (repo rule): `src/contracts.ts` + `src/config.ts` copy the relevant `contracts/*.ts` shapes verbatim rather than reach into `docs/specs/`; update both the spec contract and its vendored copy together.
- The `0NN` build follows the four sub-steps: Spec → deterministic transpile → AI tool-codegen + cache → capability bridging; the MVP cut is sub-steps through AI tool-codegen end-to-end on the sample repo.

## Phase 0 — Research → `research.md`

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / the Flue docs / the Constitution principle.

1. **A Flue agent IS a TS module → integrate via the generation layer (transpile), not service supervision or in-place recognition.** (Decision: register a `MaterializationProviderRef` target; transpile facts → `agents/*.ts` + `tools/*.ts`, copy `SKILL.md`. Rationale: the load-bearing fact; it makes Flue the cleanest generation-layer proof. Alternatives: supervise a Flue service — rejected, Flue has a public in-process API so a service is needless overhead and is Eve's mechanism; recognize files in place — rejected, the unit is code, not a fact directory.)
2. **Run in-process via `@flue/runtime` by default; deploy/`route`/`@flue/sdk` opt-in (the #66 service correction).** (Decision: in-process default; deploy escalation opt-in. Rationale: cleanest "transpile then run," no supervisor/health-poll/port/proxy; Flue is also servable but that is opt-in. Alternatives: always serve over HTTP — rejected, needless for the default; never serve — rejected, understates Flue and blocks the channels/deploy upside.)
3. **Substrate is `pi-ai`, not the AI SDK; model strings route via `pi-ai`.** (Decision: derive the `model` field as a `pi-ai` model string; assume no AI-gateway/AI-SDK semantics. Rationale: `@flue/runtime` runs on `@earendil-works/pi-ai` + Hono, the same lineage GitAgent uses; only Eve uses the AI SDK. Alternatives: route via an AI gateway — rejected, wrong substrate.)
4. **Attach at `AgentProviderRef` v1 (no core change) → proposed `AgentRuntimeRef` v2, same impl.** (Decision: v1 ships the runtime end-to-end behind the real seam; v2 adds the richer lifecycle additively. Rationale: `agent-provider.ts` already invites non-default adapters; fastest path to "a repo runs on Flue" with zero core change; 035's `AgentRuntimeRef` unlocks sessions/channels/schedules. Alternatives: wait for v2 — rejected, delays the runtime; fork the request path — rejected.)
5. **Deterministic-vs-AI split: only tool bodies with no 1:1 map need AI; everything else is `det`/`copy`.** (Decision: model/instructions/sandbox/MCP/agent-scaffold deterministic; `SKILL.md` + user TS tools copied verbatim; `tools/*.yaml` / `0`-learned tools AI-generated via `AgentProviderRef`. Rationale: 037's keystone applied to Flue — narrow the model surface to the expensive corner. Alternatives: AI-generate the whole module — rejected, non-deterministic + costly; require hand-written tools — rejected, breaks code-free.)
6. **Eval-gate L2 = a `flue` build via the public `flue` CLI; never reimplement Flue's validity rules.** (Decision: typecheck + `flue build` always; golden before commit; then the policy gate. Rationale: 037's layered gate; the runtime's own validator is its real upstream build; Ever Zero owns only the wiring (NFR-003). Alternatives: trust the AI output — rejected; reimplement Flue's checks — rejected, vendoring rules.)
7. **Cache by `(target, dataVersion, seed)` (`target="flue"`); cache-only default + opt-in commit.** (Decision: consume 037's cache; gitignored `ever.output/flue/**`; `commit: true` → marked artifact. Rationale: #66's "cache by `dataVersion`" made precise; the hot path never regenerates. Alternatives: a Flue-specific cache — rejected, duplicates 037; commit by default — rejected, P1.)
8. **Opt-in only, never a default — even though Flue is Apache-2.0.** (Decision: `apply` matches only the Flue token; native stays default. Rationale: OSS-only rule is about not *forcing* a dep; enabling Flue pulls `@flue/runtime` + `pi-ai` + Hono. Alternatives: default-on because permissive — rejected, violates the rule.)
9. **Least-privilege manifest + fail-closed `select`.** (Decision: fs build-cache + fact read; empty default network; secrets by name; declared Flue packages only; record the Node `>=22.19.0` floor; `select` fails closed on a missing dep/floor. Rationale: P9; masking a misconfiguration is worse than a clear boot failure. Alternatives: blanket network — rejected; silent native fallback — rejected (CL-3).)
10. **Sandbox + MCP are `ever.yml` choices defaulting to Ever Zero's; channels reachable-when-enabled.** (Decision: `ServerSandbox` (`node:vm`) / `@ever-zero/proto-mcp` default; Flue backends opt-in; Flue Channels bridged via the proposed `ChannelProviderRef` when it lands. Rationale: OSS default preserved even inside an opted-in guest; bridges are selectors over public surfaces. Alternatives: hardcode Flue's sandbox/MCP — rejected; build the channels seam here — rejected, owned elsewhere (CL-5).)
11. **Generated TS is a build artifact; the data repo stays code-free; the user may bring code.** (Decision: emit to the build cache; copy user-authored Flue `tools/*.ts` as-is and fill only gaps; never overwrite a user file. Rationale: P1 + HARD RULE; 037 invariant 3. Alternatives: clobber/regenerate user code — rejected.)
12. **Creds-free REAL testing via an offline `AgentProvider`.** (Decision: exercise the AI tool path with a deterministic/offline provider honoring the typed-tool `outputSchema`; a fake `flue build` runner for unit, the real `flue build` in e2e. Rationale: COMPLETENESS bar — REAL-tested without a live key (`CLAUDE.md` creds-free). Alternatives: mock the whole pipeline — rejected, not REAL; require a model key in CI — rejected.)

## Phase 1 — Design

- **`data-model.md`** — the entities/types/config this plugin introduces, as TS-ish interfaces + short prose referencing the contracts: the `EverPlugin` shape (`name`/`apply`/`provides`/`hooks`); `FlueMaterializer` (the `MaterializationProviderRef` impl: `requiredArtifacts(target)` → Flue's manifest, `materialize(facts, target)` → `Untrusted<…>`); `FlueModuleSet` (`agents`/`tools`/`skills` + `{ dataVersion, entry }`); the deterministic field-map inputs (`model`→pi-ai string, `instructions`, `sandbox`, MCP, optional `route`); `FlueRuntime` (the request-path facet: `generate(p,o?)`→`Output`, `stream(p,o?)`→`Delta` via `runOnce`/`streamOnce`); the `runtime.flue` config block (`mode`/`deploy_target`/`sandbox`/`commit`/`mcp`); and the least-privilege manifest shape — plus validation rules (opt-in-only; generated TS is `Untrusted` until both gates; cache-only-default never `.ever/`; user code never overwritten; in-process default; pi-ai model strings; secrets by name; Node floor).
- **`contracts/`**:
  - `flue-plugin.ts` — ILLUSTRATIVE TS: the `definePlugin` shell — `name`, `apply` (opt-in token match), `provides` (`AgentProviderRef` + proposed `AgentRuntimeRef` + `MaterializationProviderRef`), `hooks` (`select`/`render:setup`) — opening with a `/** … */` header citing Feature/refs/Constitution and a `LOAD-BEARING INVARIANT:` line ("opt-in only; a Flue agent is a TS module so the integration is transpile-via-037; generated TS is `Untrusted` until the policy gate clears it; Flue's public surface only, never vendored"). Marked "Illustrative TypeScript, not an implementation."
  - `flue-materializer.ts` — ILLUSTRATIVE TS: `FlueMaterializer` (`requiredArtifacts` → the `agents/*.ts` + `tools/*.ts` + `skills/*/SKILL.md` manifest), `FlueModuleSet`, the `transpile(facts)` + `codegenTool(spec)` signatures (the deterministic vs. AI split), and the `flue build` L2 wiring shown as a public-surface call.
  - `flue-runtime.ts` — ILLUSTRATIVE TS: `FlueRuntime` implementing the `AgentProvider` facet — `generate` → import `@flue/runtime` → `runOnce` → `brandUntrusted(toOutputPayload(turn))`; `stream` → `streamOnce` → `Delta` mapping (text→partial, tool→tool-call, done→final); the pi-ai input/output mapping helpers.
  - `flue-runtime-config.schema.json` — the `ever.yml` `runtime.flue` block schema (`mode: in-process|deploy`, `deploy_target`, `sandbox`, `commit`, `mcp`), all keys optional with defaults, secrets by name (never a value), `$id` under `https://zero.ever.co/schemas/044/…`, a closing `$comment` tying to Principles 1/8/9.
  - `flue-manifest.schema.json` — the least-privilege manifest schema (`filesystem`/`network`/`secrets`/`packages`/`node` floor), descriptions citing FR-019/FR-021/FR-022, a closing `$comment` tying to Principle 9.
- **`quickstart.md`** — a creds-free walkthrough: a code-free repo (`.ever/instructions.md` + one `skills/<n>/SKILL.md` + one `tools/search.yaml` + one existing `tools/x.ts`); add `providers.agent: "@ever-zero/plugin-runtime-flue"` (+ an optional `runtime.flue` block) to `ever.yml`; boot and watch the plugin transpile — a byte-stable `agents/<n>.ts`, the `SKILL.md` and `tools/x.ts` copied verbatim, `tools/search.ts` AI-generated under the offline `AgentProvider`; see typecheck + `flue build` gate the generated TS (`Untrusted` cleared only by the policy gate); confirm the agent runs **in-process via `@flue/runtime`** and answers a render as an `Output`; re-run unchanged → cache hit (no regeneration); edit one fact → only that artifact regenerates; flip `commit: true` and inspect the marked artifact + `@generated` banner; flip `sandbox`/`mcp` to Flue's and confirm the choice is honored; confirm that with the Flue token removed the plugin contributes nothing and the native runtime serves unchanged.

## Complexity & Risks

- **Generated TS leaking into the facts tree / looking like a fact.** Writing `agents/*.ts` or AI tool bodies under `.ever/` would blur P1 and risk an author committing build artifacts. Mitigation: the plugin consumes 037's cache-only default into a gitignored `ever.output/flue/**`, never `.ever/`; `commit: true` writes three redundant generated markers; `cache-commit.test.ts` asserts no artifact path is under `.ever/` (FR-014/FR-016; Principle 1).
- **The `Untrusted` brand must be unforgeable.** If anything but the policy gate could strip `Untrusted`, ungated generated Flue code could run. Mitigation: reuse the exact `Untrusted<T>` from `core/src/agent/output.ts`; the eval-gate (typecheck + `flue build`) never strips the brand on its own; even the build steps run inside the sandbox; `eval-gate-flue.test.ts` proves an `EvalPass` alone does not clear the brand (FR-009/FR-010; NFR-005; Principle 6).
- **Vendoring Flue's validity rules or internals.** Reimplementing what `flue build` checks, or importing Flue internals, would couple Ever Zero to Flue and break modularity-first. Mitigation: L2 invokes the **real** `flue` CLI build through its public surface and normalizes the verdict; the plugin imports only the declared public packages; `no-vendor-leak.test.ts` asserts no Flue internals / no direct `pi-ai` import (NFR-003/NFR-004; FR-021).
- **Substrate confusion (assuming the AI SDK / an AI gateway).** Treating Flue like Eve would route model calls wrong. Mitigation: derive `model` as a `pi-ai` string and route via Flue's `pi-ai` substrate; `substrate.test.ts` asserts no AI-gateway/AI-SDK assumption (FR-013).
- **Opt-in discipline / accidental default.** A plugin that contributes when merely installed would violate OSS-only-defaults. Mitigation: `apply` matches only the selected Flue token; `apply.test.ts` asserts zero contribution when unselected; NFR-001 keeps the native hot path byte-identical (FR-002).
- **Re-transpiling on cosmetic edits.** Keying on the git SHA would regenerate on comment-only edits. Mitigation: `dataVersion` (owned by 037) is a content hash of the gathered fact subset, per artifact; a cosmetic edit stays a hit; one fact change regenerates only its artifact (FR-017; Principle 4).
- **Clobbering a user's brought Flue code.** An imported real project may hand-author `tools/*.ts`. Mitigation: the plugin copies user modules as-is and generates only gaps; a file without a generated marker is off-limits; `copy.test.ts` covers it (FR-007; 037 invariant 3).
- **Run-mode / deploy scope creep.** Emitting `route` or wiring deploy by default would change Ever Zero's deploy posture. Mitigation: in-process is the default; `route`/deploy/`@flue/sdk` are opt-in and never change the default deploy target; the generated agent omits `route` unless opted in (FR-023).
- **Dep/Node-floor failure handling.** Selecting Flue without `@flue/runtime` (or below Node `>=22.19.0`) must not crash at first turn. Mitigation: `select` asserts the dep + floor and fails closed with an actionable message; `manifest.test.ts` covers it (FR-022; CL-3).
- **Open clarifications (genuine gaps), open / sibling features:** no-facts-to-derive-from skeleton-vs-error (CL-1, owned by 037), missing-`flue`-build behavior (CL-2, owned by 037), dep-absent/Node-floor fail-vs-fallback (CL-3), run-mode `ever.yml` spelling (CL-4, with 035/037), channels timing (CL-5, with the channels feature). None is a constitutional conflict.

## Progress

- [ ] Spec drafted; every FR/NFR/CON traced to the design, or a Constitution principle (8/9 primary; 1/3/5/6/10/12 where touched); Flue facts traced to the Flue docs/the architecture docs
- [ ] Phase 0 research complete (`research.md`) — 12 decisions with rationale + alternatives
- [ ] Plan reviewed; Constitution Check passed (all 12 rows; Principles 8 & 9 explicitly honored; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] The plugin is **opt-in only / never a default**; `apply` matches only the Flue token; contributes nothing when unselected (FR-002; NFR-001)
- [ ] Integration is **data → Flue-code transpile via 037**; the plugin registers a `MaterializationProviderRef` target and consumes 037 (not reimplements it) (FR-004)
- [ ] Deterministic templating (no model call) for model/instructions/sandbox/MCP/agent-scaffold; `SKILL.md` + user TS tools copied verbatim; only YAML/learned tool bodies AI-generated via `AgentProviderRef` (FR-006/FR-007/FR-008)
- [ ] Generated TS born `Untrusted`; eval-gate (typecheck + `flue build` + golden-before-commit) THEN the policy gate; copied skills not gated as code (FR-009/FR-010)
- [ ] **In-process via `@flue/runtime` is the default** run mode; one render = one Flue turn on a cache miss; deploy/`route`/`@flue/sdk` opt-in (FR-011/FR-012/FR-023)
- [ ] Substrate honored: `pi-ai` (not the AI SDK), HTTP via Hono; model strings are pi-ai strings with no AI-gateway assumption (FR-013)
- [ ] Cache-only default in gitignored `ever.output/flue/**`; `commit: true` opt-in → marked, golden-required artifact; per-artifact `(target, dataVersion, seed)` regeneration; never `.ever/` (FR-014/FR-015/FR-016/FR-017)
- [ ] Sandbox + MCP are `ever.yml` choices defaulting to Ever Zero's `ServerSandbox` (`node:vm`) / `@ever-zero/proto-mcp`; Flue's opt-in (FR-018/FR-020)
- [ ] Least-privilege manifest: build-cache + fact-read fs; empty default network; secrets by name; declared Flue packages only; Node `>=22.19.0` floor; `select` fails closed on missing dep/floor (FR-019/FR-021/FR-022; NFR-002)
- [ ] P1 holds: data repo stays code-free; generated TS is a build artifact, never a fact; code never required; selecting Flue changes no existing repo file (FR-025)
- [ ] No Flue type/package leaks into `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/other plugins; only Flue public surfaces used (NFR-003/NFR-004)
- [ ] REAL-tested (not mocks) + e2e; the AI tool path exercised creds-free via an offline `AgentProvider`; landed develop → stage → main (NFR-009)
- [ ] Five `[NEEDS CLARIFICATION]` items recorded as tracked TODOs at their decision sites and open / sibling features (CL-1…CL-5)
- [ ] `packages/plugins/plugin-runtime-flue/README.md` authored (integration-plugin README; names Flue, Apache-2.0, public-surface-only, opt-in)
- [ ] Plan reviewed
