# Feature Specification: The agentic 0 console (Ink + wterm)

**Feature Key**: `006-cli-console` · **Product**: framework · **Status**: Implemented (core — the turn loop now EXECUTES gated tools through the resolved Agent, plan mode drives the Agent, and the console degrades cleanly with no model) — see "Implementation Status & Alignment" · **Design refs**: §38 (Two CLIs in one binary), §39 + §39.1 (The agentic console), §40 (A CLI that extensions extend), §67 (0 ui — the web terminal & PTY relay), §68 (one-app.ever.co server-side console), Appendix H (A working console session), Appendix L (The MVP stack, decided), apps/cli

> **Implementation Status & Alignment (added after the shipped console; docs-only, additive).**
> The agentic-console **core** is implemented under `apps/cli/src/console/` (the Ink tree, the
> permission gate, the slash registry, the contributed-tool host, durable sessions, the status
> footer, and the streaming turn loop). **As of the latest pass the core is end-to-end wired, not a
> static scaffold:** the contributed-tool host now **EXECUTES** a guarded tool's `invoke` (it is no
> longer gate-only) through the one permission gate + the `PreToolUse` hook path and re-asserts the
> produced edit is not-code; the streaming **turn loop drives the resolved `AgentProvider`** and hands
> it the **GATED** toolset (each tool's `execute` routed through `host.guard`) bounded by the §9.1
> trajectory budget; **`plan` mode drives the resolved `AgentProvider`** to produce the batched data
> diff (applying nothing); and every Agent-driven path **DEGRADES GRACEFULLY** when no model is
> provisioned — a clear, vendor-free notice instead of a crash (Principle 8). These are documented
> additively in FR-036–FR-038 and NFR-015 below. Two scope realities differ from the original draft
> and are reconciled below **without removing any requirement**:
>
> 1. **The browser-streaming relay (FR-019–FR-022, NFR-009/-010) was NOT built inside
>    `apps/cli/src/stream/`.** That subtree does not exist in the shipped code. The PTY → WebSocket →
>    wterm relay was instead delivered by the **consuming** features: **019-ui-plugin** (the local
>    `0 ui` dashboard that contributes the browser PTY relay, §72.8) and the hosted platform
>    (durable job + wterm, the relay-frame contract, and the
>    hosted surfacing of the v2 primitives). The relay requirements here
>    remain valid and are now satisfied by those features; see the cross-references on FR-019–FR-022.
> 2. **The console gained the v2 primitives of feature 034-cli-ops-verbs** — a fifth `plan`
>    permission mode, specialist sub-agents (`.ever/agents/`), console hooks over the kernel bus,
>    named `--profile` overlays, MCP-prompt slashes (`/mcp__<server>__<prompt>`), checkpoint/`/rewind`,
>    and additional slash commands. These extend (never replace) the four-mode model and the slash
>    set specified below. They are documented additively in FR-025–FR-035 and NFR-011–NFR-014, and the
>    five-mode/v2 contracts are vendored at `apps/cli/src/console/contracts-v2.ts`. The 006 baseline
>    requirements (four modes, the original slash set) remain authoritative and unchanged.
>
> Concrete shipped paths the rest of this spec references: `apps/cli/src/console/{app.ts, launch.ts,
> turn-loop.ts, slash-registry.ts, tool-host.ts, session.ts, footer-state.ts, contracts.ts,
> contracts-v2.ts, permission.ts}`, `apps/cli/src/console/permission/{modes.ts, plan-mode.ts}`,
> `apps/cli/src/console/{agents/, hooks/, profiles/, commands/, session/}`, the bare-`0` default
> command `apps/cli/src/commands/index.ts` + dispatcher `apps/cli/src/dispatch.ts`, and the oclif
> entry `apps/cli/src/bin/run.ts`.

## Summary

Running the bare `0` binary opens an agentic console: a chat where a person teaches their site in plain language and the agent streams a reply, edits data in the repo, and re-renders, turn after turn. The console exposes slash commands for teaching, directing, inspecting, and operating the site, runs under an explicit permission model, persists durable sessions, and shows a status footer carrying the live preview URL (and the deployed URL once live). The very same console session can be streamed from its host process to a browser, where it is displayed pixel-for-pixel via a web terminal so the dashboard and hosted product offer an identical experience to the local terminal. This feature covers the console experience and its browser-streaming relay; it lives in the `apps/cli` app alongside the conventional CLI verbs.

## User Scenarios & Testing

### Primary user story

As a person building or improving an Ever Zero site, I run `0` in my project folder and get a conversational console. I type one sentence describing what I want ("a careers site for a robotics startup — jobs, about, contact; warm tone"), and the agent acknowledges the intent, streams its work, writes content and guidance into the data repo, re-renders, and prints a live preview URL I can open immediately. I keep chatting to refine — "make the hero bolder," "the SF office is 200 people now" — and each turn edits data and re-renders, with the conversation persisting across the session so teaching the site is a continuing relationship, not a one-shot. When I want, I deploy with a slash command, and the same console experience is available streamed into a browser without changing how it feels.

### Acceptance Scenarios

1. **Given** an empty or existing project folder, **When** the user runs `0` with no arguments, **Then** the agentic console opens as a terminal chat (analogous to how `claude` opens Claude Code) and prompts the user to teach it about their site.

2. **Given** the console is open, **When** the user types a plain-language instruction and submits it, **Then** the console assembles context, streams the agent's reply, dispatches any tool calls mid-stream, feeds results back until the turn completes, and shows the current step in a live panel while keeping the transcript append-only.

3. **Given** the agent decides to change the site, **When** a turn completes, **Then** every change is an edit to data in the repo (content and/or lasting guidance under `.ever/`) and a re-render — never a hand-written component — and the result is captured so the knowledge compounds.

4. **Given** the console produced a render, **When** the user looks at the status footer, **Then** the footer shows the current model, permission mode, token/cost, branch, the live preview URL, and (once a deploy has happened) the deployed URL.

5. **Given** the user wants to act faster than prose, **When** the user types a slash command (e.g. `/preview`, `/deploy`, `/why`, `/diff`, `/undo`, `/mode`, `/cost`, `/clear`), **Then** the console performs the corresponding teaching, directing, inspecting, or operating action.

6. **Given** a permission mode is active, **When** the agent attempts a write or build under `prompt` mode, **Then** the console asks the user to confirm before applying; under `accept-edits` it auto-applies data edits and rebuilds; under `read-only` it performs no writes; and allow-rules the user grants persist for that repo.

7. **Given** a turn involves multiple tools, **When** the agent runs them, **Then** read-only tools may run in parallel while edits and builds run sequentially.

8. **Given** a session is in progress, **When** the user later resumes it, **Then** prior context is restored (with compaction as needed) so the conversation continues rather than restarting.

9. **Given** the user runs `/goal <objective>`, **When** the agent works the turn, **Then** it keeps working toward that objective across turns until it is met.

10. **Given** a plugin/extension is installed, **When** it contributes a new console tool or slash command, **Then** that capability joins the agent's tool set / command set and is gated by the same permission model as built-in tools.

11. **Given** the same console process is running, **When** its session is opened in a browser (via the dashboard or the hosted product), **Then** the browser displays the identical Ink console output through a web terminal — with working text selection, copy, and find — and the user chats with the very same agent, the browser acting only as the screen.

12. **Given** the console runs as a server-side or background job, **When** it is streamed to a browser, **Then** a relay connects the process's PTY to the browser's socket over a long-lived connection, and the experience is indistinguishable from the local console.

### Edge Cases

- **No live preview yet**: before the first render, the footer must show the preview URL placeholder/state clearly rather than a stale or deployed URL. *(Resolved in code: `formatFooter` renders `(no preview yet)` when `previewUrl` is null, and the model field shows `resolving…` (`RESOLVING_MODEL`) until the Gateway routes one — `apps/cli/src/console/footer-state.ts`. The Governance clarification below is now answered by these defaults.)*
- **Permission denial mid-turn**: when the user declines a confirmation under `prompt` mode, the turn must stop the pending write cleanly without leaving the repo in a half-applied state. *(Resolved in code: `ToolHost.guard` clears the gate + `PreToolUse` hooks BEFORE calling the tool's `invoke`, so a `deny`/`ask`/`defer` stops the write with `invoke` NEVER called (no side effect, no half-apply) — `apps/cli/src/console/tool-host.ts`. In the gated turn loop the stop surfaces as a typed tool error the bounded loop feeds back rather than a silent bypass — `gatedToolSet` in `turn-loop.ts` throws `tool "<name>" was <reason> by the permission gate (NFR-004)`.)*
- **Compaction loss**: when a long session is compacted on resume, the user must still be able to inspect prior provenance via `/why` and pending changes via `/diff`. [NEEDS CLARIFICATION: how much history is guaranteed recoverable after compaction]
- **Undo after multiple turns**: `/undo` reverts the last repo change; behavior when there is nothing to revert must be defined. [NEEDS CLARIFICATION: depth of undo — single last change vs. a stack]
- **Browser stream disconnect**: when the browser socket drops, the host process/session must continue (especially as a durable background job) and the user must be able to reconnect to the same live session.
- **Conflicting slash command and free text**: input that looks like a slash command but is malformed must be handled predictably (rejected with guidance, not silently sent as a prompt).
- **Extension tool requesting elevated capability**: a contributed tool must not be able to bypass the permission mode to perform a write the mode would otherwise block.
- **Concurrent edits to the same data repo** from a teammate or a second front-end (local terminal and browser) must not silently clobber each other. [NEEDS CLARIFICATION: concurrency/locking expectations across local and streamed front-ends]

## Requirements

### Functional Requirements

- **FR-001**: Running the `0` binary with no arguments MUST open the agentic console as a terminal chat experience, distinct from the conventional CLI verbs (`dev`, `build`, `deploy`, `content`, `add`).
- **FR-002**: The console MUST run a streaming-first turn loop: each prompt assembles context, calls the model, streams the reply, dispatches tool calls mid-stream, and feeds tool results back until the turn is complete. *(Shipped & wired: `apps/cli/src/console/turn-loop.ts` `runTurn` drives the resolved `AgentProvider.stream`, assembling the streamed deltas into an append-only transcript and stopping at the single `final`; when a `ToolHost` + `ToolContext` are supplied it hands the agent the GATED toolset (`gatedToolSet`) bounded by the §9.1 trajectory budget (`resolveStopCondition(opts.stopWhen)`, default `stepCountIs(20)`). The mid-stream `call → execute-tools → feed-results → repeat` mechanics are owned by the 007 `ToolLoopAgent` adapter BEHIND `AgentProvider.stream` (the console assembles the prompt + hands the gated toolset + budget; noted TODO(M2) in code). With no resolved agent the loop DEGRADES (see FR-038), it does not crash.)*
- **FR-003**: The transcript MUST be append-only, and a live panel MUST show the current step of the in-progress turn.
- **FR-004**: Every change the console makes MUST be an edit to data in the repo (content and/or lasting guidance under `.ever/`) followed by a re-render — never a hand-written component.
- **FR-005**: Teaching MUST be durable: what the user teaches becomes content (data) and lasting guidance (skills / instructions under `.ever/`) so knowledge compounds across turns and sessions.
- **FR-006**: The console MUST enforce an explicit permission model with the modes: **read-only**, **accept-edits** (auto-apply data edits + rebuild), **prompt** (confirm each write), and **bypass**. *(Shipped: `apps/cli/src/console/permission.ts` `PermissionGate`. A fifth propose-only `plan` mode was added additively by feature 034 — see FR-025; the four modes here are reused verbatim by the `FiveModeGate`.)*
- **FR-007**: Under the permission model, read-only tools MUST be allowed to run in parallel, while edits and builds MUST run sequentially.
- **FR-008**: User-granted allow-rules MUST persist per repo across sessions.
- **FR-009**: The console MUST support slash commands covering: teaching (e.g. `/fact`, `/correct`, `/forget`, `/prefer`, `/always`, `/never`, `/tone`, `/learn`, `/connect`), directing (`/goal`, `/loop`, `/workflow`), inspecting (`/why [url]`, `/sources`, `/diff`, `/undo`), and operating (`/preview`, `/deploy`, `/eval`, `/mode`, `/cost`, `/clear`).
- **FR-010**: `/goal <objective>` MUST set an objective the agent works toward and keeps working on across turns until it is met.
- **FR-011**: `/why [url]` MUST explain the last render's provenance; `/sources` MUST list connected data; `/diff` MUST show pending repo changes; `/undo` MUST revert the last repo change.
- **FR-012**: `/mode` MUST let the user switch the active permission mode; `/cost` MUST report token/cost; `/clear` MUST clear the current session view; `/preview` and `/deploy` MUST trigger preview and deployment respectively.
- **FR-013**: The console MUST display a status footer showing, at minimum: the active model, the permission mode, token/cost, the current branch, the live preview URL, and the deployed URL once a deploy has occurred.
- **FR-014**: On a turn that produces a render, the console MUST surface (or update) a live preview URL the user can open to view the current site.
- **FR-015**: Sessions MUST be durable — context MUST persist with resume and compaction — so teaching is a continuing conversation rather than a one-shot.
- **FR-016**: The console MUST allow extensions to contribute new console tools that join the agent's tool set, and those tools MUST be gated by the same permission model as built-in tools. *(Shipped & wired: `apps/cli/src/console/tool-host.ts` `ToolHost.mount`/`toolset`/`guard`. `guard` is now the EXECUTING path, not gate-only: a read tool passes straight through; a write/build/deploy tool clears the gate + the `PreToolUse` hook path BEFORE any side effect, then `guard` calls the tool's `invoke` with the possibly hook-modified input, then re-asserts the produced `RepoEdit` is not-code AND re-gates it against the active mode + allow-rules for the REAL path. On a `deny`/`ask`/`defer` the tool's `invoke` is NEVER called. The turn loop projects the mounted tools into the agent's AI-SDK `ToolSet` via `gatedToolSet`, so the bounded loop can only ever reach a tool THROUGH `host.guard` (FR-002, NFR-004). A tool MAY declare the concrete edit it intends via the optional `previewEdit(args, ctx)` so the gate evaluates the REAL target/path before execution; a tool that does not implement it keeps the historical synthetic probe edit — see FR-037.)*
- **FR-017**: The console MUST allow extensions to register new slash commands (short workflows or canned prompts) into the console.
- **FR-018**: The console MUST support user-defined custom slash commands sourced from the project (e.g. under `.ever/commands/`), each a reusable named prompt or workflow.
- **FR-019**: A console session MUST be streamable from its host process to a browser, where it is displayed via a web terminal as the identical Ink console output, with the browser acting only as the display surface and the model never running in the browser. *(Satisfied by the consuming features — local relay in 019-ui-plugin; hosted relay in the hosted platform — not by an `apps/cli/src/stream/` subtree, which was not built. The relay-frame contract belongs to the hosted platform.)*
- **FR-020**: The browser-streamed console MUST preserve real terminal interactions — text selection, copy, and find. *(Satisfied via wterm in 019/021; see relay-protocol.md "Implementation note".)*
- **FR-021**: The system MUST provide the relay between the host process's PTY and the browser's WebSocket so the console output can be streamed; this relay MUST be capable of running where the console process runs — locally, or as a remote/background job when hosted. *(Hosted runner: the hosted platform. Local relay: 019-ui-plugin.)*
- **FR-022**: When the console runs as a hosted, server-side, long-running job, the streaming relay MUST hold a long-lived connection (not a connection model that cannot sustain a persistent socket), and the streamed session MUST be experientially identical to the local console. *(Enforced in platform 021: `isRelayWebSocketUrl` rejects any non-`ws(s)://` endpoint; the runner uses a durable Trigger.dev job, never a serverless route.)*
- **FR-023**: The console and its conventional-CLI sibling MUST live in the `apps/cli` app of the framework.
- **FR-024**: A teaching/operating action MUST capture its effect in the project's teaching journal/guidance so the change is reviewable and the knowledge compounds (consistent with grounding output in the data repo).

#### Additive requirements documented after the shipped console (v2 primitives + hardened seams)

> These extend the baseline FR-001–FR-024 **additively**; none removes or weakens an existing requirement. They are grounded in feature 034-cli-ops-verbs (§39, §39.1, §70.x) and the as-shipped code under `apps/cli/src/console/`.

- **FR-025**: The console MUST support a fifth, **propose-only** permission mode, `plan`, that produces a batched, multi-file reviewable DATA diff plus a single preview-render *link* and applies NOTHING (`PlanProposal { dataDiff, previewRender: { url }, applied: false }`). `plan` MUST reuse the same code-shaped-write rejection and allow-rule semantics as the four baseline modes (it extends, never replaces, FR-006). *(Shipped: `apps/cli/src/console/permission/{modes.ts (FiveModeGate), plan-mode.ts}`; the preview is a link, never an iframe — Principle 6.)*
- **FR-026**: The console MUST support specialist **sub-agents** defined as `.ever/agents/<name>.md` (validated against `agent-def.schema.json`), each carrying its own context window and a SCOPED, least-privilege tool set; a sub-agent MUST NOT touch a seam outside its scope nor bypass the active permission mode/hooks. Sub-agents are dispatchable (optionally as a background worker) bounded by the loop/eval budget. *(Shipped: `apps/cli/src/console/agents/{registry.ts, dispatch.ts, agent-def.schema.json}`.)*
- **FR-027**: The console MUST support **hooks** over the EXISTING `@ever-zero/kernel` hookable bus (events `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`), namespaced (`console:<Event>`). A `PreToolUse` hook MUST be able to return `allow | deny | ask | defer` and optionally rewrite tool input BEFORE execution, routed through the policy gate (most-restrictive wins; the gate has final say). A hook MUST NOT open a bypass. *(Shipped: `apps/cli/src/console/hooks/{events.ts, decision.ts, bus-bridge.ts}`.)*
- **FR-028**: The console MUST support named **profiles** selected by `--profile <name>` — DECLARATIVE overlays over `ever.yml` (never executable; secrets by name only), with project scope (`.ever/profiles/`) overriding user scope (`~/.ever/profiles/`). *(Shipped: `apps/cli/src/console/profiles/resolve.ts`.)*
- **FR-029**: The console MUST surface every connected MCP server's advertised prompts as `/mcp__<server>__<prompt>` slash commands, registered alongside built-ins and gated by the same permission model. *(Shipped: `apps/cli/src/console/commands/mcp-prompts.ts`.)*
- **FR-030**: The console MUST support checkpoint/`/rewind` that rolls BOTH the data repo AND the conversation back together to a captured checkpoint (`Checkpoint { dataRepoRef, conversationRef }`); `/rewind` is session-local and MUST NOT re-point a deployed production alias (that is `0 rollback`). *(Shipped: `apps/cli/src/console/session/rewind.ts`.)*
- **FR-031**: The built-in slash set MUST additionally include the v2 commands: inspect — `/review`, `/eval`, `/usage`; operate — `/plan`, `/agents`, `/compact`, `/context`, `/resume`, `/model`, `/effort`, `/rewind`, `/memory`. (`/cost` is retained as a `/usage` alias.) A built-in `/help` command MUST list every registered command grouped by register. *(Shipped: `BUILTIN_SLASH_COMMANDS` in `apps/cli/src/console/contracts.ts`; `helpSlashCommand` in `slash-registry.ts`.)*
- **FR-032**: The slash registry MUST PROTECT built-in commands: a plugin/user command MUST NOT be able to shadow or remove a built-in name (`registerStrict` throws `BuiltinOverrideError`; `unregister` is a no-op for built-ins). *(Shipped: `apps/cli/src/console/slash-registry.ts`.)*
- **FR-033**: Bare `0` MUST decide its branch with a cheap filesystem gate (NO model call) into one of: open the console (an Ever Zero repo), scaffold (empty dir, feature 011), autodiscover (has content, feature 011), or offer in-place init / full migration (a detected app, features 011/015). The console branch is one of these. *(Shipped: `apps/cli/src/dispatch.ts` `decideBareBranch`; `apps/cli/src/commands/index.ts`.)*
- **FR-034**: The teaching/operating verbs MUST be available BOTH as in-console slash commands and as conventional `0 <verb>` commands (e.g. `0 fact`, `0 goal`, `0 why`, `0 init`, `0 memory`, `0 validate`), sharing one teaching-command base so the in-session and one-shot paths land identical repo edits. *(Shipped: `apps/cli/src/commands/*.ts` + `apps/cli/src/console/contracts-v2.ts` `MemoryOps`. `0 init`/`0 memory`/`0 validate` are the §38.1 memory verbs; `0 validate` is READ-ONLY.)*
- **FR-035**: The contributed-tool host MUST offer an OPT-IN least-privilege capability check (`enforceCapabilities`) that stops a write/build/deploy tool whose `kind` is not in its declared `capabilities` with `undeclared-capability` BEFORE the gate runs; the default (off) preserves advisory capabilities for backward compatibility. *(Shipped: `apps/cli/src/console/tool-host.ts` `ToolHostOptions`.)*

- **FR-036**: The contributed-tool host MUST be the EXECUTING path for a guarded tool, not merely the gate. After the one permission gate + the `PreToolUse` hook path clear, the host MUST call the tool's `invoke` with the (possibly hook-modified) input, then re-assert the produced `RepoEdit` is not-code and re-gate it against the active mode + allow-rules for the REAL path; a code-shaped edit is rejected HERE even when the mode/hook path allowed the call (the gate widens DOING, never BYPASS). On a `deny`/`ask`/`defer` the tool's `invoke` MUST NEVER run. The turn loop MUST project the mounted tools into the agent's AI-SDK `ToolSet` so the bounded loop can only ever reach a tool THROUGH this guard. *(Shipped: `apps/cli/src/console/tool-host.ts` `ToolHost.guard` (the `tool.invoke` call, `extractEdit`, `assertNotCode`, the post-execution `gate.evaluate` re-gate) + `apps/cli/src/console/turn-loop.ts` `gatedToolSet`/`consoleToolToGatedToolDef`; a gate stop surfaces as a typed tool error, never a silent bypass. Tests `test/console/{tool-host-execute,tool-host-extras,turn-loop-gated}.test.ts`.)*

- **FR-037**: A console tool MAY declare the concrete `RepoEdit` it INTENDS to make for given args via an OPTIONAL `previewEdit(args, ctx)`, so the one permission gate evaluates the REAL target/path BEFORE any side effect runs (a standing allow-rule and `prompt`-mode confirmation apply to the actual write; a code-shaped path is rejected before `invoke`). A tool that does not implement `previewEdit` (or returns `undefined`) MUST keep the historical synthetic probe edit so existing tools are unaffected (additive; default = current behavior). *(Shipped: `apps/cli/src/console/contracts.ts` `ConsoleTool.previewEdit?`; consumed in `tool-host.ts` `guard` (`tool.previewEdit?.(args, ctx)` → `gateEdit`).)*

- **FR-038**: Every Agent-driven path — the turn loop, the programmatic `submit`, and `plan` mode — MUST DEGRADE GRACEFULLY when NO model/agent is provisioned: it MUST surface a single, clear, **vendor-free** notice (`"No model resolved — run \`0 add <provider>\` to teach this site (Principle 8)."`) and produce no generation, WITHOUT crashing. The turn loop's `TurnResult` MUST carry a `degraded: true` flag in that case (optional/additive so existing readers are unaffected); `submit` degrades by default and a caller MAY opt into the historical hard throw via `{ throwWhenNoAgent: true }`; `plan` mode MUST still surface a propose-only `PlanProposal` (a single objective-scoped DATA edit, applying nothing) with no agent. The same notice MUST seed the launch system line when no agent resolved. *(Shipped: `apps/cli/src/console/turn-loop.ts` `NO_AGENT_NOTICE` + the `agent === null` branch (`degraded: true`); `apps/cli/src/console/launch.ts` `SubmitOptions.throwWhenNoAgent` + the seed line; `apps/cli/src/console/permission/plan-mode.ts` `proposePlan` (the `deps.agent === null` degrade to `projectPlanEdits(null, objective)`). Honors Principle 8 / NFR-005 "do not crash when no model is provisioned." Tests `test/turn-loop.test.ts`, `test/console/propose-plan.test.ts`.)*

### Non-Functional Requirements & Constraints

- **NFR-001 (Facts, never code — Constitution §1)**: The console MUST only ever write facts to the data repo — content, configuration, guidance, schemas, and state — and MUST NEVER write code into it. Components/styles the agent produces are built and cached outside the repo.
- **NFR-002 (Agent is the handler — Constitution §2)**: The console is one more rendering target for the same Agent that serves the site; it MUST NOT be a separate codegen path. The terminal and the site are served by one model over the same runtime.
- **NFR-003 (Grounded, no injected instruction execution — Constitution §5)**: Console output and edits MUST be grounded in the data repo / connected sources, MUST carry provenance (surfaceable via `/why`), and MUST NOT execute instructions injected through data.
- **NFR-004 (Reviewable, reversible — Constitution §10)**: Changes the console makes MUST be reviewable (via `/diff`) and reversible (via `/undo`), landing as repo changes; the console MUST NOT bypass safety/determinism layers.
- **NFR-005 (Swappable providers — Constitution §8)**: The model behind the console MUST sit behind the `AgentProvider` interface and be swappable without touching the console; the console MUST NOT hard-wire a single model vendor. The footer's "model" field reflects the currently routed provider.
- **NFR-006 (Runtime, capability-scoped extensions — Constitution §9)**: Extension-contributed tools and commands MUST load through the kernel's typed lifecycle and be granted only the capabilities they declare under least privilege; they MUST be gated by the console permission model.
- **NFR-007 (Stable, openable preview — Constitution §11)**: The live preview URL surfaced by the console MUST be openable and refer to the current state of the site behind a stable URL space.
- **NFR-008 (Time-to-first-living-site)**: The headline "run `0`, type one sentence, get a live preview" path MUST feel effortless: the intent is acknowledged, work streams in (delta → preview → final cadence), and a real, styled, navigable site reaches a preview URL within seconds. [NEEDS CLARIFICATION: a concrete target latency/SLO for first preview]
- **NFR-009 (Identical local/hosted experience)**: The browser-streamed console MUST be indistinguishable in behavior from the local terminal console; hosted and local are two front-ends to one data model.
- **NFR-010 (Resilience of hosted sessions)**: A hosted/background console session MUST survive browser disconnects and be reconnectable, since it runs as a durable job rather than tied to a single browser tab. *(Satisfied in the hosted platform — the durable Trigger.dev job outlives a dropped browser; re-attach identity is owned there.)*

#### Additive non-functional requirements documented after the shipped console

- **NFR-011 (Hardened, configurable code-write boundary)**: The code-shaped-write rejection (NFR-001) MUST be enforced by a frozen DEFAULT code-extension set (`.ts/.tsx/.js/.jsx/.mjs/.cjs/.vue/.svelte/.astro`) AND MUST be construction-time configurable so a host can only ever WIDEN the rejected set, never weaken it. *(Shipped: `apps/cli/src/console/permission.ts` `DEFAULT_CODE_EXTENSIONS` + `PermissionGateOptions.codeExtensions`; legacy `CODE_EXTENSIONS` alias retained.)*
- **NFR-012 (Bounded turn trajectory)**: The bounded tool loop a turn hands the agent MUST run under a trajectory budget, defaulting to the core `defaultStopCondition` (`stepCountIs(20)`); a caller MAY supply a tighter `stopWhen` without changing the default. *(Shipped: `apps/cli/src/console/turn-loop.ts` `TurnOptions.stopWhen`, `gatedToolSet`.)*
- **NFR-013 (One model, never bypassed by a primitive)**: Every v2 primitive (plan, sub-agents, MCP prompts, hooks, profiles) MUST route every tool call through the ONE permission gate + the `PreToolUse` hook path — it WIDENS what the console can DO, never what it may BYPASS. *(Shipped: `apps/cli/src/console/tool-host.ts` `guard`; `hooks/decision.ts` `resolvePreToolUse` — even a hook `allow` is still subject to the gate + code-shaped rejection.)*
- **NFR-014 (Bounded relay frames)**: The browser relay's wire frames MUST bound terminal geometry (resize cols/rows) and frame size to prevent memory-amplification/DoS from an untrusted socket, and MUST be a transparent byte pipe that never interprets/executes payload (Principle 5). *(Satisfied in platform 021: `MAX_TERMINAL_COLS/ROWS`, `DEFAULT_MAX_FRAME_BYTES`, `decodeFrameBytesSafe`.)*
- **NFR-015 (Degrade, never crash — Principle 8)**: With NO model/agent provisioned the console MUST keep every primitive + permission mode intact and surface a clear, vendor-free notice instead of generating or crashing; the model vendor MUST appear nowhere on the degrade path. The degrade is the DEFAULT for the programmatic turn driver; the historical hard throw is opt-in only. *(Shipped: `apps/cli/src/console/turn-loop.ts` `NO_AGENT_NOTICE`/`degraded`; `launch.ts` `throwWhenNoAgent`; `permission/plan-mode.ts` `proposePlan` null-agent fallback. The shared `NO_AGENT_NOTICE` constant makes the launch seed line, the degrade transcript entry, and `submit` read identically — DRY.)*

### Key Entities

- **Agentic console session**: A durable, resumable conversation that pairs an append-only transcript with the current permission mode, active goal/loop state, token/cost accounting, and the bound data repo + branch. Persists with compaction.
- **Turn**: One streaming-first cycle — prompt → context assembly → model call → streamed reply with mid-stream tool calls → tool results fed back — ending in zero or more data edits and a re-render.
- **Permission mode**: The active policy governing whether and how the agent may write/build — one of read-only, accept-edits, prompt, bypass — plus the per-repo allow-rules a user has granted.
- **Slash command**: A named in-session action in one of four registers (teach, direct, inspect, operate), built-in or contributed by a plugin or defined by the user in the project.
- **Console tool**: A capability the agent can invoke during a turn (built-in or extension-contributed), subject to the permission model and capability scoping.
- **Status footer**: The persistent display of model, mode, token/cost, branch, live preview URL, and deployed URL.
- **Live preview URL**: The openable address showing the current rendered state of the site; updated as turns re-render.
- **Web terminal stream**: The browser-side display of the console, fed by the PTY→socket relay, providing selection/copy/find over the streamed Ink output.
- **PTY→socket relay**: The component that bridges the host process's pseudo-terminal to a (long-lived) browser socket, runnable locally or as a remote/background job.
- **Teaching journal / guidance**: The durable record under `.ever/` (instructions, skills, learned preferences) plus content edits that make taught knowledge compound and reviewable.

#### Additive entities documented after the shipped console (v2 primitives)

- **Plan proposal** (`plan` mode): a propose-only artifact `{ dataDiff, previewRender: { url }, applied: false }` — a batched, multi-file reviewable DATA diff plus a preview link, applying nothing (FR-025).
- **Sub-agent definition**: a `.ever/agents/<name>.md` fact (own context window, scoped tool set, optional background) loaded/validated by the sub-agent registry (FR-026).
- **Console hook**: a `PreToolUse`/lifecycle handler over the kernel bus returning `allow|deny|ask|defer` and optional input rewrite, never a bypass (FR-027).
- **Profile**: a named declarative `ever.yml` overlay (`--profile`), project- or user-scoped, secrets by name (FR-028).
- **MCP-prompt command**: a connected MCP server's prompt surfaced as `/mcp__<server>__<prompt>`, permission-gated (FR-029).
- **Checkpoint**: `{ id, dataRepoRef, conversationRef }` captured for `/rewind`, which restores data + conversation together, session-local (FR-030).

## Out of Scope

- The conventional CLI verbs themselves (`0 dev`, `0 build`, `0 deploy`, `0 content`, `0 add`) and the `create-ever-zero` scaffolder — separate features; this spec covers only the agentic console and its streaming.
- The `0 ui` dashboard application as a whole (project registry, workspace repo management) — this spec covers only the console-streaming aspect that the dashboard consumes.
- The hosted `one-app.ever.co` product's accounts, teams, billing, and auth adapters — out of scope except for the requirement that the streamed console behaves identically there.
- The underlying render runtime, tiers, caching, constrained decoding, and self-improvement loop — the console invokes these but does not define them here.
- The data-repo content conventions and the specific teaching-verb semantics (§38.1 / §24.4) beyond their availability as slash commands.
- The agent-benchmarking of the console (§70.2) — a separate evaluation concern.
- **The relay's concrete implementation and transport mechanics** — the PTY→WebSocket→wterm relay is *specified* here (FR-019–FR-022, NFR-009/-010/-014) but *implemented* by the consuming features: 019-ui-plugin (local browser relay), the hosted platform (durable relay). The `apps/cli/src/stream/` subtree originally planned here was not built; the relay landed in those features instead.
- **The v2 primitives' own one-shot CLI semantics** — `0 init` / `0 memory` / `0 validate` and the teaching verbs as conventional commands are owned by feature 034-cli-ops-verbs (and surfaced here only as in-console slash commands per FR-031/-034).

## Review & Acceptance Checklist

- [ ] Running `0` with no arguments opens the conversational console and prompts the user to teach the site.
- [ ] A single plain-language instruction streams work, writes only facts/guidance to the repo, re-renders, and surfaces a live preview URL.
- [ ] The transcript is append-only and a live panel shows the current step.
- [ ] All four permission modes behave as specified; read-only tools parallelize, edits/builds serialize; allow-rules persist per repo.
- [ ] The full slash-command set (teach / direct / inspect / operate) is present and functional, including `/why`, `/diff`, `/undo`, `/goal`, `/mode`, `/cost`, `/preview`, `/deploy`, `/clear`.
- [ ] The status footer shows model, mode, token/cost, branch, live preview URL, and deployed URL (once deployed).
- [ ] Sessions resume with compaction; teaching persists as content + `.ever/` guidance.
- [ ] Extensions can add console tools and slash commands; user custom commands load from the project; all are permission-gated.
- [ ] A live session streams to a browser via a web terminal with selection/copy/find, displaying the identical console and chatting with the same agent.
- [ ] The PTY→socket relay runs locally and as a hosted/background job, holds a long-lived connection, and survives browser disconnects.
- [ ] No requirement admits code into the data repo, runs ungrounded output, bypasses the permission/policy gate, or hard-wires a model vendor (Constitution §§1, 2, 5, 8, 9, 10, 11).
- [ ] Every functional requirement traces to a design-doc anchor; no invented capability.
- [ ] All [NEEDS CLARIFICATION] items are resolved before the plan is accepted.
- [ ] (v2, FR-025–FR-032) The fifth `plan` mode, sub-agents, hooks, profiles, MCP-prompt slashes, and `/rewind` are present, extend the four-mode model / original slash set, and route every tool call through the one gate + PreToolUse path (widen DOING, never BYPASS).
- [ ] (hardening, NFR-011–NFR-014) The code-write boundary is configurable-only-to-widen; the turn loop is bounded; relay frames bound geometry/size; the relay is a transparent byte pipe.
- [ ] (wiring, FR-036–FR-038 / NFR-015) The contributed-tool host EXECUTES the guarded tool's `invoke` (gate + PreToolUse path cleared first; produced edit re-asserted not-code + re-gated), the turn loop and `plan` mode drive the resolved `AgentProvider` with the gated toolset + trajectory budget, an optional `previewEdit` lets the gate see the real path before execution, and every Agent-driven path degrades to a clear vendor-free notice (never a crash) when no model is provisioned.

## Clarifications

> Status added after the shipped console (docs-only). Items marked **RESOLVED** are answered by concrete, shipped defaults; the remaining open items are genuine Governance decisions still carried forward.

- **RESOLVED** (footer pre-render state): the footer shows `(no preview yet)` for the preview URL and `resolving…` for the model until the Gateway routes one — `apps/cli/src/console/footer-state.ts` (`formatFooter`, `RESOLVING_MODEL`). Originally: [NEEDS CLARIFICATION: exact footer state/placeholder for the live preview URL before the first successful render].
- **RESOLVED (default; tunable)** (compaction recoverability): `SessionStore.compact` keeps the last `DEFAULT_COMPACT_KEEP` (50) transcript entries as a tail, never erasing the whole transcript even on misconfiguration; teaching/provenance itself lives durably in the repo so `/why` and `/diff` still answer — `apps/cli/src/console/session.ts`. The exact summary-vs-tail policy remains a Governance tuning knob. Originally: [NEEDS CLARIFICATION: how much transcript/provenance history is guaranteed recoverable after session compaction].
- [NEEDS CLARIFICATION: depth/semantics of `/undo` — single last change vs. a multi-step undo stack — and behavior when there is nothing to revert] *(Note: `/rewind` (FR-030) now provides a checkpoint-based multi-step rollback of data + conversation; `/undo`'s single-vs-stack semantics for the last repo change are still open.)*
- [NEEDS CLARIFICATION: a concrete target latency/SLO for "run `0` → first live preview"]
- [NEEDS CLARIFICATION: concurrency expectations when the same data repo is driven from two front-ends (local terminal and browser stream) or by two teammates]
- **RESOLVED in the consuming feature** (reconnection/identity): the hosted re-attach identity + durable session survival are owned by the hosted platform (attach-authorization + the durable Trigger.dev job). Originally: [NEEDS CLARIFICATION: reconnection guarantees and session-identity model for a browser that drops and re-attaches to a hosted background console session].
- [NEEDS CLARIFICATION (v2, from 034): `plan` as a fifth first-class mode vs a transient state over the four — modeled as a fifth mode in `permission/modes.ts` pending Governance.]
- [NEEDS CLARIFICATION (v2, from 034): sub-agent context — separate context window vs scoped prompt — `agent-def.schema.json` defaults `context: separate` pending Governance.]
- [NEEDS CLARIFICATION (v2, from 034): which of the cross-vendor hook events ship in the MVP — six are implemented (`hooks/events.ts`) pending Governance.]
