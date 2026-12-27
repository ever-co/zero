# Implementation Plan: Agentic primitives — Skills, Memory, Tools + catalogs

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **contract** for the render-time Agent's three optional, gated primitives —
> Skills (`SKILL.md` under `.ever/skills/`, progressive disclosure), Memory (`.ever/memory/`
> via the Anthropic memory-tool interface, `unstorage`-backed), and Tool-calling (a budgeted
> AI SDK 6 `ToolLoopAgent` loop) — the `GenOpts` extension that exposes them, and the two
> Ever Zero-curated catalogs (Skills; ranked tools/integrations/models). The concrete adapter that
> *runs* the loop is **007-provider-ai-sdk**; the gate is **016-policy-gate**; the base Agent/
> Grounding interfaces are **002-core-contracts**; the pipeline placement is
> **003-runtime-lifecycle**. Everything traces to §16b (and its subsections §16b.1/§16b.2/
> §16b.3), §16, E.3 Listing 12, §13.1, §17, §9.1, §40, §58, §63, §48 Table 23, §72.8, and
> Appendix L; nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | §17: "TypeScript is non-negotiable and should lead." Appendix L (decided MVP stack). Constitution Principle 12: single complete TS runtime; Python/Rust deferred and MUST NOT fork the contract. |
| Skill format | **Anthropic open Agent-Skills standard** — a `SKILL.md` folder: YAML front-matter (`name` ≤ 64 chars lowercase/digits/hyphens; `description` non-empty ≤ 1024 chars) + Markdown body + optional bundled scripts/references | §16b.1: "Anthropic's open Agent-Skills standard — portable across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform — so an Ever Zero skill is not an Ever Zero-only artifact." NFR-008. Not an Ever Zero-invented schema. |
| Skill load model | **Three-level progressive disclosure** (metadata → body → bundled files), lifecycle Discovery → Activation → Execution | §16b.1: "(1) only name + description enter the prompt … (2) the full SKILL.md body loads only when a request matches; (3) bundled files and scripts are read or executed on demand." Keeps the render prompt small. FR-005. |
| Memory interface | **Anthropic Memory-tool interface** — model-driven create/read/update/delete over a `/memory` path that persists across sessions | §16b.2: "exposed to the Agent through the Anthropic Memory-tool interface … the model creates, reads, updates, and deletes files under a /memory path that persists across sessions." Research brief: SDK helper `betaMemoryTool` (TS), beta header `context-management-2025-06-27`. FR-007. |
| Memory backend | **Ever Zero's `unstorage` driver** (FS / Redis / KV) — Ever Zero owns where the bytes live | §16b.2: "Ever Zero owns where the bytes live — it backs the tool with its unstorage driver (FS / Redis / KV, §43), so the same memory persists across runtimes." §43: unstorage built into Nitro. Swappable per Principle 8. FR-008. |
| Tool loop | **AI SDK 6 `ToolLoopAgent`** — `call → execute-tools → feed-results → repeat`, terminated by `stopWhen` (default `stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`); `prepareStep` per-step context engineering | §16b.3 + §17: "the render Agent uses AI SDK 6 ToolLoopAgent with stopWhen (budget) and prepareStep (per-step skill/tool/memory selection)." Already the §17 reference adapter; v6 `Agent` is an interface, `ToolLoopAgent` the default impl. FR-010, FR-011. |
| Tool definition shape | **AI-SDK `tool()` = `{ inputSchema, execute }`** (v5+ field is `inputSchema`, renamed to match MCP); a tool without `execute` is a stop signal | §16b.3 / §40: "an extension exports AI-SDK tool() definitions (or an MCP server)." Research brief: `inputSchema` field name; tool-without-execute = stop. FR-012. |
| Tool sources | **(a) plugin `tool()` / MCP servers (§40); (b) repo capabilities-as-actions (§13.1); (c) wired data sources/protocols** | §16b.3 enumerates the three sources verbatim. FR-012, FR-017. |
| Budget | **The trajectory budget** (tool-call count, turns, errors) — the *same* one that bounds the `0` console agent — as `stopWhen: stepCountIs(N)`. Core documents the default `stepCountIs(20)` (`DEFAULT_STEP_COUNT`); the 007 runner adds a tighter render-tier fallback `DEFAULT_MAX_STEPS = 8` for an un-budgeted render and clamps non-finite/negative hand-built budgets to it. | §9.1: "The same trajectory budget bounds the render-time tool loop (§16b), not just the 0 console agent … via stopWhen: stepCountIs(N), so it can never thrash unbounded." FR-013, NFR-005. |
| Gate | **The §58 policy-before-execution gate** — every tool/skill/memory access clears it; bundled-script execution held to the same banned-pattern/allowlist/budget gate as generated code | §16b "Optional, gated, and bounded": "Each is governed by the policy-before-execution gate (§58)." §58. Principle 6. Owned by 016-policy-gate; consumed here. FR-014, NFR-004. |
| Output | **The same structured `Output`** (json-render IR via constrained decoding) — tool/skill outputs flow in; no free-form markup | §16b.3: "Tool and skill outputs still flow into the same structured Output; grounding stays a separate contract." §17 (json-render Output/Zod). Principle 3. FR-015, NFR-002. |
| Grounding | **Stays a separate `GroundingProvider` contract** — RAG/embeddings NOT folded into the Agent | §16 / §16b / E.3 Listing 12: "Grounding is a separate contract - RAG / embeddings stay out of the Agent contract." FR-003, FR-011. Principle 5. |
| Contract surface | **`GenOpts` gains `skills?: SkillRef[]`, `memory?: MemoryStore`, `tools?: ToolSet`, `stopWhen?: StopCondition`**; `render()` may run a bounded loop, not only emit a tree | E.3 Listing 12 verbatim. FR-016. |
| Binding | **Skills + Tools are *contributions* (§32 "what else?", many accumulate, all run)** loaded through the kernel (001); the model is a swappable provider | §32 / §40 / §48 Table 23: "contributions now explicitly include Skills … and Tools." FR-017, NFR-006. Principle 8/9. |
| Catalogs | **Skills catalog** (ranked `SKILL.md` index, ships only name+description, `0 add` pulls into `.ever/skills/`) + **tools/integrations/models catalog** (§48/§72 extended with a "Ever Zero rank / when to pick" dimension and Skills/Tools rows). *As shipped: the `@ever-zero/catalog` package (`packages/plugins/catalog/`) ships these as real ranked TS rows + a typed lookup/ranking API (`listSkills`/`recommendSkills`/`findSkill`/`rankSkills`/`listExtensionRows`/`findExtensionRow`/…) and an `installSkill()` helper — not YAML index files; the level-1-only / Ever Zero-recommended-first contract is unchanged.* | §72.8 (Skills catalog, Table) + §48 Table 23 (Skills/Tools rows). FR-018, FR-019. |
| MCP separation | **MCP-as-tools (consumed here) kept distinct from MCP-as-output (`@ever-zero/proto-mcp`, §64, owned by 009)** | §16b.3 / §64. FR-020. The research brief's open question #4 ("MCP-as-tools vs MCP-as-output") is honored as a hard boundary. |
| Testing | **Vitest** (contract tests over the SkillRef/MemoryStore/ToolSet/GenOpts shapes, the progressive-disclosure level transitions, the budget cap, the gate-denial degrade path) + golden fixtures for a `SKILL.md` and a memory transcript | Vite-native runner consistent with the substrate (Appendix L). [NEEDS CLARIFICATION: the design doc names no unit-test runner; Vitest chosen for substrate consistency.] |
| Performance & constraints | Primitives are **optional** (zero cost when off); the loop is **bounded** (`stopWhen`); skills load **lazily** (only metadata in prompt until a match); memory persists across runtimes via `unstorage` | §16b ("optional and gated"); §16b.1 (progressive disclosure keeps the prompt small); §16b.3 (bounded); §16b.2 (~84% token reduction by not re-loading recorded context). FR-002, FR-005, FR-013. |

