# Data Model — CLI ops verbs + console primitives

**Feature**: `034-cli-ops-verbs` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the ops-verb and console-primitive domain objects from §38 / Table 20, §38.1 /
Table 30, §38.2 / Table 31, §39 / §39.1, §62 / Table 33, and §70.1–§70.2. Types are illustrative
TypeScript — the authoritative contracts live in `./contracts/`. Every field traces to a design-doc
section, a research brief (03/04), or a spec requirement; nothing is invented.

---

## Entity overview & relationships

```
OpsVerb ──delegates-to──> DeployTarget (provider, resolved per Environment)   [Principle 8]
   │  promote/rollback ──re-point──> DeployAlias ──> ImmutableRender (ever.output/)  [NO rebuild]
   │  logs/inspect ─────read──────> RenderTrace (model/version/seed/cache-hit, §15.2)
   │
Environment ∈ { production, preview, development }   scopes EnvVar + the resolved Agent/model

Console
   ├─ PermissionMode ∈ { plan, read-only, accept-edits, prompt, bypass }   [plan = 5th]
   │      plan ──produces──> PlanProposal (data diff + preview render, applies NOTHING)
   ├─ SubAgentDef (.ever/agents/<name>) ── own context window + scoped ToolSet ── gated by PermissionMode
   ├─ ConsoleHook ──on──> HookEvent ──> HookDecision (allow|deny|ask|defer) ──> PolicyGate (§58)
   ├─ Profile (--profile) ── overlay over ever.yml ── project .ever/ + user ~/.ever/
   ├─ McpPromptCommand (/mcp__<server>__<prompt>) ── discovered from connected MCP servers
   └─ Checkpoint ──/rewind──> rolls (data repo state + conversation) back together

TeachingVerb ∈ { init, memory, validate, … }
   0 init   ──scaffolds──> MemoryFile(.ever/instructions.md) + Journal(.ever/journal/)
   0 memory ──edits─────> MemoryFile  (the explicit escape hatch)
   0 validate ──checks──> data repo vs schemas   [read-only]
```

Two-register summary (§70.1 / §70.3):

| Register | Surface | Cardinality | Determinism |
|---|---|---|---|
| **One-shot verb** | `0 <verb>` (ops + teaching) | one action, exit code, machine-readable | deterministic, scriptable, no prompt (§70.3) |
| **Console primitive** | `/<command>` in bare `0` | interactive, multi-turn | model-driven; edits data + re-renders (§39) |

---

## OpsVerb & Environment

An **OpsVerb** is a one-shot `0` command in the deployment lifecycle; it owns the verb shape and the
immutable-render contract, and delegates host-specific work to the resolved `DeployTarget` provider
(FR-001, D1, D3, §62 Table 33).

```ts
type OpsVerbName =
  | 'env' | 'link' | 'pull' | 'promote' | 'rollback'
  | 'logs' | 'inspect' | 'domains' | 'alias' | 'deploy';

type Environment = 'production' | 'preview' | 'development';   // §62 — exactly three

interface DeployFlags {
  prod?: boolean;          // --prod  → production
  prebuilt?: boolean;      // deploy an existing 0 build render WITHOUT re-rendering (FR-005)
  target?: string;         // --target=<env>  select a custom environment
                           //   [NEEDS CLARIFICATION: named custom envs in scope?]
}
```

**Validation.**
- Each ops verb that runs in CI is **deterministic**: exits with a status code, prints
  machine-readable output (`--json` where Vercel offers it), never opens a prompt (FR-013, NFR-002,
  §70.3).
- `apps/cli` MUST depend on the `DeployTarget` *interface*, never a concrete target (CON-001,
  Principle 8). [NEEDS CLARIFICATION: `0 redeploy`/`0 list` parity.]

---

## ImmutableRender & DeployAlias (promote / rollback)

An **ImmutableRender** is the `ever.output/` artifact `0 build` emits (Build-Output-API analog);
**promote** and **rollback** re-point a **DeployAlias** at one — **with no rebuild** (FR-002, FR-003,
FR-004, D2, §62).

