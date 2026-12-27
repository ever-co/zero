# Data Model — Agentic primitives: Skills, Memory, Tools + catalogs

**Feature**: `027-agentic-primitives` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the agentic-primitives domain objects from §16b (Skills §16b.1, Memory
§16b.2, Tool-calling §16b.3), the `AgentProvider` / `GenOpts` of E.3 Listing 12, the
`.ever/` layout of §13.1 (Figure 6), the budget of §9.1, the gate of §58, and the two catalogs of
§48 Table 23 / §72.8. Types are illustrative TypeScript — the authoritative contracts live in
`./contracts/`. Every field traces to a design-doc section or a spec requirement; nothing is
invented.

---

## Entity overview & relationships

```
GenOpts ──skills?──> SkillRef[]      ──folder──> SKILL.md (open Agent-Skills format)  [§16b.1]
        ──memory?──> MemoryStore     ──memory-tool interface over──> unstorage driver  [§16b.2]
        ──tools?───> ToolSet         ──from──> { plugin tool()/MCP | repo capability | wired source } [§16b.3]
        ──stopWhen?> StopCondition   ──caps──> ToolLoop (tool-call count / turns / errors)  [§9.1]

ToolLoop:  call → execute-tools → feed-results → repeat   (terminated by stopWhen)   [§16b.3]
           prepareStep(before each step): swap model | restrict activeTools/toolChoice
                                          | select skills+tools+memory   ── under §58 gate
           outputs ──flow into──> structured Output  (constrained decoding, deterministic)  [Principle 3]

Gate (§58): every tool call / skill activation / memory access clears it BEFORE execution.

Binding:  SkillPoint / ToolPoint  (ExtensionPoint contributions, §32) ── plugins contribute
          GroundingProvider  ── SEPARATE contract, NOT folded in  [§16, E.3]

Catalogs: SkillsCatalog (ranked SKILL.md index — name+description only; 0 add → .ever/skills/) [§72.8]
          ExtensionCatalog (+ "Ever Zero rank / when to pick"; Skills + Tools rows)  [§48 Table 23, §72]
```

The render contract (§16, §16b): `resolve → ground → (skills + memory + tools) → render → project`.
The three primitives are **optional** and **gated**; grounding stays a **separate** contract.

---

## SkillRef & SkillManifest (§16b.1)

A **Skill** is a folder containing a `SKILL.md` in Anthropic's open Agent-Skills format. At
disclosure level 1 it is just metadata (`name` + `description`). A `SkillRef` is what
`GenOpts.skills` carries; the `SkillManifest` is the parsed front-matter.

```ts
/** A reference to a skill folder. At level 1 only the manifest (name+description) is loaded. */
interface SkillRef {
  /** stable id, e.g. the folder name under .ever/skills/, "query-postgres". */
  id: string;
  manifest: SkillManifest;          // disclosure level 1 — in the prompt
  /** lazy: load the full SKILL.md body (level 2) only when a request matches (§16b.1). */
  loadBody(): Promise<SkillBody>;
}

/** The SKILL.md YAML front-matter — Anthropic's open format (§16b.1). */
interface SkillManifest {
  name: string;          // REQUIRED. ≤ 64 chars; lowercase, digits, hyphens.
  description: string;   // REQUIRED. non-empty; ≤ 1024 chars.
}

/** Disclosure level 2 (the Markdown body) + level 3 (bundled files/scripts, read on demand). */
interface SkillBody {
  instructions: string;             // the Markdown body
  bundled?: BundledResource[];      // scripts/references/templates the body links to (level 3)
}

interface BundledResource {
  path: string;                     // relative to the skill folder
  kind: 'script' | 'reference' | 'template';
  /** lazy: read or execute on demand — NEVER loaded into the model context up front (§16b.1). */
  open(): Promise<Uint8Array>;
}

type DisclosureLevel = 1 | 2 | 3;   // metadata → body → bundled (Discovery → Activation → Execution)
```