**Key dependencies (direct, with WHY):**

- `ai` (Vercel AI SDK 6) — `ToolLoopAgent`, `tool()`, `stopWhen` (`stepCountIs`/`hasToolCall`/`isLoopFinished`), `prepareStep`, and the structured `Output`. The loop primitive named by §16b.3 / §17. *Runs* in 007; this feature contracts against it.
- `unstorage` (UnJS) — the swappable driver (FS / Redis / KV) backing the Memory tool so memory persists across runtimes (§16b.2, §43). Already the `CacheProvider` backend; memory reuses the same driver family.
- The Anthropic Memory-tool interface — `betaMemoryTool` (TS) under the `context-management-2025-06-27` beta; the model-driven CRUD-over-files contract Ever Zero backs with `unstorage` (§16b.2; research brief).
- A YAML + Markdown front-matter parser — to read a `SKILL.md`'s front-matter (`name`/`description`) at disclosure level 1 without loading the body. (§16b.1.) YAML is already in the stack (`ever.yml`).
- `@ever-zero/core` (workspace) — the `AgentProvider` / `GroundingProvider` / `GenOpts` base interfaces this feature extends, imported as **types** (002-core-contracts). No vendor edge added to the core.
- `@ever-zero/plugin` (workspace) — the `ExtensionPoint` token machinery; Skills and Tools register as contributions to new points (`SkillPoint`, `ToolPoint`). (001-plugin-kernel.)

