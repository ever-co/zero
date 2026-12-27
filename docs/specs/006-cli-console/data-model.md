# Data Model — The agentic 0 console (Ink + wterm)

**Feature**: `006-cli-console` · **Plan**: ./plan.md · **Spec**: ./spec.md

These are the in-memory / on-store entities the console and its relay operate on. They are
**not** facts in the data repo — facts (content, `.ever/` guidance, the `.ever/journal/`) live
in Git (Constitution Principle 1). The session store holds the *conversation*; every *change*
the console makes lands as a repo diff. Types are TS-ish sketches; the authoritative contracts
are in `./contracts/`. Grounded in §39 / §39.1 / §38.1 / §67 / §68 / Appendix H.

> **Implementation alignment (added after the shipped console; docs-only, additive).** The shipped
> entities live in `apps/cli/src/console/` and match these sketches with these refinements,
> documented additively in §§10–15 below and the inline notes:
> - `PermissionMode` ships a **fifth** member, `plan` (propose-only), in `contracts-v2.ts` — see §11.
> - The status-footer entity is shipped as `FooterState` (`footer-state.ts`) with a concrete
>   `RESOLVING_MODEL` (`"resolving…"`) model placeholder and a `(no preview yet)` preview rendering
>   (`formatFooter`) — the pre-first-render clarification is answered there (§6 note).
> - The session store ships as a class in `session.ts` (entity + store together) persisting to
>   `.ever/sessions/<id>.json` with `DEFAULT_COMPACT_KEEP = 50` (§1 note).
> - The relay entities (§8) are realized in the **consuming** features (019-ui-plugin local; the hosted
>   platform), with the canonical wire frame defined by the hosted platform — see §8 note.
> - New v2 entities (plan proposal, sub-agent, console hook, profile, MCP-prompt command, checkpoint)
>   are added in §§10–15.
> - `ConsoleTool` (§5) ships with an optional `previewEdit` (FR-037) and the host now **EXECUTES** the
>   guarded tool (FR-036) — see the §5 shipped note.
> - **Turn now carries a `degraded` signal** (§2) and the turn loop / `plan` mode / `submit` DEGRADE
>   GRACEFULLY with no model (a shared vendor-free `NO_AGENT_NOTICE`, Principle 8 — FR-038/NFR-015).

---

## 1. AgenticConsoleSession

A durable, resumable conversation pairing an append-only transcript with the active mode, goal,
cost, and the bound repo + branch. Persists with compaction (§39, FR-015).

```ts
interface AgenticConsoleSession {
  id: string;                       // stable session identity (survives a browser disconnect, §68)
  repo: RepoBinding;                // the bound data repo + current branch
  mode: PermissionMode;             // current permission mode (resumes into last mode)
  transcript: TranscriptEntry[];    // APPEND-ONLY (FR-003); never rewritten, only added to
  liveStep: LiveStep | null;        // the in-progress step of the current turn (null between turns)
  goal: Goal | null;                // active /goal objective carried across turns (FR-010)
  cost: CostAccounting;             // running token/cost for the footer (FR-013)
  footer: StatusFooter;             // the derived footer view-model
  allowRules: AllowRule[];          // per-repo allow-rules granted by the user (FR-008)
  compaction: CompactionState;      // what has been compacted; what /why & /diff can still answer
  createdAt: string; updatedAt: string;
}

interface RepoBinding {
  root: string;                     // absolute path to the data repo
  branch: string;                   // current git branch (footer field)
  deployedUrl?: string;             // set once a /deploy has occurred (FR-013)
  previewUrl?: string;              // current live preview URL (FR-014); see LivePreviewUrl
}
```

**Validation / invariants.**
- `transcript` is append-only: entries are added, never edited or removed (FR-003). `/clear`
  clears the *view*, not the durable record (FR-012).
- The session store holds conversation state only — **no code, no facts** (Principle 1). Facts a
  turn produced are in the repo; the session references them by diff/commit, not by copy.