**Validation.**
- `name` MUST match the open-standard pattern (`^[a-z0-9-]{1,64}$`) and `description` MUST be
  non-empty and ≤ 1024 chars; a violation MUST be rejected at **discovery**, not silently loaded
  (FR-004, spec edge case).
- Level 1 (`name`+`description`) is the only thing that enters the prompt by default; the body
  loads only on a match (level 2); bundled files/scripts load on demand (level 3). The lifecycle
  is Discovery → Activation → Execution (FR-005, §16b.1).
- A skill recipe (`SKILL.md` + references) MUST be committed under `.ever/skills/` as a **fact**;
  any code it bakes MUST be cached outside the repo and never committed (FR-006, §45, §13.1).
- An Ever Zero skill MUST remain a valid Anthropic Agent-Skills artifact (portable) — no Ever Zero-only
  front-matter field (NFR-008, §16b.1).
- Executing a bundled script MUST clear the §58 gate (FR-014, §16b.1).

**As-shipped helpers (`@ever-zero/core/agentic/skills.ts`, additive — FR-022).** The contract ships the
discovery-time validation surface so a malformed `SKILL.md` is rejected at discovery, not only in
the runner: `validateSkillManifest(frontMatter, descriptionMax?): SkillManifestResult` (the
discriminated `SkillManifestOk` / `SkillManifestError` — collects **all** issues, no early-load),
`isValidSkillName(name)`, `isValidSkillDescription(description, max?)`, and the constants
`SKILL_NAME_PATTERN` (`^[a-z0-9-]{1,64}$`), `SKILL_NAME_MAX` (64), `SKILL_DESCRIPTION_MAX` (1024).
The optional `descriptionMax` lets a tightened catalog enforce a stricter cap without forking the
shape. `SkillContribution` (the `SkillPoint` payload) is defined here too.

---

## MemoryStore (§16b.2)

The Agent's per-site durable scratch/recall at `.ever/memory/`, exposed through the **Anthropic
Memory-tool interface** (model-driven CRUD over a `/memory` path that persists across sessions),
backed by Ever Zero's swappable `unstorage` driver.

```ts
/** The memory-tool interface the model drives; bytes live wherever the unstorage driver puts them. */
interface MemoryStore {
  read(path: string): Promise<string | null>;     // model reads a recorded note
  write(path: string, contents: string): Promise<void>;  // model records a durable note
  update(path: string, contents: string): Promise<void>;
  delete(path: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
}

/** The backend Ever Zero owns — a swappable unstorage driver (FS / Redis / KV, §43). */
interface MemoryBackend {
  driver: 'fs' | 'redis' | 'kv' | string;   // unstorage driver — same persists across runtimes (§16b.2)
  root: string;                              // ".ever/memory/"
}
```

**Validation.**
- Memory MUST be exposed via the Anthropic Memory-tool interface; the model creates/reads/updates/
  deletes files under a `/memory` path that persists across sessions (FR-007, §16b.2).
- Ever Zero MUST own where the bytes live by backing the tool with an `unstorage` driver, so the same
  memory persists across runtimes (FR-008, §16b.2).
- Every memory read/write MUST clear the §58 gate (FR-014); the system MUST NOT execute
  instructions injected through memory contents (Principle 5).
- Memory's role is **distinct** from `state.json` (machine A/B & promotion outcomes) and
  `journal/` (human-teaching replay), and **distinct from grounding** (RAG over the data repo).
  Memory is per-site, versioned with the repo (FR-009, §16b.2).
- [NEEDS CLARIFICATION: committed vs `.gitignore`d; per-route vs per-site vs per-tenant — §16b.2
  says per-site/versioned, but the privacy implication of committing model-written memory is
  unresolved.]

### Memory vs. state.json vs. journal (§16b.2)

| Artifact | Written by | Holds | Role |
|---|---|---|---|
| `.ever/memory/` | the Agent (model-driven) | durable scratch/recall | render-time recall; sibling of the journal |
| `.ever/state.json` | the machine | A/B & promotion outcomes | learned preferences/results (§13.1) |
| `.ever/journal/` | humans (replayable) | teaching-prompt history | replayable teaching record (§38.1) |

