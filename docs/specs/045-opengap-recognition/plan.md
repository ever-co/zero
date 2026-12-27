# Implementation Plan: OpenGap standard recognition (`@ever-zero/plugin-opengap`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: a **single opt-in compatibility plugin**, `@ever-zero/plugin-opengap`, that teaches Ever Zero to
> **recognize and run agents authored to the external OpenGap open standard, as-is, with no file
> moved and no code required** — by contributing OpenGap-shaped recognition rules and a
> **deterministic materialization target** to Ever Zero's **existing** seams: the layout-recognition
> seam `ProjectLayoutRef` (feature 036), the generation seam `MaterializationProviderRef`
> (feature 037), and the runtime seam `AgentRuntimeRef` (feature 035). It maps every OpenGap
> concept (`agent.yaml`/`SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/sectioned `AGENTS.md`,
> `skills/`, `knowledge/`, `memory/`, `tools/`, `agents/`, `hooks/`, `workflows/`, `compliance/`)
> onto Ever Zero's native concept model so each feeds the **same** existing consumer; passes
> `SKILL.md` **verbatim**; recognizes `memory/` for the existing store with no schema change;
> reads hooks/workflows **as data** (never executes them by recognizing them); maps the
> `compliance/` declared **risk tier** onto the **native risk-tier engine** (feature 039); and
> registers a **deterministic export target** with `MaterializationProviderRef` so that — **only
> when a code-shaped guest runtime is opted in** — declarative OpenGap facts (e.g. a
> `tools/x.yaml`) become the typed artifacts that guest needs (born `Untrusted`, eval-gated +
> policy-gated). **On the native runtime no code is generated.** It lives in a new package
> `packages/plugins/plugin-opengap/` and **consumes, never re-implements** the three seams, the
> policy gate, the risk-tier engine, and the recognized-location consumers (instruction assembly,
> skills loader, memory store, sub-agent registry, hook/workflow surfaces). **Out of scope:** the
> seams themselves, the consumers, the policy gate/sandbox, the risk-tier engine + any regulator
> framework, the Eve/Flue runtime plugins, the other `@ever-zero/export-*` packages, and (as a
> `[NEEDS CLARIFICATION]`) `agent.yaml` `extends`/`dependencies` cross-repo composition.
>
> **Integration framing (binding):** the OpenGap standard is named **only** in this package + its
> spec + its README, framed exactly like the `@ever-zero/deploy-vercel` precedent — an external OSS
> project Ever Zero **integrates/supports via its public file conventions**, under its license, never
> vendored/forked/copied/derived; **opt-in** (the native path is the default). Everything else in
> the repo stays native-phrased. It is the **first** of the three
> guest-integration features (build order OpenGap → Eve → Flue). All claims trace to
> The design + Constitution Principles
> 1 & 8 (load-bearing) and 5/6/9/10/12.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pnpm 9, Turborepo** | Repo standard (root `tsconfig.base.json`, ES2023 / NodeNext, pure ESM, explicit `.js` import specifiers). Constitution Principle 12: one complete TS runtime; later languages follow the same contracts. NFR-010. |
| Packaging | **A new opt-in plugin package `packages/plugins/plugin-opengap/` (`@ever-zero/plugin-opengap`), private / `restricted` publish, Apache-2.0** | The `@ever-zero/deploy-vercel` integration-plugin precedent exactly: a single capability behind existing seams, selected in `ever.yml`, resolved once at boot, swappable, never a core fork (Principle 8). The standard is named **only** here. FR-001, FR-016, CON-001. |
| Seam strategy | **Contribute to EXISTING seams; mint NO new seam** | The three seams already exist (or are minted by sibling features): `ProjectLayoutRef` (036), `MaterializationProviderRef` (037), `AgentRuntimeRef` (035). The plugin `provides`/registers against them; it adds no core machinery (additive). FR-003, FR-009, CON-001, CON-002. |
| Recognition mechanism | **Register an OpenGap `LayoutConvention` with `ProjectLayoutRef`; detect by required `agent.yaml` + `SOUL.md`; resolve per concept, as-is, no file moved** | The design "recognize all conventions as-is, `.ever/` default, configurable"; feature 036 owns the seam/precedence — this plugin supplies the OpenGap convention only. FR-002, FR-003, FR-004; Principle 1. |
| Concept mapping | **`SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/sectioned `AGENTS.md`→instructions; `skills/`→skills loader; `memory/`→memory store; `knowledge/`→grounding; `tools/*.yaml`→tool model; `agents/`→sub-agent registry; `hooks/`→hook surface; `workflows/`→workflow surface** | Aligns 1:1 with Ever Zero's existing primitive model so a recognized layout feeds the **same** consumers; recognition supplies *locations* only. FR-004, CON-002. |
| Skills | **`skills/<name>/SKILL.md` passed verbatim (Agent-Skills format) — `copy`, never generate** | It is the **identical** Agent-Skills format Ever Zero already loads (skills row; feature 037 FR-008): zero-translation, the single largest free interop win. FR-006. |
| Memory | **Recognize `memory/` (incl. `MEMORY.md`/`context.md`/`key-decisions.md`/`memory.yaml`/`daily-log/`) for the EXISTING store; no schema change** | The memory tool already strips a leading `memory/` prefix (`normalizeMemoryPath`), so OpenGap's bare `memory/` lines up nearly for free; the substructure files are conventional note paths. FR-007; CON-002. |
| Selection bridge | **Map selection-relevant `agent.yaml` fields into the host's `DeclarativeSelection`; the kernel never opens `agent.yaml`/`ever.yml`** | The kernel reads only a `DeclarativeSelection` (`kernel/src/config/select.ts`); the host/CLI parses config. The `agent.yaml` bridge rides that same path, declaratively, secrets by name. FR-015, NFR-002; Principle 1, Principle 9. |
| Generation (opt-in) | **Register a DETERMINISTIC materialization target with `MaterializationProviderRef`; entered ONLY for an opted-in code-shaped guest; never on the native path** | OpenGap "export adapters" = the **deterministic special case** of Ever Zero's one generation engine (a 1:1 declarative→artifact map, no AI where a 1:1 map exists). The native runtime needs zero code (feature 037 FR-023). FR-009, FR-014; Principle 1. |
| Trust / gating | **Materialized artifacts born `Untrusted<T>`; clear the eval-gate (typecheck + the target's OWN validator via its public surface) AND the policy gate before run/cache/commit; NO deterministic exemption** | feature 037 FR-004/FR-009/FR-010/FR-026; the brand is reused verbatim from `core/src/agent/output.ts`. The deterministic target gets no "trusted because deterministic" shortcut. FR-010, NFR-005; Principle 6. |
| Read-only invariant | **Recognition is side-effect-free over the filesystem; content is read as data; nothing recognized is executed by recognizing it; inherit (never widen) 036's symlink/out-of-repo policy** | Principle 5/6; feature 036 FR-013/NFR-004. Hooks/workflows/skills/tools are recognized as data; execution stays behind the policy gate. FR-008, FR-011; NFR-004. |
| Compliance mapping | **Map the OpenGap `compliance/` declared tier (`low\|standard\|high\|critical`; `medium`→`standard`) onto the native `RiskTier`/governance posture (039); ship NO regulator framework** | The design compliance row; the design (risk-tier engine + SEC only; frameworks are separate packages). The plugin **maps**, never re-implements governance. FR-012, CON-002. |
| Honest seams | **Typed, attributable, observable support-level record (fully / partially / not-yet) per convention + `agent.yaml` field; never a silent drop or a fake** | `_CONVENTIONS.md` plugin "Honest seams"; the standard's published honest-fidelity discipline mirrored natively. The standard's spec/paper diverge across versions, so support must be explicit. FR-013, NFR-007. |
| Standard surface | **Use ONLY the standard's public file conventions / `agent.yaml` schema (+ a guest's own validator CLI where needed); NEVER vendor/fork/import the reference runtime/CLI source** | The repository rules modularity-first; the architecture docs ("public surfaces only, never vendor/copy runtime code"). The standard is integrated as an external OSS project, under its license. FR-018, NFR-006. |
| Portability | **Cross-platform path logic** (Windows is a first-class dev OS) — no hardcoded `/`, no case-folding dependence for recognized OpenGap filenames | Repo gotcha "Windows is the primary dev environment." NFR-008. |
| Testing | **Vitest** — OpenGap fixture repos under `test/fixtures/` (minimal `agent.yaml`+`SOUL.md`; a full repo with all conventions; a `compliance/`-tier repo; a `tools/*.yaml`-only repo; a same-named-`SKILL.md` dual-with-`.ever/` repo; a partial-signal repo; an unsupported-field repo) asserting detection, per-concept recognition, `SKILL.md`-verbatim, `memory/` recognition, read-only/never-execute, tier mapping, honest support levels, and a deterministic byte-stable materialization — all **creds-free, offline** (deterministic AgentProvider not even needed on the deterministic path) | Vitest is the monorepo runner; tests never require live creds (CLAUDE.md). The deterministic target is byte-provable; recognition is fixture-provable. NFR-003, NFR-009. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, **types/interfaces**) — the seam contracts the plugin satisfies/consumes: `ProjectLayoutRef` + `LayoutConvention`/`ResolvedLayout` (036), `MaterializationProviderRef` + `ArtifactSpec`/`MaterializedArtifact`/the required-artifacts manifest (037), `AgentRuntimeRef` (035), the reused `Untrusted<T>`/`Output` brand (`core/src/agent/output.ts`), the policy gate (`core/src/policy/gate.ts`), and the `RiskTier`/governance contract (039). Imported as types so the plugin carries no standard-runtime vendor edge.
- `@ever-zero/plugin` (workspace) — the `EverPlugin` contract + `definePlugin`; `provides: [{ ref, impl }]` registers the OpenGap materialization target against `MaterializationProviderRef`; `register(reg)` contributes the OpenGap recognition convention / honest-seam capability to the appropriate point; the least-privilege `needs` manifest (filesystem read of the repo; **no** net/secrets by default).
- `@ever-zero/kernel` (workspace) — resolves the plugin **once at boot**, matches the `ever.yml` selection against the plugin's name-tokens (`@ever-zero/plugin-opengap` / `ever-plugin-opengap` / `opengap`), and consumes the host-parsed `agent.yaml`/`ever.yml` selection via the existing `DeclarativeSelection` waterfall (`kernel/src/config/select.ts`). The kernel never opens `agent.yaml`.
- A **YAML parser** — already in the stack for `ever.yml`; reads `agent.yaml`, `tools/*.yaml`, `memory/memory.yaml`, `hooks/hooks.yaml`, `compliance/*.yaml` **host/plugin-side** (into recognition + selection). No new dependency.
- **`node:path` / `node:fs` (read-only)** — cross-platform path joining + read-only existence/stat/read for OpenGap recognition. **No write API** is used at recognition time (FR-002, FR-011).
- The existing **`ObservabilityPoint`** contribution shape (`{ name, emit }`) — to surface detection, precedence, per-convention support levels, and materialization outcomes (NFR-007). Reused, not redefined.