```ts
interface ImmutableRender {
  id: string;                 // deployment id / URL
  env: Environment;
  commit: string;             // source commit the render was built from (§70.1 inspect)
  output: 'ever.output/';     // the immutable artifact — NEVER committed to the data repo (§62)
  pinnedBy: { intent: string; dataVersion: string; seed: number };  // reproducible (Principle 3)
}

interface DeployAlias {
  /** Re-point the production alias at an existing render. NO rebuild, NO re-render. */
  repointTo(renderId: string): Promise<void>;
  /** Report the pending re-point operation (the `status` subcommand). */
  status(): Promise<{ pending: boolean; from?: string; to?: string }>;
}
```

**Validation.**
- `promote(id)` / `rollback([id])` MUST call `repointTo` only — there is **no rebuild/re-render entry
  point on this path** (FR-004; contract test in plan "Complexity & Risks"). Undoing a rollback is
  `promote` (D2).
- `promote` MUST re-enable production-domain auto-assignment (FR-002).
- Bare `rollback` reverts to the previous production render; `rollback status` reports the pending op
  (FR-003).
- [NEEDS CLARIFICATION: rollback depth / render-retention window.]
- [NEEDS CLARIFICATION: relationship of `/rewind` (session/data) to `rollback` (production alias) —
  spec edge case.]

---

## RenderTrace (logs / inspect)

The provenance-rich trace `0 logs` streams and `0 inspect` reports — strictly richer than
`vercel logs` (FR-009, FR-010, NFR-003, §62 Table 33, §15.2).

```ts
interface RenderTrace {
  requestId: string;
  route: string;
  tier: 'static' | 'cached' | 'template-fill' | 'synthesis';   // which tier served (§8)
  cacheHit: boolean;
  provenance: { model: string; version: string; seed: number };  // §15.2 — Principle 5
  timestamp: string;
}

interface InspectReport {
  render: ImmutableRender;
  routes: string[];
  tierMix: Record<string, number>;     // tier distribution (§70.1)
  resolvedProviders: Record<string, string>;  // which providers resolved (§46)
  buildLog?: string;                   // shown with --logs
}
```

**Validation.**
- `0 logs` MUST carry generation provenance (model/version/seed/cache-hit) — output carries
  provenance, never an ungrounded claim (NFR-003, Principle 5).
- `0 logs --follow` streams runtime live; `0 inspect --logs` shows render/build logs (FR-009, FR-010).

---

## PermissionMode & PlanProposal

The console permission model is **five modes**; `plan` is the fifth, propose-only (FR-014, FR-015,
D4, §39, §70.2).

```ts
type PermissionMode =
  | 'plan'          // NEW: propose data diff + preview render, apply NOTHING (§39, §70.2)
  | 'read-only'     // no writes
  | 'accept-edits'  // auto-apply data edit + re-render
  | 'prompt'        // confirm each write
  | 'bypass';       // auto-approve

interface PlanProposal {
  dataDiff: DataDiff;          // the batched, multi-file reviewable diff to data (§24.4)
  previewRender: PreviewRef;   // the page it WOULD render — a link, never an iframe (§9.4)
  applied: false;              // plan mode applies nothing — invariant
}
```

**Validation.**
- In `plan` mode the agent produces a `PlanProposal` and **applies nothing** (`applied: false`) — the
  "review the page, not the patch" acceptance (FR-014, FR-015, §70.2).
- Reads run in parallel; edits + rebuilds run sequentially; allow-rules persist per repo (§39).
- [NEEDS CLARIFICATION: `plan` as a fifth mode vs a transient state over the four.]

---

## SubAgentDef (.ever/agents/)

A **SubAgentDef** is a specialist agent definition with its own context window and a scoped tool set,
managed by `/agents` / `0 agents` and dispatchable as a background worker (FR-016, FR-017, FR-018, D5,
§38.2, §70.2).

```ts
interface SubAgentDef {
  name: string;                  // file under .ever/agents/<name>.md
  description: string;           // front-matter (agent-def.schema.json)
  tools: string[];               // SCOPED tool set — gated by the permission model (§70.4)
  context: 'separate' | 'shared';  // own context window — see clarification
                                  //   [NEEDS CLARIFICATION: separate context vs scoped prompt]
  model?: string;                // optional per-agent model selection (a swappable AgentProvider token)
  background?: boolean;          // dispatchable as a background worker by a loop/workflow (§38.2)
}
```