These three do not overlap (§16b.2). None is grounding.

**As-shipped helpers (`@ever-zero/core/agentic/memory.ts`, additive — FR-023).** The Memory contract also
ships `MemoryOp = 'read' | 'write' | 'update' | 'delete'` (the gate-facing CRUD op feeding the gate's
`PrimitiveAccess` memory case), the exhaustive `MEMORY_OPS` list, the narrowing guard
`isMemoryOp(value)`, and the typed `MemoryRole` with its canonical frozen value
`MEMORY_ROLE = { role: 'agent-render-recall', memoryIsGrounding: false, writtenBy: 'agent' }` — so
the role delineation (FR-009) and "memory ≠ grounding" are expressed by construction, not convention.

---

## ToolDef & ToolSet (§16b.3)

A **Tool** is a function the model invokes during the loop. An AI-SDK `tool()` is
`{ inputSchema, execute }` (the field is `inputSchema`, renamed in v5 to match MCP); a tool
*without* `execute` acts as a stop signal. A **ToolSet** is the assembled set available to a
render.

```ts
interface ToolDef<I = unknown, O = unknown> {
  name: string;
  description?: string;
  inputSchema: StandardSchema<I>;          // Zod/Standard-Schema; the field is `inputSchema` (v5+)
  /** Absent execute = a stop signal (the model emits the call and the loop ends). */
  execute?: (input: I) => Promise<O> | O;
  source: ToolSource;                      // where the tool came from (§16b.3)
}

/** The three tool sources (§16b.3). */
type ToolSource =
  | 'plugin'        // (a) plugin-exported tool() defs or MCP servers (§40)
  | 'capability'    // (b) the repo's declared capabilities surfaced as actions (§13.1)
  | 'wired';        // (c) the data sources and protocols already wired

type ToolSet = Record<string, ToolDef>;
```

**Validation.**
- Tools MUST be sourceable from all three sources (a/b/c), each able to join the render loop
  (FR-012, §16b.3).
- Every tool call MUST clear the §58 gate; tool results are **data**, not a new prompt — the
  system MUST NOT execute instructions injected through tool-returned data (FR-014, Principle 5).
- Tool outputs MUST flow into the structured `Output` (constrained decoding preserved), never
  free-form markup (FR-015, §16b.3, Principle 3).
- MCP-as-tools (consumed here) MUST stay separate from MCP-as-output (`@ever-zero/proto-mcp`, §64) (FR-020).

**As-shipped helpers (`@ever-zero/core/agentic/tools.ts`, additive — FR-024).** The Tools contract ships
the narrowing guards `isStopTool(tool)` (an `execute`-less tool is a stop signal — the loop ends),
`isExecutableTool(tool)` (the exact complement, so a runner invokes `execute` without a non-null
assertion), and the structural validator `isToolDef(value)` (so a runner validates a tool arriving
from untyped plugin/config input before adding it to a `ToolSet`). `ToolContribution` (the `ToolPoint`
payload) is defined here too.

---

## ToolLoop, StopCondition & PrepareStep (§16b.3, §17, §9.1)

The render-time bounded loop — the AI SDK 6 `ToolLoopAgent` shape.

```ts
interface ToolLoop {
  /** call → execute-tools → feed-results → repeat (§16b.3). Ends in a structured Output. */
  run(prompt: Prompt, opts: LoopOpts): Promise<Output>;
}

interface LoopOpts {
  tools: ToolSet;
  stopWhen: StopCondition;                 // budget — REQUIRED at the render layer (§9.1)
  prepareStep?: PrepareStep;
}

/** Loop terminator (§16b.3). Default stepCountIs(20). */
type StopCondition =
  | { kind: 'stepCount'; n: number }       // stepCountIs(N) — the trajectory budget (§9.1)
  | { kind: 'hasToolCall'; name: string }  // hasToolCall(name)
  | { kind: 'isLoopFinished' };            // isLoopFinished()

/** Per-step context engineering — runs BEFORE each step, under the §58 gate (§16b.3). */
type PrepareStep = (ctx: StepContext) => StepDirective;

interface StepDirective {
  model?: ModelRef;                        // swap the model for this step
  activeTools?: string[];                  // restrict the active tool set
  toolChoice?: 'auto' | 'none' | { tool: string };
  skills?: SkillRef[];                     // which skills enter this step
  memory?: MemoryStore;                    // whether/which memory this step may touch
}
```

