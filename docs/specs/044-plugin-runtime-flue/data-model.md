# Data Model: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`)

**Spec**: ./spec.md · **Contracts**: ./contracts/ · **Repo**: ever

> The entities, types, and `ever.yml` config shapes the Flue-runtime integration introduces.
> All of it is **proposed** (no such package exists in the repos today); it ships as the
> opt-in `@ever-zero/plugin-runtime-flue` package and is additive — nothing existing is removed. As
> the dedicated Flue-integration feature, this file names **Flue** and its public packages
> (the `@ever-zero/deploy-vercel` precedent); the native seams it consumes (`AgentRuntimeRef`,
> `MaterializationProviderRef`, `ChannelProviderRef`) stay generically phrased in features
> 035/037/038. Flue is an **external OSS project (Apache-2.0, `withastro/flue`) Ever Zero
> integrates via its published packages** — never vendored or forked. The illustrative
> TypeScript is `contracts/plugin-runtime-flue.ts`; the runtime-validated config payload is
> `contracts/plugin-runtime-flue.schema.json`. Generated Flue `.ts` is always a **build
> artifact**, never a fact (Principle 1); the integration is **opt-in**, never a default.

## 1. What Flue is (the facts this model builds on)

| Property | Value | Source |
|---|---|---|
| Product | Flue — the Astro team's "Agent Harness Framework" | `withastro/flue`, the Flue docs A |
| License | **Apache-2.0** | `withastro/flue` `LICENSE` |
| Authored unit | a **TypeScript module** via `createAgent(() => ({...}))` | `@flue/runtime`, README |
| Substrate | `@earendil-works/pi-agent-core` + `@earendil-works/pi-ai` (**not** the AI SDK); HTTP via **Hono** | `packages/runtime/package.json` |
| Skills | Anthropic **Agent-Skills `SKILL.md`** (same format as Ever Zero) | README import assertion |
| Tools | typed **TS** modules (`import * as t from '../tools/t.ts'`) | README |
| Public packages | `@flue/runtime` (+`/node`), `@flue/cli` (`flue` bin, Vite), `@flue/sdk`, `@flue/opentelemetry`, `@flue/postgres` | The Flue docs C |
| Engines | **Node >= 22.19.0**, ESM | `packages/runtime/package.json` |
| Run model | authored in-process **and** servable/deployable (Hono `route`; CLI deploy targets; SDK client) | The Flue docs |

These are the inputs to the integration; Ever Zero consumes them through the public packages only
(research Decision 5), so this model never depends on a Flue internal.

## 2. Entity overview

| Entity | What it is | Lifetime / where it lives | Key refs |
|---|---|---|---|
| `FlueRuntime` (proposed) | the `AgentRuntime` impl this plugin provides behind `AgentRuntimeRef` | resolved once at boot by `@ever-zero/kernel` | feature 035 seam |
| `FlueRuntimeConfig` (proposed) | the `ever.yml` `runtime.flue` options block | parsed by host/CLI, passed to the kernel | schema-validated |
| `FlueMaterializationTarget` (proposed) | the `MaterializationTarget` (`id: "runtime:flue"`) declaring Flue's required artifacts | registered against `MaterializationProviderRef` (037) | `declareManifest`, `validate` |
| `FlueArtifactKind` (subset of 037 `ArtifactKind`) | the artifact categories a Flue project needs | per materialization run | `agent-entry`, `tool-module`, `skill-copy`, … |
| `FlueRunMode` (proposed) | `in-process` \| `deploy` \| `sdk` | selected in `ever.yml`; read at boot | maps to `RuntimeHandle.kind` |
| `FlueCapabilityManifest` (a 035 `CapabilityManifest`) | the least-privilege envelope the plugin declares | enforced at the `resolve` phase | network/secrets/fs/sandbox |
| `FlueChannelBinding` (a 035 `ChannelBinding`) | a Flue channel surfaced through the runtime seam | wired at `attach` | bridged via `ChannelProviderRef` (038) |
| `FlueProvisioning` (proposed) | typed `pending`/`provisioned` status for env-gated legs | per deploy/sdk call | never a fabricated URL |

## 3. The runtime: `FlueRuntime` (behind `AgentRuntimeRef`)

`FlueRuntime` implements the feature-035 `AgentRuntime` interface. The default in-process path
makes `run`/`stream` the exact shape of `AgentProvider.generate`/`stream` (the LOAD-BEARING
INVARIANT of 035) — a v1 attach at `AgentProviderRef` is a strict subset of the v2 runtime.