The plugin deliberately does **not** depend on: the OpenGap **reference runtime/CLI source** (only its public file conventions / `agent.yaml` schema / validator CLI — FR-018, NFR-006); any model vendor SDK (the deterministic target makes no model call; the AI path, when a sibling target uses it, is the existing `AgentProviderRef`); a second policy gate, layout resolver, generation engine, memory store, or governance engine (all consumed — CON-002); or any code in the data repo (Principle 1 — recognition reads declarative facts).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Everything recognized is **declarative facts/instructions** (`agent.yaml`/`SOUL.md`/`*.md`/`*.yaml`/`SKILL.md`); recognition is **read-only and never moves/rewrites a file** (FR-002). Code is generated **only** for an opted-in code-shaped guest, **only** for its required artifacts, as a **build artifact outside the fact tree** — never required, never a fact (FR-009, FR-014, NFR-001). On the native path the engine is never entered. OpenGap's "code never required" philosophy and P1 coincide — a load-bearing PASS. |
| 2 | Agent is the request handler | **PASS (boundary)** | The plugin recognizes *where an agent's facts live* and (opt-in) materializes a guest's artifacts the Agent then runs; it never becomes the request handler nor a build-time codegen step that supplants the Agent. The native Agent still renders at request time; the deterministic target is a *miss-path* materialization of facts (feature 037 boundary). |
| 3 | Probabilistic planning, deterministic output | **PASS** | Recognition is pure, deterministic path logic; the OpenGap materialization target is the **deterministic special case** — a 1:1 declarative→artifact map with **no model call**, byte-identical for the same facts (NFR-003; feature 037 FR-026). It strengthens determinism; it never introduces an unpinned probabilistic step. |
| 4 | Cache-first; inference is the exception | **PASS (boundary)** | Recognition is a cheap, model-free boot step. The deterministic materialization target makes **no** inference and rides the consumed engine's `(target, dataVersion, seed)` cache (feature 037 FR-013): generate once per data-version, serve from cache; the hot path never regenerates. The plugin adds no model call to any path. |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS** | Recognition reads OpenGap files **as data**; a hook/skill/workflow/tool body discovered through recognition is **never executed by the act of recognizing it** (FR-008, FR-011, NFR-004), and the inherited symlink/out-of-repo policy keeps untrusted external content out of instruction assembly. Facts are grounded with provenance via the consumed `GroundingProviderRef` (feature 037). |
| 6 | Sandboxed execution; no iframes; policy gate before anything executes | **PASS** | The plugin **executes nothing** at recognition time. Any materialized artifact is born `Untrusted<T>` and runs/caches/commits **only** after the eval-gate **and** the policy gate clear it — the deterministic target gets **no** exemption (FR-010, NFR-005; feature 037 FR-026). Even build/validate steps run behind the `ever.yml` sandbox. No iframe, no un-gated exec path is introduced. |
| 7 | One source, every audience | **NA (supportive)** | A projection concern. The plugin supplies recognized locations / materialized artifacts to the one pipeline that already projects bi-modally; it adds/removes no audience surface. |
| 8 | Everything swappable except the fixed substrate | **PASS** | OpenGap support is a **plugin**, not core — it contributes a convention + a materialization target **behind existing seams**, is **selected by token in `ever.yml`**, resolved **once at boot**, and is **swappable/removable without touching** `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/any other plugin (FR-001, FR-017, NFR-002; the `deploy-vercel` precedent). The seams stay standard-agnostic; OpenGap specifics live only here. The other load-bearing PASS. |
| 9 | Plugins install at runtime, least privilege, selected by token; secrets by name | **PASS** | The plugin installs at runtime and is selected by token; it declares a **least-privilege manifest** (filesystem **read** of the repo; **no** network and **no** secrets by default — only if a selected guest/compose feature requires them, then **by name**) (NFR-006; Principle 9). The `agent.yaml`/`ever.yml` selection is declarative and reaches the kernel via the existing `DeclarativeSelection`; no secret is inlined (FR-015). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (boundary)** | Recognition writes nothing to the repo (by not moving files it keeps the repo's history clean). The opt-in generation path lands any committed artifact as a **clearly-marked, eval-gated, reversible** generated artifact (feature 037 FR-019), reviewable like a lockfile; enabling/disabling the plugin is a reviewable `ever.yml` diff. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern; unaffected. The same stable URL space serves a recognized OpenGap repo as any other. |
| 12 | TypeScript first; one spec across languages | **PASS** | The plugin ships in the single TS runtime; the recognition rules + the materialization-target registration follow the shared seam contracts and **do not fork** them. A later language runtime follows the same contracts. NFR-010. It takes on no agent-orchestration scope it cannot ground — it recognizes declarative facts and compiles them deterministically. |

**Violations / gates:** none. Every row is PASS or a supportive/boundary NA. The two principles in focus — **Principle 1** (read-only recognition; code never required; the standard's "code never required" philosophy = P1) and **Principle 8** (an opt-in, swappable plugin behind existing seams, naming the integrated standard exactly like the `deploy-vercel` precedent) — are the load-bearing PASSes. The open items in the spec's Clarifications (partial-detection policy, the `agent.yaml` field support matrix, tier normalization, `extends`/`dependencies` scope, supported standard version(s), `ever.yml`-vs-`agent.yaml` precedence, `tools/*.yaml` sidecar handling) are **design clarifications, not constitutional conflicts** — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The OpenGap recognition rules, the detection signal, the `agent.yaml` selection bridge, the deterministic materialization target, and the risk-tier mapping all live in the **new opt-in plugin** `packages/plugins/plugin-opengap/`. The plugin **contributes to existing seams** (`ProjectLayoutRef` in `@ever-zero/core`/`@ever-zero/kernel`, `MaterializationProviderRef` in `@ever-zero/core`/`@ever-zero/runtime`, the risk-tier engine, the policy gate) — it adds **no new core seam**, and the touches to `packages/core`, `packages/plugin`, `packages/kernel`, `packages/runtime`, and `apps/cli` are **thin, additive registration/selection edges only** (the seams + consumers + gate themselves are owned by sibling features). The OpenGap standard is named **only** under this package + its spec + its README.

```
packages/
  core/                                        # @ever-zero/core — seam contracts (CONSUMED; no OpenGap edge leaks in)
    src/
      onramp/
        layout/                                # EXISTING (feature 036) — ProjectLayoutRef seam + LayoutConvention type the plugin implements against
          conventions.ts                       #   EXISTING — the plugin REGISTERS an OpenGap LayoutConvention against this (no edit; consumed)
        contract.ts                            #   EXISTING — DeclarativeSelection contract the agent.yaml bridge targets (no edit; consumed)
      materialize/                             # EXISTING (feature 037) — MaterializationProvider/ArtifactSpec/manifest the target satisfies (consumed)
      agent/output.ts                          #   EXISTING — Untrusted<T> brand reused by the materialization target (no change)
      policy/gate.ts                           #   EXISTING — the policy gate any materialized artifact clears (no change; consumed)
      governance/risk-tier.ts                  #   EXISTING (feature 039) — RiskTier the compliance/ mapping targets (no change; consumed)
      # NOTE: no new file in @ever-zero/core — the plugin depends on these as types only (NFR-002, CON-002)

  plugin/                                       # @ever-zero/plugin — EverPlugin contract + tokens (CONSUMED)
    src/
      tokens.ts                                #   EXISTING — ProjectLayoutRef / MaterializationProviderRef / AgentRuntimeRef tokens the plugin imports (no new token)
      points.ts                                #   EXISTING — ObservabilityPoint reused for detection / support-level / materialization events (no change)
      # NOTE: no new token/point — recognition rides existing seams (additive, CON-001)

  kernel/                                       # @ever-zero/kernel — boot resolution + selection (thin additive edge)
    src/
      config/
        select.ts                              #   EXISTING — recognizes the @ever-zero/plugin-opengap selection token (matches name-tokens); already generic, no OpenGap edge
      # NOTE: the kernel resolves the plugin like any other; no OpenGap-specific kernel code

  runtime/                                      # @ever-zero/runtime — the generation engine the deterministic target plugs into (CONSUMED)
    src/
      materialize/                             #   EXISTING (feature 037) — the six-step engine; the OpenGap target is dispatched here by the seam (no engine edit)
      # NOTE: the plugin registers a target; it does not modify the engine

  plugins/
    plugin-opengap/                             # @ever-zero/plugin-opengap — THE FEATURE (new opt-in package; names the standard)
      package.json                             #   name "@ever-zero/plugin-opengap", private, publishConfig.access "restricted", Apache-2.0; deps @ever-zero/core/@ever-zero/plugin (+ @ever-zero/runtime for the target), a yaml parser
      README.md                                #   the integration README (names the OpenGap standard; opt-in; honest seams; boundaries)
      tsconfig.json                            #   extends ../../../tsconfig.base.json
      src/
        index.ts                               #   default export: definePlugin({...}) — provides + register + the least-privilege needs manifest (FR-001, NFR-006)
        plugin.ts                              #   the EverPlugin object: apply (opt-in), provides:[{ref:MaterializationProviderRef, impl}], register(reg) the OpenGap convention + honest-seam capability
        detect.ts                              #   the OpenGap detection signal — required agent.yaml + SOUL.md present; deterministic + logged (FR-003)
        convention.ts                          #   the OpenGap LayoutConvention contributed to ProjectLayoutRef: per-concept location rules, as-is, no file moved (FR-002, FR-003, FR-004)
        concepts/                              #   per-concept recognition (locations + content-as-data), each feeding an EXISTING consumer (FR-004)
          instructions.ts                      #     SOUL.md + RULES.md + DUTIES.md + PROMPT.md + sectioned AGENTS.md → instruction sources, deterministic documented ORDER (FR-005)
          skills.ts                            #     skills/<n>/SKILL.md recognized; copy-verbatim policy (Agent-Skills); never transform (FR-006)
          memory.ts                            #     memory/ (+ MEMORY.md/context.md/key-decisions.md/memory.yaml/daily-log/) → existing memory store; leverage normalizeMemoryPath; no schema change (FR-007)
          knowledge.ts                         #     knowledge/ (+ index.yaml) → grounding source (FR-004)
          tools.ts                             #     tools/<n>.yaml (MCP-compatible, JSON-Schema IO) recognized; sidecar impl = bring-your-own-code (FR-004, edge case)
          agents.ts                            #     agents/<n>/ (recursive) or agents/<n>.md → sub-agent registry delegation targets (FR-004)
          hooks.ts                             #     hooks/ (hooks.yaml + scripts; bootstrap.md/teardown.md) → hook surface AS DATA; never executed by recognizing (FR-008, FR-011)
          workflows.ts                         #     workflows/*.yaml|*.md → workflow surface AS DATA (FR-008)
        agent-yaml.ts                          #   read agent.yaml (standard schema) → the field support matrix + the DeclarativeSelection bridge (model/runtime), secrets by name (FR-013, FR-015)
        compliance.ts                          #   compliance/ declared risk_tier → native RiskTier mapping (medium→standard normalize); NO regulator framework (FR-012)
        materialize-target.ts                  #   the DETERMINISTIC MaterializationProviderRef target: requiredArtifacts + 1:1 declarative→artifact map; SKILL.md = copy; Untrusted; entered only for a code-shaped guest (FR-009, FR-010, FR-014)
        support.ts                             #   the honest support-level record (fully/partially/not-yet per convention + agent.yaml field); observable; never silent-drop/fake (FR-013, NFR-007)
        needs.ts                               #   the least-privilege manifest: fs read of the repo; net:[]; secrets:[] by default (NFR-006; Principle 9)
        contract.ts                            #   VENDORED copies of the seam/contract shapes the plugin implements (repo rule: contracts vendored, not imported from docs/specs)
      test/
        detect.test.ts                         #   detection: agent.yaml + SOUL.md ⇒ OpenGap; partial signal ⇒ honest "incomplete" (acceptance #1; edge case)
        recognize-asis.test.ts                 #   per-concept recognition over the full fixture; nothing moved (before/after dir hash identical) (acceptance #1; FR-002, FR-004)
        instructions-order.test.ts             #   SOUL/RULES/DUTIES/PROMPT/AGENTS surfaced in the deterministic documented order (acceptance #3; FR-005)
        skills-verbatim.test.ts                #   SKILL.md byte-for-byte, zero-translation, copy-never-generate (acceptance #4; FR-006)
        memory-recognition.test.ts             #   memory/ + substructure recognized for the existing store; no schema change (acceptance #5; FR-007)
        tools-yaml.test.ts                     #   tools/*.yaml recognized; sidecar = bring-your-own-code (acceptance #5b; edge case)
        hooks-workflows-as-data.test.ts        #   hooks/workflows recognized AS DATA; NOTHING executed by recognizing (acceptance #6; FR-008, FR-011; P5/P6)
        subagents.test.ts                      #   agents/<n>/ and agents/<n>.md recognized as delegation targets (acceptance #7; FR-004)
        compliance-tier-map.test.ts            #   compliance/ tier → native RiskTier (medium→standard); no framework shipped (acceptance #8; FR-012)
        materialize-deterministic.test.ts      #   the deterministic target: byte-stable 1:1 artifact, born Untrusted, eval+policy gated; native path never enters the engine (acceptance #5b,#10; FR-009, FR-010, FR-014)
        honest-support.test.ts                 #   fully/partially/not-yet reported; unsupported agent.yaml field never silently dropped/faked (acceptance #9; FR-013, NFR-007)
        opt-in.test.ts                         #   plugin OFF ⇒ native behavior unchanged; ON ⇒ OpenGap convention contributed (acceptance #2; FR-001, FR-017)
        native-phrasing.test.ts                #   GUARD: the standard is named ONLY in this package; the symbols/JSDoc keep generic seams; no reference-runtime import (acceptance #12; FR-016, FR-018)
        fixtures/
          minimal/                             #     agent.yaml + SOUL.md only
          full/                                #     all conventions (instructions/skills/knowledge/memory/tools/agents/hooks/workflows/compliance)
          compliance-high/                     #     compliance/ declaring a high tier
          tools-only/                          #     a tools/<n>.yaml with no implementation (drives the deterministic target)
          dual-with-dotever/                   #     OpenGap + a .ever/ tree (precedence owned by 036; plugin only contributes)
          partial-signal/                      #     agent.yaml present, SOUL.md absent (detection edge)
          unsupported-field/                   #     an agent.yaml field with no Ever Zero equivalent (honest-support edge)
        live/
          opengap-validator.live.test.ts       #   CRED/TOOLCHAIN-gated: a guest target's own validator via its public CLI; skipped on a fresh checkout (NFR-009)

apps/
  cli/                                          # ever-zero-cli — the `0` binary (thin additive edge)
    src/
      config/
        load-config.ts                         #   EXISTING — when the OpenGap plugin is selected, also parse agent.yaml into the DeclarativeSelection it passes to the kernel (FR-015; the kernel never parses it)
      # NOTE: a `0` verb that prints the OpenGap support matrix is OUT OF SCOPE (owned by the CLI verbs features); the plugin only guarantees the record is observable

docs/specs/045-opengap-recognition/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    opengap-recognition.ts                      # ILLUSTRATIVE: the OpenGap LayoutConvention shape, the detection signal, the agent.yaml→DeclarativeSelection bridge,
                                                #   the deterministic MaterializationProviderRef target surface, the risk-tier mapping, and the honest support-level record
    agent-yaml-support.schema.json              # JSON Schema for the recognized agent.yaml subset + the per-field support-level annotations (FR-013)
    opengap-config.schema.json                  # JSON Schema for the ever.yml selection block that enables the plugin (opt-in) + any plugin options (FR-001)

# A recognized OpenGap data repo (facts) — recognized AS-IS, NONE of it moved:
<repo>/agent.yaml                               #   the standard's required manifest (+ optional model/runtime/compliance/extends fields)
<repo>/SOUL.md                                  #   the standard's required identity file
<repo>/RULES.md  DUTIES.md  AGENTS.md  PROMPT.md #   optional instruction conventions (AGENTS.md sectioned)
<repo>/skills/<n>/SKILL.md                      #   Agent-Skills — recognized + copied verbatim
<repo>/knowledge/  memory/  tools/  agents/  hooks/  workflows/  compliance/   #   the optional concept folders
<repo>/ever.yml                                 #   enables @ever-zero/plugin-opengap (opt-in); may override agent.yaml selection (precedence logged)
```

Notes:
- **No new core seam, no new token, no new extension point.** The plugin `provides`/registers against the EXISTING `ProjectLayoutRef` (036), `MaterializationProviderRef` (037), and the risk-tier engine (039), exactly the additive integration-plugin shape of `@ever-zero/deploy-vercel` (which provides `DeployTargetRef`). CON-001.
- The OpenGap **standard is named** only in `packages/plugins/plugin-opengap/**`, `docs/specs/045-opengap-recognition/**`, and the README. The `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` touches are generic and standard-agnostic — they were already authored by the sibling features to be vendor-neutral, and a `native-phrasing.test.ts` guard locks it in (FR-016, FR-018).
- **Spec contracts are vendored, not imported** (repo gotcha): the plugin keeps `src/contract.ts` as a verbatim copy of the relevant `contracts/*.ts` shapes rather than reaching into `docs/specs/`; update both when a contract changes.
- The **deterministic** materialization target is the OpenGap "export adapter" expressed as feature 037's **deterministic special case** (manifest carries no `ai` entry) — it still clears the identical eval-gate + policy gate (no "trusted because deterministic" shortcut). It is dispatched by `MaterializationProviderRef`; it does not modify the engine.
- The plugin is **entered only when selected** and the generation engine is **entered only when a code-shaped guest is also selected**; on the native runtime, recognition feeds the consumers and **zero code is generated** (Principle 1).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + Principles 1/5/6/8/9/10/12; none invented), each written **Decision / Rationale / Alternatives considered**:

1. **Plugin-behind-existing-seams, not a new runtime/seam** — OpenGap support contributes a `LayoutConvention` to `ProjectLayoutRef` + a deterministic target to `MaterializationProviderRef` + a tier mapping to the risk-tier engine; it mints nothing in core. Decision: the `deploy-vercel` integration shape. Alternatives: a bespoke OpenGap runtime/seam (rejected — duplicates 035/036/037; violates additive/modularity).
2. **The detection signal** — required `agent.yaml` + `SOUL.md`; deterministic + logged; partial signal handled honestly. Decision per the standard's required-files rule. Pin the partial-signal policy (the spec's first `[NEEDS CLARIFICATION]`).
3. **The concept→consumer map** — enumerate every OpenGap concept and the EXISTING Ever Zero consumer it feeds (instruction assembly / skills loader / memory store / grounding / tool model / sub-agent registry / hook + workflow surfaces). Decision: align with the design. Alternatives: re-implement consumers in the plugin (rejected — CON-002).
4. **`SKILL.md` verbatim** — `copy`, never generate/transform; the Agent-Skills format is identical. Decision per the design / feature 037 FR-008.
5. **`memory/` recognition** — recognize `memory/` + substructure for the existing store leveraging `normalizeMemoryPath`; no schema change. Decision per the `normalizeMemoryPath` fact.
6. **The `agent.yaml` field support matrix** — map each field to an Ever Zero concept / honored-advisory / not-yet-supported, against the standard's published `agent.yaml` schema. Pin the matrix (the spec's second `[NEEDS CLARIFICATION]`).
7. **Risk-tier mapping** — `low|standard|high|critical` → native `RiskTier`; normalize the documented `medium`→`standard` variant; ship no regulator framework. Pin the normalization + 1:1 map, coordinated with 039 (the spec's third `[NEEDS CLARIFICATION]`).
8. **The deterministic materialization target** — register an OpenGap export target as feature 037's deterministic special case (1:1 declarative→artifact map, no `ai` entry, born `Untrusted`, eval+policy gated, never entered on the native path). Decision. Pin per-guest target wiring as it lands (Eve/Flue features own their slots).
9. **Read-only / never-execute** — recognition reads as data; nothing recognized executes by recognizing it; inherit (never widen) 036's symlink/out-of-repo policy. Decision per Principles 5/6.
10. **Honest support levels** — typed fully/partially/not-yet per convention + field; observable; never silent-drop/fake. Decision per the honest-seams rule + the standard's own honest-fidelity discipline.
11. **`extends` / `dependencies`** — recognize-with-a-least-privilege-policy vs. report-not-yet-supported for v1 (cross-repo composition is a larger trust surface). Pin the v1 scope (the spec's `extends`/`dependencies` `[NEEDS CLARIFICATION]`).
12. **Supported standard version(s)** — pin the targeted version(s) and the forward/back-compat policy (the spec divergence between spec + paper; "announce later as the standard evolves"). Pin (a `[NEEDS CLARIFICATION]`).
13. **`ever.yml` vs `agent.yaml` precedence** — proposed explicit `ever.yml` wins, logged; confirm (a `[NEEDS CLARIFICATION]`).
14. **Public-surface-only / least privilege** — use only the standard's file conventions / schema / validator CLI; never vendor/fork the reference runtime; the manifest is fs-read-only, net:[], secrets:[] by default. Decision per the repository rules / the architecture docs / Principle 9.
15. **Native-phrasing boundary** — the standard named only in this package + spec + README; a guard test enforces it. Decision.

Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Phase 1 — Design

- **`data-model.md`** — the entities/types/config shapes this feature introduces, as TS-ish interfaces + short prose referencing the contracts: the OpenGap `LayoutConvention` (per-concept location rules), the `DetectionSignal` (`agentYamlPresent` + `soulPresent` → `isOpenGap`), the per-concept recognition results (location + content-as-data, each tagged with its target consumer), the `AgentYamlBridge` (the recognized `agent.yaml` subset + its mapping into `DeclarativeSelection`), the `DeterministicTarget` (its `requiredArtifacts` view + the 1:1 strategy map + the `copy` rule for `SKILL.md`), the `RiskTierMapping` (OpenGap tier → native `RiskTier`), and the `SupportLevel` record (`fully | partially | not-yet` per convention + `agent.yaml` field) — plus the rules table (read-only/never-move; never-execute-by-recognizing; `copy`-never-generate for skills; deterministic-byte-stable materialization; born-`Untrusted`+two-gates; opt-in/off-by-default; native-path-never-generates; honest-never-fake).
- **`contracts/`**:
  - `opengap-recognition.ts` — the authoritative illustrative TS: the OpenGap `LayoutConvention` shape (what it contributes to `ProjectLayoutRef`), the `DetectionSignal`, the `AgentYamlBridge` into `DeclarativeSelection`, the deterministic `MaterializationProvider` target surface (`requiredArtifacts`/`materialize`→`Untrusted`, the 1:1 strategy + `copy`-for-skills), the `RiskTierMapping`, and the `SupportLevel` honest-seam record — opening with the `/** … */` doc-block header (Feature, refs, Constitution, and a `LOAD-BEARING INVARIANT:` line = "recognition is read-only and never moves a file; on the native runtime no code is generated; any materialized artifact is born `Untrusted` and clears the eval-gate + policy gate"). Marked "Illustrative TypeScript, not an implementation." It also names the OpenGap standard (this is an integration-plugin contract — allowed).
  - `agent-yaml-support.schema.json` — JSON Schema for the recognized `agent.yaml` subset + per-field support-level annotations (`fully`/`partially`/`not-yet`); `$id` under `https://zero.ever.co/schemas/045/`; descriptions citing FR-004/FR-013; a closing `$comment` tying to Principles 1, 8.
  - `opengap-config.schema.json` — JSON Schema for the `ever.yml` selection block that **enables** the plugin (opt-in) + any plugin options (e.g. supported-version pin, `extends` policy once decided); `$id` under `https://zero.ever.co/schemas/045/`; secrets **by name** only; a closing `$comment` tying to Principles 8, 9.