- `id` is stable across resume and across a browser reconnect (NFR-010).
  `[NEEDS CLARIFICATION: the reconnection/session-identity model for a dropped hosted browser — owned by the hosted platform.]`

> **Shipped note (`session.ts`).** The session entity ships close to this sketch (id, repo
> {root,branch}, mode, transcript, goal, allowRules). The store ships as a `SessionStore` class
> (entity + store together) persisting each session to `.ever/sessions/<id>.json` (a local cache,
> NOT committed teaching) with an in-memory cache; `compact(sessionId, keep = DEFAULT_COMPACT_KEEP)`
> keeps the last 50 transcript entries by default and never erases the whole transcript on a
> non-positive `keep`. Immutable helpers (`appendTranscript`, `setMode`, `setGoal`, `addAllowRule`
> with de-dupe) return new session values so a render never observes a half-updated session.

---

## 2. Turn

One streaming-first cycle. Ends in zero or more data edits and a re-render (§39, FR-002).

```ts
interface Turn {
  id: string;
  sessionId: string;
  prompt: UserInput;                // free-text prompt OR a parsed slash command
  contextAssembled: ContextRef[];   // what was assembled before the model call (provenance, NFR-003)
  stream: TurnEvent[];              // ordered: text deltas, tool-call starts, tool results, …
  edits: RepoEdit[];                // data/.ever edits this turn proposed/applied (FR-004)
  rerender: RenderResult | null;    // the re-render the turn triggered (delta→preview→final, §2/§60)
  status: 'streaming' | 'awaiting-confirm' | 'applied' | 'declined' | 'error';
  startedAt: string; endedAt?: string;
}

type TurnEvent =
  | { kind: 'text-delta'; text: string }
  | { kind: 'tool-call'; toolName: string; args: unknown }     // dispatched mid-stream (FR-002)
  | { kind: 'tool-result'; toolName: string; result: unknown } // fed back into the loop
  | { kind: 'permission-request'; write: PendingWrite }        // prompt mode (FR-006)
  | { kind: 'rerender'; result: RenderResult };

interface RepoEdit {
  path: string;                     // e.g. content/home.md | .ever/instructions.md | .ever/journal/NNN.md
  target: 'content' | 'guidance' | 'journal';  // NEVER 'code' (Principle 1)
  diff: string;                     // a reviewable diff, surfaced by /diff (FR-011)
}
```

**Validation / invariants.**
- `RepoEdit.target` MUST be one of `content | guidance | journal`. A code-shaped write
  (`.tsx`/`.ts`/component) is rejected at the gate (Principle 1, NFR-001).
- Read-only tools in a turn MAY run in parallel; edits and builds MUST run sequentially (FR-007).
- A declined `permission-request` ends the turn `declined` with **no half-applied** repo state
  (spec edge case). Shipped: the gate stop is enforced in `ToolHost.guard` BEFORE `invoke` runs, so a
  `deny`/`ask`/`defer` never produces a side effect; in the gated turn loop it surfaces as a typed
  tool error the bounded loop feeds back (`gatedToolSet`), never a silent bypass (FR-036, NFR-004).

> **Shipped note (`turn-loop.ts`).** The shipped `runTurn` returns a `TurnResult { text, entries,
> finalReached, degraded? }`. `runTurn` drives the resolved `AgentProvider.stream` (assembling deltas
> into append-only transcript entries, stopping at the single `final`); with a `ToolHost` +
> `ToolContext` it hands the agent the GATED toolset (`gatedToolSet`) bounded by the §9.1 budget. With
> **no** resolved agent it DEGRADES: it pushes a single vendor-free system entry (`NO_AGENT_NOTICE`)
> and returns `degraded: true` — no generation, no crash (Principle 8, FR-038/NFR-015). `degraded` is
> optional/additive so existing readers are unaffected.

---

## 3. PermissionMode & AllowRule

The active policy governing whether/how the agent may write or build (§39, FR-006).

