# Quickstart — Agentic primitives: Skills, Memory, Tools + catalogs

**Feature**: `027-agentic-primitives` · **Plan**: ./plan.md

How a developer exercises and verifies the render-time agentic primitives once the contract is
built (the `GenOpts` extension in `@ever-zero/core`, the runner in `provider-ai-sdk`, the gate in
016-policy-gate, the catalogs in `@ever-zero/catalog`). Everything here maps to an acceptance scenario
in `./spec.md` and a design-doc section (§16b and its subsections, §16, E.3 Listing 12, §13.1,
§17, §9.1, §40, §58, §72.8). The goal is to prove the three primitives are **optional, gated, and
bounded**, that grounding stays separate, and that output stays the structured `Output`.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.
- An Ever Zero site (a data repo with `ever.yml` + `.ever/`).
- `@ever-zero/core` (the extended `AgentProvider`/`GenOpts`), `provider-ai-sdk` (the `ToolLoopAgent`
  runner, 007), and the policy gate (016) resolvable.

> **As-shipped package map (docs-only).** The illustrative snippets below are exercised against these
> shipped packages/exports. The pseudo-helpers (`loadSkills`, `runUnderGate`, `promptIncludes`,
> `isStructuredOutput`) stand in for the runner internals; the real public surface is:
> - **`@ever-zero/core`** — the contract: the extended `GenOpts`/`AgentProvider` (`src/agent/agent-provider.ts`),
>   the agentic shapes + helpers (`src/agentic/*`): `validateSkillManifest` / `SKILL_NAME_PATTERN`,
>   `MEMORY_ROLE` / `MemoryOp`, `isStopTool` / `isExecutableTool`, `stepCountIs` / `hasToolCall` /
>   `isLoopFinished` / `defaultStopCondition` / `resolveStopCondition`, `PolicyGateHook` / `ALLOW` /
>   `deny` / `ALLOW_ALL_GATE`. Grounding stays in `src/grounding/grounding-provider.ts`.
> - **`@ever-zero/plugin`** — the binding: `SkillPoint` / `ToolPoint` (`src/points.ts`) and the authoring
>   helpers `defineSkill` / `defineTool` / `AgenticGenOpts` (`src/agentic.ts`).
> - **`@ever-zero/provider-ai-sdk` (007)** — the runner: `tool-loop.ts` (`buildAgenticToolSet` /
>   `toAiStopWhen` / `toAiPrepareStep`; render-tier `DEFAULT_MAX_STEPS = 8`), `memory-tool.ts`
>   (`unstorageMemoryStore` / `buildMemoryTools` / `MEMORY_ROOT`), `skills-loader.ts`
>   (`skillMetadata` / `frameSkillsForPrompt` / `activateSkill` / `openBundled`).
> - **`@ever-zero/catalog`** (`packages/plugins/catalog`) — the catalogs + install + the package resolver:
>   `listSkills` / `recommendSkills` / `findSkill`, `listExtensionRows` / `findExtensionRow`,
>   `installSkill` / `planSkillInstall` (what `0 add <skill>` calls), and `resolveCatalogPackage`
>   (the short-name → real `@ever-zero/*` package map `0 add <plugin>` / `0 remove` consult — FR-029).

---

## 1. The baseline: a render that uses NONE of the primitives (FR-002, acceptance #1)

A site that wants pure deterministic template-fill enables nothing. The primitives add no prompt
and no cost.

```ts
// GenOpts.skills / .memory / .tools / .stopWhen all unset.
const out = await agent.generate(prompt, {});   // no skill loaded, no memory, no tool call
// → pure template-fill; output is the structured Output (deterministic).
```

---

## 2. Author a Skill (`SKILL.md`) and drop it under `.ever/skills/` (FR-004, FR-006, acceptance #2)

A skill is a **folder** with a `SKILL.md` in Anthropic's open format. The recipe is a **fact**
committed under `.ever/skills/`; any code it bakes is cached outside the repo.

```
<site>/.ever/skills/query-postgres/
  SKILL.md
  references/schema-notes.md      # disclosure level 3 — loaded on demand
  scripts/introspect.ts           # disclosure level 3 — executed without loading into context
```

```md
<!-- .ever/skills/query-postgres/SKILL.md -->
---
name: query-postgres
description: Query a Postgres-backed data source and understand its schema before rendering a data view.
---

# Query Postgres

When the request needs live rows from the site's Postgres source:
1. Read `references/schema-notes.md` for the table shapes.
2. Run `scripts/introspect.ts` to confirm columns (the model runs it without loading its source).
3. Issue the read-only query and feed the rows back into the render.
```

**Verify front-matter (FR-004, `contracts/skill.schema.json`).** `name` matches
`^[a-z0-9-]{1,64}$`; `description` is non-empty and ≤ 1024 chars. A malformed front-matter (e.g.
`name: "Query Postgres"`, with a space and capitals) MUST be **rejected at discovery**.

---

