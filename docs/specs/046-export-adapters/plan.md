# Implementation Plan: Export adapters for external frameworks (`@ever-zero/export-*`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: a family of **opt-in export-adapter packages** under `packages/plugins/export-*` — one per in-scope external framework (`claude-code`, `openai`, `gemini`, `crewai`, `cursor`, `copilot`, `codex`, `github`) — each **registering a `MaterializationProvider` implementation against the `MaterializationProviderRef` seam (037)** as that seam's **deterministic special case**: it supplies its target's **required-artifacts manifest**, its **deterministic templates** (1:1 elements), its **constrained-generation shape** (non-1:1 elements, routed through 037's AI path), its **target validator wiring**, and its **honest fidelity map** — and **delegates the engine, cache, eval-gate, commit policy, and provenance entirely to 037**. The author-facing front door is the existing **`0 export <target>`** verb (042); these packages add the *targets*, not the verb or the engine. A small **shared export toolkit** (`@ever-zero/export-core`) holds the cross-adapter helpers (the fidelity-map type + reporter, the manifest/artifact builders, the secrets-by-name embed guard, a base `MaterializationProvider` skeleton) so each adapter stays thin and no adapter re-implements 037. Each adapter integrates its target through **public, documented conventions/tooling only** — never vendoring/forking a framework. Everything is **proposed**, **opt-in / never a default**, **one-way (export only)**, **additive** (nothing removed), **OSS-default-preserving** (no adapter loads and the engine is never entered without a named target), and **native-phrased outside the export packages** (external-framework names appear only inside `@ever-zero/export-*` and their docs — the integration-plugin exception). All claims trace to the design, the OpenGap facts (A.4 export adapters + honest fidelity), and Constitution Principles 7/8 (plus 1/5/6/10).

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pnpm 9, Turborepo** | The whole monorepo is one TS ecosystem (Principle 12); each adapter is a TS package extending `tsconfig.base.json` (ES2023 / NodeNext / strict ESM), like every existing plugin. A target whose *artifact* is another language (e.g. Python for the OpenAI Agents SDK) is **emitted as text by a TS adapter** — the adapter is TS; the artifact may be any language. |
| What an adapter IS | **037's deterministic special case — a registered `MaterializationProvider` per target** | The design settles that an export adapter is not a new subsystem: it is the deterministic case of the one generation engine (037 FR-026; invariant 4). The adapter registers `provides: [{ ref: MaterializationProviderRef, impl }]` and is selected by target name; 037 runs the pipeline. |
| Where adapters live | **`packages/plugins/export-<target>/` (one package per target) + `packages/plugins/export-core/` (shared toolkit)** | Each adapter is an opt-in plugin beside the existing 16 plugins; the shared toolkit keeps adapters thin and the fidelity/report/guard logic in one place. Never `@ever-zero/core` (no vendor edge), never the kernel. |
| Engine / cache / gates | **DELEGATED to 037 — the adapter owns none** | 037 owns the six-step pipeline, the `(target, dataVersion, seed)` cache, the eval-gate, the commit policy, and provenance (CON-002). The adapter supplies the manifest + templates + constrained shape + validator wiring + fidelity, and calls nothing of its own for cache/gate/commit (FR-002; NFR-004). |
| Generate split (per element) | **Deterministic templating (no model call) where a 1:1 map exists; 037's constrained AI path where not; `SKILL.md` copied verbatim where the target shares the format** | The keystone split is 037's; the adapter only *decides the a-priori strategy per `ArtifactSpec`* and supplies the deterministic template or the constrained prompt/shape. Identity/instructions/model/concrete-tool → deterministic; `tools/*.yaml`/learned tool → AI; Agent-Skills skill → copy (037 FR-007/FR-008). |
| Honest fidelity | **A published per-target fidelity map + a per-run fidelity report over ten elements (identity/instructions, tools, skills, sub-agents, memory, hooks, workflows, channels, sandbox, model)** | Complete interop is impossible (OpenGap-facts A.4); the map is the contract, the report the per-run truth. `export-core` owns the type + reporter; each adapter fills its map. Sub-agents/hooks are the commonly-lossy elements — declared, never faked (FR-009; Principle 5). |
| Trust brand | **Each exported artifact rides out `Untrusted<T>`; only 037's policy gate strips it** | The deterministic special case clears the **identical** two gates as the AI path — no "trusted because it's a template" shortcut (037 FR-026; `core/src/agent/output.ts`; Principle 6). The adapter never constructs a trusted artifact. |
| Eval-gate floor | **L1 typecheck/schema-validate (always) + L2 the target's OWN validator where one exists (via its public surface) + L3 golden before commit** | 037 owns the gate; the adapter supplies the **L2 wiring per target** (a thin per-target validator adapter) or honestly declares the target has **no machine validator** (L1/schema-only) (FR-008; CL-3; NFR-006). |
| Write location | **037's gitignored `ever.output/`-class build cache by default; `commit: true` opt-in → a clearly-marked generated artifact** | Generated export artifacts are build artifacts, never facts; never `.ever/`. The commit opt-in is reviewable like a lockfile (037 FR-017/FR-019; Principles 1/10). The adapter never writes — it returns artifacts; 037 writes. |
| One-way | **Export only — no inbound/import path** | An adapter materializes Ever Zero facts **into** a target artifact; importing a target into Ever Zero is owned by 036/migration (FR-004). The docs frame each target as export-to, never derive-from. |
| Selection | **Declarative — the target name through `0 export <target>` (042) + an optional adapter-scoped `ever.yml` block; secrets by name** | The CLI/host resolves the target to the registered adapter (042 FR-004 / 037 target resolution); the kernel never opens `ever.yml`. Declarative YAML, never an `ever.config.ts` (Principle 1; FR-015). |
| Secrets | **By name only; an embed-guard refuses any inlined secret in an exported artifact** | A target's artifact may reference a `github`/`openai`/`gemini` key; it is referenced by name and never inlined; `export-core`'s guard fails loud on an inlined-looking value, and a blank/whitespace secret is treated as absent (FR-012; Principle 9). |
| Vendor posture | **Public conventions/tooling only; no fork; no cross-adapter dependency; no core dependency on any adapter** | Each target's specifics live only inside its package (NFR-005); adapters don't depend on each other; the core depends on none (FR-013; Principle 8). |
| Testing | **Vitest** — per adapter: a creds-free deterministic export of a fixture agent validated against the target's public schema/format + the emitted fidelity report; the AI path via a scripted offline `AgentProvider`; a cred-gated live-validator suite that skips cleanly | Vitest is the monorepo runner; the creds-free path keeps the green suite credential-free (`CLAUDE.md` "Creds-free by design"); REAL-tested, not mock-only (NFR-010). |
| Observability | **Reuse `ObservabilityPoint` (`{name, emit}`) for per-export + per-element + fidelity-summary events** | Which target, per-element strategy/fidelity, and the gate verdicts are first-class events, not silent (`plugin/src/points.ts`; Principle 5/7). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the `MaterializationProvider` / `ArtifactSpec` / `MaterializedArtifact` / `Provenance` contracts and the reused `Untrusted<T>` brand (`core/src/agent/output.ts`) every export artifact rides out on. Imported as **types/interfaces only** so an adapter carries no core-side vendor edge (NFR-005).
- `@ever-zero/plugin` (workspace) — the `provides: [{ ref: MaterializationProviderRef, impl }]` registration shape, the `apply`/`enforce` plugin fields, the least-privilege `needs` manifest, and the `ObservabilityPoint` (`plugin/src/{tokens,points,types}.ts`). `MaterializationProviderRef` is minted by **037** (consumed here, not minted).
- `@ever-zero/runtime` (workspace) — the materialization engine surface (037) the adapters delegate the pipeline/cache/eval-gate/commit/provenance to; the adapter calls into it, never reimplements it (CON-002).
- `@ever-zero/export-core` (workspace, PROPOSED — this feature) — the shared export toolkit: the `FidelityMap`/`FidelityReport` type + reporter, the manifest/artifact builders, the secrets-by-name embed guard, and a base `MaterializationProvider` skeleton each adapter extends so the eight adapters stay thin and consistent.
- **Each target's own public tooling/schemas** (direct dep of that adapter only) — a target's published artifact schema, prompt/skill format, or official CLI/SDK used through its **public surface** for the L2 validator wiring; never vendored/forked, never a dependency of any other adapter or of the core (FR-013; NFR-006).
- `ever-zero-cli` (workspace, **not modified by this feature**) — `0 export <target>` (042) is the front door; this feature's adapters are the targets it resolves. Listed for context: the verb is 042's; the adapters add no CLI surface.