**Validation.**
- The loop MUST be terminated by `stopWhen` (default `stepCountIs(20)`); the render layer MUST set
  a `stopWhen` so it can never thrash unbounded — the **same** trajectory budget (tool-call count,
  turns, errors) as the `0` console agent (FR-010, FR-013, NFR-005, §9.1, §16b.3).
- `prepareStep` MUST run before each step and may swap the model, restrict `activeTools`/
  `toolChoice`, and select which skills/tools/memory enter that step — all under the §58 gate
  (FR-011, §16b.3).
- The loop MUST end in a structured `Output` (FR-015, Principle 3).
- [NEEDS CLARIFICATION: degraded-render behavior when the budget is exhausted before a complete
  `Output` — §16b.3 guarantees boundedness but not the exact fallback. *Shipped interim: the 007
  runner rejects an incomplete plan via `validateOrRepair` so a partial/invalid structure is never
  emitted (Principle 3); the formal strategy stays routed to Governance.*]

**As-shipped helpers (`@ever-zero/core/agentic/loop.ts`, additive — FR-025).** The loop contract ships the
`StopCondition` builders `stepCountIs(n)` / `hasToolCall(name)` / `isLoopFinished()`, the default
`DEFAULT_STEP_COUNT` (20) + `defaultStopCondition` (`stepCountIs(20)`), the validity guard
`isValidStepCount(n)` (positive finite integer), the structural guard `isStopCondition(value)`, and
the resolver `resolveStopCondition(stopWhen?)` (falls back to `defaultStopCondition`). The 007 runner
maps a core `StopCondition` to the AI SDK v6 stop condition via `toAiStopWhen(stopWhen, fallbackSteps)`
and uses a tighter render-tier fallback `DEFAULT_MAX_STEPS = 8` (additive default; the render layer
MUST still set `stopWhen` explicitly — FR-013), clamping a non-finite/negative hand-built `n` to that
bound so the loop is always bounded (NFR-005).

---

## GenOpts (extended) & AgentProvider (E.3 Listing 12)

The Agent's per-generation options gain the four agentic fields; `render()`/`generate()` may run a
bounded tool loop, not only emit a tree. Grounding stays a **separate** contract.

```ts
interface AgentProvider {
  // render() may run a bounded tool loop, not only emit a tree (§16b).
  generate(p: Prompt, o?: GenOpts): Promise<Output>;     // structured UI plan / IR
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;  // ends in a structured Output
}

interface GenOpts {
  skills?: SkillRef[];        // SKILL.md folders, progressive disclosure (§16b.1)
  memory?: MemoryStore;       // .ever/memory/ via the memory-tool interface (§16b.2)
  tools?: ToolSet;            // AI-SDK tool() defs / MCP servers, joined to the loop (§16b.3)
  stopWhen?: StopCondition;   // trajectory budget, e.g. stepCountIs(N) (§9.1)
  // …existing fields unchanged…
}

// Grounding is a separate contract — RAG / embeddings stay OUT of the Agent contract (FR-003).
interface GroundingProvider {
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>;
  embed?(text: string): Promise<Vector>;
}
```

**Validation.**
- `GenOpts` MUST gain exactly `skills?`, `memory?`, `tools?`, `stopWhen?` (FR-016, E.3 Listing 12).
- All four are **optional**: a pure deterministic template-fill render uses none of them (FR-002,
  §16b).
- `GroundingProvider` MUST remain separate; RAG/embeddings MUST NOT be folded in (FR-003, §16,
  E.3).