> **Shipped front-matter (additive).** `agent-def.schema.json` (the authoritative front-matter
> manifest) ALSO accepts an optional `effort: string` field — a per-agent effort/reasoning level
> alongside `model` — and applies the schema defaults `context: "separate"`, `background: false`
> when omitted; `name` is constrained to `^[a-z][a-z0-9-]*$`. `effort` is carried at the manifest
> layer and is not yet projected onto the `SubAgentDef` TS contract above (which keeps `model?`);
> documented here so the schema and the contract stay aligned (additive, removes nothing).

**Validation.**
- An agent's `tools` MUST be a **scoped** subset gated by the active permission mode — an agent MUST
  NOT touch a seam its scope does not grant, nor bypass the mode/hooks (FR-018, NFR-004, §70.4). The
  scope check is exposed as `agentMayUse(def, tool)` / `assertScopedTool` / `assertScopedTools`
  (`agents/dispatch.ts`, `agents/registry.ts`); the active permission mode still gates the write on top.
- A `0 loop`/`0 workflow` MAY dispatch a `background: true` agent so long work does not block the
  console (FR-017, §38.2). `resolveBackground(def, override)` resolves foreground-vs-background
  (explicit option wins, then the def flag, default foreground); a rejecting runner is normalized into
  a `{ stopped, reason }` result so a background worker's failure surfaces through `done` rather than
  as an unhandled rejection (`agents/dispatch.ts`).
- The registry (`SubAgentRegistry`) exposes `directory`, `has(name)`, `load(name)` (throws
  `AgentDefError` on a schema violation), `list()` (skips invalid defs rather than failing the whole
  listing), and `create(...)` (scaffolds a valid front-matter file) — additive over the load/scope
  contract.

---

## ConsoleHook, HookEvent & HookDecision

A **ConsoleHook** binds a handler to a lifecycle **HookEvent** over the **kernel `hookable` bus**
(§31); a `PreToolUse` hook returns a **HookDecision** before a write executes, routed through the
policy gate (§58) (FR-019, FR-020, D6, §70.2).

```ts
type HookEvent =
  | 'SessionStart' | 'UserPromptSubmit'
  | 'PreToolUse' | 'PostToolUse'
  | 'Stop' | 'PreCompact';
  //   [NEEDS CLARIFICATION: which of the 12 events ship in the MVP console]

type HookDecision = 'allow' | 'deny' | 'ask' | 'defer';

interface ConsoleHook {
  event: HookEvent;
  /** For PreToolUse: decide AND optionally modify tool input BEFORE execution. */
  run(ctx: HookContext): { decision?: HookDecision; modifiedInput?: unknown } | void;
}
```

**Validation.**
- Hooks MUST register onto the **existing** `@ever-zero/kernel` `hookable` bus — not a parallel event
  system (NFR-005, §70.2 "reuses existing kernel bus").
- A `PreToolUse` `deny`/`ask`/`defer` MUST stop or gate the write **before** it executes, via the
  policy-before-execution gate (FR-020, §58, Principle 6) — a hook widens governance, never opens a
  bypass.

---

## Profile (--profile)

A **Profile** is a named config overlay applied on top of `ever.yml`, with project and user scope
(FR-021, D7, §70.1, §70.2).

```ts
interface Profile {
  name: string;                       // selected by --profile <name>
  scope: 'project' | 'user';          // project .ever/  |  user ~/.ever/
  overlay: Partial<EverYml>;          // declarative overlay — never executable (Principle 1)
}
```

**Validation.**
- Overlays MUST be declarative YAML overlays over `ever.yml`, never an `ever.config.ts` (NFR-006,
  Principle 1). Project (`.ever/`) and user (`~/.ever/`) scope (§70.1).
- Secrets in an overlay MUST be referenced **by name**, resolved via a secrets provider — never inline
  values (NFR-006, §33, Principle 9).

---

