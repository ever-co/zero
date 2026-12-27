# Feature Specification: Agentic primitives — Skills, Memory, Tools + catalogs

**Feature Key**: `027-agentic-primitives` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §16b (the new "Agentic primitives: Skills, Memory, Tools the render Agent uses" section) incl. §16b.1 Skills — SKILL.md / progressive disclosure, §16b.2 Memory — model-driven `.ever/memory/`, §16b.3 Tool-calling — a budgeted render-time loop; §16 the Ever Zero Protocol (the agentic-primitives contract bullet + the `resolve → ground → (skills+memory+tools) → render → project` contract); E.3 / Listing 12 the Agent provider (`AgentProvider`/`GenOpts` with `skills?`/`memory?`/`tools?`/`stopWhen?`); §13.1 the data repo (Figure 6: `.ever/skills/` + `.ever/memory/`; "Skills and memory are facts too"); §17 the reference stack (render Agent uses AI SDK 6 `ToolLoopAgent` with `stopWhen`/`prepareStep`); §9.1 the trajectory budget that bounds the render-time loop; §40 console tools that also join the render tool loop; §58 the policy-before-execution gate; §63 plugins that wrap Skills; §24.1 migration skills; §48 Table 23 the extension catalog (Skills + Tools rows); §72.8 the Skills catalog + the ranked tools/integrations/models catalog; §45 facts/code split; Appendix L (decided MVP stack — AI SDK 6, unstorage, memory-tool interface). Constitution: Principle 1 (facts, never code), Principle 2 (Agent is the handler), Principle 3 (deterministic output), Principle 5 (grounded — memory ≠ grounding), Principle 6 (sandboxed execution / policy gate), Principle 8 & 9 (swappable plugins, runtime-loaded), Principle 10 (self-improvement = reviewable commits).

> **v2 note (new feature band 025–034).** This is one of the v2 agentic-layer features. It adds the *render-time* agentic primitives to the existing Agent contract without changing what the Agent fundamentally is. It builds on **002-core-contracts** (the `AgentProvider`/`GroundingProvider` seam it extends), **007-provider-ai-sdk** (the AI SDK 6 reference adapter whose `ToolLoopAgent` runs the loop), **001-plugin-kernel** (Skills and Tools are *contributions*; the catalogs are read through the kernel), **016-policy-gate** + **§58** (the gate every tool/skill/memory access clears), and **003-runtime-lifecycle** (where the new `(skills+memory+tools)` step sits in the request pipeline, between ground and render). Cross-references: **013-self-improvement** (the §38.1 `journal/` sibling of `.ever/memory/`; the eval gate that may rank skills), **009-interface-protocols** (MCP-as-output `@ever-zero/proto-mcp` vs MCP-as-tools consumed here — kept separate), **012-traffic-prerender** (tool-using renders and the two-layer cache), **005-cli-verbs** (`0 add <skill>`). See the v2 spec band **025–034**.

## Summary

