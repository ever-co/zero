# Phase 0 Research — Agentic primitives: Skills, Memory, Tools + catalogs

**Feature**: `027-agentic-primitives` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §16b and its
subsections §16b.1 (Skills), §16b.2 (Memory), §16b.3 (Tool-calling); §16 (the Ever Zero Protocol /
render contract); E.3 Listing 12 (the `AgentProvider` / `GenOpts`); §13.1 (the data repo
layout); §17 (the reference stack); §9.1 (the trajectory budget); §40 (console tools that also
join the render loop); §58 (the policy-before-execution gate); §63 (plugins that wrap Skills);
§48 Table 23 + §72.8 (the two catalogs); §45 (facts/code split); and Appendix L (the decided
MVP stack). The design supplies the
external citations. Nothing here is invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — Skills: the Anthropic open Agent-Skills format + three-level progressive disclosure

**Decision.** A Skill is a folder containing a `SKILL.md` whose YAML front-matter carries a
required `name` (≤ 64 chars; lowercase, digits, hyphens) and `description` (non-empty,
≤ 1024 chars), followed by a Markdown body; it may bundle scripts/references/templates the body
links to. Ever Zero adopts **Anthropic's open Agent-Skills standard verbatim** — not an Ever Zero-only
schema — so an Ever Zero skill stays portable across Claude.ai, Claude Code, the Agent SDK, and the
Developer Platform. Skills load by **three-level progressive disclosure**: (1) only
`name` + `description` enter the render prompt at first; (2) the full `SKILL.md` body loads only
when a request matches; (3) bundled files/scripts are read or executed on demand (the model
running a script without ever loading it into context). The activation lifecycle is
**Discovery → Activation → Execution**.

**Rationale.** §16b.1 states all of this verbatim: "A Skill is a folder containing a SKILL.md
file: YAML front-matter carrying a required name (≤ 64 chars; lowercase, digits, hyphens) and
description (non-empty, ≤ 1024 chars)… This is Anthropic's open Agent-Skills standard — portable
across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform — so an Ever Zero skill is not
an Ever Zero-only artifact." And: "(1) only name + description enter the prompt at first … (2) the full
SKILL.md body loads only when a request matches; (3) bundled files and scripts are read or
executed on demand … The lifecycle is Discovery → Activation → Execution." The property
"keeps the render prompt small" is the load-bearing reason disclosure is staged. Satisfies
FR-004, FR-005, NFR-008.

**Alternatives considered.** An Ever Zero-proprietary skill schema — rejected: §16b.1 explicitly makes
portability the point; an Ever Zero-only format would not be readable by Claude Code/Codex (§64).
Loading the full body into every prompt — rejected: defeats the small-prompt property that is the
whole reason for progressive disclosure.

---

## D2 — Where skills live: facts under `.ever/skills/`, code cached outside the repo

**Decision.** A skill's recipe — its `SKILL.md` plus references — is a **fact** committed under
`.ever/skills/`; any code the skill bakes is **cached outside the repo and never committed**.
This honors the facts/code split (§45): the recipe travels with the repo (portable across models,
like state and the journal), and the generated wiring code is regenerated from the recipe on
rebuild.

**Rationale.** §16b.1: "Ever Zero honors the facts/code split (§45): a skill's recipe — its SKILL.md
plus references — is a fact committed under .ever/skills/ (§13.1); any code the skill bakes is
cached outside the repo, never committed." §13.1 (Figure 6) lists `skills/` under `.ever/` with
the comment "SKILL.md folders — the Agent's know-how (open format, §16b)" and the prose "Skills
and memory are facts too." §63: "the skills themselves live as facts too — SKILL.md recipes under
.ever/skills/ … It keeps itself updated … because nothing is committed, an upgraded skill simply
re-generates." Satisfies FR-006, NFR-003; Constitution Principle 1.

**Alternatives considered.** Committing baked skill code into the repo for reproducibility —
rejected by Principle 1 and §45 ("the data repo holds only the facts"); committing code loses
portability and review-by-non-engineers. A skill registry *outside* the repo — rejected: §16b.1
requires the recipe travel *with* the repo so know-how is portable.

---

## D3 — Memory: the Anthropic Memory-tool interface, `unstorage`-backed, role-delineated