## 3. Watch progressive disclosure — only metadata in the prompt (FR-005, acceptance #2, #3)

```ts
const skills = await loadSkills('.ever/skills');   // discovery
// Level 1: ONLY name + description entered the prompt.
expect(promptIncludes('query-postgres')).toBe(true);
expect(promptIncludes('# Query Postgres')).toBe(false);   // the BODY is NOT in the prompt yet

// A matching request triggers activation → level 2 (body), then level 3 (bundled) on demand.
const body = await skills[0].loadBody();            // activation
expect(body.instructions).toContain('# Query Postgres');
const script = body.bundled!.find((b) => b.kind === 'script')!;
await runUnderGate(script);                          // execution — script runs WITHOUT loading its source
```

The lifecycle is **Discovery → Activation → Execution** (§16b.1).

---

## 4. Run a bounded tool loop with `stopWhen` + `prepareStep` (FR-010, FR-011, FR-013, acceptance #7, #8)

The render Agent runs the AI SDK 6 `ToolLoopAgent`: `call → execute-tools → feed-results →
repeat`, terminated by `stopWhen`, with a `prepareStep` per-step selector.

```ts
const out = await agent.generate(prompt, {
  skills,
  tools,                                   // from plugin tool()/MCP, repo capabilities, wired sources
  stopWhen: { kind: 'stepCount', n: 8 },   // stepCountIs(8) — the trajectory budget (§9.1)
  // prepareStep: per-step context engineering (model swap, activeTools/toolChoice, skill/memory pick)
});
```