The render-time Agent stops being a one-shot text-to-tree generator and gains three first-class, **optional**, **gated** capabilities it may use *while generating a render*: **Skills** (portable know-how as `SKILL.md` folders under `.ever/skills/`, loaded by three-level progressive disclosure), **Memory** (the Agent's durable scratch/recall as a model-driven directory at `.ever/memory/`, exposed through the Anthropic Memory-tool interface and backed by Ever Zero's `unstorage` driver), and **Tool-calling** (a bounded AI SDK 6 `ToolLoopAgent` loop that fetches data, calls the repo's declared capabilities as actions, or hits a vendor service). The render contract grows exactly one step — `resolve → ground → (skills + memory + tools) → render → project` — and **grounding stays a separate contract** (RAG/embeddings are NOT folded into the Agent). The `AgentProvider` interface's `GenOpts` gains `skills?`, `memory?`, `tools?`, and `stopWhen?`; tool and skill outputs still flow into the same structured `Output` (constrained decoding is preserved). Every tool call, skill activation, and memory read/write passes the **policy-before-execution gate (§58)**, the whole loop is capped by the **same trajectory budget** that bounds the `0` console agent (`stopWhen: stepCountIs(N)`, §9.1), and `prepareStep` selects which skills/tools/memory enter each step. Ever Zero ships **two curated, ranked catalogs**: a **Skills catalog** (a ranked `SKILL.md` index discovered progressively; `0 add <skill>` pulls the full skill into `.ever/skills/`) and a **tools/integrations/models catalog** (the §48/§72 extension catalog extended with a "Ever Zero rank / when to pick" dimension and new Skills + Tools row families). Binding rides the existing seams: **plugins** contribute skills and tools (a *contribution*, §32/§40/§63), the **data repo** holds skills and memory as facts under `.ever/` (§13.1, §45), and the **Agent provider** consumes them at request time (§16b, E.3). This feature owns the *contract* for the three primitives, their discovery/load model, the GenOpts extension, and the two catalogs; the concrete AI SDK adapter wiring lives in 007 and the gate in 016.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site owner (and as the Agent acting on my behalf), I want the render-time Agent to be able to follow a committed *recipe* (a Skill), recall a durable *decision* it recorded earlier (Memory), and *fetch live data or call an action* through a bounded tool loop (Tools) — all optional, all gated by policy, and all bounded by a fixed budget — so that a generative render can do real work (query a database, follow a vendor integration recipe, remember a past A/B verdict) without abandoning determinism, grounding, the no-code-in-the-repo invariant, or the safety gate, and so I can discover and install the right skills, tools, models, and integrations from an Ever Zero-curated, ranked catalog with a single `0 add`.

### Acceptance Scenarios

1. **Given** a site whose `ever.yml` enables none of the primitives, **When** a request renders, **Then** the render runs as pure deterministic template-fill with no skill loaded, no memory access, and no tool call — the primitives add nothing to the prompt or the cost (they are optional). (§16b "All three are optional and gated".)

2. **Given** a `SKILL.md` folder under `.ever/skills/` with valid YAML front-matter (`name` ≤ 64 chars, lowercase/digits/hyphens; `description` non-empty, ≤ 1024 chars) plus a Markdown body, **When** the Agent assembles a render prompt, **Then** only the skill's `name` + `description` enter the prompt at first (disclosure level 1) — "just enough for the model to know when each skill should be used without loading all of it into context". (§16b.1.)

3. **Given** the level-1 metadata of several skills is in the prompt, **When** a request matches a skill, **Then** the full `SKILL.md` body loads (disclosure level 2), and **only then** are its bundled files/scripts read or executed on demand (disclosure level 3) — the lifecycle is Discovery → Activation → Execution. (§16b.1.)

4. **Given** a skill bundles a script the body links to, **When** the Agent runs that script, **Then** it executes without ever loading the script source (or a referenced large file) into the model context — and the execution passes the same policy-before-execution gate as any generated code (§58). (§16b.1, §16b "Optional, gated, and bounded".)

5. **Given** the Agent writes a durable note via the Memory-tool interface, **When** a later render in a new session occurs, **Then** the note persists and is recallable — the bytes live wherever Ever Zero's `unstorage` driver (FS / Redis / KV) places them, so the same memory persists across runtimes. (§16b.2.)

6. **Given** `.ever/memory/`, `.ever/state.json`, and `.ever/journal/` all exist, **When** any of the three is written, **Then** their roles do not overlap: `state.json` is machine-written A/B & promotion outcomes, `journal/` is the replayable human-teaching history, and `memory/` is the Agent's own render-time durable scratch/recall; memory is **per-site**, versioned with the repo, and **distinct from grounding** (RAG over the data repo). (§16b.2 "Memory vs. state.json vs. journal".)

7. **Given** the Agent is configured with a tool set during a render, **When** it runs the tool loop, **Then** it runs `call → execute-tools → feed-results → repeat`, terminated by `stopWhen` (default `stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`), and a `prepareStep` callback runs before each step to swap the model, restrict the active tool set (`activeTools` / `toolChoice`), and select which skills/tools/memory enter that step. (§16b.3, §17.)

8. **Given** the render-time tool loop is configured with `stopWhen: stepCountIs(N)`, **When** a render would otherwise call tools without end, **Then** the loop is capped by the same trajectory budget (tool-call count, turns, errors) that bounds the `0` console agent — so a generative render can never thrash unbounded. (§9.1, §16b.3.)

9. **Given** tools are sourced from (a) plugin-exported `tool()` definitions or MCP servers (§40), (b) the repo's declared capabilities surfaced as actions (§13.1), and (c) the data sources/protocols already wired, **When** the Agent assembles its tool set for a render, **Then** all three sources can join the loop, each governed by the permission gate and selected per step by `prepareStep`. (§16b.3.)

10. **Given** a tool call returns mid-stream, **When** the result feeds back into the loop, **Then** the resulting render is still projected into the same structured `Output` (constrained decoding is preserved) — tool/skill outputs flow into the typed `Output`, they do not become free-form markup. (§16b.3 "Tool and skill outputs still flow into the same structured Output"; Principle 3.)

11. **Given** grounding (RAG/embeddings) is required by the site, **When** the Agent renders with skills/memory/tools enabled, **Then** grounding is still served by the separate `GroundingProvider` contract and is **not** folded into the Agent — the render contract is `resolve → ground → (skills+memory+tools) → render → project`. (§16, §16b, E.3 Listing 12.)

12. **Given** a `SKILL.md` recipe and the `.ever/memory/` directory, **When** the repo is committed, **Then** the skill *recipe* (`SKILL.md` + references) and the memory directory are committed under `.ever/` as **facts** (they travel with the repo, portable across models, like state and the journal) — and **any code a skill bakes is cached outside the repo, never committed**. (§13.1, §45, §16b.1, §63.)

13. **Given** the Ever Zero-curated **Skills catalog**, **When** a developer browses it, **Then** it ships only each skill's `name` + `description` (the first disclosure level), ranked Ever Zero-recommended-first by job (e.g. `query-postgres`/`understand-schema` default for any Postgres site; `posthog-setup`/`sentry-agent` recommended vendor skills; `seo-audit`/`i18n-content` for content/multi-locale sites), and `0 add <skill>` pulls the full skill into `.ever/skills/`. (§72.8.)

14. **Given** the existing extension catalog (§48 Table 23 / §72), **When** the **tools/integrations/models catalog** is rendered, **Then** it carries a "Ever Zero rank / when to pick" dimension and explicit **Skills** and **Tools** row families (`Skills | contribution | SKILL.md skills — ranked in the Skills catalog`; `Tools | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)`). (§48 Table 23, §72.)

15. **Given** an MCP surface, **When** the protocol section is read, **Then** the two directions are cleanly separated: Ever Zero exposing **itself as** an MCP server (`@ever-zero/proto-mcp`, §64 — MCP-as-output, owned by 009) versus the render Agent **consuming** MCP tools (MCP-as-tools, owned here) — they are not conflated. (§16b.3, §64.)

### Edge Cases

- A `SKILL.md` whose front-matter violates the open-standard constraints (`name` > 64 chars or with uppercase/spaces; `description` empty or > 1024 chars) — the skill MUST be rejected at discovery rather than silently loaded with a malformed metadata level. (§16b.1 constraints.)
- A tool-using render is non-pure (it calls tools mid-stream): how does this key/invalidate the two-layer cache (§10)? [NEEDS CLARIFICATION: whether tool outputs fold into `dataVersion`, or tool-using renders are marked uncacheable / cached per tool-result hash — the design doc raises this as an open question and does not settle it.]
- Memory written by the model into `.ever/memory/` is committed to a (possibly public) repo — review/privacy implications. [NEEDS CLARIFICATION: whether `.ever/memory/` is committed or `.gitignore`d, and whether memory is per-route / per-site / per-tenant. §16b.2 states "per-site, versioned with the repo," but the research brief flags the privacy tension as unresolved.]
- The render-time loop exhausts its `stopWhen` budget before producing a complete `Output` — the render MUST degrade safely (fall back to a cheaper tier / partial-but-valid plan), never emit invalid or partial-structure output. [NEEDS CLARIFICATION: the exact degraded-render behavior on budget exhaustion is not specified in §16b.3 beyond "can never thrash unbounded".]
- A skill activation or tool call is **denied** by the policy gate (§58) — the render MUST proceed without that capability (degraded), and the denial MUST be attributable; a gate denial MUST NOT crash the render or silently bypass the gate. (§58, §16b.)
- A tool injects model instructions through returned data — the system MUST NOT execute instructions injected through data (Principle 5); tool results are data, not a new prompt.
- What signal **ranks** the catalogs (editorial vs eval scores vs usage telemetry)? [NEEDS CLARIFICATION: §72.8 says "curated and ranked the same way the plugin rows are" but does not name the ranking signal; if eval-driven it ties to §14's self-improvement gate.]

## Requirements

### Functional Requirements

- **FR-001**: The render-time Agent MUST gain three optional, gated capabilities usable *while generating a render* — Skills, Memory, and Tool-calling — without changing that the Agent remains the request handler (not a build-time codegen step). (§16b; Principle 2.)

- **FR-002**: All three primitives MUST be **optional**: a site that wants pure deterministic template-fill MUST be able to use none of them, with zero added prompt or cost; a site MUST be able to turn each on independently. (§16b "All three are optional and gated".)

- **FR-003**: The render contract MUST grow exactly one step between ground and render — `resolve → ground → (skills + memory + tools) → render → project` — and grounding MUST remain a separate contract (`GroundingProvider`); RAG/embeddings MUST NOT be folded into the Agent contract. (§16, §16b, E.3.)

- **FR-004**: A **Skill** MUST be a folder containing a `SKILL.md` file whose YAML front-matter carries a required `name` (≤ 64 chars; lowercase, digits, hyphens) and `description` (non-empty, ≤ 1024 chars), followed by a Markdown body; a skill MAY bundle scripts, references, and templates the body links to. This MUST be Anthropic's open Agent-Skills format (portable across Claude.ai, Claude Code, the Agent SDK, the Developer Platform) — an Ever Zero skill MUST NOT be an Ever Zero-only artifact. (§16b.1.)

- **FR-005**: Skills MUST load by **three-level progressive disclosure**: (1) only `name` + `description` enter the render prompt at first; (2) the full `SKILL.md` body loads only when a request matches; (3) bundled files/scripts are read or executed on demand (the model running a script without loading it into context). The activation lifecycle MUST be Discovery → Activation → Execution. (§16b.1.)

- **FR-006**: Skills MUST live under `.ever/skills/`; a skill's recipe (`SKILL.md` + references) MUST be committed as a **fact**, and any code the skill bakes MUST be cached **outside** the repo and never committed. (§13.1, §45, §16b.1, §63; Principle 1.)

- **FR-007**: **Memory** MUST be a per-site directory at `.ever/memory/` exposed to the Agent through the Anthropic Memory-tool interface — a client-side tool with which the model creates, reads, updates, and deletes files under a `/memory` path that persists across sessions. (§16b.2.)

- **FR-008**: Ever Zero MUST own where memory bytes live by backing the Memory tool with its `unstorage` driver (FS / Redis / KV, §43), so the same memory persists across runtimes. (§16b.2.)

- **FR-009**: Memory MUST be **distinct** in role from `state.json` (machine-written A/B & promotion outcomes) and `journal/` (replayable human-teaching history): `memory/` is the Agent's own render-time durable scratch/recall, the render-time sibling of the self-improvement journal. Memory MUST be distinct from grounding (RAG over the data repo). (§16b.2; Principle 5.)

- **FR-010**: During a render the Agent MUST be able to run a **bounded tool loop** — the AI SDK 6 `ToolLoopAgent` (already the §17 reference adapter) — running `call → execute-tools → feed-results → repeat`, terminated by `stopWhen` (default `stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`). (§16b.3, §17.)

- **FR-011**: A `prepareStep` callback MUST run before each step and do per-step context engineering: swap the model, restrict the active tool set (`activeTools` / `toolChoice`), and select which skills, tools, and memory enter that step — all under the permission gate. (§16b.3.)

- **FR-012**: Tools MUST be sourceable from three sources, all able to join the render loop: (a) plugin-exported `tool()` definitions or MCP servers (§40); (b) the repo's declared capabilities surfaced as actions (§13.1); (c) the data sources and protocols already wired. (§16b.3.)

- **FR-013**: The render-time tool loop MUST be **bounded by the same trajectory budget** (tool-call count, turns, errors) that bounds the `0` console agent, expressed as `stopWhen: stepCountIs(N)`, so a generative render can never thrash unbounded. (§9.1, §16b.3.)

- **FR-014**: Every tool call, skill activation, and memory read/write MUST pass the **policy-before-execution gate (§58)**; a primitive widens what the Agent can *do*, never what it is allowed to *bypass*. (§16b, §58; Principle 6.)

- **FR-015**: Tool and skill outputs MUST still flow into the same structured `Output` (constrained decoding preserved) — they MUST NOT become free-form markup; structural validity MUST hold by construction. (§16b.3; Principle 3.)

- **FR-016**: The `AgentProvider` contract MUST allow `render()` / `generate()` to run a bounded tool loop (not only emit a tree); `GenOpts` MUST gain `skills?: SkillRef[]`, `memory?: MemoryStore`, `tools?: ToolSet`, and `stopWhen?: StopCondition`, and the contract MUST keep `GroundingProvider` separate. (E.3 Listing 12.)

- **FR-017**: Skills and Tools MUST bind through the existing kernel seam as **contributions** (`§32` "what else?", many accumulate and all run): a plugin contributes skills and tools, and they join the render Agent's tool loop (not only the console agent), selected per step. (§32, §40, §48 Table 23.)

- **FR-018**: Ever Zero MUST ship a curated, **ranked Skills catalog** — a ranked index of `SKILL.md` skills that ships only each skill's `name` + `description` (the first disclosure level), with `0 add <skill>` pulling the full skill into `.ever/skills/`; ranking surfaces Ever Zero-recommended skills first, by job. (§72.8.)

- **FR-019**: Ever Zero MUST extend the §48/§72 extension catalog into a **ranked tools/integrations/models catalog** by adding a "Ever Zero rank / when to pick" dimension and explicit **Skills** and **Tools** row families. (§48 Table 23, §72.)

- **FR-020**: The two MCP directions MUST be kept cleanly separated: Ever Zero *as* an MCP server (`@ever-zero/proto-mcp`, MCP-as-output, owned by 009) versus the render Agent *consuming* MCP tools (MCP-as-tools, owned here). (§16b.3, §64.)

- **FR-021**: A skill activation, tool call, or memory access that is **denied** by the policy gate MUST degrade the render (proceed without the capability), MUST be attributable, and MUST NOT crash the render or bypass the gate. (§58, §16b.)

> **Additive requirements (FR-022 – FR-028) — shipped seams documented after implementation.** These describe additive, OPTIONAL surfaces the as-built code provides that strengthen the contract above without changing or removing any prior requirement. Each is verified against the shipped `@ever-zero/core` / `@ever-zero/plugin` / `@ever-zero/catalog` code.

- **FR-022 (additive — manifest validation at discovery, in the contract):** `@ever-zero/core` MUST expose a vendor-free, validator-free way to enforce the open-standard front-matter at **discovery** so a malformed `SKILL.md` is rejected, never silently loaded — surfaced as `validateSkillManifest(frontMatter, descriptionMax?)` returning a discriminated `SkillManifestResult` (`{ ok: true, manifest }` | `{ ok: false, issues }`), plus the predicates `isValidSkillName(name)` / `isValidSkillDescription(description, max?)` and the constants `SKILL_NAME_PATTERN` (`^[a-z0-9-]{1,64}$`), `SKILL_NAME_MAX` (64), `SKILL_DESCRIPTION_MAX` (1024). `validateSkillManifest` MUST collect **all** issues (no early-load) and accept a stricter optional `descriptionMax` for a tightened catalog. This realizes the edge-case "reject at discovery" rule in the core contract, not only in the runner. (FR-004, FR-005; spec edge case; §16b.1.)

- **FR-023 (additive — memory op + role helpers):** The Memory contract MUST surface the gate-facing operation type `MemoryOp = 'read' | 'write' | 'update' | 'delete'`, the exhaustive list `MEMORY_OPS`, the narrowing guard `isMemoryOp(value)`, and a typed, frozen `MEMORY_ROLE: MemoryRole` (`role: 'agent-render-recall'`, `memoryIsGrounding: false`, `writtenBy: 'agent'`) so memory's role delineation (FR-009) and the gate's `PrimitiveAccess` memory case (FR-014) are expressible by construction, not by convention. (FR-009, FR-014; §16b.2.)

- **FR-024 (additive — tool guards):** The Tools contract MUST surface the narrowing guards `isStopTool(tool)` (an `execute`-less tool is a stop signal), `isExecutableTool(tool)` (the exact complement, so a runner can call `execute` without a non-null assertion), and the structural validator `isToolDef(value)` (so a runner can validate a tool arriving from untyped plugin/config input before adding it to a `ToolSet`). (FR-012; §16b.3.)

- **FR-025 (additive — loop budget builders & guards):** The loop contract MUST surface the `StopCondition` builders `stepCountIs(n)` / `hasToolCall(name)` / `isLoopFinished()`, the default `DEFAULT_STEP_COUNT` (20) + `defaultStopCondition` (`stepCountIs(20)`), the validity guard `isValidStepCount(n)` (positive finite integer), the structural guard `isStopCondition(value)`, and the resolver `resolveStopCondition(stopWhen?)` (falls back to `defaultStopCondition` when none is supplied). These make the "default budget" rule explicit in the contract so a runner does not re-derive it. The runner MAY define a tighter render-tier fallback than the documented `20` (the 007 runner uses `DEFAULT_MAX_STEPS = 8`); the render layer MUST still set `stopWhen` explicitly (FR-013). (FR-010, FR-013, NFR-005; §9.1, §16b.3.)

- **FR-026 (additive — gate hook helpers):** The gate seam MUST surface `PolicyGateHook` (the `check(access): Promise<GateDecision>` interface every primitive access calls — the design-contract's `PolicyGate`), with the helpers `ALLOW` (the frozen allow decision), `deny(reason)` (an **attributable** deny — `reason` required), `isAllowed(decision)`, and a test/conformance-only `ALLOW_ALL_GATE` that allows everything (never production). The concrete policy stays owned by 016; this is the call seam plus exercising helpers. (FR-014, FR-021, NFR-004; §58.)

- **FR-027 (additive — plugin authoring helpers):** `@ever-zero/plugin` MUST surface typed-identity authoring helpers so a plugin author binds contributions with full inference and authoring-time shape validation: `defineSkill(skill)` (rejects a bad `id` / `manifest.name` / `description` / non-callable `loadBody`), `defineTool(tool)` (rejects a bad `name` / missing `inputSchema` / unknown `source` / non-callable `execute`), the `TOOL_SOURCES` list, the `AgenticGenOpts` four-field delta type (E.3 Listing 12), and vendor-free mirrors of the `StopCondition` builders. These help authoring; they MUST NOT add an Ever Zero-only front-matter field (NFR-008) and MUST stay structurally identical to the `@ever-zero/core` shapes. (FR-016, FR-017, NFR-006, NFR-008; §32, §48 Table 23, E.3.)

- **FR-028 (additive — catalog lookup/ranking API & install helper):** `@ever-zero/catalog` MUST ship the two catalogs as real ranked data behind a typed read API and a `0 add` install helper, all honoring the level-1-only / Ever Zero-recommended-first / facts-not-code rules: for Skills — `listSkills()` / `skillsCatalog()` / `findSkill()` / `hasSkill()` / `recommendSkills(jobs|options)` (by-job, with optional `family`/`includeVendor`/`limit`/`byRelevance`) / `rankSkills()` / `compareSkillsByRank()` / `skillsByFamily()` / `vendorSkills()` / `skillManifest()` / `findSkillManifest()` and the `RankTier`/`RANK_TIER_ORDER`/`RANK_SCORE` editorial ranking seam (swappable to an eval-driven signal without a shape change); for the extension catalog — `listExtensionRows()` / `findExtensionRow()` (case-insensitive option) / `extensionRowsByShape()` / `providerRows()` / `contributionRows()` / `contributionRowFamilies()`; and the install contract — `installSkill(name, sink, options?)` / `planSkillInstall()` / `renderSkillMarkdown()` over an injected `SkillFileSink` (no `node:fs` in the package), idempotent with `force`/`dryRun`, validating the level-1 manifest before writing a `.ever/skills/<name>/SKILL.md` **fact** (never baked code), with the registry fetch of levels 2/3 surfaced as the `bodyPending` seam. The full skill body/bundled files are NOT shipped by the catalog (R1). **IMPLEMENTED** in `@ever-zero/catalog` (`packages/plugins/catalog/src/{skills-catalog,extension-catalog,install}.ts`). (FR-018, FR-019; §72.8, §48 Table 23; catalog.policy.md R1–R8.)

- **FR-029 (additive — IMPLEMENTED — catalog package-name resolution, the single source of truth `0 add`/`0 remove` consult):** `@ever-zero/catalog` MUST ship the curated short-name → REAL published package map so `0 add <name>` / `0 remove <name>` install the package that actually exists on the registry, **not** a guessed `ever-plugin-<name>` convention (the residual: friendly verb names and published package names do **not** line up by a single prefix rule — e.g. `ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`, `github` → `@ever-zero/git-github`, `self-building` → `@ever-zero/plugin-self-building`). Surfaced as `resolveCatalogPackage(shortName): string | undefined` (returns `undefined` — never throws — for a name the table does not own, so a caller falls back to its own convention; **purely additive**), the throwing companion `resolveCatalogPackageOrThrow(shortName)` (lists known aliases on a miss), the predicate `isCatalogPackageAlias(shortName)`, and the readable-as-DATA table accessors `catalogPackageAliases()` (every alias, sorted) / `catalogPackageMap()` (the frozen single-source-of-truth table) / `catalogPackages()` (the distinct real packages, de-duplicated across aliases). Resolution rules: (1) an already-qualified reference (a scoped `@scope/pkg`, a path-bearing `owner/pkg`, or an `ever-`-prefixed name) passes through **unchanged** — a real reference is never re-mapped; (2) a curated alias maps to its real `@ever-zero/*` package, case-insensitive on the alias key, with surrounding whitespace trimmed; (3) otherwise `undefined`. The table is creds-free DATA only (pure strings, no IO, no network — installing the resolved package is the package manager's job at runtime, Principle 9); a catalogued **skill** name (e.g. `query-postgres`) is deliberately **not** a package alias, so `0 add` routes skills to `.ever/skills/` (FR-028) and packages to the registry. **IMPLEMENTED** in `packages/plugins/catalog/src/resolve.ts` (exported from the package barrel; covered by `packages/plugins/catalog/test/resolve.test.ts`). (FR-018, FR-019; §72.8, §48 Table 23; catalog.policy.md R7/R8; the `0 add`/`0 remove` verb UX stays 005-cli-verbs.)

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 2 — Agent is the handler):** The primitives MUST keep the Agent as the request handler, not turn it into a build-time codegen step; they are capabilities the Agent uses at render time, never a requirement of a render. (§16b "capabilities the Agent may use, never a requirement of a render".)

- **NFR-002 (Constitution Principle 3 — deterministic output):** No primitive may produce probabilistic *output*. Probabilistic *planning* (a tool loop) is acceptable; every response that reaches a client MUST be recovered to determinism at projection, with tool/skill outputs flowing into the typed `Output` via constrained decoding. (§16b.3; Principle 3.)

- **NFR-003 (Constitution Principle 1 & 5 — facts not code; grounded):** Skills (recipe) and memory live in the data repo as facts; baked code is cached outside the repo and never committed. Memory is the Agent's recall, NOT a substitute for grounding; the system MUST NOT present an ungrounded model assertion as fact and MUST NOT execute instructions injected through tool-returned data. (§13.1, §45, §16b.2; Principles 1, 5.)

- **NFR-004 (Constitution Principle 6 — sandboxed / gated):** Every tool/skill/memory access MUST clear the §58 policy-before-execution gate; bundled-script execution is held to the same banned-pattern/allowlist/budget gate as generated code; nothing executes until the gate clears. (§16b, §58.)

- **NFR-005 (boundedness):** The render-time loop MUST be capped by the trajectory budget (tool-call count, turns, errors) — a generative render MUST never thrash unbounded. The budget is the same one the `0` console agent uses (§9.1). (§9.1, §16b.3.)

- **NFR-006 (Constitution Principle 8 & 9 — swappable, runtime-loaded):** Skills and Tools are *contributions* loaded through the kernel; the Agent (model) is a swappable provider. No vendor is baked into the contract; the memory backend is a swappable `unstorage` driver. Catalogs install at runtime via `0 add`, never build-wired. (§16b, §32, §40, §72; Principles 8, 9.)

- **NFR-007 (TypeScript-first, single spec):** The agentic-primitives contract MUST ship as part of the single complete TypeScript runtime (AI SDK 6 `ToolLoopAgent`, `unstorage`, the open Skills standard); later Python/Rust runtimes MUST follow the same contract and MUST NOT fork it. (§17, Appendix L; Principle 12.)

- **NFR-008 (portability of the open Skills standard):** An Ever Zero skill MUST remain a valid Anthropic Agent-Skills artifact — portable across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform — so it is not an Ever Zero-only format. (§16b.1.)

- **CON-001 (scope boundary):** This feature owns the *contract* for the three primitives (the `GenOpts` extension, the skill/memory/tool shapes, the load model) and the two catalogs. The concrete AI-SDK adapter that *runs* the loop is **007-provider-ai-sdk**; the gate is **016-policy-gate**; the `GroundingProvider` and `AgentProvider` base interfaces are **002-core-contracts**; the request-pipeline placement of the `(skills+memory+tools)` step is **003-runtime-lifecycle**; the `0 add` verb is **005-cli-verbs**. Only the contract, the discovery/load model, and the catalogs are in scope here.

### Key Entities

- **Skill** — a folder containing a `SKILL.md` (Anthropic open Agent-Skills format: YAML front-matter `name` + `description`, then a Markdown body) plus optional bundled scripts/references/templates. The unit of portable know-how the Agent loads by progressive disclosure. Lives under `.ever/skills/` as a fact. (§16b.1.)

- **SkillRef** — the typed reference to a skill passed into `GenOpts.skills`; at the metadata level it is just `name` + `description` (disclosure level 1). (E.3 Listing 12, §16b.1.)

- **Progressive-disclosure level** — one of three load tiers: (1) metadata in prompt, (2) full `SKILL.md` body on match, (3) bundled files/scripts on demand. The lifecycle Discovery → Activation → Execution. (§16b.1.)

- **MemoryStore** — the per-site `.ever/memory/` directory surfaced to the Agent via the Anthropic Memory-tool interface (model-driven create/read/update/delete over a `/memory` path), backed by an `unstorage` driver. (§16b.2, E.3.)

- **Memory artifact vs. state.json vs. journal** — three non-overlapping durable `.ever/` artifacts: `memory/` (Agent render-time recall), `state.json` (machine A/B & promotion outcomes), `journal/` (human-teaching replay history). (§16b.2.)

- **Tool** — a function the model invokes during the loop, sourced from plugin `tool()` defs / MCP servers, repo capabilities-as-actions, or wired data sources/protocols; an AI-SDK `tool()` is `{ inputSchema, execute }`. (§16b.3, §40.)

- **ToolSet** — the assembled set of tools available to a render, passed into `GenOpts.tools`, selected per step by `prepareStep`. (E.3, §16b.3.)

- **Tool loop (`ToolLoopAgent`)** — the bounded `call → execute-tools → feed-results → repeat` loop terminated by `stopWhen`, with a `prepareStep` per-step context-engineering callback. (§16b.3, §17.)

- **StopCondition / trajectory budget** — the loop terminator (`stepCountIs(N)` default `20`; `hasToolCall(name)`; `isLoopFinished()`) that caps tool-call count, turns, and errors. (§16b.3, §9.1, E.3.)

- **prepareStep** — the per-step callback that swaps the model, restricts the active tool set (`activeTools` / `toolChoice`), and selects which skills/tools/memory enter each step under the gate. (§16b.3.)

- **GenOpts (extended)** — the Agent's per-generation options gaining `skills?`, `memory?`, `tools?`, `stopWhen?`. (E.3 Listing 12.)

- **Skills catalog** — an Ever Zero-curated, ranked index of `SKILL.md` skills shipping only `name` + `description`; `0 add <skill>` installs the full skill into `.ever/skills/`. (§72.8.)

- **Tools/integrations/models catalog** — the §48/§72 extension catalog extended with a "Ever Zero rank / when to pick" dimension and new Skills + Tools row families. (§48 Table 23, §72.)

> **Additive entities (shipped helpers documented after implementation).** These accompany the entities above; none replaces or removes any prior entity.

- **SkillManifestResult** — the discriminated result of `validateSkillManifest`: `SkillManifestOk { ok: true, manifest }` | `SkillManifestError { ok: false, issues: string[] }`. The contract-level "reject malformed at discovery" carrier (FR-022). (§16b.1.)

- **MemoryOp / MemoryRole** — `MemoryOp = 'read' | 'write' | 'update' | 'delete'` (the gate-facing CRUD ops, with `MEMORY_OPS` + `isMemoryOp`); `MemoryRole` is the frozen `MEMORY_ROLE` (`agent-render-recall`, `memoryIsGrounding: false`, `writtenBy: 'agent'`) that encodes FR-009 by construction (FR-023). (§16b.2.)

- **Tool guards** — `isStopTool` / `isExecutableTool` / `isToolDef`: the narrowing + structural guards a runner uses on tools (FR-024). (§16b.3.)

- **StopCondition helpers** — `stepCountIs` / `hasToolCall` / `isLoopFinished` builders; `DEFAULT_STEP_COUNT` (20) + `defaultStopCondition`; `isValidStepCount` / `isStopCondition` / `resolveStopCondition` (FR-025). (§9.1, §16b.3.)

- **PolicyGateHook** — the named gate-call interface (`check(access): Promise<GateDecision>`) the agentic loop calls, with `ALLOW` / `deny(reason)` / `isAllowed` / the test-only `ALLOW_ALL_GATE` (FR-026). The design contract names the same interface `PolicyGate`. (§58.)

- **Plugin authoring helpers** — `defineSkill` / `defineTool` / `TOOL_SOURCES` / `AgenticGenOpts` and the vendor-free `StopCondition` builders in `@ever-zero/plugin` (FR-027). (§32, §48 Table 23, E.3.)

- **Catalog API & install helper** — the typed read/ranking API (`listSkills` / `recommendSkills` / `findSkill` / `rankSkills` / `RANK_TIER`/`RANK_SCORE` ranking seam / `listExtensionRows` / `findExtensionRow` / `contributionRowFamilies` / …) and the `0 add` install helper (`installSkill` / `planSkillInstall` / `renderSkillMarkdown` over a `SkillFileSink`, idempotent, `dryRun`, `bodyPending`) in `@ever-zero/catalog` (FR-028). (§72.8, §48 Table 23.)

- **Catalog package-name resolver** — the curated short-name → REAL `@ever-zero/*` package map (`resolveCatalogPackage` / `resolveCatalogPackageOrThrow` / `isCatalogPackageAlias` / `catalogPackageAliases` / `catalogPackageMap` / `catalogPackages`) in `@ever-zero/catalog` (`resolve.ts`): the single source of truth `0 add`/`0 remove` consult to install the package that actually ships on the registry (qualified references pass through unchanged; unknown names return `undefined` so the caller falls back; skill names are NOT package aliases). Creds-free DATA only (FR-029). (§72.8, §48 Table 23; catalog.policy.md R7/R8.)

## Out of Scope

- The concrete AI-SDK 6 adapter implementation that actually executes the `ToolLoopAgent` loop, `stopWhen`, and `prepareStep` — that is **007-provider-ai-sdk** (the default `AgentProvider`). This feature owns the *contract* the adapter satisfies.
- The base `AgentProvider` / `GroundingProvider` / `DecodeBackend` interface definitions — owned by **002-core-contracts**; this feature extends `GenOpts` and is consumed by them.
- The policy-before-execution gate itself (banned-pattern analysis, allowlists, budgets, no-iframe execution) — owned by **016-policy-gate** / §58; referenced here as the mandatory gate every primitive clears.
- The request-pipeline plumbing that runs the new `(skills+memory+tools)` step between ground and render, and the two-layer cache keying of tool-using renders — owned by **003-runtime-lifecycle** + **012-traffic-prerender** (the cache-keying question is flagged here as a `[NEEDS CLARIFICATION]`).
- The `0 add <skill>` / `0 add <name>` CLI verb user-facing flow and the console agent's own tool set — owned by **005-cli-verbs** / **006-cli-console** / §40; this feature only requires that contributed tools also join the *render* loop.
- The `@ever-zero/proto-mcp` MCP-as-output server (Ever Zero exposing itself as an MCP server) and the interface protocols — owned by **009-interface-protocols** / §64; kept separate from MCP-as-tools consumed here.
- The self-improvement loop that may *rank* skills by eval score and refines skills/memory over time — owned by **013-self-improvement** / §14; this feature only requires the catalogs be rankable and memory be the journal's render-time sibling.
- The `unstorage` driver implementations and the secrets provider — integration points referenced here; the memory backend swaps among existing `unstorage` drivers.
- The HOW: the exact skill-discovery file-walking mechanics, the memory-tool's wire format, the prepareStep selection heuristic, the ranking-signal computation, and the catalog storage/registry — deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§16b and its subsections first) or a constitution principle — no invented behavior.
- [ ] The three primitives (Skills, Memory, Tools) are each fully specified: definition, load/lifecycle model, where they live, and how they bind.
- [ ] Progressive disclosure is captured as three explicit levels with the Discovery → Activation → Execution lifecycle.
- [ ] Memory's role is delineated against `state.json` and `journal/`, and distinguished from grounding.
- [ ] The render contract change (`resolve → ground → (skills+memory+tools) → render → project`) is stated, and grounding is kept a separate contract.
- [ ] The tool loop is bounded by the same trajectory budget as the `0` agent (`stopWhen: stepCountIs(N)`); `prepareStep` is the per-step selector.
- [ ] Every primitive access clears the §58 policy gate; tool/skill outputs flow into the structured `Output` (determinism preserved).
- [ ] The `GenOpts` extension (`skills?`/`memory?`/`tools?`/`stopWhen?`) is required and matches E.3 Listing 12.
- [ ] Both catalogs are required: the ranked Skills catalog (progressive discovery, `0 add`) and the ranked tools/integrations/models catalog (Ever Zero-rank dimension + Skills/Tools rows).
- [ ] MCP-as-output vs MCP-as-tools are kept cleanly separated.
- [ ] Scope is held to the contract + load model + catalogs; the adapter (007), the gate (016), and the pipeline (003) are out of scope.
- [ ] No HOW (libraries beyond what the doc names, code, schemas) appears in requirements; implementation is deferred to the plan.
- [ ] Constitution Principles 1, 2, 3, 5, 6, 8, 9 are explicitly honored; no vendor is baked into the contract.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine doc gaps (the design doc itself flags several as open questions).

## Clarifications

- [NEEDS CLARIFICATION: **Tool-loop determinism vs. cache.** A render that calls tools mid-stream is non-pure. How does it key/invalidate the two-layer cache (§10)? Likely either tool outputs fold into `dataVersion`, or tool-using renders are marked uncacheable / cached per tool-result hash — §16b.3 and the research brief raise this but the design doc does not settle a stance.]
- [NEEDS CLARIFICATION: **Memory commit/privacy & scope.** §16b.2 states memory is "per-site, versioned with the repo," but committing model-written memory to a (possibly public) repo has review/privacy implications; whether `.ever/memory/` is committed or `.gitignore`d, and whether memory is per-route / per-site / per-tenant, is not fully resolved.]
- [NEEDS CLARIFICATION: **Catalog ranking signal.** §72.8 says the Skills catalog is "curated and ranked the same way the plugin rows are" but does not name the ranking signal — Ever Zero editorial vs. eval scores vs. usage telemetry. If eval-driven, it ties to §14's self-improvement gate.]
- [NEEDS CLARIFICATION: **Budget-exhaustion degraded behavior.** §16b.3 guarantees the loop "can never thrash unbounded" via `stopWhen: stepCountIs(N)`, but the exact degraded-render behavior when the budget is hit before a complete `Output` (fall to a cheaper tier? emit the best partial-but-valid plan?) is not specified. *Shipped interim behavior (007 runner, `tool-loop.ts` + `validate.ts`): on budget exhaustion the runner lets `validateOrRepair` reject an incomplete plan so an invalid or partial structure is NEVER emitted (Principle 3), rather than falling to a cheaper tier — the safe default until Governance pins the policy.* The formal degraded-render strategy (cheaper tier vs best partial-but-valid plan) remains routed to Governance.]
- [NEEDS CLARIFICATION: **MCP spec revision target.** The render Agent consumes MCP tools (§16b.3 cites MCP's three primitives over JSON-RPC 2.0); whether Ever Zero targets MCP 2025-11-25 (current) or the 2026-07-28 RC (stateless HTTP core, `ttlMs`/`cacheScope`, full JSON-Schema-2020-12) is a stack decision not pinned in §16b.]