**Decision.** Memory is a per-site directory at `.ever/memory/` exposed to the Agent through the
**Anthropic Memory-tool interface** — a client-side tool with which the model creates, reads,
updates, and deletes files under a `/memory` path that persists across sessions. Ever Zero owns where
the bytes live by backing the tool with its **`unstorage` driver** (FS / Redis / KV, §43), so the
same memory persists across runtimes. Memory's role is **delineated** from the other two durable
`.ever/` artifacts: `state.json` is machine-written A/B & promotion outcomes; `journal/` is the
replayable human-teaching history; `memory/` is the Agent's own render-time durable scratch and
recall — the render-time sibling of the self-improvement journal. Memory is **per-site**,
versioned with the repo, and **distinct from grounding** (RAG over the data repo).

**Rationale.** §16b.2 states all of this: "Memory is a per-site directory at .ever/memory/
exposed to the Agent through the Anthropic Memory-tool interface … Ever Zero owns where the bytes live
— it backs the tool with its unstorage driver (FS / Redis / KV, §43) … Anthropic reports up to
~84% token reduction in long workflows by not re-loading context the Agent has already recorded."
The "Memory vs. state.json vs. journal" subsection delineates the three roles verbatim and states
"distinct from grounding (RAG over the data repo)." The research brief adds the SDK helper
(`betaMemoryTool` (TS) / `BetaAbstractMemoryTool` (Python)) and the beta header
(`context-management-2025-06-27`). Satisfies FR-007, FR-008, FR-009; Constitution Principle 5.

**Alternatives considered.** Folding memory into grounding (RAG) — rejected: §16b.2 keeps them
distinct; grounding is correctness-over-the-data-repo, memory is the Agent's own recall. A
bespoke memory format — rejected: the Anthropic memory-tool interface is the model-facing
contract; a bespoke one would not ride the SDK helper. A fixed FS-only backend — rejected:
§16b.2 names the swappable `unstorage` driver so memory persists across runtimes (Principle 8).

**Open item.** [NEEDS CLARIFICATION] Whether `.ever/memory/` is **committed** or `.gitignore`d,
and whether memory is **per-route / per-site / per-tenant**. §16b.2 says "per-site, versioned with
the repo," but the research brief flags the review/privacy tension of committing model-written
memory to a possibly public repo as unresolved.

---

## D4 — Tool-calling: AI SDK 6 `ToolLoopAgent`, `stopWhen` + `prepareStep`, three sources

**Decision.** During a render the Agent runs a bounded tool loop using the **AI SDK 6
`ToolLoopAgent`** (already the §17 reference adapter). The loop runs
`call → execute-tools → feed-results → repeat`, terminated by **`stopWhen`** (default
`stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`). A **`prepareStep`** callback
runs before each step and does per-step context engineering: swap the model, restrict the active
tool set (`activeTools` / `toolChoice`), and select which skills, tools, and memory enter that
step — all under the permission gate. Tools come from **three sources**: (a) plugin-exported
`tool()` definitions or MCP servers (§40); (b) the repo's declared capabilities surfaced as
actions (§13.1); (c) the data sources and protocols already wired. An AI-SDK `tool()` is
`{ inputSchema, execute }` (the field is `inputSchema`, renamed in v5 to match MCP); a tool
*without* `execute` acts as a stop signal.

**Rationale.** §16b.3 states the loop, `stopWhen` defaults, `prepareStep` behavior, and the three
tool sources verbatim. §17: "the render Agent uses AI SDK 6 ToolLoopAgent with stopWhen (budget)
and prepareStep (per-step skill/tool/memory selection) for the §16b tool loop." The research brief
adds: in v6 `Agent` is an interface and `ToolLoopAgent` is one impl; `inputSchema` field name;
tool-without-`execute` = stop signal. Satisfies FR-010, FR-011, FR-012.

**Alternatives considered.** A custom render-time agent loop — rejected: §17 names `ToolLoopAgent`
as the reference adapter; rebuilding it is the LangChain-scope trap Principle 12 forbids. An
unbounded loop — rejected by D5 (the budget). Only plugin tools (sources a) — rejected: §16b.3
enumerates all three sources.

---

## D5 — Budget: the trajectory budget that already bounds the `0` console agent

**Decision.** The render-time tool loop is **bounded by the same trajectory budget**
(tool-call count, turns, errors) that bounds the `0` console agent, expressed as
`stopWhen: stepCountIs(N)`, so a generative render can never thrash unbounded. This is the
trajectory model (tool-call counts, files touched,
turns, errors, run in a sandbox with a pass-rate gate).

**Rationale.** §9.1: "The same trajectory budget bounds the render-time tool loop (§16b), not just
the 0 console agent: a generative render is capped on tool-call count, turns, and errors via
stopWhen: stepCountIs(N), so it can never thrash unbounded." §16b.3 "Optional, gated, and
bounded": "the whole loop is capped by the trajectory budget (tool-call count, turns,
errors — §9.1)." Satisfies FR-013, NFR-005.