> **Shipped note.** The four modes below are the 006 baseline (`contracts.ts`). The shipped
> `contracts-v2.ts` adds a fifth member, `plan` (propose-only), and a `FiveModeGate`
> (`permission/modes.ts`) that REUSES this four-mode gate verbatim and additionally denies any write
> in `plan` mode. See §11 for the `PlanProposal` entity.

```ts
type PermissionMode = 'read-only' | 'accept-edits' | 'prompt' | 'bypass';
// Shipped (contracts-v2.ts): 'plan' | 'read-only' | 'accept-edits' | 'prompt' | 'bypass'

interface AllowRule {
  repoRoot: string;                 // persisted PER REPO (FR-008)
  pattern: string;                  // e.g. a tool name, a path glob, a capability
  grantedAt: string;
}

interface PendingWrite {
  tool: string;
  edit: RepoEdit | BuildAction;
  requiresConfirm: boolean;         // true under `prompt` unless an AllowRule matches
}
```

**Validation / invariants.**
- `read-only` ⇒ no writes/builds; `accept-edits` ⇒ auto-apply data edits + rebuild; `prompt` ⇒
  confirm each write (unless an `AllowRule` matches); `bypass` ⇒ apply without confirm (§39).
- Allow-rules are scoped to `repoRoot` and persist across sessions (FR-008).
- Contributed tools are evaluated by the **same** mode/gate as built-ins; a contributed tool
  cannot exceed its declared capabilities or bypass the mode (NFR-006, spec edge case).

---

## 4. SlashCommand

A named in-session action in one of four registers; built-in, plugin-contributed, or
user-defined (§39.1, FR-009/-017/-018).

```ts
type SlashRegister = 'teach' | 'direct' | 'inspect' | 'operate';
type SlashSource   = 'builtin' | 'plugin' | 'user';

interface SlashCommand {
  name: string;                     // e.g. "fact" | "goal" | "why" | "preview"
  register: SlashRegister;
  source: SlashSource;
  // user/plugin commands are a named prompt or short workflow (.ever/commands/ or a plugin, §40)
  run(args: string, ctx: ConsoleContext): Promise<Turn | InspectionResult>;
  permission: 'read' | 'write' | 'build' | 'deploy';  // what gate it must clear
}
```

**The built-in set (§39.1).**
- **teach**: `/fact` `/correct` `/forget` `/prefer` `/always` `/never` `/tone` `/learn` `/connect`
- **direct**: `/goal <objective>` `/loop` `/workflow`
- **inspect**: `/why [url]` `/sources` `/diff` `/undo`
- **operate**: `/preview` `/deploy` `/eval` `/mode` `/cost` `/clear`

**Validation / invariants.**
- Malformed slash input is rejected with guidance, never sent as a free-text prompt (edge case).
- Every command — built-in, plugin, or user — is gated by `permission` against the active mode.

---

## 5. ConsoleTool

A capability the agent invokes during a turn; built-in or extension-contributed (§40, FR-016).

```ts
interface ConsoleTool<Args = unknown, Result = unknown> {
  name: string;
  source: 'builtin' | 'plugin' | 'mcp';   // AI-SDK tool() def or an MCP server (§40)
  kind: 'read' | 'edit' | 'build' | 'deploy';
  capabilities: readonly string[];        // declared least-privilege needs (from the manifest, §31)
  inputSchema: unknown;                    // Standard-Schema (Zod) for the args (Appendix L.2/L.3)
  // OPTIONAL (shipped, FR-037): declare the concrete RepoEdit this write/build/deploy tool INTENDS
  // for `args` so the gate evaluates the REAL target/path BEFORE any side effect. Returning undefined
  // (or not implementing it) keeps the historical synthetic probe edit — existing tools unaffected.
  previewEdit?(args: Args, ctx: ToolContext): RepoEdit | undefined;
  // invoked via the AI SDK ToolLoopAgent; result feeds back into the turn (FR-002)
  invoke(args: Args, ctx: ToolContext): Promise<Result>;
}
```

**Validation / invariants.**
- A `read` tool may run in parallel; `edit`/`build`/`deploy` run sequentially (FR-007).
- A contributed tool is granted only its declared `capabilities` and is wrapped by the same
  permission gate as built-ins (NFR-006). It cannot request a write the mode blocks (edge case).