This feature deliberately does **not** depend on: any specific model vendor (the Agent is a swappable provider), the policy-gate implementation (it calls the gate, does not implement it), or the `@ever-zero/proto-mcp` server (MCP-as-output is a separate direction).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Skills (recipe `SKILL.md` + references) and memory live under `.ever/` as facts (§13.1); **baked code is cached outside the repo, never committed** (§45, §63). FR-006, NFR-003. |
| 2 | Agent is the request handler | **PASS** | Primitives are capabilities the Agent uses *at render time*, "never a requirement of a render" (§16b); they do not turn the Agent into a build-time codegen step. FR-001, NFR-001. |
| 3 | Probabilistic planning, deterministic output | **PASS** | A tool loop is probabilistic *planning*; tool/skill outputs flow into the same structured `Output` via constrained decoding (§16b.3). No free-form markup. FR-015, NFR-002. |
| 4 | Cache-first | **PARTIAL / open** | Primitives are optional and add nothing when off (cache-first path unaffected). A tool-using render is non-pure — its cache keying is an explicit `[NEEDS CLARIFICATION]` (tool outputs → `dataVersion` vs uncacheable vs per-tool-result hash). Routed to Governance; the cache itself is owned by 003/012. |
| 5 | No hallucinated facts — grounded | **PASS** | Memory is the Agent's *recall*, explicitly distinct from grounding (RAG over the data repo stays a separate `GroundingProvider`); the system MUST NOT execute instructions injected through tool-returned data. FR-003, FR-009, NFR-003. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Every tool/skill/memory access clears the §58 policy gate; bundled-script execution is held to the same banned-pattern/allowlist/budget gate as generated code; no iframe is introduced. FR-014, FR-021, NFR-004. |
| 7 | One source, every audience | **NA** | A projection concern. Tool/skill outputs feed the one structured `Output` that projects bi-modally; protocols stay separate contributions. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The model is a swappable provider; Skills and Tools are contributions; the memory backend is a swappable `unstorage` driver. No vendor is baked into the contract. NFR-006. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Skills/tools are contributed by plugins and installed via `0 add` at runtime (catalogs); never build-wired. NFR-006. |
| 10 | Self-improvement = reviewable, reversible commits | **NA (boundary)** | Memory is the render-time sibling of the §38.1 journal; the loop that *ranks* skills by eval and refines them over time is **013-self-improvement** (out of scope). This feature only keeps memory committed/portable and the catalogs rankable. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern. The primitives run behind the stable URL; nothing here changes addressability. |
| 12 | TypeScript first; one spec across languages | **PASS** | The contract ships in the single TS runtime (AI SDK 6, unstorage, open Skills standard); later runtimes follow the same contract. NFR-007. |

**Violations / gates:** none unjustified. Principle 4 is **PARTIAL** only because the *cache-keying of tool-using renders* is a genuine design-doc open question (the doc raises it but does not settle it) — recorded as a `[NEEDS CLARIFICATION]` and routed to Governance, not a constitutional conflict. The other open items (memory commit/privacy, ranking signal, budget-exhaustion behavior, MCP revision target) are clarifications, not violations — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo (per §43/§65.3). The contract and the catalogs live mostly in `@ever-zero/core` (the seam) and `@ever-zero/plugin` (the contribution points); the runner is in `packages/plugins/provider-ai-sdk` (007). Skills/memory are repo artifacts under `.ever/`.