- **`quickstart.md`** — a creds-free walkthrough: take an OpenGap repo (`agent.yaml` + `SOUL.md` + a couple of conventions), add `@ever-zero/plugin-opengap` to `ever.yml` (opt-in), boot and watch detection + per-concept recognition with **nothing moved** (a before/after dir hash); confirm `SKILL.md` is loaded verbatim and `memory/` is recognized for the existing store; show the **honest support record**; flip to a code-shaped guest runtime and watch **only** the missing artifacts materialize deterministically (byte-stable), born `Untrusted`, eval-gated + policy-gated — then confirm that with the **native** runtime **no code is generated**; declare a `compliance/` tier and watch the native governance posture apply; finally confirm that **without** the plugin selected, Ever Zero behaves exactly as before.

## Complexity & Risks

- **Reading as if Ever Zero copies the standard.** The single biggest *framing* risk: a sentence that implies Ever Zero derives from / clones the standard. Mitigation: the standard is named **only** in this package + spec + README, framed exactly like `@ever-zero/deploy-vercel` ("integrate an external OSS project via its public surface, under its license; opt-in; never fork"); a `native-phrasing.test.ts` guard asserts no other module names the standard and the plugin imports no reference-runtime source (FR-016, FR-018).
- **Re-implementing a seam instead of registering against it.** Building a bespoke OpenGap runtime/recognizer would duplicate 035/036/037 and break additive/modularity. Mitigation: the plugin only `provides`/registers against the existing seams (the `deploy-vercel` shape); CON-002 names every consumed boundary; the contracts import seam *types* only (NFR-002).
- **Generated code leaking into the fact tree / being required.** If the deterministic target wrote under `.ever/` or made code mandatory, P1 breaks. Mitigation: code is generated **only** for an opted-in code-shaped guest, **only** for its required artifacts, into the consumed engine's gitignored build cache (never `.ever/`), and **never** on the native path (FR-009, FR-014; feature 037 FR-017/FR-023). Test: `materialize-deterministic.test.ts` asserts the native path never enters the engine and no artifact lands under `.ever/`.
- **A "deterministic ⇒ trusted" shortcut.** The deterministic target must not skip the gates. Mitigation: it returns `Untrusted<T>` and clears the **identical** eval-gate + policy gate as the AI path — no exemption (FR-010; feature 037 FR-026). Test: an OpenGap-target artifact and an AI-path artifact flow through the same gate.
- **Executing a recognized hook/skill/workflow by recognizing it.** Mitigation: recognition reads bodies as **data**; nothing recognized runs at recognition time; the inherited symlink/out-of-repo policy keeps untrusted external content out of assembly (FR-008, FR-011, NFR-004; Principles 5/6). Test: `hooks-workflows-as-data.test.ts` proves a fixture hook/script body is not run during recognition.
- **The standard's spec ↔ paper divergence.** Field sets, `risk_tier` (`standard` vs `medium`), and forward-looking fields (`extends`/`dependencies`, identity, MCP) differ across versions. Mitigation: pin a supported version, build the **honest support matrix**, normalize the tier variant, and report newer/forward-looking fields as *not-yet-supported* rather than mis-recognizing them (FR-012, FR-013; `[NEEDS CLARIFICATION]`s). The standard's own honest-fidelity discipline maps cleanly onto Ever Zero's honest-seams rule.
- **Cross-repo composition (`extends`/`dependencies`).** Fetching/mounting an external parent agent widens the trust surface beyond single-repo recognition. Mitigation: v1 either reports it *not-yet-supported* honestly or recognizes it under a strict least-privilege fetch policy — pinned in `research.md` (`[NEEDS CLARIFICATION]`); the default leans report-not-yet-supported to keep the manifest net:[]/secrets:[].
- **Precedence ambiguity (`ever.yml` vs `agent.yaml`; OpenGap vs `.ever/`).** Mitigation: layout precedence is owned by 036 (the plugin only contributes a convention); the `ever.yml`-vs-`agent.yaml` selection precedence is pinned (proposed: explicit `ever.yml` wins, logged) and observable (NFR-007).
- **Open clarifications (genuine doc gaps):** partial-detection policy; the `agent.yaml` field support matrix; tier normalization + mapping; `extends`/`dependencies` v1 scope; supported standard version(s); `ever.yml`-vs-`agent.yaml` precedence; `tools/*.yaml` sidecar handling per guest. Each is recorded at its decision site and in `research.md`; none blocks the plugin's core shape (recognize-behind-seams + deterministic-target + tier-map, opt-in).