The adapters deliberately do **not** depend on the kernel internals, on each other, or on any specific model SDK; an adapter depends only on the seam interfaces (`@ever-zero/core`/`@ever-zero/plugin`), the engine surface (`@ever-zero/runtime`), the shared toolkit (`@ever-zero/export-core`), and **its own** target's public tooling.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | An export is materialized **from** facts; the exported artifact is a generated **build artifact** written to 037's gitignored `ever.output/`-class cache by default, never `.ever/` (FR-008); a committed export is a clearly-marked, regenerable generated artifact, never the source of truth (FR-008; NFR-007); the data repo stays code-free and the adapter never requires code (FR-003). Selection/config is declarative `ever.yml` (FR-015). |
| 2 | Agent is the request handler | **NA (supportive)** | An export is a **materialization** of an agent definition into another framework's artifact, not a request-handling path. Where a non-1:1 element needs generation, that runs through the same `AgentProviderRef` 037 uses (the Agent re-handling a generation request), but this feature adds no request handler and does not change who handles a request. |
| 3 | Probabilistic planning, deterministic output | **PASS** | An adapter prefers **deterministic templating** (byte-stable, no model call) and uses 037's AI path only where no 1:1 map exists, with the output pinned reproducible by `(target, dataVersion, seed)` (FR-005/FR-006; NFR-003). The deterministic special case is byte-for-byte by construction; the same facts yield the same export. |
| 4 | Cache-first; inference is the exception | **PASS (boundary)** | The export reuses 037's `(target, dataVersion, seed)` cache verbatim — `target` keeps each adapter's artifacts in an independent namespace and the hot path never regenerates on a hit (037 FR-013/FR-016; spec acceptance #10). The adapter owns no cache; it delegates to 037, so cache-first holds by construction. With no named target the engine is never entered (NFR-001). |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS** | Each adapter publishes an **honest fidelity map** and each export emits a per-run **fidelity report**; an unexpressible element (notably sub-agents/hooks) is reported as such, never faked (FR-009; NFR-002). Facts are gathered with provenance via 037 (which uses the same `GroundingProviderRef` as the web render); a target's content is data, never a new prompt; no raw secret is inlined (FR-012). |
| 6 | Sandboxed execution; no iframes ever; policy gate before anything executes | **PASS** | Every exported artifact is **born `Untrusted`** and clears 037's eval-gate **and** the policy gate before it is written/committed/run — the deterministic special case clears the **identical** two gates as the AI path, no exemption (FR-008; 037 FR-026; NFR-004). The adapter executes nothing and introduces no iframe; even 037's typecheck/validate build steps run behind the sandbox. |
| 7 | One source, every audience | **PASS** | The headline principle: an export is **one more projection of the same facts** that render the agent's HTML (humans) and Markdown/JSON/MCP (agents) — an external framework's artifact is simply another audience, carried with **honest fidelity** over what that audience can express (FR-009; NFR-008). There is no second, export-only definition of the agent that can drift from the facts. |
| 8 | Everything swappable except the fixed substrate | **PASS** | Each adapter is an **opt-in plugin** that registers against the 037 seam beside every existing provider, never inside Vite/Nitro/h3/the kernel (FR-001; CON-001); adding/removing an adapter never touches `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/another plugin (FR-014); no external-framework type crosses the core seam (FR-013; NFR-005); the native runtime stays the default and an export is never on the default path (FR-003; NFR-001). |
| 9 | Plugins install at runtime, least privilege; secrets by name | **PASS (boundary)** | Each adapter installs at runtime, is selected by target name, and declares a **least-privilege `needs` manifest** (by-name secrets a target references, the build-cache filesystem scope, any validator network host) granted by the kernel; every credential is referenced **by name** and never inlined into an exported artifact, with a blank secret treated as absent (FR-012/FR-015; NFR-006). The seam they plug into is 037's; the selection reaches the kernel through the existing declarative-selection waterfall. |
| 10 | Self-improvement lands as reviewable, reversible, eval-gated commits | **PASS** | An export always passes 037's eval-gate; a committed export is reviewable like a lockfile — `git diff`/`revert`/`blame`, a `@generated`/`dataVersion` drift banner, golden-required before commit (FR-008; NFR-007); selecting/configuring an export is a reviewable, reversible `ever.yml` diff; the export is regenerated from facts, never hand-maintained as truth. |
| 11 | Stable, crawlable URLs | **NA** | A materialization/export concern; an export produces an external framework's artifact, not an Ever Zero URL space. The agent Ever Zero itself serves remains behind the existing stable-URL machinery, unchanged. |
| 12 | TypeScript first; one spec across languages; no agent-orchestration scope it cannot ground | **PASS (boundary)** | Each adapter is a TypeScript package; the `MaterializationProvider` contract is authoritative and the same across adapters. A target whose *artifact* is another language (e.g. Python for the OpenAI Agents SDK) is emitted as text — the adapter stays TS-first. The adapters take on **no** agent-orchestration scope: they materialize a grounded, eval-gated artifact and stop — they do not run, plan, or orchestrate. |

**Violations / gates:** none. No principle is violated. The open items are clarifications (`system-prompt` packaging; the fidelity element set/grading + schema; the per-target validator floor; `--dry-run` fidelity-preview; multiple-targets-per-invocation; target-identifier canonicalization) — not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. Each adapter is an opt-in package under `packages/plugins/export-*` that **registers against `MaterializationProviderRef`** (037, consumed) and is driven by `0 export <target>` (042, consumed — **not** modified here). A shared `@ever-zero/export-core` toolkit holds the fidelity/report/guard/skeleton. `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/kernel`/`@ever-zero/runtime`/`apps/cli` are shown **for context only** — this feature adds packages and does **not** modify them (the seam is 037's, the verb is 042's). Everything is additive; no existing file is removed.

```
packages/
  core/                                     # @ever-zero/core — seam contracts, Output plan, Untrusted<T> (002)  [CONSUMED, UNCHANGED]
    src/
      materialize/                          # the MaterializationProvider / ArtifactSpec / Provenance contracts (037) — imported as TYPES only
      agent/output.ts                       # Untrusted<T> the exported artifact rides out on (FR-008) — REUSED, no change

  plugin/                                   # @ever-zero/plugin — EverPlugin, tokens, points (002)  [CONSUMED, UNCHANGED]
    src/
      tokens.ts                             # MaterializationProviderRef minted by 037 — the adapters `provides` it (FR-001)
      points.ts                             # ObservabilityPoint reused for per-export/per-element/fidelity events

  kernel/                                   # @ever-zero/kernel — loader, lifecycle, config waterfall (001)  [CONSUMED, UNCHANGED]
    src/
      config/select.ts                      # resolves the materialize:/runtime: + 0-export target selection (037/042) — no change here

  runtime/                                  # @ever-zero/runtime — the materialization engine (037)  [CONSUMED, UNCHANGED]
    src/
      materialize/                          # the six-step pipeline, cache, eval-gate, commit, provenance — adapters DELEGATE to this (CON-002)

  plugins/
    export-core/                            # PROPOSED — @ever-zero/export-core: the shared export toolkit (THIS FEATURE)
      package.json                          # @ever-zero/export-core; deps @ever-zero/core + @ever-zero/plugin + @ever-zero/runtime; private/restricted; opt-in
      src/
        fidelity.ts                         # FidelityMap + FidelityReport types + the per-element grade enum (fully|partial|none) (FR-009)
        fidelity-report.ts                  # build + render the per-run fidelity report (human + machine-readable) (FR-009, FR-010, NFR-002)
        manifest.ts                         # helpers to build a target's required-artifacts manifest + ArtifactSpec entries (FR-002)
        artifact.ts                         # MaterializedArtifact builders; the secrets-by-name EMBED GUARD (refuse inlined secrets) (FR-012)
        base-adapter.ts                     # a base MaterializationProvider skeleton each adapter extends (delegates engine to 037) (FR-002)
        target.ts                           # the ExportTarget identifier type + name-token matching helper (FR-001, CL-6)
        index.ts                            # barrel re-export of the toolkit
      test/
        fidelity.test.ts                    # the grade enum + map shape; an unexpressible element is reported, never faked (FR-009, NFR-002)
        embed-guard.test.ts                 # an inlined secret-looking value is refused; a by-name ref passes; blank = absent (FR-012)
        base-adapter.test.ts                # the skeleton delegates pipeline/cache/gate/commit to 037 and owns none (FR-002, NFR-004)
      README.md                             # the shared toolkit's README

    export-adapters/                        # PROPOSED — the family's representative doc package (THIS FEATURE)
      README.md                             # the representative export-adapters README (the family overview; _CONVENTIONS.md §3)

    export-claude-code/                     # PROPOSED — @ever-zero/export-claude-code (THIS FEATURE)
      package.json                          # deps @ever-zero/core + @ever-zero/plugin + @ever-zero/runtime + @ever-zero/export-core + claude-code's public conventions
      src/
        index.ts                            # definePlugin: provides:[{ ref: MaterializationProviderRef, impl: ClaudeCodeExport }] + needs (FR-001)
        adapter.ts                          # ClaudeCodeExport: requiredArtifacts(target) + per-element templates/strategy (FR-002, FR-005)
        manifest.ts                         # Claude Code's required-artifacts manifest (its file layout, instruction + skills slots) (FR-002)
        templates/                          # deterministic templates for the 1:1 elements (instructions, config) (FR-005)
        skills.ts                           # Agent-Skills SKILL.md copied verbatim (claude-code shares the format) (FR-007)
        validator.ts                        # L2 wiring — claude-code's own validation via its public surface, or declared L1-only (FR-008, CL-3)
        fidelity.ts                         # the published fidelity map for claude-code (the closest-to-full target) (FR-009)
      test/
        export-deterministic.test.ts        # creds-free deterministic export of a fixture agent; byte-stable; valid per claude-code's format (FR-005, NFR-010)
        skills-verbatim.test.ts             # SKILL.md copied byte-for-byte; AgentProvider never called for a skill (FR-007)
        fidelity.test.ts                    # the map covers all ten elements; sub-agents/hooks graded honestly; report names drops (FR-009, NFR-002)
        untrusted-gated.test.ts             # the artifact rides out Untrusted and only 037's gate clears it; no template exemption (FR-008, NFR-004)
        no-vendor.test.ts                   # only claude-code's public surface used; no external type crosses the core seam (FR-013, NFR-005)
      README.md                             # @ever-zero/export-claude-code README (honest fidelity + by-name secrets + opt-in)

    export-openai/                          # PROPOSED — @ever-zero/export-openai (OpenAI Agents SDK; artifact may be Python text) (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, tools-ai.ts, validator.ts, fidelity.ts }   # tools-ai.ts → 037 AI path for non-1:1 tools (FR-006)
      test/ { export-deterministic.test.ts, tools-ai.test.ts, fidelity.test.ts, untrusted-gated.test.ts, secrets-by-name.test.ts }   # secrets-by-name: provider key never inlined (FR-012)
      README.md
    export-gemini/                          # PROPOSED — @ever-zero/export-gemini (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, fidelity.test.ts, untrusted-gated.test.ts, secrets-by-name.test.ts }
      README.md
    export-crewai/                          # PROPOSED — @ever-zero/export-crewai (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, tools-ai.ts, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, tools-ai.test.ts, fidelity.test.ts, untrusted-gated.test.ts }
      README.md
    export-cursor/                          # PROPOSED — @ever-zero/export-cursor (rules/prompt-style artifact; likely L1-only) (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, fidelity.test.ts, untrusted-gated.test.ts }
      README.md
    export-copilot/                         # PROPOSED — @ever-zero/export-copilot (instructions-file artifact; likely L1-only) (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, fidelity.test.ts, untrusted-gated.test.ts }
      README.md
    export-codex/                           # PROPOSED — @ever-zero/export-codex (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, fidelity.test.ts, untrusted-gated.test.ts }
      README.md
    export-github/                          # PROPOSED — @ever-zero/export-github (GitHub Models; by-name endpoint key) (THIS FEATURE)
      src/ { index.ts, adapter.ts, manifest.ts, templates/, validator.ts, fidelity.ts }
      test/ { export-deterministic.test.ts, fidelity.test.ts, untrusted-gated.test.ts, secrets-by-name.test.ts }
      README.md

apps/
  cli/                                      # ever-zero-cli — the `0` binary (005/034)  [CONSUMED, UNCHANGED]
    src/
      commands/export.ts                    # `0 export <target>` (042) resolves a target to a registered adapter — owned by 042, NOT modified here

docs/specs/046-export-adapters/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    export-adapters.ts                      # the per-target ExportAdapter/MaterializationTarget shape + AdapterFidelity/ElementFidelity + ExportTargetId (illustrative TS)
    export-adapters.schema.json             # the ever.yml `export:` block + per-target options + target-id schema (FR-009, FR-015, CL-6)
```

Notes:
- An adapter is **037's deterministic special case**, not a new engine: it `provides` the 037 seam and **delegates** the pipeline/cache/eval-gate/commit/provenance to 037 (CON-002). The shared `@ever-zero/export-core` keeps the fidelity/report/guard/skeleton in one place so the eight adapters stay thin and consistent — it is the only new non-adapter package.
- This feature **adds packages only**. It does **not** modify `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or `apps/cli`: the `MaterializationProviderRef` seam is **037's** and `0 export` is **042's** (both prerequisites). If a prerequisite is unlanded, the adapters cannot register/be-driven — that ordering is a dependency, not a modification here.
- Every external-framework specific (a target's file layout, schema, validator, prompt/skill format) lives **only** inside that target's `@ever-zero/export-<target>` package (NFR-005); adapters do not depend on each other; the core depends on none.
- A target whose artifact is **another language** (e.g. Python for the OpenAI Agents SDK) is emitted as **text** by the TS adapter — the adapter is TS-first; the artifact's language is the target's, validated by the target's own validator where it exists (L2) else L1/schema-only (CL-3).
- **Spec contracts are vendored, not imported** (repo rule): each adapter and `@ever-zero/export-core` copy the relevant `contracts/*.ts` shapes verbatim rather than reach into `docs/specs/`; update both the spec contract and its vendored copy together.

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + OpenGap-facts A.4 + Principles 7/8/1/5/6/10), each written **Decision / Rationale / Alternatives considered**:

1. **An export adapter is 037's deterministic special case, not a new subsystem** — confirm the adapter only supplies (manifest + templates + constrained shape + validator wiring + fidelity) and delegates everything else to 037 (037 FR-026; invariant 4). Alternatives: a standalone export engine (rejected — duplicates gather/gate/cache/provenance).
2. **The in-scope target set + the skip list** — `claude-code`, `openai`, `gemini`, `crewai`, `cursor`, `copilot`, `codex`, `github` ship; `lyzr` + niche (`opencode`/`kiro`/`openclaw`/`nanobot`/`gitclaw`) are out (OpenGap-facts A.4). Record the `system-prompt` packaging question (CL-1).
3. **The fidelity element set + grading vocabulary + schema** — the ten elements (identity/instructions, tools, skills, sub-agents, memory, hooks, workflows, channels, sandbox, model), graded fully/partial/none; whether a finer grade and a machine schema are pinned here or per-adapter (OpenGap-facts A.4; CL-2). Sub-agents/hooks are the lossy elements.
4. **The deterministic-vs-AI strategy per element, per target** — which elements map 1:1 (identity/instructions/model/concrete-tool → deterministic) vs need 037's AI path (YAML/learned tool → typed/code tool) vs copy (Agent-Skills skill, where the target shares the format) (037 FR-007/FR-008).
5. **Per-target eval-gate floor (L2-vs-L1)** — each target's own validator availability: a real validator/CLI (L2 runs it) vs a prompt-/config-file target (L1/schema only); the adapter declares its floor honestly and aligns with 037's missing-L2-validator clarification (FR-008; CL-3).
6. **The secrets-by-name embed guard** — how `export-core` detects and refuses an inlined secret in an exported artifact, and how a target's by-name credential (e.g. `github` Models, `openai`/`gemini` keys) is referenced without inlining (FR-012; Principle 9).
7. **One-way (export only) boundary** — confirm no inbound/import path; importing a target into Ever Zero is 036/migration; the docs frame each target as export-to (FR-004).
8. **The shared toolkit boundary (`@ever-zero/export-core`)** — exactly what is shared (fidelity type + reporter, manifest/artifact builders, embed guard, base skeleton, target identifier) vs per-adapter, so adapters stay thin and no adapter re-implements 037 (CON-001).
9. **Target identifier canonicalization** — the canonical `0 export <target>` strings + aliases and how a package name-token maps to the argument without colliding with a runtime/provider token (CL-6; B.6 name-token matching).
10. **The `0 export` integration points** — how the adapter's produced-artifact list + per-element strategy + fidelity report surface through 042's human + machine-readable output, and the open `--dry-run`/fidelity-preview + multiple-targets questions (042; CL-4/CL-5).
11. **Public-surface-only integration per target** — for each target, the exact public conventions/tooling used (file layout, schema, prompt/skill format, official CLI/SDK), confirming no vendoring/forking and documenting any deliberate non-use (FR-013; NFR-006).
12. **REAL-test strategy per adapter** — the creds-free deterministic export + fidelity-report assertion + (where it runs offline) the target's validator; the cred-gated live-validator suite that skips cleanly; the scripted offline `AgentProvider` for the AI path (NFR-010).

## Phase 1 — Design

- **`data-model.md`** — the entities/types/config shapes this feature introduces, as TS-ish interfaces + short prose referencing the contracts: the per-target `MaterializationProvider` shape (`requiredArtifacts(target)` + the per-element strategy decision), the `FidelityMap` (the ten elements × `fully|partial|none` + a per-element note) and the per-run `FidelityReport` (carried/downgraded/dropped + why), the `ExportTarget` identifier + name-token matching, the per-target required-artifacts manifest + `ArtifactSpec` defaults, the secrets-by-name embed-guard rule, the least-privilege `needs` manifest, and the `ever.yml` export/adapter-options block — plus validation rules (an adapter owns no cache/gate/commit; every artifact rides out `Untrusted`; the deterministic case clears the identical two gates; no inlined secret; export-only/one-way; an unexpressible element is reported, never faked; no external type crosses the core seam).
- **`contracts/`**:
  - `export-adapters.ts` — ILLUSTRATIVE TypeScript: the per-target `ExportAdapter` surface (an `extends MaterializationTarget`, delegating engine/cache/gate to 037, with the consumed edges shown), the `ExportTargetId`/`EXPORT_TARGETS` identifier set, the `AgentElement`/`AGENT_ELEMENTS` element set, the `ElementFidelity`/`AdapterFidelity` (published fidelity) + `ExportAdapterReport` (per-run) types, the `ExportAdapterNeeds` least-privilege manifest, and the `ExportEverConfig`/`ExportTargetConfig` config shapes — opening with a `/** … */` header citing Feature/refs/Constitution and a `LOAD-BEARING INVARIANT:` line ("an export adapter is a pure, one-way materialization target — owns no engine/cache/gate; every exported artifact rides out `Untrusted` and clears 037's eval-gate + policy gate; `outDir` is never under `.ever/`; an unexpressible capability is reported, never faked"). Marked "Illustrative TypeScript, not an implementation."
  - `export-adapters.schema.json` — the `ever.yml` `export:` block schema (`$id` under `https://zero.ever.co/schemas/046/`): the per-target options (`commit`, `outDir`, `secrets` **by name**) keyed by the `export target id`, all keys optional with defaults; descriptions citing FR-009/FR-012/FR-015; a closing `$comment` tying to Principles 1/5/7/8/9 (declarative selection; opt-in plugin; secrets by name; honest fidelity; one source, every audience). The fidelity map's shape (the ten `AgentElement`s × the `fully|partial|none` grade + per-element note) is fixed by `export-adapters.ts` and asserted by the fidelity tests rather than a separate schema file.
- **`quickstart.md`** — a creds-free walkthrough: a code-free `ever.yml` agent (instructions + a `tools/search.yaml` + an Agent-Skills skill + a sub-agent + a hook); install `@ever-zero/export-claude-code` and run `0 export claude-code`; watch the deterministic elements template byte-stably (no model call), the `SKILL.md` copy verbatim, the `tools/search.yaml` route through 037's offline AI path to a typed tool, and the **fidelity report** call out the sub-agent/hook handling honestly; confirm artifacts land in the gitignored build cache (default), every one `Untrusted`-then-gate-cleared, none under `.ever/`; flip `commit: true` and inspect the `@generated` banner; run `0 export openai` on the same facts and confirm an independent cache namespace + its own fidelity report (the OpenAI artifact emitted as Python text); request `0 export lyzr` and read the typed unrecognized-target error; confirm that with **no** target named no adapter loads and the engine is never entered.

## Complexity & Risks

- **Re-implementing 037 inside an adapter (the "two engines" trap).** The biggest risk is an adapter growing its own cache/gate/commit/generation instead of delegating to 037 — duplicating the keystone and risking a non-gated export path. Mitigation: the adapter `provides` the 037 seam and the `@ever-zero/export-core` `base-adapter.ts` skeleton **delegates** the pipeline/cache/eval-gate/commit/provenance to 037; the adapter supplies only manifest/templates/constrained-shape/validator-wiring/fidelity (FR-002; NFR-004; 037 CON-002). Test: `base-adapter.test.ts` asserts the adapter owns no cache/gate/commit and the deterministic case clears the identical two gates (`untrusted-gated.test.ts`).
- **Dishonest fidelity — silently faking an unsupported capability.** Faking sub-agents/hooks (the lossy elements) on a target that cannot express them would violate Principle 5 and mislead the developer. Mitigation: a **published fidelity map** + a **per-run report**; an unexpressible element is reported as such, the lossy elements are handled exactly as the map declares, never invented (FR-009; NFR-002). Test: `fidelity.test.ts` per adapter — the map covers all ten elements and the report names every drop/downgrade.
- **A vendor edge leaking into the core.** Importing a target's type/package across the `@ever-zero/core` seam would couple the core to an external framework. Mitigation: each target's specifics live **only** inside its `@ever-zero/export-<target>` package; adapters don't depend on each other; the core depends on none; only the seam interfaces cross (FR-013; NFR-005). Test: `no-vendor.test.ts` per adapter (no external type crosses the core seam; only the target's public surface used).
- **A "trusted because deterministic" shortcut.** Treating a deterministic template's output as trustable without the gate would open an un-gated export path. Mitigation: every exported artifact — deterministic, AI, or copied — rides out `Untrusted` and clears the **identical** two gates (037 FR-026; FR-008; NFR-004). Test: `untrusted-gated.test.ts` proves a deterministic artifact is not auto-trusted.
- **An inlined secret in an exported artifact.** A target's artifact that references a key must never embed it. Mitigation: `export-core`'s embed guard refuses an inlined secret-looking value and treats a blank/whitespace secret as absent; credentials are referenced by name (FR-012; Principle 9). Test: `embed-guard.test.ts` + `secrets-by-name.test.ts` (key-bearing targets `openai`/`gemini`/`github`).
- **A target with no machine validator presented as fully gated.** Claiming an L2 validator a target lacks would be dishonest. Mitigation: each adapter declares its eval-gate floor (L2 where a validator exists, else L1/schema-only) and reports the reduced gate; it aligns with 037's missing-L2-validator clarification (FR-008; CL-3; NFR-006). Test: per-adapter validator wiring is a thin per-target adapter behind an interface, honestly declaring its floor.
- **An export written into the fact tree.** Writing under `.ever/` would make a build artifact look like a fact. Mitigation: the adapter returns artifacts; **037** writes them to the gitignored build cache (default) or a marked committed artifact — never `.ever/` (FR-008; 037 FR-017). Test: covered by 037's `materialize-write` guard + a per-adapter assertion that no produced `path` targets `.ever/`.
- **Maintained-surface honesty (skipped targets).** A half-faked niche/commercial target would be worse than none. Mitigation: the eight named targets ship; everything else is a typed unrecognized-target error, never a stub pretending to work (FR-001/FR-011). The mechanism stays extensible (a new adapter is a new package).
- **Open clarifications (genuine doc gaps):** `system-prompt` packaging (CL-1); the fidelity element set/grading + schema (CL-2); the per-target validator floor (CL-3); `--dry-run`/fidelity-preview (CL-4); multiple-targets-per-invocation (CL-5); target-identifier canonicalization (CL-6). Each is recorded at its decision site and in `research.md`; none blocks the adapter family's core shape.