> **Shipped note (`contracts.ts` + `tool-host.ts`).** `ConsoleTool` ships exactly as above incl. the
> optional `previewEdit` (FR-037). The host's `guard` is now the EXECUTING path (FR-036), not gate-only:
> a read tool passes straight to `invoke`; a write/build/deploy tool clears the gate + the `PreToolUse`
> hook path BEFORE any side effect, then `guard` calls `invoke` with the possibly hook-modified input,
> then re-asserts the produced `RepoEdit` not-code AND re-gates it for the REAL path. On a
> `deny`/`ask`/`defer`, `invoke` is NEVER called. The turn loop hands these tools to the agent as a
> GATED `ToolSet` (`gatedToolSet`) so the bounded loop can only reach a tool THROUGH the guard.

---

## 6. StatusFooter

The persistent footer view-model (§39, FR-013, Appendix H).

```ts
interface StatusFooter {
  model: string;                    // the routed AgentProvider + fallback, e.g. "anthropic>openai" (NFR-005)
  mode: PermissionMode;
  cost: CostAccounting;             // token/cost
  branch: string;
  previewUrl: string | PreviewPlaceholder;   // current live preview URL (FR-014)
  deployedUrl?: string;             // shown only once a /deploy has occurred (FR-013)
}

type PreviewPlaceholder = 'no-preview-yet';   // RESOLVED in code (see Shipped note below)

interface CostAccounting { promptTokens: number; completionTokens: number; usd: number; }
```

> **Shipped note (`footer-state.ts`).** The entity ships as `FooterState { model, mode, tokens,
> costUsd, branch, previewUrl: string | null, deployedUrl: string | null }`. The pre-first-render
> clarification is RESOLVED: `formatFooter` renders `(no preview yet)` when `previewUrl` is null, and
> the model field shows `RESOLVING_MODEL` (`"resolving…"`) until the Gateway routes one. `formatFooter`
> is the single source the Ink `<Footer/>` and any non-Ink surface render from (DRY, NFR-007).

**Validation / invariants.**
- `model` MUST reflect the currently routed provider, never a hard-coded vendor (NFR-005).
- `deployedUrl` is absent until a deploy has happened (FR-013).

---

## 7. LivePreviewUrl

The openable address showing the current rendered state; updated as turns re-render (FR-014,
NFR-007).

```ts
interface LivePreviewUrl {
  url: string;                      // e.g. http://localhost:3000 (§38) — a stable URL space
  state: 'pending' | 'live' | 'stale';
  lastRenderId?: string;            // the render whose output this URL currently reflects
}
```

**Validation / invariants.**
- The URL MUST be openable and refer to the **current** state behind a stable URL space
  (Principle 11, NFR-007). It updates (not replaces the address space) as turns re-render.

---

## 8. WebTerminalStream & PtySocketRelay

The browser-side display and the bridge that feeds it (§67, §68, FR-019–FR-022).

```ts
interface WebTerminalStream {
  sessionId: string;                // the same AgenticConsoleSession (NFR-009: identical to local)
  client: 'wterm';                  // WASM/DOM web terminal; selection/copy/find (FR-020); NOT an iframe
  // the browser is ONLY the screen; the model never runs here (FR-019, Principle 6)
}

interface PtySocketRelay {
  host: 'local' | 'background-job';        // local 0 ui, or a durable job (Trigger.dev) when hosted (§68)
  transport: 'websocket';                  // long-lived; never a plain serverless route (§68)
  pty: PtyHandle;                          // the process's pseudo-terminal (the byte source)
  frames: RelayFrame[];                    // bidirectional: output bytes out, input/resize in
  reconnectable: true;                     // host session survives a browser drop (NFR-010)
}

type RelayFrame =
  | { dir: 'out'; bytes: Uint8Array }      // Ink output → wterm
  | { dir: 'in'; bytes: Uint8Array }       // keystrokes → console
  | { dir: 'in'; control: 'resize'; cols: number; rows: number }
  | { dir: 'in'; control: 'reattach'; sessionId: string };  // [NEEDS CLARIFICATION: identity on reattach]
```