**Alternatives considered.** A render-only budget separate from the CLI agent's — rejected: §9.1
deliberately *reuses* the same trajectory budget so the two loops share a discipline. No budget
(rely on the model stopping) — rejected: §16b.3 requires the render "can never thrash unbounded."

**Open item.** [NEEDS CLARIFICATION] The exact **degraded-render behavior on budget exhaustion**
(fall to a cheaper tier? emit the best partial-but-valid `Output`?) is not specified in §16b.3
beyond the boundedness guarantee.

---

## D6 — The gate: every primitive access clears the §58 policy-before-execution gate

**Decision.** Every tool call, skill activation, and memory read/write **passes the §58
policy-before-execution gate**; bundled-script execution from a skill is held to the **same**
banned-pattern/allowlist/budget gate as generated code. Each access is also selected per step by
`prepareStep`. A primitive **widens what the Agent can *do*, never what it is allowed to
*bypass***. A gate **denial** degrades the render (proceeds without the capability), is
attributable, and never crashes the render or bypasses the gate.

**Rationale.** §16b: "Every tool call, skill activation, and memory read/write passes the
policy-before-execution gate (§58)" and "Optional, gated, and bounded … Each is governed by the
policy-before-execution gate (§58), each tool/skill/memory access is selected per step by
prepareStep." §16b.1: bundled scripts "are read or executed on demand" under that gate. §58 is the
gate before compile for generated code; §16b reuses it. Satisfies FR-014, FR-021, NFR-004;
Constitution Principle 6. The gate *implementation* is **016-policy-gate** — this feature *calls*
it, does not implement it.

**Alternatives considered.** A separate, lighter gate for tools — rejected: §16b reuses the §58
gate so a primitive can never open a bypass. Trusting bundled scripts because the skill is curated
— rejected by §58 and Principle 6 (nothing executes until the gate clears).

---

## D7 — Determinism & the contract surface: outputs into the structured `Output`; grounding stays separate; `GenOpts` extension

**Decision.** Tool and skill outputs **still flow into the same structured `Output`** (constrained
decoding preserved) — they do not become free-form markup. **Grounding stays a separate
contract** (`GroundingProvider`): RAG/embeddings are NOT folded into the Agent. The render
contract grows exactly one step: `resolve → ground → (skills + memory + tools) → render →
project`. The `AgentProvider` contract allows `render()`/`generate()` to run a bounded tool loop
(not only emit a tree), and **`GenOpts` gains** `skills?: SkillRef[]`, `memory?: MemoryStore`,
`tools?: ToolSet`, and `stopWhen?: StopCondition`.

**Rationale.** §16b.3: "Tool and skill outputs still flow into the same structured Output;
grounding stays a separate contract (§13)." §16: the render contract is
`resolve → ground → (skills+memory+tools) → render → project`. E.3 Listing 12 shows the
exact `GenOpts` fields and the comments "render() may run a bounded tool loop, not only emit a
tree (§16b)" and "Grounding is a separate contract - RAG / embeddings stay out of the Agent
contract." Satisfies FR-003, FR-015, FR-016, NFR-002; Constitution Principles 3 and 5.

**Alternatives considered.** Letting a tool-using render emit free-form markup — rejected by
Principle 3 (deterministic output) and §16b.3. Folding grounding into the Agent for convenience —
rejected: §16/§16b/E.3 keep `GroundingProvider` a separate contract.

---

## D8 — Binding & catalogs: Skills/Tools as contributions; two ranked Ever Zero catalogs; MCP-as-tools vs MCP-as-output

**Decision.** Skills and Tools bind through the kernel as **contributions** (§32 "what else?",
many accumulate and all run) via new `SkillPoint` / `ToolPoint` extension points; a plugin
contributes skills and tools, and they join the **render** Agent's tool loop (not only the console
agent), selected per step. Ever Zero ships **two curated, ranked catalogs**: (1) a **Skills catalog** —
a ranked `SKILL.md` index that ships only each skill's `name` + `description` (disclosure level 1),
with `0 add <skill>` pulling the full skill into `.ever/skills/`, ranked Ever Zero-recommended-first by
job; (2) a **tools/integrations/models catalog** — the §48/§72 extension catalog extended with a
"Ever Zero rank / when to pick" dimension and explicit **Skills** and **Tools** row families. The two
**MCP directions are kept cleanly separated**: Ever Zero *as* an MCP server (`@ever-zero/proto-mcp`, §64,
MCP-as-output, owned by 009) versus the render Agent *consuming* MCP tools (MCP-as-tools, here).