## Progress

```
- [ ] Spec drafted; every FR/NFR/CON traced to the design, OpenGap-facts A.4, or a Constitution principle (7/8/1/5/6/10)
- [ ] Phase 0 research complete (`research.md`) — 12 decisions recorded with rationale + alternatives
- [ ] Plan reviewed; Constitution Check passed (all 12 rows; Principles 7 & 8 explicitly honored, plus 1/5/6/10; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] Each adapter is 037's DETERMINISTIC SPECIAL CASE — registers MaterializationProviderRef, delegates engine/cache/gate/commit/provenance to 037, owns no engine of its own
- [ ] Exactly the eight named targets ship (claude-code/openai/gemini/crewai/cursor/copilot/codex/github); niche/commercial (lyzr, …) out of scope and not shipped
- [ ] Export is ONE-WAY (export only); docs frame each target as export-to, never derive-from; external names only inside @ever-zero/export-*
- [ ] Deterministic templating (no model call) where 1:1; 037 AI path where not; SKILL.md verbatim where the target shares the format
- [ ] Every exported artifact born Untrusted; clears 037 eval-gate (L1 + target validator where it exists + golden before commit) THEN policy gate; no template exemption
- [ ] Each adapter publishes a fidelity map; each export emits an honest fidelity report over the ten elements; sub-agents/hooks dropped/downgraded as declared, never faked
- [ ] Default cache-only in 037's gitignored build cache (never .ever/); commit opt-in is marked + reviewable-like-a-lockfile, never the source of truth
- [ ] Secrets by name; embed guard refuses inlined secrets; blank = absent; least-privilege needs manifest per adapter
- [ ] No external-framework type crosses the core seam; adapters don't depend on each other; the core depends on none; only the target's public surface used (no fork)
- [ ] Each @ever-zero/export-<target> ships a README (honest fidelity + by-name secrets + opt-in); the representative packages/plugins/export-adapters/README.md documents the family
- [ ] OSS-only / additive verified: native default path unchanged; no adapter loads without a named target; nothing removed; @ever-zero/core, kernel, runtime, apps/cli not modified
- [ ] REAL-tested per adapter (creds-free deterministic export + fidelity report; cred-gated live validator skips cleanly); AI path via offline AgentProvider
```