**Validation / invariants.**
- The relay MUST hold a **long-lived** connection; a plain serverless route is disallowed (§68).
- The browser MUST NOT run the model; it is a byte-stream screen only (FR-019).
- No iframe is used for the browser surface (Principle 6).

> **Shipped note.** These relay entities are realized in the **consuming** features, not in
> `apps/cli`. The canonical wire frame is defined by the hosted platform
> as a Zod
> discriminated union `RelayFrame = stdout | stdin | resize | exit | error` (base64 byte payloads
> over JSON-over-WebSocket in the MVP scaffold, with a documented binary-codec swap point). It adds
> hardening the sketch did not name: `MAX_TERMINAL_COLS/ROWS` (resize DoS guard), `DEFAULT_MAX_FRAME_BYTES`
> (frame-size guard), `decodeFrameBytesSafe` (never throw on the render path), and `isRelayWebSocketUrl`
> (rejects any non-`ws(s)://` endpoint — enforces the no-serverless rule). The hosted runner is
> `triggerdev-runner.ts` (a durable Trigger.dev job; `RunnerNotProvisionedError` degrades to a clean
> `cannot-connect` state until infra is stood up). NFR-014 captures these guards.

---

## 9. TeachingJournalEntry (repo-side, referenced not owned)

The durable, ordered record of teaching under `.ever/journal/` — **a fact in the repo**, not
session state. Listed here because the console *produces* it and `/why` reads it (§38.1, FR-024).

```ts
// Lives in the data repo at .ever/journal/NNN.md — versioned, reviewable, replayable (0 replay).
interface TeachingJournalEntry {
  index: number;                    // ordered (the journal is appended in order, §38.1)
  intent: string;                   // the teaching command/prompt as stated
  landedIn: ('content' | 'guidance')[];   // where the resulting diff landed
  commit?: string;                  // the git commit that captured it (reviewable/revertible)
}
```

**Validation / invariants.**
- It is **data**, never code (Principle 1). It is the provenance `/why` surfaces and the history
  `0 replay` re-runs over a new model/kit (§38.1).

---

## 10. (v2) PlanProposal — propose-only `plan` mode

The propose-only artifact `plan` mode produces (FR-025; `permission/plan-mode.ts`, `contracts-v2.ts`).

```ts
interface PlanProposal {
  readonly dataDiff: unknown;                 // batched, multi-file reviewable DATA diff (§24.4), never code
  readonly previewRender: { readonly url: string };  // the page it WOULD render — a LINK, never an iframe
  readonly applied: false;                    // INVARIANT: plan mode applies NOTHING (FR-025/§70.2)
}
```

**Validation / invariants.**
- Every edit in `dataDiff` is asserted not-code before the proposal is surfaced (Principle 1).
- `applied` is always `false`; the console surfaces the proposal, it never lands it.

> **Shipped note (`plan-mode.ts`).** `proposePlan(deps)` now DRIVES the resolved `AgentProvider`:
> `agent.generate({ intent: { mode: 'plan', objective } })`, then `projectPlanEdits` lifts the Output's
> declared `plan.props.edits` (each asserted not-code by `buildPlanProposal`) or degrades to a single
> objective-scoped `content/plan-<slug>.md` edit. With **no** agent (`deps.agent === null`) it degrades
> gracefully to that single objective-scoped data edit — still propose-only, still applies nothing, no
> crash (Principle 8, FR-038). The preview is a LINK (`previewUrlFor(objective)`), never an iframe
> (§9.4, Principle 6). The full multi-file deterministic projector lands with 004 (TODO(M3) in code).

## 11. (v2) SubAgentDef — specialist sub-agent

A `.ever/agents/<name>.md` fact loaded/validated by the sub-agent registry (FR-026; `agents/registry.ts`).