> **As-shipped note (path reconciliation, docs-only).** The tree below is annotated to match the **shipped** layout. Two reconciliations vs. the original plan, neither a behavior change: (a) `@ever-zero/core` organizes the base contracts as **directories** (`agent/`, `grounding/`) of focused files, not single flat `agent.ts`/`grounding.ts` files — so the `GenOpts`/`AgentProvider` extension lives in `agent/agent-provider.ts` and the separate grounding seam in `grounding/grounding-provider.ts`; (b) the curated catalogs ship as the **`@ever-zero/catalog`** package located at **`packages/plugins/catalog/`** (a sibling of the other plugin packages, per the `packages/plugins/*` workspace glob), as **real ranked TypeScript data + a typed lookup/ranking API** (not declarative `index.yaml` files). The package name (`@ever-zero/catalog`) is unchanged.

```
packages/
  core/                                  # @ever-zero/core — the contracts this feature extends (002)
    src/
      agent/                             # the base Agent seam (002); a directory, not a flat agent.ts
        agent-provider.ts                #   AgentProvider + GenOpts: ADD skills?/memory?/tools?/stopWhen? (E.3 Listing 12)
        output.ts                        #   Output / Delta — the structured IR the loop ends in (FR-015)
        model-field.ts                   #   ModelRef — the swappable model field (§34)
      agentic/                           # NEW — the agentic-primitives contract (§16b)
        skills.ts                        #   SkillRef, SkillManifest (name/description), DisclosureLevel; SKILL.md shape
                                         #   + validators (validateSkillManifest / isValidSkillName / isValidSkillDescription)
                                         #   + constants (SKILL_NAME_PATTERN / SKILL_NAME_MAX / SKILL_DESCRIPTION_MAX); SkillContribution
        memory.ts                        #   MemoryStore (memory-tool interface over an unstorage driver), MemoryBackend
                                         #   + MemoryOp / MEMORY_OPS / isMemoryOp; MemoryRole / MEMORY_ROLE (role delineation)
        tools.ts                         #   ToolSet, ToolDef ({ inputSchema, execute }), tool sources (a/b/c), ToolContribution
                                         #   + isStopTool / isExecutableTool / isToolDef guards
        loop.ts                          #   StopCondition, PrepareStep, StepContext/StepDirective, LoopOpts, ToolLoop (ToolLoopAgent shape)
                                         #   + stepCountIs/hasToolCall/isLoopFinished builders; DEFAULT_STEP_COUNT(=20)/defaultStopCondition
                                         #   + isValidStepCount / isStopCondition / resolveStopCondition
        gate.ts                          #   PolicyGateHook + PrimitiveAccess + GateDecision (delegates to §58 / 016)
                                         #   + ALLOW_ALL_GATE (test seam) / ALLOW / deny() / isAllowed() helpers
        index.ts                         #   barrel re-export of the agentic surface (also re-exported from the core barrel)
      grounding/                         # GroundingProvider — UNCHANGED; kept separate (FR-003); a directory, not a flat grounding.ts
        grounding-provider.ts            #   GroundingProvider (retrieve + optional embed) + canEmbed guard
        source-ref.ts                    #   SourceRef / Vector / Json — grounding result types

  plugin/                                # @ever-zero/plugin — contribution points (001)
    src/
      points.ts                          # ADD SkillPoint, ToolPoint extension points (§32/§48 Table 23)
      agentic.ts                         # vendor-free MIRROR of the agentic shapes + authoring helpers
                                         #   (defineSkill / defineTool / TOOL_SOURCES / AgenticGenOpts / StopCondition builders);
                                         #   imported by points.ts. See plan note on the @ever-zero/core re-export seam.

  plugins/
    provider-ai-sdk/                     # @ever-zero/provider-ai-sdk — RUNS the loop (007, out of scope here)
      src/
        tool-loop.ts                     #   ToolLoopAgent: call→execute→feed→repeat, stopWhen, prepareStep
                                         #   (buildAgenticToolSet / toAiStopWhen / toAiPrepareStep; DEFAULT_MAX_STEPS=8 render default)
        memory-tool.ts                   #   memory tool (unstorageMemoryStore / buildMemoryTools) wired to the unstorage driver
        skills-loader.ts                 #   progressive-disclosure loader (metadata → body → bundled; activateSkill/openBundled gated)
    # (gate lives in packages/runtime + 016-policy-gate; referenced, not created here)
    catalog/                             # @ever-zero/catalog — the curated, ranked catalogs (§48, §72). Located under packages/plugins/.
      src/
        skills-catalog.ts                #   the Skills catalog — name+description only (level-1) + ranking/lookup API (§72.8)
        extension-catalog.ts             #   the tools/integrations/models catalog — + "Ever Zero rank / when to pick"; Skills + Tools rows
        install.ts                       #   installSkill / planSkillInstall / renderSkillMarkdown — what `0 add <skill>` calls (§72.8)
        resolve.ts                       #   resolveCatalogPackage — curated short-name → REAL @ever-zero/* package (FR-029; what `0 add <plugin>` consults)
        index.ts                         #   barrel re-export of the catalog API + install helper + the package resolver

# An Ever Zero site's data repo (facts, §13.1) — what a site author commits:
<site>/.ever/
  skills/                                #   SKILL.md folders — the Agent's know-how (open format, §16b.1)
    query-postgres/
      SKILL.md                           #     YAML front-matter (name/description) + Markdown body
      references/…  scripts/…            #     bundled files loaded on demand (disclosure level 3)
  memory/                                #   the Agent's durable recall (memory-tool interface, §16b.2)
  state.json  journal/  instructions/    #   siblings — distinct roles (§16b.2)

docs/specs/027-agentic-primitives/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    agentic-primitives.ts                # the GenOpts extension + SkillRef/MemoryStore/ToolSet/loop contract
    skill.schema.json                    # the SKILL.md front-matter (name/description) as JSON Schema
    catalog.policy.md                    # the two catalogs' shape + ranking/discovery policy
```