**Verify the budget (FR-013, NFR-005, §9.1, acceptance #8).** A render that would call tools
without end is capped at `n` steps — the **same** trajectory budget (tool-call count, turns,
errors) that bounds the `0` console agent. The loop can never thrash unbounded.

```ts
expect(loop.stepsTaken).toBeLessThanOrEqual(8);
```

**Verify `prepareStep` (FR-011, acceptance #7).** Before each step it may swap the model, restrict
`activeTools` / `toolChoice`, and select which skills/tools/memory enter that step — under the
gate.

---

## 5. The three tool sources all join the loop (FR-012, acceptance #9)

```ts
const tools: ToolSet = {
  // (a) plugin tool() def or MCP server (§40)
  'pg.query':       { name: 'pg.query', inputSchema: PgQuery, execute: runPgQuery, source: 'plugin' },
  // (b) a repo capability surfaced as an action (§13.1)
  'booking.create': { name: 'booking.create', inputSchema: Booking, execute: book, source: 'capability' },
  // (c) a wired data source / protocol
  'cms.fetch':      { name: 'cms.fetch', inputSchema: CmsFetch, execute: fetchCms, source: 'wired' },
};
```

All three can join the render loop, each governed by the permission gate and selected per step.

---

## 6. Write and recall Memory across sessions (FR-007, FR-008, acceptance #5, #6)

Memory is `.ever/memory/` via the Anthropic memory-tool interface, backed by an `unstorage` driver.

```ts
// During render A: the Agent records a durable note.
await memory.write('decisions/ab-hero.md', 'Variant B won the hero A/B.');

// Render B, a NEW session (possibly a different runtime): the note persists and is recallable.
const note = await memory.read('decisions/ab-hero.md');
expect(note).toContain('Variant B won');
```

**Verify role delineation (FR-009, acceptance #6).** `.ever/memory/` is the Agent's render-time
recall; it does NOT overlap `.ever/state.json` (machine A/B & promotion outcomes) or
`.ever/journal/` (human-teaching replay), and it is NOT grounding (RAG over the data repo).

```ts
expect(memoryRole).toBe('agent-render-recall');
expect(memoryIsGrounding).toBe(false);    // grounding stays a separate GroundingProvider contract
```

---

## 7. The gate clears every access; a denial degrades, never bypasses (FR-014, FR-021, acceptance #4)

```ts
const decision = await gate.check({ kind: 'tool', tool: 'pg.query' });
expect(decision.allow).toBe(true);

// A denied access degrades the render (proceeds without it) and is attributable — never a crash,
// never a bypass.
const denied = await gate.check({ kind: 'skill', skill: 'untrusted-skill', level: 3 });
expect(denied.allow).toBe(false);
expect(denied.reason).toBeTruthy();
// the render still produces a valid Output, just without that capability.
```

Bundled-script execution is held to the **same** banned-pattern/allowlist/budget gate as generated
code (§58, §16b.1).

---

## 8. Output stays the structured `Output`; grounding stays separate (FR-003, FR-015, acceptance #10, #11)

```ts
// Tool/skill outputs flow INTO the structured Output (constrained decoding) — never free-form markup.
const out = await agent.generate(prompt, { skills, tools, memory, stopWhen: { kind: 'stepCount', n: 8 } });
expect(isStructuredOutput(out)).toBe(true);          // schema-valid by construction (Principle 3)

// Grounding is STILL served by the separate GroundingProvider — not folded into the Agent.
const sources = await grounding.retrieve('hero copy facts');
expect(sources).toBeDefined();
```

The render contract is `resolve → ground → (skills + memory + tools) → render → project` (§16,
§16b).

---

## 9. Browse and install from the two catalogs (FR-018, FR-019, FR-020, acceptance #13, #14, #15)

**Skills catalog (§72.8).** It ships only `name` + `description` (level 1), ranked
Ever Zero-recommended-first; `0 add` pulls the full skill into `.ever/skills/`.

```bash
0 catalog skills                      # lists name+description only (level-1 disclosure)
0 add query-postgres                  # pulls the FULL skill into .ever/skills/query-postgres/
```

**Tools/integrations/models catalog (§48 Table 23 / §72).** Carries a "Ever Zero rank / when to pick"
dimension and the Skills + Tools row families.

```bash
0 catalog extensions                  # shows providers + contributions, each with an Ever Zero rank
# Skills | contribution | SKILL.md skills … ranked in the Skills catalog
# Tools  | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)
```

**MCP separation (FR-020, acceptance #15).** The Tools row's MCP servers are **MCP-as-tools**
(consumed by the render loop). This is distinct from `@ever-zero/proto-mcp` (§64), which is **MCP-as-output**
(Ever Zero exposing itself as an MCP server).

**As-shipped catalog API (docs-only, FR-028).** The `0 catalog …` / `0 add` verbs (UX owned by
005-cli-verbs) sit on the `@ever-zero/catalog` typed API and install helper:

```ts
import {
  listSkills, recommendSkills, findSkill,           // Skills catalog (level-1 only, ranked by job)
  listExtensionRows, findExtensionRow, contributionRowFamilies,  // extension catalog
  installSkill,                                      // what `0 add <skill>` calls
} from '@ever-zero/catalog';

listSkills();                                        // ranked Ever Zero-recommended-first; name+description only
recommendSkills(['postgres']);                       // → [query-postgres, understand-schema] (by job)
const { skills, tools } = contributionRowFamilies(); // the two §48 Table 23 rows

// 0 add query-postgres → writes .ever/skills/query-postgres/SKILL.md (a FACT), idempotent.
await installSkill('query-postgres', sink);          // sink: an injected SkillFileSink (no node:fs in the package)
```

Only level-1 `name`+`description` ships in the catalog; `installSkill` validates that manifest
(`@ever-zero/core` `validateSkillManifest`) before writing, never writes baked code, and flags the
levels-2/3 registry fetch as `InstallSkillResult.bodyPending` (the `TODO(M2)` seam).

**Resolving a plugin package for `0 add <plugin>` (docs-only, FR-029).** A catalogued *skill* installs
into `.ever/skills/` as a fact (above); a *plugin* installs as a real registry package. Because the
friendly verb name and the published package name do NOT line up by one prefix rule, `@ever-zero/catalog`
ships the curated resolver `0 add`/`0 remove` consult:

```ts
import { resolveCatalogPackage, isCatalogPackageAlias } from '@ever-zero/catalog';

resolveCatalogPackage('ui');          // '@ever-zero/plugin-ui'
resolveCatalogPackage('mcp');         // '@ever-zero/proto-mcp'
resolveCatalogPackage('ai-sdk');      // '@ever-zero/provider-ai-sdk'
resolveCatalogPackage('@acme/ever-thing'); // '@acme/ever-thing'  (qualified ref — passed through)
resolveCatalogPackage('community-plugin'); // undefined            (caller falls back to ever-plugin-<name>)
resolveCatalogPackage('query-postgres');   // undefined            (a SKILL name, not a package — routes to .ever/skills/)
isCatalogPackageAlias('ui');          // true
```

Creds-free DATA only — no IO, no network; installing the resolved package is the package manager's job
at runtime (Principle 9). The `0 add`/`0 remove` verb UX itself is owned by 005-cli-verbs.

---

## Done — what you have proven

- The three primitives are **optional** — a baseline render uses none of them (§1).
- Skills are `SKILL.md` folders under `.ever/skills/`, loaded by **three-level progressive
  disclosure** (Discovery → Activation → Execution); only metadata enters the prompt (§2, §3).
- The tool loop is the AI SDK 6 `ToolLoopAgent`, **bounded** by the same trajectory budget as the
  `0` agent via `stopWhen`; `prepareStep` selects per step (§4); tools come from all three sources
  (§5).
- Memory persists across sessions/runtimes via the memory-tool interface + `unstorage`, with a role
  **distinct** from `state.json`, `journal/`, and grounding (§6).
- **Every** tool/skill/memory access clears the §58 gate; a denial degrades, never bypasses (§7).
- Output stays the **structured `Output`** (determinism preserved); grounding stays a **separate**
  contract (§8).
- Both catalogs work: the ranked Skills catalog (progressive discovery, `0 add`) and the ranked
  tools/integrations/models catalog; MCP-as-tools is kept separate from MCP-as-output (§9).

These collectively satisfy the spec's Review & Acceptance Checklist for `027-agentic-primitives`.
```