```ts
interface SubAgentDef {
  readonly name: string;                 // file under .ever/agents/<name>.md
  readonly description: string;
  readonly tools: readonly string[];     // SCOPED, least-privilege tool set (gated by the mode)
  readonly context: 'separate' | 'shared'; // default 'separate' [NEEDS CLARIFICATION]
  readonly model?: string;
  readonly background?: boolean;         // dispatchable as a background worker by /loop, /workflow
}
```

**Validation / invariants.**
- The definition is a fact under `.ever/` (Principle 1), validated against `agent-def.schema.json`.
- A sub-agent MUST NOT use a tool outside `tools` (`agentMayUse`/`assertScopedTool`); the active mode + `PreToolUse` hook still gate the write on top of the scope check (NFR-013).

## 12. (v2) ConsoleHook — lifecycle/PreToolUse hook

A handler over the EXISTING kernel bus (FR-027; `hooks/{events.ts, decision.ts, bus-bridge.ts}`).

```ts
type HookEvent = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse' | 'Stop' | 'PreCompact';
type HookDecision = 'allow' | 'deny' | 'ask' | 'defer';

interface ConsoleHook {
  readonly event: HookEvent;
  run(ctx: { event: HookEvent; tool?: string; input?: unknown }):
    { decision?: HookDecision; modifiedInput?: unknown } | void;
}
```

**Validation / invariants.**
- Registered under the namespaced key `console:<Event>` on the kernel bus — never a parallel bus (NFR-005).
- Decision precedence is most-restrictive-wins (`deny > ask > defer > allow`); even an `allow` is still subject to the gate + code-shaped rejection — a hook never opens a bypass (NFR-013).

## 13. (v2) Profile — named `--profile` overlay

A declarative `ever.yml` overlay (FR-028; `profiles/resolve.ts`).

```ts
interface Profile {
  readonly name: string;                 // selected by --profile <name>
  readonly scope: 'project' | 'user';    // .ever/profiles/  |  ~/.ever/profiles/
  readonly overlay: Record<string, unknown>;  // declarative; never executable (Principle 1)
}
```

**Validation / invariants.**
- Project scope overrides/extends user scope (deep-merge); secrets stay BY NAME — an inlined-secret-looking value is rejected (`assertSecretsByName`, NFR-006/Principle 9).

## 14. (v2) McpPromptCommand — connected-MCP-server prompt as a slash

A discovered MCP prompt surfaced as `/mcp__<server>__<prompt>` (FR-029; `commands/mcp-prompts.ts`).

```ts
interface McpPromptCommand {
  readonly server: string;
  readonly prompt: string;
  readonly slash: `/mcp__${string}__${string}`;
  readonly source: 'connected-mcp-server';
}
```

**Validation / invariants.**
- Registered alongside built-ins and gated by the same permission model; it cannot shadow a built-in (FR-032) and cannot bypass the mode/hooks (NFR-013).

## 15. (v2) Checkpoint — `/rewind` of data + conversation together

A captured restore point (FR-030; `session/rewind.ts`).

```ts
interface Checkpoint {
  readonly id: string;
  readonly dataRepoRef: string;          // a Git ref/commit of the data-repo state
  readonly conversationRef: string;      // the conversation state
}
```

**Validation / invariants.**
- `/rewind` restores BOTH planes together and is session-local; it MUST NOT re-point a deployed production alias (that is `0 rollback`).

## Relationships

```
AgenticConsoleSession 1───* Turn 1───* RepoEdit ──(diff)──► data repo (content | .ever/ | journal)
        │                    │
        │                    └──* TurnEvent (text / tool-call / tool-result / permission / rerender)
        ├── 1 PermissionMode ──* AllowRule (per repo, persisted)
        ├── 1 StatusFooter ─── 1 LivePreviewUrl
        ├── 1 Goal? (active objective across turns)
        └── streamed via ─► PtySocketRelay ─► WebTerminalStream (wterm)

SlashCommand ──invokes──► Turn ;  ConsoleTool ──invoked-by──► Turn (via ToolLoopAgent)
   (built-in | plugin | user)        (built-in | plugin | mcp) ── all permission-gated
```