| Member | Signature (illustrative) | Mode | Notes |
|---|---|---|---|
| `boot` | `(ctx: RuntimeCtx) => Promise<RuntimeHandle>` | all | materializes (037) then loads `@flue/runtime` (`in-process`) / resolves a `baseUrl` (`sdk`) / builds via `flue` CLI (`deploy`) |
| `attach` | `(h: RuntimeHandle) => Promise<void>` | all | wires Flue Channels + schedules onto the handle |
| `run` | `(p: Prompt, o?: GenOpts) => Promise<Output>` | in-process | one grounded prompt → one plan; identical to `AgentProvider.generate`; born `Untrusted` |
| `stream` | `(p, o?) => AsyncIterable<Delta>` | in-process | streaming counterpart; identical to `AgentProvider.stream` |
| `dispose` | `(h: RuntimeHandle) => Promise<void>` | all | tears down the in-process agent / closes the SDK client |
| `sessions?` | `SessionStore` | in-process | mapped to Flue's session/durable-execution model when present |
| `channels?` | `readonly ChannelBinding[]` | all | Flue Channels (Slack/Teams/Discord/GitHub) surfaced for the channel seam |
| `schedules?` | `readonly ScheduleBinding[]` | all | scheduled turns, if declared in facts |

`RuntimeHandle.kind` is `in-process` for the default mode and `service` for `sdk`/`deploy`
(once a URL exists). The handle's `baseUrl` is set **only** for the `service` kinds and only
from a real, post-deploy value (research Decision 9; Principle 11).

## 4. `FlueRunMode` — the run-mode config

| Mode | `RuntimeHandle.kind` | Flue surface used | Creds-free? | When |
|---|---|---|---|---|
| `in-process` (DEFAULT) | `in-process` | `@flue/runtime` (`createAgent`, `local`) | yes (offline decode) | the cleanest "transpile then run" |
| `deploy` | `service` (after deploy) | `@flue/cli` → Node / CF Workers / GitHub Actions / GitLab CI / Daytona / Render | no (target creds) | hosted/remote build+deploy |
| `sdk` | `service` | `@flue/sdk` against a deployed agent | no (base URL) | consume an already-deployed agent |

Selected via `runtime.flue.mode`. The default is `in-process` so a fresh project runs the
materialized agent with no credentials. `deploy`/`sdk` are env-gated and report
`FlueProvisioning` (§8) rather than fabricate a result.

## 5. `FlueMaterializationTarget` — what a Flue project requires (feature 037)

The target's `declareManifest(ctx)` is **pure** over `TargetContext` (it reads which concepts
were recognized and where, plus the `ever.yml` selections — never fact bytes) and returns an
`ArtifactManifest` for `id: "runtime:flue"`. A sub-agent is a **nested** manifest, not a flat
descriptor.

| Artifact | 037 `ArtifactKind` | Target path | `generatorHint` | Source facts |
|---|---|---|---|---|
| the agent entry | `agent-entry` | `agents/<name>.ts` | `deterministic` | `agent.model`, instructions view, tool/skill wiring, sandbox choice, `route` flag |
| a tool module | `tool-module` | `tools/<name>.ts` | `ai` (from YAML/learned) or `copy` (user-brought) | `tools/<n>.yaml` **or** a `0`-chat-learned tool record |
| a skill | `skill-copy` | `skills/<name>/SKILL.md` (+ assets) | `copy` (verbatim) | a portable `SKILL.md` |
| sandbox selection | `sandbox-module` | (inline in `agent-entry` or a helper) | `deterministic` | `runtime.flue.sandbox` (`ever`\|`runtime`) |
| an MCP connection | `connection-module` | (inline in `agent-entry`) | `deterministic` | a recognized MCP/connection fact |
| a schedule | `schedule-module` | (Flue schedule wiring) | `deterministic` | `ever.yml` `schedule:` entries |
| an optional HTTP route | `route-handler` | `export const route` in `agents/<name>.ts` | `deterministic` | a `route`/expose flag |
| a sub-agent | nested `ArtifactManifest` | `agents/<sub>.ts` (own manifest) | per-artifact | a recognized sub-agent fact |

**The generation split (binding, from research Decision 3):**

| Concern | Mode | Why |
|---|---|---|
| `createAgent({ model, instructions, sandbox, tools/skills wiring, route })` | `deterministic` | a total 1:1 map from facts; no model call |
| a tool **signature** (input/output schema → typed TS) | `deterministic` | the schema fully determines the types |
| a tool **body** (YAML spec / learned behavior → implementation) | `ai` | no fixed table from behavior to an idiomatic body — genuine synthesis |
| `skills/<n>/SKILL.md` | `copy` | identical Agent-Skills format → byte-for-byte, zero translation |
| model string, MCP entries, schedule wiring, sandbox pick | `deterministic` | pure transcription |