## McpPromptCommand (/mcp__<server>__<prompt>)

A slash command discovered from a connected MCP server (FR-022, D8, §39.1, §64, §70.2).

```ts
interface McpPromptCommand {
  server: string;                 // e.g. "ever"
  prompt: string;                 // e.g. "expose_graphql"
  slash: `/mcp__${string}__${string}`;  // /mcp__ever__expose_graphql
  source: 'connected-mcp-server';       // dynamically discovered (§39.1)
}
```

**Validation.**
- Surfaced alongside built-in / Skill / plugin command types; dynamically discovered from connected
  servers (FR-022, §39.1). Bidirectional: `@ever-zero/proto-mcp` (§64) exposes Ever Zero flows as
  `/mcp__ever__<prompt>` in other hosts (D8).
- Gated by the one permission model — an MCP prompt cannot bypass the active mode/hooks (NFR-004).

---

## Checkpoint (/rewind)

A durable-session checkpoint capturing the data-repo state + conversation, restorable together via
`/rewind` (FR-023, D9, §39).

```ts
interface Checkpoint {
  id: string;
  dataRepoRef: string;     // the data-repo state (a Git ref/commit) at the checkpoint
  conversationRef: string; // the conversation state at the checkpoint
}
// /rewind rolls BOTH the data repo and the conversation back to a Checkpoint, together (§39).
```

**Validation.**
- `/rewind` rolls the **data repo + conversation back together** — not conversation-only (FR-023,
  §39). [NEEDS CLARIFICATION: whether `/rewind` is session-local or can affect a deployed alias —
  vs `0 rollback`.]

---

## TeachingVerb / MemoryFile / Journal

The named memory primitive: `0 init` scaffolds, `0 memory <edit>` edits, `0 validate` checks
read-only (FR-024, FR-025, FR-026, D10, §38.1, §70.1).

```ts
interface MemoryFile {
  path: '.ever/instructions.md';   // durable guidance — the CLAUDE.md/AGENTS.md analogue (§38.1)
}

interface JournalEntry {
  intent: string;                  // a teaching intent (fact/correct/prefer/goal/…)
  order: number;                   // ordered — the journal is REPLAYABLE (0 replay), not latest-state
}                                   //   §38.1 "Why a journal, not just the final state"

interface ValidateReport {
  schemaErrors: string[];
  staleFacts: string[];
  contradictions: string[];
  mutated: false;                  // read-only — 0 validate NEVER mutates the repo (FR-026)
}
```

**Validation.**
- `0 init` scaffolds `.ever/instructions.md` + the journal **in place** (distinct from `create-ever-zero`'s
  new-repo scaffold) (FR-024, §24.7).
- `0 memory <edit>` edits the durable guidance file directly — the explicit escape hatch; the default
  path is *teach, the model edits* (FR-025, NFR-008, Principle 2).
- `0 validate` is **read-only** (`mutated: false`) — checks schemas, flags stale/contradictory facts
  (FR-026, Principle 5).
- The journal is **ordered and replayable** — Ever Zero's memory is ordered intent, not latest-state
  (NFR-007, §38.1).

---

## Additive shipped seams (documented from `apps/cli`)

These entities and shapes were added by hardening and are additive over the contracts above — they
remove nothing and widen no bypass; they make the existing invariants enforceable + reviewable.

### OpPlan (deterministic, creds-free op plan) — FR-030, NFR-010

The reviewable, side-effect-free projection a creds-less ops verb emits (`ops/plan.ts`).

```ts
interface PlannedRoute { route: string; source: string; }  // cheap no-model content scan

interface OpPlan {
  phase: 'build' | 'dev' | 'deploy' | 'link' | 'pull';
  routes: readonly PlannedRoute[];     // routes the render WOULD produce (deterministic, sorted)
  target: string | null;               // resolved deploy-target NAME from ever.yml (never an import)
  model: string | null;                // per-environment model selection (FR-007)
  env: Readonly<Record<string, string>>; // env-var REFERENCES in scope, by name only (Principle 9)
  existingRender: ImmutableRender | null; // the existing ever.output/ render for this env (FR-005)
}
// buildOpPlan(cwd, phase, env, branch?) assembles it; planRoutes/planTarget/planRenders are the parts.
// DeployOps.pullPlan(env?) is the `0 pull` analog: { link, env_refs } — the binding + refs in scope.
```