## Progress

- [ ] Spec drafted; every FR/NFR/CON traced to the design, a sibling feature (035/036/037/039/041), or a Constitution principle (no invented section numbers)
- [ ] Phase 0 research complete (`research.md`) — 15 decisions with rationale + alternatives; the open `[NEEDS CLARIFICATION]` items pinned with proposed defaults
- [ ] Constitution Check passed (Principles 1 & 8 the load-bearing PASSes; 5/6/9/10/12 honored; no vendor/standard assumption baked into any seam)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/opengap-recognition.ts`, `contracts/agent-yaml-support.schema.json`, `contracts/opengap-config.schema.json`, `quickstart.md`)
- [ ] `@ever-zero/plugin-opengap` scaffolded as an **opt-in** plugin package (private/`restricted`, Apache-2.0) that contributes to existing seams and mints **no** new core seam — `packages/plugins/plugin-opengap/`
- [ ] OpenGap **detection** (required `agent.yaml` + `SOUL.md`, deterministic + logged) + the OpenGap **`LayoutConvention`** contributed to `ProjectLayoutRef` — `detect.ts` + `convention.ts`
- [ ] Every OpenGap concept mapped onto an **existing** consumer (instructions/skills/memory/knowledge/tools/agents/hooks/workflows), recognized **as-is** with nothing moved — `concepts/*`
- [ ] `SKILL.md` proven **verbatim** (`copy`, never generate) — `skills.ts` + `skills-verbatim.test.ts`
- [ ] `memory/` (+ substructure) recognized for the existing store with **no schema change** — `memory.ts` + `memory-recognition.test.ts`
- [ ] Hooks/workflows/skills recognized **as data**; **nothing executed by recognizing** (P5/P6) — `hooks.ts`/`workflows.ts` + `hooks-workflows-as-data.test.ts`
- [ ] The **deterministic** materialization target registered with `MaterializationProviderRef`; byte-stable; born `Untrusted`; eval+policy gated; **native path never generates** — `materialize-target.ts` + `materialize-deterministic.test.ts`
- [ ] OpenGap `compliance/` tier **mapped** onto the native risk-tier engine (medium→standard); **no regulator framework** shipped — `compliance.ts` + `compliance-tier-map.test.ts`
- [ ] **Honest** support levels (fully/partially/not-yet) reported + observable; never silent-drop/fake — `support.ts` + `honest-support.test.ts`
- [ ] **Opt-in** proven: plugin OFF ⇒ native behavior unchanged; ON ⇒ convention contributed — `opt-in.test.ts`
- [ ] **Native-phrasing** guard: the standard named only in this package; no reference-runtime import; generic seams elsewhere — `native-phrasing.test.ts`
- [ ] Additive: no existing API removed/broken; selectable/removable by `ever.yml` without touching core or other plugins; the README ships
- [ ] Plan reviewed