**Rationale.** §40: console tools "also join the render Agent's tool loop (not only the console
agent), selected per step via prepareStep under the permission gate (§16b, §58)." §48 Table 23
adds the rows verbatim: "Skills | contribution | SKILL.md skills … ranked in the Skills catalog"
and "Tools | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)",
and states "contributions now explicitly include Skills … and Tools." §72.8 "The Skills catalog":
"a ranked index of SKILL.md skills the render Agent loads by progressive disclosure (§16b) …
the catalog ships only each skill's name + description … 0 add <skill> pulls the full skill into
.ever/skills/ … curated and ranked the same way the plugin rows are — Ever Zero-recommended skills
surface first, by job," with the example table (`query-postgres`/`understand-schema` →
data-source default; `posthog-setup`/`sentry-agent` → recommended vendor; `seo-audit`/
`i18n-content` → content/SEO). §64 keeps `@ever-zero/proto-mcp` as MCP-as-output. Satisfies FR-017, FR-018,
FR-019, FR-020; Constitution Principles 8 and 9.

**Alternatives considered.** Making Skills/Tools *providers* (one wins) — rejected: §32/§48 class
them as contributions (many accumulate). A single merged catalog — rejected: §72.8 ships the
Skills catalog as a *distinct* index from the plugin rows. Conflating MCP-as-tools with
MCP-as-output — rejected: the research brief's open question #4 and §64 require the two directions
stay separate.