**Validation.**
- The plan half MUST be deterministic + creds-free and MUST NOT prompt; the live half is the resolved
  provider's, marked `TODO(infra)` (FR-030, NFR-010, §70.3). `0 deploy` surfaces the plan on its `plan`
  field even when no target resolves (so a creds-less CI still gets the reviewable plan).

### Slash-registry guardrails — FR-031

```ts
class BuiltinOverrideError extends Error { code: 'builtin-override'; command: string; }
// registry.register(cmd)        — permissive set (may overwrite a non-builtin)
// registry.registerStrict(cmd)  — THROWS BuiltinOverrideError if a non-builtin would shadow a builtin
// registry.unregister(name)     — removes a NON-builtin only (builtins are protected → false)
// registry.help()               — register-grouped (teach→direct→inspect→operate), sorted, read-only
// registry.parse(line)          — rejects malformed /name with guidance; never a free-text fallthrough
```

**Validation.** Built-ins are unshadowable + unremovable (§39.1); `/help` reflects plugin/user/MCP
contributions too; `v2SlashCommandSet(mcp)` returns the grouped tuple with the MCP slot filled at runtime.

### Permission-gate configurability — FR-032, NFR-011

```ts
const DEFAULT_CODE_EXTENSIONS: readonly string[];     // frozen default rejected set (Principle 1)
const CODE_EXTENSIONS = DEFAULT_CODE_EXTENSIONS;       // @deprecated alias — kept, identical value
interface PermissionGateOptions { codeExtensions?: readonly string[]; }  // widen-only override
// new PermissionGate(options?) and new FiveModeGate(options?) — no-arg preserves historical behavior.
// modeCanWrite / isPermissionMode / describePermissionMode / PERMISSION_MODE_DESCRIPTIONS — helpers.
```

**Validation.** Supplying `codeExtensions` only WIDENS rejection (de-duped + frozen), never weakens it;
no public symbol is removed (NFR-011).

### PreToolUse decision aggregation — FR-033

```ts
type HookDecision = 'allow' | 'deny' | 'ask' | 'defer';
const DECISION_RANK: Record<HookDecision, number>;            // deny:3 > ask:2 > defer:1 > allow:0
function moreRestrictive(a, b): HookDecision;                 // pairwise reducer
function aggregateDecisions(ds): HookDecision;                // fold to most-restrictive (default allow)
interface PreToolOutcome { decision: HookDecision; proceed: boolean; input: unknown; reason?: string; }
function resolvePreToolUse({ hooks, ctx, mode, edit, allowRules }): PreToolOutcome;  // gate has final say
// hookKey/parseHookKey/isHookEvent/HOOK_KEY_PREFIX — namespaced bus keys, recoverable to the event.
```

**Validation.** Most-restrictive wins; even an `allow` is still subject to the active mode + the
code-shaped rejection — a hook widens governance, never opens a bypass (FR-020, NFR-004, §58).

### Profile secret-leak guard — FR-034

```ts
function looksLikeSecretValue(value: string): boolean;        // long, space-free token run heuristic
function assertSecretsByName(overlay: unknown, at?): void;    // throws on an inlined literal secret
function applyProfile(base, profile): EverYml;                // declarative deep-merge over ever.yml
function resolveWithProfile(repoRoot, base, name?): Promise<{ config, profile }>;  // load+apply or base
```

**Validation.** An inlined literal secret is rejected with a clear error; overlays stay declarative
YAML over `ever.yml` (never `ever.config.ts`); secrets stay by-name (NFR-006, §33, Principle 9).

### Catalog `0 add` resolver (implemented; one named live half) — FR-035

The KIND dispatcher behind `0 add <name>` (`commands/add.ts`, `package-name.ts`, `@ever-zero/catalog`).

