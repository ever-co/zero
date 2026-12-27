# Implementation Plan: Runtime provider — Eve (`@ever-zero/plugin-runtime-eve`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: one **opt-in plugin** `packages/plugins/plugin-runtime-eve` (`@ever-zero/plugin-runtime-eve`)
> that **PROVIDES** the `AgentRuntimeRef`/`RuntimeProviderRef` seam (035) by integrating **Eve**
> (Vercel's Apache-2.0 durable-agent framework) as an Ever Zero runtime. **Delta**: a new plugin package
> only — it `provides` the existing seam, declares an Eve **required-artifacts manifest** for the
> materialization layer (037), runs/attaches an Eve service through Eve's **public surface** (`eve`
> CLI + `eve/client` + the `/eve/v1` protocol), and adapts that into the runtime's facets
> (request-path `AgentProvider`, sessions, channels, schedules). **Integration mechanism**:
> supervise a running HTTP service (Eve has NO public in-process API) and drive it via `eve/client`;
> three run modes by plugin config — **subprocess** (`eve build`/`eve start`), **attach**
> (`EVE_BASE_URL`), **remote**. **Integration, never derivation**: Ever Zero integrates Eve
> via its public package/CLI/protocol; it NEVER vendors, forks, copies, or reimplements Eve's
> compiler/discovery/harness/runtime/workflow internals (NFR-005/NFR-006/FR-017). **Out of scope**:
> the seam itself (035), the generation engine (037 — this plugin declares the manifest + reload
> wiring only), the layout seam (036), the channels seam (038), the policy gate (016), the Flue
> plugin (ever#66), export adapters, compliance, the client SDK (040), and the `0` runtime verbs.
> **Opt-in / OSS-default-preserving**: the native runtime stays the zero-config default; Eve loads
> only when `runtime: eve` is selected. Every claim traces to the design, or a Constitution principle; nothing invented. Genuine gaps are
> `[NEEDS CLARIFICATION]` (spec CL-1…CL-6).

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM, pnpm 9, Turborepo** | Matches the monorepo (`tsconfig.base.json`, ES2023/NodeNext, `"type":"module"`, `.js` import specifiers) every package extends; the plugin is part of the single TS runtime (Principle 12). Node ≥ 24 also satisfies Eve's own engine floor (Eve requires Node ≥ 24). |
| Package | **`@ever-zero/plugin-runtime-eve` under `packages/plugins/`, private/`restricted`, opt-in** | Mirrors every other plugin package (`@ever-zero/deploy-vercel`, `@ever-zero/provider-ai-sdk`); never added to the default plugin set. The integration-plugin precedent (`@ever-zero/deploy-vercel`) is the template (CON-001). |
| Seam attached | **`provides: [{ ref: AgentRuntimeRef, impl: (ctx) => new EveRuntime(ctx) }]`** | This feature PROVIDES the seam minted by 035; it does NOT mint a token. Same `provides` shape every provider plugin uses (`plugin/src/types.ts`). FR-001. |
| Integration mechanism | **Supervise a running Eve HTTP service; drive it via `eve/client` + `/eve/v1`** | Load-bearing Eve fact: there is **no public in-process Node API** to load+compile+run an Eve agent — a host invokes a *running* service over HTTP. So the runtime is service-supervision, not in-process embedding (unlike the Flue plugin, ever#66). |
| Official client | **Direct dep on `eve` + `eve/client` (`Client`/`ClientSession`/`ClientError`)** | Use the product's official typed client + protocol; never hand-roll `/eve/v1` (official-SDK rule, NFR-006). Any deliberate non-use (a thin health probe) is documented (FR-017). |
| Run modes | **`subprocess` \| `attach` \| `remote`, an `ever.yml` `eve.mode` field** | The design (each runtime plugin exposes a run-mode CONFIG). subprocess = supervised `eve build`+`eve start` (dev: `eve dev`); attach = `EVE_BASE_URL` external service; remote = managed deployment. Resolved once at boot. FR-006/FR-007. |
| Code-shaped runtime | **Declare an Eve required-artifacts manifest; HAND OFF to `MaterializationProviderRef` (037)** | An Eve agent's unit is `.ts` under `agent/`; Principle 1 + HARD RULE forbid requiring code in the data repo. The plugin declares the manifest; 037 generates/eval-gates/caches. FR-004/FR-005; CON-002. |
| Materialization split | **Deterministic templating where 1:1; constrained AI gen where not; `SKILL.md` verbatim** | 037's discipline reused, not re-implemented: model id/instructions/sandbox/scaffold are deterministic; `tools/x.yaml` or a `0`-CLI-learned tool → typed `agent/tools/x.ts` via the render engine; Agent-Skills copied byte-for-byte. |
| Layout & user code | **Consume `ProjectLayoutRef` (036); use the user's existing `agent/` as-is, generate only the gap** | 036 recognizes facts + any existing `agent/` tree without moving files; the plugin never overwrites hand-authored Eve code (FR-005). |
| Request-path facet | **An `AgentProvider` over `eve/client` (open/continue session → `/eve/v1` stream → `Output`)** | The runtime's request-path facet is the unchanged 002/007 `AgentProvider` shape, obtained FROM the active runtime (035 FR-002/FR-003); the pipeline never knows it is Eve. FR-008. |
| Channels | **Bridge Eve's 8 channels onto `ChannelProviderRef` (038); report absent honestly** | Eve ships HTTP/Slack/Discord/Telegram/Twilio/Teams/Linear/GitHub; 038 owns the native inbound seam; the plugin bridges, it does not ship a channel product into the core (FR-009). |
| Sandbox | **`ever.yml` choice: Ever Zero `ServerSandbox` (`node:vm`) default, or an Eve backend; OSS default = no commercial dep** | (sandbox host an `ever.yml` choice). Eve's backends are vercel/docker/microsandbox/just-bash; the creds-free default avoids the commercial ones (NFR-004; CL-2). |
| Output trust | **Eve stream output stays `Untrusted<…>` until the §58 gate (016) clears it** | Reuse `@ever-zero/core`'s `Untrusted<T>` brand; the plugin adds no trusted/bypass path; Eve content is data, never a prompt (FR-014; Principles 5/6). |
| Secrets | **By name, least-privilege `needs` manifest** | The plugin declares `needs { net: [eve host], secrets: [model cred, channel tokens, bearer], fs: [codegen dir, proc cwd] }`; blank credential ⇒ ABSENT; mirrors `@ever-zero/deploy-vercel`'s `VERCEL_NEEDS` posture (FR-016; NFR-002; Principle 9). |
| Lifecycle | **Supervise within kernel phases; resolve once at boot; idempotent teardown (no orphan child)** | `phases.ts`: resolve at `resolve`; the request path never re-decides (§75.3). subprocess teardown must reap the child cleanly (NFR-008). FR-010. |
| Observability | **Record runtime active + run mode + service lifecycle + the `eve/client` request subtree against the host `SpanSink`** | Composes with the pipeline's structural spans, consistent with 007's `SpanSink` (no hard `@opentelemetry/api` dep). FR-015. |
| No vendor edge | **`eve`/`eve/client` imported ONLY in this package; nothing crosses `@ever-zero/core`** | Mirrors 007 NFR-009 / 035 NFR-005: the core stays vendor-free; all Eve types confined here (NFR-005). |
| Testing | **Vitest** — creds-free unit/integration over a FAKE/loopback Eve service + deterministic materialization; a cred-gated `test/live/` driving a real `eve start` + `eve/client` | Vitest is the monorepo runner; the green suite needs no live creds (`CLAUDE.md` "Creds-free by design"); live tests `it.skipIf(!hasCred(...))` exactly like `@ever-zero/deploy-vercel`'s `test/live/`. COMPLETENESS-PROGRAM = REAL-tested + e2e (NFR-009). |
| Storage | **None of its own** | The plugin persists nothing; durability is Eve's (the Workflow DevKit world); generated artifacts live in 037's build cache. NFR-008. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the `RuntimeProvider`/`AgentRuntimeRef` contract (035) the plugin implements, the `AgentProvider`/`Output` request-path shape (002/007), and the reused `Untrusted<T>` brand (`core/src/agent/output.ts`). Imported as types only — no Eve type crosses it (NFR-005).
- `@ever-zero/plugin` (workspace) — `definePlugin`, the `AgentRuntimeRef` selection token (re-exported by 035), the `provides`/`needs`/`PluginContext` surface, and `ObservabilityPoint` for lifecycle/request events (`plugin/src/{tokens,points,types}.ts`).
- `@ever-zero/runtime` (workspace) — the request pipeline (003) that obtains the request-path facet from the active runtime (`runtime/src/{handle,providers}.ts`); the cache short-circuit the materialized-artifact path rides (037 owns the cache).
- `eve` (external, Apache-2.0) — Eve's CLI (`eve build`/`eve start`/`eve dev`/`eve info`) for the subprocess run mode + the eval-gate's runtime validator; **public surface only**, never its internals.
- `eve/client` (external, Apache-2.0) — the typed Node/TS client (`Client`, `ClientSession`, `ClientError`) wrapping `/eve/v1` (sessions, streaming, per-turn `outputSchema`, bearer/basic auth); the request-path facet and attach/remote modes are built on it (FR-008/FR-017).

The plugin deliberately does **not** depend on: any other guest-runtime plugin, the materialization *engine*'s internals (it depends only on the `MaterializationProviderRef` seam interface from 037 and declares a manifest — generation is 037's), a native channel *implementation* (it bridges onto 038's seam), the policy gate's internals (it only requires the `Untrusted` brand), or any cache (037's). Eve's internal compiler/discovery/harness/runtime/Workflow-DevKit modules are **never** imported (NFR-005/FR-017).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | An Eve agent's `.ts` is **never required in the data repo**: the runtime declares a required-artifacts manifest and the materialization layer (037) generates the `agent/` tree into a gitignored `ever.output/`-class build cache (`runtime.codegen.outDir`), never `.ever/`; generated `.ts` is a build artifact, committed only if 037's `commit: true` is opted in, as a clearly-marked reversible artifact (FR-004/FR-005; NFR-007). Selection/config is declarative `ever.yml`, never `ever.config.ts` (FR-016). A user MAY bring a real `agent/` project (imported repo); Ever Zero uses theirs and generates only the gap (FR-005). |
| 2 | Agent is the request handler | **PASS (boundary)** | The runtime's request-path facet IS an `AgentProvider` (002/007) — generation at request time on a cache miss — now backed by an Eve session over `eve/client` (FR-008). The model/runtime is a swappable field of the application; selecting Eve swaps the runtime, never makes it a build-time codegen step. The handler stays the Agent; Ever Zero just routes its turn into a running Eve service. |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | The request-path facet returns a schema-valid `Output` via the same validate/repair boundary (007) — Eve's per-turn `outputSchema` over `/eve/v1` is constrained to the typed kit. Determinism of any *generated artifact* is 037's (`(target, dataVersion, seed)` + eval-gate); this plugin adds no new ungated generation path. |
| 4 | Cache-first: inference is the exception | **PASS (boundary)** | The Eve request-path facet is invoked ONLY on a cache miss at the synthesis tier (003/012 own the cache); the seam adds no default-path inference. Materialized Eve artifacts are cached by 037 keyed `(target, dataVersion, seed)` — a fact-unchanged boot regenerates nothing; the native default path (Eve absent) is byte-identical to today (NFR-001). |
| 5 | No hallucinated facts — everything grounded | **PASS (boundary)** | Grounding stays Ever Zero's (`GroundingProviderRef`), threaded into the turn the facet sends to Eve; Eve message/stream content is treated as **data, never a new prompt** (FR-014). The honest-capabilities rule (FR-013) is the same anti-fabrication spirit — the plugin never fakes a channel/schedule/session Eve lacks, and never fabricates a base URL or a "ready" service (honest-seams). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Eve render `Output` stays `Untrusted<…>` until the §58 policy gate (016) clears it; the plugin introduces no trusted/bypass path and no iframe (FR-014). The executing sandbox is an `ever.yml` choice — Ever Zero's `ServerSandbox` (`node:vm`, `egress: deny` by default) or an Eve backend — and the OSS default requires no commercial sandbox (FR-011; NFR-004). |
| 7 | One source, every audience | **NA (supportive)** | Bi-modal projection (HTML / Markdown / JSON / MCP) stays the `RenderEngineRef` + `proto-*`'s job, wrapped around whatever runtime is active; the Eve runtime produces the same structured `Output` the projection layer already lowers. The plugin adds no audience surface of its own. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The Eve runtime is a token-selected, runtime-installed plugin — not the fixed substrate (Vite, Nitro/h3, kernel). Selecting `runtime: eve` replaces the native runtime with **no edit** to `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/any other plugin (FR-002; NFR-003). P8 already names "the agent framework" as a swappable interface — this is exactly that, realized for Eve. Ever Zero **integrates** Eve through its public surface; it never forks the core or vendors Eve (FR-017; NFR-005). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The plugin loads and resolves through the kernel by token at boot, never build-wired (NFR-003); it declares a least-privilege `needs` manifest (the Eve host, by-name secrets — model credential, channel tokens, attach/remote bearer — and the fs scope for the codegen dir + supervised cwd); secrets resolved by name, never in `ever.yml`, blank ⇒ absent (FR-016; NFR-002). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (boundary)** | Selecting/swapping/configuring the Eve runtime is a reviewable, reversible `ever.yml` diff (NFR-007). Any committed materialized Eve artifact (037 `commit: true` opt-in) is a clearly-marked `@generated`, regenerable, revert-able artifact — never the source of truth. The self-improvement loop proper is 013's; the materialization eval-gate is 037's. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern; the runtime seam introduces no URL behavior — Eve's turns are served behind the stable URL space the pipeline already owns. (Eve's own channel routes under `/eve/v1` are an internal service detail behind the bridge, not Ever Zero's public URL space.) |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS runtime; the contract it implements is expressed once in `@ever-zero/core` (035) and not forked. The plugin does **not** take on agent-orchestration scope Ever Zero cannot ground (Principle 12) — it integrates an external runtime behind a seam and grounds every turn in facts; orchestration/durability stay Eve's, surfaced honestly, never re-implemented as ungroundable scope. |

**Violations / gates:** none. No principle is violated. The six open items (run-mode default & dev variant, sandbox default, channel bridge vs Eve-native serving, schedules under attach/remote, materialized-artifact location vs Eve's discovery root, reload strategy) are clarifications, not constitutional conflicts — see Complexity & Risks and the spec's Clarifications block.

## Project Structure

Real paths this feature adds/touches in the `ever` monorepo. The feature is an **opt-in plugin** (CON-001): the new package is `packages/plugins/plugin-runtime-eve`. It **provides** the `AgentRuntimeRef` seam (035, in `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/kernel`) and **consumes** the materialization (037), layout (036), and channels (038) seams — those packages are touched only at their already-defined seams (no change owned here). `apps/cli` is touched only to recognize the `ever.yml` `eve:` options block in the declarative-selection parse (the kernel never opens `ever.yml`). Everything is additive — no existing file is removed.

```
packages/
  core/                                   # @ever-zero/core — seam contracts (035 owns AgentRuntimeRef); NOT changed here
    src/
      runtime/runtime-provider.ts         # [consumed] the RuntimeProvider contract EveRuntime implements (035)
      agent/agent-provider.ts             # [consumed] the AgentProvider request-path facet shape (002/007)
      agent/output.ts                     # [consumed] Untrusted<T> + Output the Eve facet returns (FR-014)
                                          #   (no edits owned by THIS feature; listed to show the seams used)

  plugin/
    src/tokens.ts                         # [consumed] AgentRuntimeRef selection token re-export (035) — matched by `runtime: eve`

  kernel/
    src/lifecycle/resolve-runtime.ts      # [consumed] resolves the winning AgentRuntimeRef once at boot (035) — EveRuntime when selected
    src/config/select.ts                  # [consumed] the declarative-selection waterfall the `runtime: eve` token + opts ride

  runtime/
    src/handle.ts                         # [consumed] cache-miss synthesis calls the active runtime's request-path facet (003/035)
    src/providers.ts                      # [consumed] obtains the request-path facet from the active runtime (035 FR-003)

  plugins/
    plugin-runtime-eve/                   # [+] @ever-zero/plugin-runtime-eve — THE FEATURE (opt-in, private/restricted)
      package.json                        # [+] deps: @ever-zero/core, @ever-zero/plugin, @ever-zero/runtime, eve, eve/client; restricted publish
      tsconfig.json                       # [+] extends ../../../tsconfig.base.json
      README.md                           # [+] integration-plugin README (names Eve; deploy-vercel precedent) — Phase E / task
      src/
        index.ts                          # [+] named exports: default plugin, EveRuntime, EVE_NEEDS, EVE_RUNTIME, config types
        plugin.ts                         # [+] definePlugin: provides[AgentRuntimeRef] = EveRuntime; enforce/apply; declares needs
        runtime.ts                        # [+] EveRuntime: implements RuntimeProvider — boot/attach/teardown, requestFacet(),
                                          #     sessions/channels/schedules facets, capabilities (FR-001/FR-008/FR-009/FR-013)
        config.ts                         # [+] parseEveConfig + EveConfigSchema: run mode, baseUrl, sandbox, channels, codegen
                                          #     outDir; secrets BY NAME (assertNoInlineSecret); least-privilege EVE_NEEDS (FR-016/NFR-002)
        manifest.ts                       # [+] EVE_REQUIRED_ARTIFACTS: the Eve agent/ manifest handed to 037 (FR-004)
        materialize-handoff.ts            # [+] declare the manifest to MaterializationProviderRef + reload-on-regenerate wiring (FR-004/FR-012)
        service/
          supervise.ts                    # [+] subprocess mode: spawn/supervise `eve build`+`eve start` (dev: `eve dev`); reap child (FR-006/NFR-008)
          attach.ts                       # [+] attach/remote modes: connect eve/client Client to EVE_BASE_URL; health/info; no spawn (FR-007)
          health.ts                       # [+] gate "ready" on /eve/v1 health/info; never fabricate a URL or a ready state (honest-seams)
        request-facet.ts                  # [+] AgentProvider over eve/client: open/continue ClientSession → /eve/v1 stream → Untrusted Output (FR-008/FR-014)
        channels-bridge.ts               # [+] bridge Eve's 8 channels onto ChannelProviderRef (038); report absent honestly (FR-009/FR-013)
        schedules.ts                      # [+] surface Eve schedules through the schedules facet; host-fired vs supervised (FR-009; CL-4)
        connections.ts                    # [+] map Ever Zero MCP/OpenAPI facts to Eve connections / bridge via @ever-zero/proto-mcp (FR-011)
        capabilities.ts                   # [+] honest RuntimeCapabilities for the active run mode (FR-013)
        trace.ts                          # [+] runtime/run-mode/service-lifecycle + request subtree spans against the host SpanSink (FR-015)
        needs.ts                          # [+] EVE_NEEDS (frozen): net host(s), by-name secrets, fs scope (FR-016/NFR-002)
      test/
        plugin.test.ts                    # [+] provides[AgentRuntimeRef]; opt-in; nothing-removed (FR-001/FR-002/FR-015)
        config.test.ts                    # [+] parse run mode/opts; secret-by-name; inlined-secret ⇒ fail loud; blank ⇒ absent (FR-016/NFR-002)
        manifest.test.ts                  # [+] the Eve required-artifacts manifest is declared; pending when 037 off (FR-004/CON-002)
        request-facet.test.ts            # [+] facet returns a schema-valid Untrusted Output over a FAKE eve/client (FR-008/FR-014)
        capabilities.test.ts             # [+] sessions/channels/schedules honest per mode; unsupported ⇒ "not provided" (FR-009/FR-013)
        supervise.test.ts                # [+] subprocess: spawn gated on health; teardown reaps child; no orphan (FR-006/NFR-008)
        attach.test.ts                   # [+] attach: no spawn; connects to EVE_BASE_URL; unreachable ⇒ fail loud (FR-007)
        untrusted.test.ts                # [+] Eve output stays Untrusted; no trusted/bypass path (FR-014; Principle 6)
        no-vendor-leak.test.ts           # [+] eve/eve-client imported ONLY here; no Eve type crosses @ever-zero/core (NFR-005)
        live/
          eve.live.test.ts               # [+] cred-gated: real `eve start` + eve/client; it.skipIf(!hasCred(model)) (NFR-009)

  apps/
    cli/
      src/config/                         # [~] recognize the `ever.yml` `eve:` options block in the declarative-selection parse
                                          #     (additive; the kernel still never opens ever.yml) (FR-016)

docs/specs/043-plugin-runtime-eve/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    eve-runtime.ts                        # [+] EveRuntime ⊨ RuntimeProvider (035) — Illustrative TS; LOAD-BEARING INVARIANT:
                                          #     public-surface-only + Untrusted output + opt-in + no core edit
    eve-config.schema.json                # [+] the ever.yml `runtime: eve` + `eve:` options block (mode/baseUrl/sandbox/channels/
                                          #     codegen.outDir; secrets by name) (FR-016)
    eve-required-artifacts.schema.json    # [+] the Eve required-artifacts manifest handed to 037 (FR-004)
docs/extending/
  runtime-eve.md                          # [+] integration-plugin doc (names Eve, framed as integration) — Phase E / task
```

> **Legend:** `[+]` new file, `[~]` additive edit to an existing file, `[consumed]` an existing
> seam this feature uses without owning a change to it (nothing removed — FR-015).
> The seam (035), the generation engine (037), the layout seam (036), and the channels seam (038)
> are **owned by their own features**; this plugin only provides/consumes them at their public
> contracts. `eve`/`eve/client` appear **only** under `packages/plugins/plugin-runtime-eve/`.

Notes:
- `@ever-zero/core` carries **no** Eve edge (NFR-005); it MUST NOT depend on this plugin. `eve`/`eve/client` are imported ONLY inside this package.
- The request-path facet IS the existing `AgentProvider` shape (002/007) — `@ever-zero/runtime` only obtains it from the active runtime (035 FR-003), an additive indirection that is byte-identical for the native default (NFR-001).
- Eve's `.ts` artifacts are **not** generated here — `manifest.ts` declares the required-artifacts manifest and `materialize-handoff.ts` wires it to `MaterializationProviderRef` (037), which generates/eval-gates/caches them (FR-004; CON-002).
- The §58 policy gate (016) is consumed, not re-implemented: Eve stream output stays `Untrusted<…>` until the gate clears it (FR-014).
- Eve's durability (the Workflow DevKit world), discovery, compile, and harness are **Eve's** — reached only through `eve build`/`eve start`/`eve info` + `eve/client`, never imported (FR-017; NFR-006).

## Phase 0 — Research → `research.md`

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / the Constitution principle.

1. **Integrate Eve as a runtime PROVIDING `AgentRuntimeRef` (035), opt-in, never default.** (Decision: a separate opt-in plugin that `provides` the seam. Rationale: P8 names the agent framework as swappable; OSS-only-default keeps the native runtime default. Alternatives: a default Eve runtime — rejected, violates OSS-only-default + forces the dep; minting a new seam — rejected, 035 owns it.)
2. **Service supervision via the public surface, not in-process embedding.** (Decision: run a real Eve service and drive it via `eve/client` + `/eve/v1`. Rationale: Eve exposes **no public in-process Node API** — the only integration surfaces are the CLI, the protocol, and the client. Alternatives: importing Eve's compiler/harness — forbidden, internals + NFR-005/FR-017; hand-rolling `/eve/v1` — rejected, official-SDK rule.)
3. **Three run modes by plugin config (subprocess / attach / remote).** (Decision: an `ever.yml` `eve.mode` field. Rationale: different deployments need a supervised child, an external service, or a managed deployment; one config seam covers all. Alternatives: subprocess-only — rejected, no managed/external story; auto-detect — deferred to CL-1.)
4. **Code-shaped runtime ⇒ declare a required-artifacts manifest and hand off to 037.** (Decision: the plugin declares the Eve `agent/` manifest; 037 generates. Rationale: Principle 1 + HARD RULE forbid code in the data repo; generation is the materialization layer's job. Alternatives: generating Eve code inside this plugin — rejected, scope + duplicates 037; requiring the user to commit `agent/` — forbidden.)
5. **Materialization split + verbatim skills.** (Decision: deterministic templating where 1:1, constrained AI gen where not, `SKILL.md` copied verbatim — all 037's. Rationale: the keystone discipline reused, not re-implemented. Alternatives: bespoke Eve codegen — rejected, parallel engine.)
6. **Request-path facet = an `AgentProvider` over `eve/client`.** (Decision: adapt Eve sessions/streaming into the 002/007 `AgentProvider` shape. Rationale: 035 FR-002/FR-003 — the pipeline obtains a request-path facet from the active runtime; keeps 002/007 unchanged. Alternatives: a new request contract for Eve — rejected, forks the request path.)
7. **Bridge Eve's channels onto `ChannelProviderRef` (038); honest capabilities.** (Decision: bridge where the native seam exists; report absent otherwise. Rationale: 038 owns inbound channels; honest-seams rule. Alternatives: shipping Eve's channels into the core — rejected, vendor edge; faking unsupported channels — forbidden. Open: bridge vs Eve-native serving — CL-3.)
8. **Sandbox host is an `ever.yml` choice; OSS default avoids commercial backends.** (Decision: Ever Zero `ServerSandbox` (`node:vm`) default, or an Eve backend; creds-free default uses `just-bash`. Rationale: + OSS-only-default (NFR-004). Alternatives: defaulting to Eve's Vercel Sandbox — rejected, commercial dep. Open: default backend — CL-2.)
9. **Eve output stays `Untrusted` until §58; content is data.** (Decision: reuse the `@ever-zero/core` brand + 016's gate; add no trusted path. Rationale: Principle 6/5 boundary. Alternatives: trusting Eve's stream — rejected.)
10. **Official client + pre-1.0 posture.** (Decision: direct dep on `eve`/`eve/client`; surface unmet-peer (`ai` v7)/engine (Node ≥ 24) diagnostics from Eve's toolchain; tolerate `experimental` churn. Rationale: official-SDK rule + Eve's pre-1.0 reality (NFR-006). Alternatives: pinning around internals — rejected.)
11. **Reload-on-regenerate.** (Decision: re-materialize affected artifacts (037) on fact change, then reload the service. Rationale: the data-version-drift loop reused (Principle 4). Alternatives: never reload — rejected, stale; full rebuild always — rejected, wasteful. Open: restart vs watch vs redeploy — CL-6.)
12. **Materialized-artifact location vs Eve's discovery root.** (Decision: materialize into a configurable `runtime.codegen.outDir` the supervised `eve build` is pointed at, keeping `.ever/` code-free. Rationale: 037 default is a gitignored cache; Eve discovers from `agent/`; makes the dir configurable. Alternatives: writing into `.ever/` — forbidden (P1). Open: attach/remote materialize-then-publish vs skip — CL-5.)

## Phase 1 — Design

- **`data-model.md`** — the entities/config shapes the plugin introduces, as TS-ish interfaces with validation rules: `EveRuntime` (⊨ `RuntimeProvider`: `boot`/`attach`/`teardown` supervising the service; `requestFacet(): AgentProvider`; optional `sessions`/`channels`/`schedules`/`connections`; `capabilities`), `EveConfig` (`mode: 'subprocess'|'attach'|'remote'`, `baseUrl?`, `sandbox?`, `channels?`, `codegen.outDir?`, secret **names** only), `EveRequiredArtifacts` (the manifest handed to 037), `EveServiceHandle` (the supervised/attached service + health), `EveRequestFacet` (the `eve/client`-backed `AgentProvider`), `RuntimeCapabilities` for Eve per mode, and `EveNeeds` (the least-privilege manifest). Invariants: opt-in (native default untouched); public-surface-only (no Eve internal imported); output `Untrusted`; secrets by name; resolved once at boot; data repo code-free.
- **`contracts/`**:
  - `eve-runtime.ts` — the `EveRuntime ⊨ RuntimeProvider` mapping (lifecycle, `requestFacet`, the optional facets, the capabilities descriptor) and how each is realized over Eve's public surface. **Illustrative TypeScript, not an implementation.** `LOAD-BEARING INVARIANT:` Ever Zero integrates Eve via its public package/CLI/protocol only; never vendors/forks Eve; the native runtime stays the default; Eve output is `Untrusted` until the §58 gate.
  - `eve-config.schema.json` — the `ever.yml` `runtime: eve` selection + the `eve:` options block (mode, baseUrl, sandbox choice, channel enablement, `codegen.outDir`); secrets referenced by name only (never a value), `$id` under `https://zero.ever.co/schemas/043/…`, `$comment` tying to Principle 1/9.
  - `eve-required-artifacts.schema.json` — the Eve required-artifacts manifest (the `agent/` paths + kind + which facts each derives from) the runtime declares to 037, descriptions citing FR-004.
- **`quickstart.md`** — how a dev exercises the plugin once built (creds-free where possible): (1) a code-free repo on the **native** runtime renders with **no** Eve wiring; (2) `pnpm add @ever-zero/plugin-runtime-eve` and set `runtime: eve` + `eve: { mode: subprocess }` in `ever.yml`; (3) boot creds-free — watch the Eve `agent/` materialize from facts into `codegen.outDir`, `eve build`/`eve start` come up, and a request stream a turn through `eve/client` returning a schema-valid `Output` (deterministic offline path, no model key); (4) flip `eve.mode: attach` with `EVE_BASE_URL` (+ a bearer **by name**) and watch the plugin connect without spawning; (5) read the capabilities descriptor (sessions present; channels/schedules honest per mode); (6) confirm Eve output stays `Untrusted` and no secret appears in `ever.yml`.

## Complexity & Risks

- **Service supervision is the hard part (no in-process API).** Spawning, health-gating, reaping, and reloading a real Eve service is the riskiest surface. Mitigation: confine it to `service/{supervise,attach,health}.ts`; gate "ready" only on the real `/eve/v1` health/info (never fabricate); idempotent teardown that reaps the child (no orphan) asserted in `supervise.test.ts` (NFR-008); a creds-free FAKE/loopback service exercises the lifecycle without a real `eve start`.
- **Keeping Eve out of `@ever-zero/core`.** An Eve type leaking across the seam would couple the core to a vendor. Mitigation: `eve`/`eve/client` imported ONLY in this package; the request-path facet exposes only the `@ever-zero/core` `AgentProvider`/`Output` shape; `no-vendor-leak.test.ts` asserts it (NFR-005).
- **Code-shaped runtime must not leak code into the facts repo.** Mitigation: the plugin declares ONLY the required-artifacts manifest and hands off to 037; it generates nothing and commits nothing; materialized `.ts` lives in `codegen.outDir` (gitignored by default), `.ever/` stays code-free (FR-004/FR-005; Principle 1).
- **Materialized output vs Eve's discovery root.** 037 writes to a gitignored cache; `eve build` discovers from `agent/`. Mitigation: materialize into a configurable `codegen.outDir` the supervised `eve build` is pointed at; `[NEEDS CLARIFICATION]` CL-5 for attach/remote.
- **Pre-1.0 Eve churn + peer deps.** Eve is pre-1.0 (`prefer breaking changes`), requires `ai` (AI SDK v7) as a peer and Node ≥ 24. Mitigation: integrate through the public package/CLI/protocol only; surface unmet-peer/engine diagnostics from Eve's own toolchain; tolerate `experimental` fields; pin a known-good Eve range and document it (NFR-006; FR-017).
- **Channels/schedules honesty across modes.** A channel/schedule silently no-oped in attach/remote would violate honest-seams. Mitigation: capabilities are typed + mode-aware; unsupported/mode-limited ⇒ a typed "not provided" / "host-fired," asserted in `capabilities.test.ts` (FR-013); CL-3/CL-4 open.
- **OSS-default purity.** Eve's default sandbox auto-picks the commercial Vercel Sandbox first. Mitigation: the creds-free default uses `just-bash` (or Ever Zero's `node:vm`); commercial backends are opt-in (NFR-004; CL-2).
- **Six open clarifications (genuine gaps), open:** run-mode default & dev variant (CL-1), sandbox default (CL-2), channel bridge vs Eve-native serving (CL-3), schedules under attach/remote (CL-4), materialized-artifact location vs discovery root (CL-5), reload strategy (CL-6). None is a constitutional conflict.

## Progress

- [ ] Spec drafted
- [ ] All FR/NFR/CON traced to the design, or a Constitution principle — no invented section numbers
- [ ] Phase 0 research complete (`research.md`) — 12 decisions with rationale + alternatives
- [ ] Constitution Check passed (Principles 8 & 9 explicitly honored; 1/6/10 where touched; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] Plugin PROVIDES `AgentRuntimeRef` (035) and is opt-in / token-selected; native runtime stays default (FR-001/FR-003; NFR-001/NFR-004)
- [ ] Swap touches neither core nor other plugins; no Eve type crosses `@ever-zero/core` (FR-002/FR-015; NFR-005)
- [ ] Integration uses Eve's public surface ONLY (`eve`/`eve/client`, `/eve/v1`, the `eve` CLI); no vendoring/forking; any non-use documented (FR-017; NFR-006)
- [ ] Eve's `.ts` is materialized (037) from facts — never required in the data repo, never committed to `.ever/` (FR-004/FR-005; Principle 1)
- [ ] All three run modes specified + config-selected; service supervised/attached with honest health gating; idempotent teardown (FR-006/FR-007/FR-010; NFR-008)
- [ ] Sessions/channels/schedules/connections surfaced honestly; channels bridge onto `ChannelProviderRef` (038) (FR-009/FR-011/FR-013)
- [ ] Eve output stays `Untrusted` until §58; content is data not a prompt (FR-014; Principles 5/6)
- [ ] Secrets by name, least privilege; none in `ever.yml`; blank ⇒ absent; `needs` manifest declared (FR-016; NFR-002)
- [ ] OSS-only default preserved: no commercial sandbox/host on the default path (NFR-004)
- [ ] REAL-tested creds-free + cred-gated live; green suite needs no credentials (NFR-009)
- [ ] Six `[NEEDS CLARIFICATION]` items recorded as tracked TODOs at their decision sites and open
- [ ] Plan reviewed