Notes:
- The `GenOpts` extension and the agentic contract belong in `@ever-zero/core` (the seam, 002); the *runner* is in `provider-ai-sdk` (007). This feature draws that split explicitly so the contract is vendor-free.
- `SkillPoint` / `ToolPoint` are new **extension points** in `@ever-zero/plugin` — Skills and Tools are *contributions* (accumulate, all run), per §32 and §48 Table 23.
- The catalogs are **data** (real, ranked, typed TypeScript rows — `@ever-zero/catalog`'s `skills-catalog.ts` / `extension-catalog.ts`), readable before install (like a plugin manifest), and `0 add` pulls a chosen skill into the site's `.ever/skills/` via `installSkill()` (`install.ts`). *As-shipped reconciliation: the catalog data is authored as typed TS rows rather than declarative `index.yaml` files; the externally-visible contract — level-1-only entries, Ever Zero-recommended-first ranking, the two §48 rows — is identical, and the data stays readable-before-install and runtime-installed (Principle 9). A future migration to a YAML/registry-backed index is a non-breaking internal change behind the same reader API.*
- **As-shipped seam (the package-name resolver, FR-029, IMPLEMENTED).** `@ever-zero/catalog` also ships `resolve.ts` — the curated short-name → REAL published-package map (`resolveCatalogPackage` / `resolveCatalogPackageOrThrow` / `isCatalogPackageAlias` / `catalogPackageAliases` / `catalogPackageMap` / `catalogPackages`) the CLI's `0 add` / `0 remove` consult to install the package that actually exists on the registry. It exists because the friendly verb name and the published package name do **not** line up by a single `ever-plugin-<name>` prefix rule (`ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`, …). It is creds-free DATA only (no IO, no network — installing the resolved package is the package manager's job at runtime, Principle 9); an already-qualified reference passes through unchanged, an unknown name returns `undefined` (additive — the caller keeps its existing fallback), and a catalogued *skill* name is deliberately not a package alias (skills route to `.ever/skills/`, packages to the registry). The verb UX stays 005-cli-verbs. Tracked as new task T054.
- **As-shipped seam (the plugin agentic mirror).** `@ever-zero/plugin` carries its own vendor-free copy of the agentic shapes (`SkillRef`/`ToolDef`/`StopCondition`/…) plus authoring helpers (`defineSkill`/`defineTool`/`AgenticGenOpts`/`stepCountIs`/`hasToolCall`/`isLoopFinished`) in `src/agentic.ts`, and `points.ts` imports `SkillContribution`/`ToolContribution` from that local module — not from `@ever-zero/core`. This keeps `@ever-zero/plugin` free of any `@ever-zero/core` *value* import while the two surfaces stay structurally identical (the shapes match `@ever-zero/core`'s authoritative ones byte-for-byte). The module documents a `TODO(M0)` to re-point the item types at `import type { … } from '@ever-zero/core'` once consolidation is desired; that move would not change `SkillPoint`/`ToolPoint` or any authoring helper. Data-model "SkillPoint & ToolPoint" is annotated to match.
- **As-shipped seam (the runner's render-tier default budget).** The core contract's documented default `StopCondition` is `stepCountIs(20)` (`DEFAULT_STEP_COUNT = 20`, the AI SDK v6 default), and the render layer MUST still set `stopWhen` explicitly (FR-013). The 007 runner additionally defines its *own* tighter render-tier fallback, `DEFAULT_MAX_STEPS = 8`, used by `toAiStopWhen(stopWhen, fallbackSteps)` / `stopAfter()` when no `stopWhen` is supplied — a configurable, additive default that bounds an un-budgeted render more aggressively without changing the core contract's documented `20`. The runner also guards a hand-built non-finite/negative `stepCount.n` by falling back to that bound, so the loop can never be un-bounded (NFR-005).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §16b/§16/E.3/§9.1/§40/§58/§72):

1. **Skill format & progressive disclosure** — adopt the Anthropic open Agent-Skills standard verbatim (front-matter constraints; three disclosure levels; Discovery → Activation → Execution). Decision: open standard, not an Ever Zero schema.
2. **Memory interface & backend** — the Anthropic Memory-tool interface (model-driven CRUD over `/memory`) backed by the swappable `unstorage` driver; delineate memory vs `state.json` vs `journal/`.
3. **Tool loop** — AI SDK 6 `ToolLoopAgent` with `stopWhen` + `prepareStep`; the `{ inputSchema, execute }` tool shape; the three tool sources.
4. **Budget** — reuse the trajectory budget (`stepCountIs(N)`) that bounds the `0` agent; what "bounded" means at the render layer.
5. **Gate** — every primitive access calls the §58 policy-before-execution gate; bundled-script execution = same gate as generated code; what a denial does (degrade).
6. **Determinism** — tool/skill outputs flow into the structured `Output`; grounding stays separate; what keeps a tool-using render deterministic-at-projection.
7. **Binding** — Skills/Tools as contributions through new `SkillPoint`/`ToolPoint`; the `GenOpts` extension; MCP-as-tools vs MCP-as-output separation.
8. **Catalogs & ranking** — the Skills catalog (progressive discovery, `0 add`) and the ranked tools/integrations/models catalog; the (open) ranking signal.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section. Genuine gaps marked `[NEEDS CLARIFICATION]`.

## Phase 1 — Design

- **`data-model.md`** — the entities of §16b as TS-ish interfaces: `SkillRef` / `SkillManifest` / `DisclosureLevel`, `MemoryStore` (memory-tool interface), `ToolDef` / `ToolSet`, `ToolLoop` / `StopCondition` / `PrepareStep`, the extended `GenOpts`, the `SkillPoint` / `ToolPoint` contributions, and the two catalog index shapes — plus validation rules (front-matter constraints, lazy disclosure, gate-before-access, budget cap, output-into-structured-Output, memory ≠ grounding, facts-not-code).
- **`contracts/`**:
  - `agentic-primitives.ts` — the authoritative TS contract: the extended `GenOpts`, `SkillRef`/`MemoryStore`/`ToolSet`/`ToolLoop`/`StopCondition`/`PrepareStep`, and the gate hook (matching E.3 Listing 12).
  - `skill.schema.json` — JSON Schema for the `SKILL.md` front-matter (`name` pattern + length, `description` length), the read-before-load metadata level.
  - `catalog.policy.md` — the two catalogs' shape, ranking policy, progressive-discovery rule, and the `0 add` install contract.
- **`quickstart.md`** — how a developer exercises the feature once built: author a `SKILL.md`, drop it under `.ever/skills/`, watch only metadata enter the prompt, trigger activation on a matching request, run a bounded tool loop with `stopWhen`/`prepareStep`, write+recall memory, confirm the gate clears each access, confirm a budget cap, confirm output is still the structured `Output`, and browse/`0 add` from both catalogs.

## Complexity & Risks

- **Determinism of a tool-using render.** Constrained decoding guarantees structural validity of the final `Output`, but a tool loop introduces non-pure mid-stream calls. The risk is conflating "probabilistic planning" (allowed) with "probabilistic output" (forbidden). Mitigation: contract tests assert every loop terminates in a schema-valid `Output`; the cache-keying of tool-using renders is a genuine open question (below). (Principle 3, §16b.3.)
- **Cache keying of tool-using renders.** [NEEDS CLARIFICATION] A render that calls tools is non-pure; §16b.3/§10 raise but do not settle whether tool outputs fold into `dataVersion`, or such renders are uncacheable / cached per tool-result hash. Owned by 003/012; routed to Governance.
- **Memory commit/privacy & scope.** [NEEDS CLARIFICATION] §16b.2 says memory is "per-site, versioned with the repo," but model-written memory in a public repo has review/privacy implications; whether `.ever/memory/` is committed or `.gitignore`d, and per-route/per-site/per-tenant scope, is unresolved.
- **Budget-exhaustion degraded behavior.** [NEEDS CLARIFICATION] The loop "can never thrash unbounded" via `stopWhen`, but the exact fallback when the budget is hit before a complete `Output` (cheaper tier? best partial-but-valid plan?) is unspecified in §16b.3.
- **Catalog ranking signal.** [NEEDS CLARIFICATION] §72.8 says "ranked the same way the plugin rows are" but does not name the signal (editorial vs eval vs telemetry). If eval-driven, it couples to §14.
- **MCP confusion risk.** Ever Zero both *exposes itself as* MCP (`@ever-zero/proto-mcp`, §64, output) and *consumes* MCP tools (input, here). The risk is conflating the two directions in the protocol section; the plan keeps them as a hard boundary (FR-020) — and the MCP revision target (2025-11-25 vs 2026-07-28 RC) is a `[NEEDS CLARIFICATION]` stack decision.
- **Skill-format drift.** An Ever Zero skill MUST stay a valid Anthropic Agent-Skills artifact (portable). Risk: adding Ever Zero-only fields fractures portability. Mitigation: the `skill.schema.json` contract pins exactly the open-standard front-matter; Ever Zero-specific metadata, if any, rides the catalog index, not the `SKILL.md`.
- **Cross-feature ownership.** The contract (here), the runner (007), the gate (016), the base interfaces (002), and the pipeline (003) must not drift. Mitigation: this plan names each boundary explicitly (CON-001) and the contracts import core interface *types* only.

## Progress

- [x] Spec read; all FR/NFR/CON traced to §16b (and subsections) or a constitution principle (incl. additive FR-022 – FR-028)
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives (+ as-shipped reconciliations R-A…R-E)
- [x] Constitution Check passed (Principles 1, 2, 3, 5, 6, 8, 9 explicitly honored; no vendor baked in)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `GenOpts` extension (`skills?`/`memory?`/`tools?`/`stopWhen?`) matches E.3 Listing 12 exactly (shipped in `core/src/agent/agent-provider.ts`)
- [x] Three-level progressive disclosure proven (only metadata in prompt until a match; body then bundled) — `core/agentic/skills.ts` + runner `skills-loader.ts`
- [x] Memory is `unstorage`-backed and role-delineated vs `state.json` / `journal/`; distinct from grounding — `core/agentic/memory.ts` + runner `memory-tool.ts`
- [x] Tool loop bounded by `stopWhen: stepCountIs(N)`; `prepareStep` selects per step; every access clears §58 — `core/agentic/loop.ts`/`gate.ts` + runner `tool-loop.ts`
- [x] Tool/skill outputs flow into the structured `Output`; grounding kept a separate contract (`core/src/grounding/grounding-provider.ts`)
- [x] Both catalogs specified AND implemented: ranked Skills catalog (progressive discovery, `0 add`) + ranked tools/integrations/models catalog (`@ever-zero/catalog`)
- [x] MCP-as-tools vs MCP-as-output kept cleanly separated (FR-020; extension-catalog Tools row states the boundary)
- [x] Five `[NEEDS CLARIFICATION]` items routed to Governance (tracked as in-code TODOs at their decision sites; shipped interims noted in spec/data-model)
- [x] No vendor dependency present in the `@ever-zero/core` contract; the runner stays in 007 (asserted by the no-vendor guard)
```

> **Post-implementation note (docs-only alignment pass).** The checklist above is marked complete to reflect the shipped state. This pass added the additive requirements FR-022 – FR-028 (documenting shipped optional seams), the as-shipped reconciliations (research.md R-A…R-E), and Phase F tasks T047–T053 — without removing any prior requirement, task, entity, or clarification.
>
> **Second docs-only alignment pass (catalog package resolver).** A later pass documented one further shipped seam: the `@ever-zero/catalog` package-name resolver `resolve.ts` (the single source of truth `0 add`/`0 remove` consult — FR-029, new task T054, research.md R-F). This too is purely additive — no requirement, task, entity, or clarification was removed, and no code or test was edited.