```ts
// A catalogued SKILL installs as a FACT into .ever/skills/<name>/SKILL.md (Principle 1).
function isCatalogSkill(name: string): boolean;                 // does the catalog list it?
interface SkillFileSink { resolve; exists; mkdir; writeFile; }  // injected IO seam (no node:fs in catalog)
function installSkill(name, sink, opts?): Promise<InstallSkillResult>;  // REAL: resolve + validate + write
interface InstallSkillResult {
  name: string; manifest: SkillManifest; path: string;
  status: 'installed' | 'exists' | 'updated';   // idempotent (skip unless force)
  bodyPending: boolean;   // true until the registry fetch of disclosure levels 2/3 (TODO(M2))
  dryRun: boolean;
}
// Otherwise: a PLUGIN package, resolved CATALOG-FIRST, wired into ever.yml plugins: as a data diff.
function resolvePluginPackage(name: string): string;  // → resolveCatalogPackage (real @ever-zero/* alias) ...
const PLUGIN_PACKAGE_PREFIX = "ever-plugin-";          // ... else the community fallback ever-plugin-<name>
```

**Validation.**
- A catalogued Skill install is REAL + deterministic: catalog-row resolution, level-1
  `validateSkillManifest` (fails loud — never writes a broken skill), byte-stable open-format
  front-matter, idempotent write-through the `SkillFileSink`; a Skill lands under `.ever/skills/`,
  never in `ever.yml` (Principle 1). `bodyPending: true` flags that levels 2/3 are not yet fetched.
- A plugin name resolves CATALOG-FIRST to its real `@ever-zero/*` package (an already-qualified reference
  passes through unchanged; an unknown bare name → `ever-plugin-<name>`) and is wired as a reviewable
  `ever.yml` `plugins:` diff (FR-029). The node_modules package install is the named `TODO(M2)` live
  half — the `ever.yml`/skill write halves are real (FR-035, NFR-010).

### Guarded tool execution + gated turn (implemented; interactive shell deferred) — FR-036

`ToolHost.guard()` is the single seam that GATES and EXECUTES a contributed/MCP/sub-agent tool
(`console/tool-host.ts`); the turn driver hands the agent the gated toolset (`console/turn-loop.ts`,
`console/launch.ts`).

```ts
interface ToolHostOptions { gate?: PermissionGateOptions; enforceCapabilities?: boolean; }  // additive
type GuardStopReason = "denied" | "undeclared-capability" | "ask" | "defer";
type GuardedResult = { ok: true; edit?: RepoEdit; result?: unknown } | { ok: false; reason: GuardStopReason };
// guard(tool, ctx): on a deny/ask/defer NEVER invoke; on clear → tool.invoke(hookModifiedInput) →
//   assertNotCode(edit) → RE-gate the ACTUAL edit (prompt/deny/allow-rule apply to the real write).
interface ConsoleTool { /* … */ previewEdit?(args, ctx): RepoEdit | undefined; invoke(args, ctx); }
function gatedToolSet(host: ToolHost, ctx: ToolContext): ToolSet;   // each execute → host.guard
function runTurn(agent, sessionId, input, opts?): Promise<TurnResult>;  // TurnResult.degraded when no agent
const NO_AGENT_NOTICE: string;                                          // vendor-free degrade notice
// launchConsole(opts): ConsoleHandle { submit(input, { stopWhen?, throwWhenNoAgent? }), … }
```

**Validation.**
- The ONLY path a contributed tool reaches the agent is `ToolHost.guard()`; a `deny`/`ask`/`defer`
  stops it BEFORE `invoke` ever runs; even an allow is re-gated against the actually-produced edit and
  a code-shaped edit is rejected — the gate widens DOING, never BYPASS (NFR-004, Principle 1/6).
- `previewEdit` (optional) makes the gate see the REAL target/path before any side effect; omitting it
  keeps the historical synthetic probe edit (additive). `ToolHostOptions` defaults preserve behavior.
- `submit` drives a real gated turn and DEGRADES GRACEFULLY with no agent (`degraded: true` +
  `NO_AGENT_NOTICE`; `throwWhenNoAgent` opts into the throw — Principle 8). The interactive Ink input
  line + `prompt`-confirm dialog + PTY→socket relay are the named `TODO(M2)` live half (FR-036).