**Open item.** [NEEDS CLARIFICATION] The **catalog ranking signal** — Ever Zero editorial vs eval
scores vs usage telemetry — is not named (§72.8 says only "ranked the same way the plugin rows
are"). If eval-driven, it ties to §14's self-improvement gate.

---

## Open items routed to Governance (genuine doc gaps)

- **[NEEDS CLARIFICATION] Tool-loop determinism vs. cache.** A render that calls tools mid-stream
  is non-pure; how it keys/invalidates the two-layer cache (§10) is raised by §16b.3 / the
  research brief but not settled — tool outputs into `dataVersion`, vs uncacheable, vs per-tool-
  result-hash caching. Owned by 003/012.
- **[NEEDS CLARIFICATION] Memory commit/privacy & scope.** Committed vs `.gitignore`d; per-route
  vs per-site vs per-tenant. §16b.2 says "per-site, versioned with the repo," but the privacy
  tension of model-written memory in a public repo is unresolved.
- **[NEEDS CLARIFICATION] Budget-exhaustion degraded behavior.** The loop is bounded, but the
  exact fallback when the budget is hit before a complete `Output` is unspecified.
- **[NEEDS CLARIFICATION] Catalog ranking signal.** Editorial vs eval vs telemetry — not named.
- **[NEEDS CLARIFICATION] MCP spec revision target.** 2025-11-25 (current) vs the 2026-07-28 RC
  (stateless HTTP core, `ttlMs`/`cacheScope`, full JSON-Schema-2020-12). §16b.3 cites MCP's three
  primitives but does not pin a revision.
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no unit-test runner; Vitest is
  chosen for consistency with the Vite substrate (Appendix L), not from the doc.

---

## As-shipped reconciliations (post-implementation, docs-only)

The contract above is realized in the shipped `ever` monorepo. The following are reconciliations of
the plan's *projected* layout against the *as-built* code. None changes a decision (D1–D8) or any
requirement; each is recorded so the spec stays accurate. Confirmed by reading the code.

- **R-A (catalog package location & form).** The catalogs ship as the **`@ever-zero/catalog`** package at
  **`packages/plugins/catalog/`** (a sibling under the `packages/plugins/*` workspace glob), as **real
  ranked TypeScript data + a typed lookup/ranking API** (`skills-catalog.ts`, `extension-catalog.ts`)
  plus an install helper (`install.ts`) — not declarative `skills/index.yaml` / `extensions/index.yaml`
  files. The externally-visible contract (level-1-only entries, Ever Zero-recommended-first, the two §48
  rows, runtime-install via `0 add`) is unchanged (D8, FR-018, FR-019, FR-028). A future YAML/registry
  migration is a non-breaking internal change behind the same reader API.

- **R-B (core base contracts are directories).** `@ever-zero/core` organizes its base seams as directories
  of focused files — `agent/agent-provider.ts` (the extended `GenOpts`/`AgentProvider`) and
  `grounding/grounding-provider.ts` (the separate grounding seam, with a `canEmbed` guard) — not flat
  `agent.ts`/`grounding.ts`. The agentic contract lives under `agent ic/` (`skills.ts`/`memory.ts`/
  `tools.ts`/`loop.ts`/`gate.ts`/`index.ts`) as planned. (D7.)

- **R-C (the plugin agentic mirror).** `@ever-zero/plugin` carries a vendor-free MIRROR of the agentic
  shapes plus authoring helpers in `src/agentic.ts`; `points.ts` imports `SkillContribution`/
  `ToolContribution` from that local module, NOT from `@ever-zero/core`. The shapes are structurally
  identical; a documented `TODO(M0)` would re-point the item types at `@ever-zero/core` without changing
  `SkillPoint`/`ToolPoint` or any helper. (D8, FR-027.)

- **R-D (runner render-tier default budget).** Core documents the default `stepCountIs(20)`
  (`DEFAULT_STEP_COUNT = 20`); the 007 runner (`provider-ai-sdk/src/tool-loop.ts`) adds a tighter
  render-tier fallback `DEFAULT_MAX_STEPS = 8` (an additive, configurable default for an un-budgeted
  render) and clamps non-finite/negative hand-built `stepCount.n` to it. The render layer MUST still
  set `stopWhen` explicitly (FR-013). (D4, D5, FR-013, FR-025, NFR-005.)

- **R-E (consolidated core tests).** The granular per-concern core test files the task list projects
  (e.g. `genopts.test.ts`, `skills-disclosure.test.ts`, `memory-interface.test.ts`, …) ship
  consolidated as `packages/core/test/agentic.test.ts` (plus `contracts.test.ts`, `primitives.test.ts`,
  `edge-and-boundary.test.ts`, `swappability.test.ts`), which cover the same FR/acceptance matrix
  (manifest validation + boundaries, three-level disclosure, memory CRUD + role, tool sources + stop
  signal, budget + stop conditions, prepareStep, the gate hook + degrade-on-deny, optional/additive
  GenOpts). Plugin tests: `agentic-points.test.ts` (+ `.test-d.ts`) and `agentic-primitives.test.ts`.
  Catalog tests: `skills-catalog.test.ts`, `extension-catalog.test.ts`, `install.test.ts`,
  `resolve.test.ts`. Runner agentic tests: `agentic-loop.test.ts`, `agentic-prepare-step.test.ts`.

- **R-F (catalog package-name resolver).** `@ever-zero/catalog` also ships `resolve.ts` — the curated
  short-name → REAL published `@ever-zero/*` package map (`resolveCatalogPackage` /
  `resolveCatalogPackageOrThrow` / `isCatalogPackageAlias` / `catalogPackageAliases` /
  `catalogPackageMap` / `catalogPackages`), re-exported from the package barrel and covered by
  `test/resolve.test.ts`. It is the single source of truth the CLI's `0 add` / `0 remove` consult to
  install the package that actually exists on the registry: the friendly verb name and the published
  package name do NOT line up by a single `ever-plugin-<name>` prefix rule (`ui` → `@ever-zero/plugin-ui`,
  `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`,
  `github` → `@ever-zero/git-github`, `self-building` → `@ever-zero/plugin-self-building`, …). Creds-free DATA
  only (pure strings, no IO, no network — installing is the package manager's job at runtime,
  Principle 9); a qualified reference passes through unchanged, an unknown name returns `undefined`
  (additive — the caller keeps its existing fallback), and a catalogued *skill* name is deliberately
  NOT a package alias (skills route to `.ever/skills/`, packages to the registry). Documented as
  FR-029 + task T054; no decision (D1–D8) changes. The `0 add`/`0 remove` verb UX stays
  005-cli-verbs.

## Known gaps / follow-ups (recorded, NOT acted on — docs-only pass)

No code defects were found in the agentic surface during this review. The following are
documentation/consistency follow-ups (no code change made here):

- The plan/tasks projected `packages/catalog` and YAML index files; the as-built package is
  `packages/plugins/catalog` with TS data (reconciled above as R-A). If a future pass wants the
  on-disk layout to match the original projection, that is a code task, deferred.
- The `@ever-zero/plugin` agentic mirror (`src/agentic.ts`) duplicates the `@ever-zero/core` agentic shapes by
  design (vendor-free, `TODO(M0)`). Consolidating to `import type … from '@ever-zero/core'` is a tracked,
  non-breaking follow-up owned by the plugin package, not a defect.
- Core documents the default budget as `20`; the runner's render-tier fallback is `8`. Both are
  intentional (reconciled as R-D). No change needed.
- `@ever-zero/catalog` ships a package-name resolver (`resolve.ts`) that the original plan/tasks did not
  project; it is documented additively as FR-029 + T054 (reconciled as R-F). It is a shipped,
  creds-free seam, not a defect — no code or test change made in this docs-only pass.
```