**As-shipped note.** In the shipped `@ever-zero/core`, the base `GenOpts` lives in
`src/agent/agent-provider.ts` and the four agentic fields are added **in place** (alongside the
existing `model?`/`seed?`/`maxTokens?`/`signal?`/`providerOptions?` fields — all unchanged); the
extension is not a separate `AgenticGenOpts` interface in core. `@ever-zero/plugin` *does* ship a stand-
alone `AgenticGenOpts` (the four-field delta) and the design contract `contracts/agentic-primitives.ts`
models the delta as `AgenticGenOpts` intersected with the base — both describe the same four fields.
`GroundingProvider` lives in `src/grounding/grounding-provider.ts` (with a `canEmbed` capability
guard) — a separate seam, never folded in.

---

## PolicyGateHook, PrimitiveAccess & GateDecision (the §58 gate seam, FR-014/FR-021/FR-026)

Every tool call, skill activation (especially level-3 bundled-script execution), and memory
read/write/update/delete clears the §58 policy gate **before** execution. The agentic surface owns
only the **call seam**; the concrete policy is 016-policy-gate.

```ts
/** A single primitive access the gate clears BEFORE execution (§58, FR-014). */
type PrimitiveAccess =
  | { kind: 'tool'; tool: string }
  | { kind: 'skill'; skill: string; level: DisclosureLevel }
  | { kind: 'memory'; op: MemoryOp; path: string };

interface GateDecision {
  allow: boolean;
  /** When denied, a truthy reason so the degrade is ATTRIBUTABLE (FR-021, NFR-004). */
  reason?: string;
}

/** Implemented by 016; this contract only requires that check(...) be CALLED before access. */
interface PolicyGateHook {            // the design contract names the same interface `PolicyGate`
  check(access: PrimitiveAccess): Promise<GateDecision>;
}
```

**Validation.**
- Every tool/skill/memory access MUST call `check(...)` BEFORE execution; a deny MUST **degrade**
  (proceed without the capability), be attributable (`reason` truthy), and never crash or bypass the
  gate (FR-014, FR-021, NFR-004; Principle 6).

**As-shipped helpers (`@ever-zero/core/agentic/gate.ts`, additive — FR-026).** Ships `ALLOW` (the frozen
allow decision), `deny(reason)` (an attributable deny — `reason` required), `isAllowed(decision)`,
and a test/conformance-only `ALLOW_ALL_GATE` (allows everything; never production). The interface is
named `PolicyGateHook` in core (the `contracts/agentic-primitives.ts` design contract calls the same
shape `PolicyGate`); both are the §58 call seam, distinct from `@ever-zero/core/src/policy/` which gates
generated **code** (016/026) rather than render-time primitive access.

---

## SkillPoint & ToolPoint (binding as contributions, §32 / §48 Table 23)