`copy` may never upgrade to `ai` (hard zero-translation); an `ai` hint may downgrade to
`deterministic` if a 1:1 map is found (037 `generatorHint` rules).

### 5.1 Illustrative materialized tree (default, cache-only)

```
.ever-build/flue/                  # gitignored build cache (runtime.codegen.outDir)
  agents/
    support.ts                     # createAgent(() => ({...}))  — deterministic
  tools/
    search.ts                      # typed signature (det) + AI-generated body (Untrusted→gated)
  skills/
    triage/SKILL.md                # copied verbatim from .ever/skills/triage/SKILL.md
```

The data repo itself stays code-free: `ever.yml`, `tools/search.yaml` (a fact), and
`.ever/skills/triage/SKILL.md` (a fact) are the only authored inputs.

## 6. Trust + cache (inherited verbatim from feature 037)

| Property | Binding for Flue |
|---|---|
| Output brand | every generated `agents/*.ts` / `tools/*.ts` is born `Untrusted<T>` |
| Eval gate | **L1** typecheck → **L2** `flue build` (Flue's own validator via `@flue/cli`) → **L3** golden (before `commit`); L1/L2 always block |
| Policy gate | `core/src/policy/gate.ts` clears the `Untrusted` brand — only after the eval gate passes |
| Cache key | `(target="runtime:flue", dataVersion, seed)` on `CacheProviderRef`; a hit skips generate **and** gate |
| `dataVersion` | per-artifact content hash of *that* artifact's `sourceFacts` (edit one tool's YAML → regenerate only that one module) |
| Output location | `runtime.codegen.outDir` (default gitignored `.ever-build/`); `commit: true` → marked, reviewable artifact |
| User code | a hand-written `tools/<n>.ts` / `agents/<n>.ts` is used verbatim and never overwritten (manifest is a gap list) |

## 7. `FlueCapabilityManifest` — least-privilege envelope (Principle 9)

The plugin declares a feature-035 `CapabilityManifest`; the kernel enforces it at the
`resolve` phase. Every field defaults to the most-restricted set (allow-list, not deny-list).

| Field | Default | Flue value when selected |
|---|---|---|
| `network` | `[]` (deny-all) | the model host(s) pi-ai routes to (AI tool-body path + in-process run); for `deploy`/`sdk`, the relevant Flue target/agent host — each an explicit allow-list entry |
| `secrets` | `[]` | the model credential NAME (e.g. `ANTHROPIC_API_KEY`); for `deploy`, the `flue` target's token NAME — each MUST also appear in `ever.yml` `secrets:` |
| `filesystem` | data repo read-only | `rw` only on the gitignored `outDir` (the build cache) |
| `sandbox` | Ever Zero `ServerSandbox` (`node:vm`) | Flue's `local()`/remote/container only when `sandbox: runtime` |

Secrets are referenced **by name** only; the value is never in `ever.yml`. If a required secret
name is absent from `secrets:`, boot fails (no silent fallback).

## 8. `FlueProvisioning` — honest status for env-gated legs

The in-process default needs no provisioning. The `deploy` and `sdk` modes do; when a required
credential or base URL is missing, the call returns a typed `pending` status that **names the
missing key** and never invents a URL or a model result.

| Field | Type | Meaning |
|---|---|---|
| `status` | `'provisioned' \| 'pending'` | whether the privileged leg actually ran |
| `reason?` | `'creds-missing' \| 'deploy-not-run' \| 'deploy-failed'` | why it is pending (when `pending`) |
| `missing?` | `readonly string[]` | the exact secret/URL NAMES that were absent |
| `baseUrl?` | `string` | set **only** when `provisioned`, only from a real post-deploy value |

This is the `@ever-zero/deploy-vercel` / `@ever-zero/plugin-sandbox-vercel` honest-seam pattern (research
Decision 9; Principle 11).

## 9. The `ever.yml` surface (`FlueRuntimeConfig`)

Declarative YAML, **all keys optional with sane defaults** (Principle 1); credentials **by
name** (Principle 9). Selecting Flue is the single switch; omit it and the project is native
with zero Flue code. The runtime-validated shape is `contracts/plugin-runtime-flue.schema.json`.

```yaml
# ever.yml — PROPOSED. Opt in to the Flue runtime. All keys optional; OSS defaults; secrets by name.
providers:
  agent: flue                      # select the Flue runtime (matched as @ever-zero/plugin-runtime-flue / ever-plugin-runtime-flue / flue)

runtime:
  flue:
    mode: in-process               # in-process (DEFAULT) | deploy | sdk
    sandbox: ever                  # ever (DEFAULT, node:vm) | runtime (Flue's local()/remote/container)
    deployTarget: node             # only for mode: deploy — node | cloudflare | github-actions | gitlab-ci | daytona | render
    commit_generated: false        # cache-only by default; true → marked, reviewable generated artifact
  codegen:
    outDir: .ever-build            # gitignored build-cache dir for generated Flue .ts (feature 037)

materialize:                       # feature 037 — governs eval-gate / cache / commit (shown for completeness)
  seed: 7
  eval: { golden: on-commit }

secrets:                           # P9 — referenced BY NAME, never the value
  model: ANTHROPIC_API_KEY         # model credential for the AI tool-body path + in-process run (pi-ai routes via this)
  # flue_deploy: FLUE_DEPLOY_TOKEN # only for mode: deploy
```

| Key | Default | Governs | Decision |
|---|---|---|---|
| `providers.agent` | native | selects the Flue runtime (opt-in) | research D1 |
| `runtime.flue.mode` | `in-process` | how the materialized agent runs | D11 / research D4 |
| `runtime.flue.sandbox` | `ever` | execution sandbox host | The design / research D6 |
| `runtime.flue.deployTarget` | — (deploy only) | which Flue deploy target | research D4 |
| `runtime.flue.commit_generated` | `false` | cache-only vs committed marked artifact | C5 / research D7 |
| `runtime.codegen.outDir` | `.ever-build` | gitignored output folder | The design (feature 037) |
| `secrets.model` | — | model credential NAME (pi-ai) | P9 / research D9 |

## 10. State transitions — selecting and running the Flue runtime

```
ever.yml has providers.agent: flue ?
   => no  --> NATIVE runtime (default; no Flue dep, no codegen)
   => yes --> plugin installed ?
        => no  --> boot FAILS (no silent fallback to a commercial/foreign default)
        => yes --> resolve FlueRuntime once at boot (winner-take-all)
              => materialize required artifacts (feature 037):
                   per artifact: cache (runtime:flue, dataVersion, seed) ?
                     HIT  --> served from build cache (no generate, no gate)
                     MISS --> generate (det / ai / copy) --> Untrusted
                                => eval-gate L1 typecheck -> L2 `flue build` [-> L3 golden if commit]
                                     REJECT --> bounded retry (validator error as grounding) | hard error (logged)
                                     PASS   --> policy gate --> Trusted --> cache put --> outDir
                                                  => [commit_generated: true] --> COMMITTED (marked + provenance)
              => run by mode:
                   in-process --> import @flue/runtime; run/stream (Untrusted Output → policy gate)
                   sdk        --> @flue/sdk against baseUrl (provisioned) | pending (missing URL)
                   deploy     --> flue CLI build+deploy (provisioned URL) | pending (missing creds)
fact edit => that artifact's dataVersion changes => regenerate only it => re-gate => re-run
```

| State | `Untrusted`? | In git? | Notes |
|---|---|---|---|
| NATIVE (Flue not selected) | n/a | n/a | no Flue dependency engaged at all |
| GENERATED (Flue `.ts`) | yes | no | in the gitignored build cache |
| TRUSTED (cache) | no | no | served; regenerated on fact change |
| COMMITTED | no | yes (marked generated) | reviewable like a lockfile; overwritten on regen |

## 11. Invariants enforced by this model

| # | Invariant | How |
|---|---|---|
| I1 | opt-in, never default | Flue binds only when `providers.agent: flue` **and** the plugin is installed; omit → native |
| I2 | code never required | generation runs only because Flue (a code-shaped target) was selected; the repo stays facts-only |
| I3 | facts-never-code (P1) | generated Flue `.ts` is a build artifact in `outDir`; every `sourceFacts` ref points at a fact, never a `.ts` |
| I4 | `Untrusted` until both gates (P6) | `run`/materialize output is born `Untrusted`; eval gate + policy gate clear it |
| I5 | reuse ideas, never code (modularity) | only `@flue/runtime`/`@flue/cli`/`@flue/sdk` are imported; L2 is Flue's own `flue build`; no Flue internals/forks |
| I6 | secrets by name (P9) | the model/deploy credentials are `secrets:` NAMES; values never in `ever.yml` |
| I7 | reviewable/reversible (P10) | `commit_generated: true` writes a marked artifact + provenance; `0 why` explains it |
| I8 | OSS-only defaults | the default sandbox is `node:vm`, the default mode is creds-free `in-process`; pi-ai/Hono/Flue's Node floor stay inside the plugin closure |
| I9 | honest seams (P11) | env-gated `deploy`/`sdk` report typed `pending`, never a fabricated URL or result |