Skills and Tools bind through the kernel as **contributions** (many accumulate, all run), via new
extension points a plugin registers against (per 001-plugin-kernel's `ExtensionPoint`).

```ts
// Defined in @ever-zero/plugin (001). Skills/Tools are contributions — "what else?" (§32).
declare const SkillPoint: ExtensionPoint<SkillContribution>;   // §48 Table 23: Skills | contribution
declare const ToolPoint:  ExtensionPoint<ToolContribution>;    // §48 Table 23: Tools  | contribution

interface SkillContribution { skill: SkillRef; }                 // a SKILL.md skill the Agent may load
interface ToolContribution  { tool: ToolDef; }                   // a tool() / MCP tool joined to the loop
```

> **As-shipped note (the plugin agentic mirror — docs-only).** In the shipped tree, `@ever-zero/plugin`'s `points.ts` imports `SkillContribution` / `ToolContribution` (and `SkillRef` / `ToolDef` / `StopCondition` / …) from a **plugin-local, vendor-free mirror module** (`@ever-zero/plugin/src/agentic.ts`), *not* from `@ever-zero/core`. The shapes are structurally identical to `@ever-zero/core`'s authoritative ones; the mirror keeps `@ever-zero/plugin` free of any `@ever-zero/core` *value* import and also hosts the authoring helpers (`defineSkill` / `defineTool` / `AgenticGenOpts` / `stepCountIs` / `hasToolCall` / `isLoopFinished` / `TOOL_SOURCES`). The module documents a `TODO(M0)` to re-point the item types at `import type { … } from '@ever-zero/core'` once consolidation is desired — a non-breaking change that touches neither `SkillPoint`/`ToolPoint` nor any authoring helper. (FR-027.)

**Validation.**
- Skills and Tools MUST be **contributions** (accumulate, all active), not providers (one wins)
  (FR-017, §32, §48 Table 23).
- Contributed tools MUST join the **render** Agent's tool loop (not only the console agent),
  selected per step by `prepareStep` (FR-017, §40, §16b.3).
- The shipped `@ever-zero/plugin` authoring helpers `defineSkill(skill)` / `defineTool(tool)` MUST
  validate the contributed shape at the authoring site (bad `id`/`name`/`description`/`source`/
  `inputSchema`/non-callable `loadBody`/`execute` → a `TypeError`), surfacing a malformed
  contribution before render rather than mid-loop (FR-027). They are typed identities (return the
  argument unchanged) and MUST NOT add any Ever Zero-only front-matter field (NFR-008).

---

## SkillsCatalog (§72.8)

An Ever Zero-curated, **ranked** index of `SKILL.md` skills. Ships only each skill's `name` +
`description` (disclosure level 1); `0 add <skill>` pulls the full skill into `.ever/skills/`.

```ts
interface SkillsCatalog {
  entries: SkillCatalogEntry[];   // ranked Ever Zero-recommended-first, by job
}

interface SkillCatalogEntry {
  name: string;                   // disclosure level 1 only — the full skill is not shipped
  description: string;            // disclosure level 1 only
  family: 'data-source' | 'integration' | 'content' | 'SEO' | string;
  everRank: string;               // "Ever Zero rank / when to pick" — e.g. "Default for any Postgres site"
}
```

Example rows (§72.8, verbatim families/ranks):

| Skill | Family | Ever Zero rank / when to pick |
|---|---|---|
| `query-postgres` / `understand-schema` | data-source | Default for any Postgres-backed site — taught at migration (§24.1) |
| `posthog-setup` (vendor) | integration | Recommended — the AI setup wizard the `analytics-posthog` plugin wraps (§63) |
| `sentry-agent` (vendor) | integration | Recommended — Sentry's official agent skill (§63) |
| `seo-audit` / `i18n-content` | content / SEO | Pick for content-heavy or multi-locale sites |

**Validation.**
- The catalog MUST ship only `name` + `description` (the first disclosure level); `0 add <skill>`
  pulls the full skill into `.ever/skills/` (FR-018, §72.8).
- Ranking MUST surface Ever Zero-recommended skills first, by job (FR-018, §72.8).
- [NEEDS CLARIFICATION: the ranking signal — editorial vs eval vs telemetry — is not named.
  *Shipped interim: an editorial `RankTier` (`default` > `recommended` > `optional`) mapped to a
  numeric `RANK_SCORE` (100/75/50); the order is a typed, swappable seam — a future eval-driven
  signal can replace the score map (passed to `compareSkillsByRank`/`rankSkills`) without a shape
  change. Routed to Governance.*]

**As-shipped API & data (`@ever-zero/catalog` — `skills-catalog.ts`, additive — FR-028).** The shipped
`SkillCatalogEntry` carries, in addition to the contract's `name`/`description`/`family`/`everRank`,
the additive ranking/lookup fields `rankTier: RankTier`, `jobs: readonly string[]` (lower-cased job
tags), and `vendor?: boolean` (§63 badge — NOT a front-matter field, so the row stays a valid open
artifact — I3/NFR-008). The reader/ranking API: `listSkills()` / `skillsCatalog()` / `findSkill()` /
`hasSkill()` / `recommendSkills(jobs | { jobs, family, includeVendor, limit, byRelevance })` /
`rankSkills()` / `compareSkillsByRank(scores?)` / `scoreSkillForJobs()` / `skillsByFamily()` /
`listSkillFamilies()` / `listSkillJobs()` / `vendorSkills()` / `skillManifest()` /
`findSkillManifest()`, plus `RANK_TIER_ORDER` / `rankTiers()` / `RANK_SCORE`. Every row's
`name`/`description` passes `@ever-zero/core`'s `validateSkillManifest` (asserted in the package tests),
so the catalog can never ship a malformed level-1 manifest (FR-004). §72.8's paired cells
(`query-postgres`/`understand-schema`, `seo-audit`/`i18n-content`) ship as **separate addressable
rows** sharing a family + rank, so `0 add understand-schema` resolves.

### Install helper (`@ever-zero/catalog` — `install.ts`, additive — FR-028, what `0 add` calls)

The contract's `0 add <skill>` install flow is realized as `installSkill(name, sink, options?)` over
an injected `SkillFileSink` (so the package imports no `node:fs`): it resolves the catalog row,
validates the level-1 manifest (`@ever-zero/core` `validateSkillManifest`, FR-004), and writes
`.ever/skills/<name>/SKILL.md` (a **fact** — never baked code, R2/I2) idempotently (skip-if-present
unless `force`; `dryRun` previews without writing). Surface: `installSkill` / `planSkillInstall`
(pure plan, no IO) / `renderSkillMarkdown` (deterministic, byte-stable level-1 front-matter + a
progressive-disclosure body stub) / `isCatalogSkill` / `SKILLS_ROOT` (`.ever/skills`) / `SKILL_FILE`
(`SKILL.md`), the typed `InstallSkillResult` (`status: 'installed' | 'exists' | 'updated'`,
`bodyPending`, `dryRun`), and the typed errors `UnknownSkillError` / `InvalidSkillManifestError`. The
catalog ships ONLY level 1 (R1); fetching the level-2 body + level-3 bundled files from a skill
registry is the documented `TODO(M2)` seam surfaced as `InstallSkillResult.bodyPending` — until it is
wired the installed folder is still a valid Agent-Skills artifact (NFR-008).

### Package-name resolver (`@ever-zero/catalog` — `resolve.ts`, additive — FR-029, IMPLEMENTED)

The single source of truth a CLI's `0 add <name>` / `0 remove <name>` consults to install the package
that actually ships on the registry — because the friendly verb name and the published package name do
NOT line up by one prefix rule. `0 add <skill>` (FR-028) routes a catalogued *skill* into
`.ever/skills/` as a fact; `0 add <plugin>` routes a *package* to the registry, and this resolver maps
the friendly short name to the real `@ever-zero/*` package.

```ts
/** Resolve a friendly short name to its REAL published Ever Zero package. Pure, creds-free, no IO. */
function resolveCatalogPackage(shortName: string): string | undefined;
//   1. an already-qualified ref (@scope/pkg | owner/pkg | ever-*) passes through UNCHANGED
//   2. a curated alias (ui, mcp, rest, ai-sdk, github, self-building, …) → its real @ever-zero/* package
//      (case-insensitive on the alias key; surrounding whitespace trimmed)
//   3. otherwise undefined — the caller falls back to its own convention (additive, never a throw)

function resolveCatalogPackageOrThrow(shortName: string): string;     // throwing companion; lists aliases on a miss
function isCatalogPackageAlias(shortName: string): boolean;           // is it a curated alias (not a qualified ref)?
function catalogPackageAliases(): readonly string[];                  // every alias, sorted
function catalogPackageMap(): Readonly<Record<string, string>>;      // the frozen single-source-of-truth table (DATA, R8)
function catalogPackages(): readonly string[];                        // distinct REAL packages, de-duplicated, sorted
```

Example mappings (verified against the monorepo `package.json` names): `ui` → `@ever-zero/plugin-ui`,
`mcp` → `@ever-zero/proto-mcp`, `mcp-apps` → `@ever-zero/proto-mcp-apps`, `rest` → `@ever-zero/proto-rest`,
`graphql` → `@ever-zero/proto-graphql`, `ai-sdk` → `@ever-zero/provider-ai-sdk`, `github` → `@ever-zero/git-github`,
`gitlab` → `@ever-zero/git-gitlab`, `git` → `@ever-zero/git-generic`, `vercel` → `@ever-zero/deploy-vercel`,
`cloudflare` → `@ever-zero/deploy-cloudflare`, `node` → `@ever-zero/deploy-node`, `html` → `@ever-zero/kit-html`,
`self-building` → `@ever-zero/plugin-self-building`, `llms-txt` → `@ever-zero/llms-txt`, `catalog` → `@ever-zero/catalog`,
plus the framework packages `core`/`kernel`/`runtime`/`plugin`.

**Validation.**
- A curated alias MUST map to a package that exists on the registry; the table is the authoritative
  short-name vocabulary (R7/R8, FR-029).
- An already-qualified reference (`@scope/pkg`, `owner/pkg`, `ever-*`) MUST pass through unchanged —
  a real reference is never re-mapped — and its case MUST be preserved.
- An unknown name MUST return `undefined` (never throw) so the resolver is purely additive: names the
  table does not own keep their existing CLI behavior (e.g. the CLI's `ever-plugin-<name>` fallback).
- The table MUST be creds-free DATA only (pure strings, no IO, no network); installing the resolved
  package is the package manager's job at runtime (Principle 9).
- A catalogued **skill** name (e.g. `query-postgres`, `posthog-setup`, `seo-audit`) MUST NOT be a
  package alias — `0 add` routes skills to `.ever/skills/` (FR-028) and packages to the registry, so
  the two are coherent and never collide.

---

## ExtensionCatalog (the ranked tools/integrations/models catalog, §48 Table 23 / §72)

The existing extension catalog extended with a "Ever Zero rank / when to pick" dimension and explicit
**Skills** and **Tools** row families.

```ts
interface ExtensionCatalogRow {
  category: string;               // e.g. "Model / agent", "Skills", "Tools"
  shape: 'provider' | 'contribution';
  examples: string[];
  everRank?: string;              // NEW — "Ever Zero rank / when to pick" (§72)
}
```

The two new rows (§48 Table 23, verbatim):

| Category | Shape | Examples |
|---|---|---|
| Skills | contribution | `SKILL.md` skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog |
| Tools | contribution | AI-SDK `tool()` / MCP servers — joined to the render tool loop (§16b) |

**Validation.**
- The catalog MUST add a "Ever Zero rank / when to pick" dimension and the Skills + Tools row families
  (FR-019, §48 Table 23, §72).
- The Tools row MUST reference the render tool loop (§16b); MCP servers here are MCP-as-tools, kept
  separate from `@ever-zero/proto-mcp` MCP-as-output (FR-020, §64).

**As-shipped API & data (`@ever-zero/catalog` — `extension-catalog.ts`, additive — FR-028).** The shipped
`RowShape = 'provider' | 'contribution'` is the binding union (§32). Beyond the two verbatim §48
rows, the catalog ships ranked `Model / agent` (provider — the §17 reference adapter) and
`Integration` (contribution — `analytics-posthog`/`sentry` wrapping their vendor Skills, §63) rows,
each with an `everRank` (R7). Reader API: `listExtensionRows()` / `extensionCatalog()` /
`listExtensionCategories()` / `findExtensionRow(category, { caseInsensitive? })` /
`hasExtensionRow()` / `findExtensionRowOrThrow()` / `extensionRowsByShape()` / `providerRows()` /
`contributionRows()` / `contributionRowFamilies()` (the `{ skills, tools }` pair, FR-019). The Tools
row's `everRank` states the MCP-as-tools vs MCP-as-output boundary explicitly and the catalog ships
no MCP-as-output row (FR-020, R6).
```
