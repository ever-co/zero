# Phase 0 Research — The agentic 0 console (Ink + wterm)

**Feature**: `006-cli-console` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §38 / §38.1 /
§38.2 (two CLIs in one binary; teaching verbs; loops & workflows), §39 / §39.1 (the agentic
console; slash commands), §40 (a CLI that extensions extend), §43 + Listing 15 (the TS
reference stack; the monorepo, `apps/cli`), §67 (the web terminal & PTY relay), §68
(one-app.ever.co server-side console), Appendix H (a working console session), and Appendix
L.1–L.4 (the decided MVP stack). Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]`.

> **Implementation alignment (added after the shipped console; docs-only, additive).** The decisions
> below are sound and were honored, with these as-shipped notes (full list in "Known gaps /
> follow-ups & alignment" at the end):
> - **D1**: shipped on **Ink 5** (not Ink 7); root tree via `React.createElement` (no JSX). The
>   streaming turn loop is now **wired to the resolved `AgentProvider`** — `turn-loop.ts` `runTurn`
>   drives `agent.stream` and hands it the GATED toolset (`gatedToolSet`, each tool's `execute` routed
>   through `host.guard`) bounded by `resolveStopCondition(stopWhen)` (default `stepCountIs(20)`). The
>   mid-stream tool mechanics live in the 007 `ToolLoopAgent` adapter behind `AgentProvider.stream`
>   (TODO(M2) in code). The contributed-tool host now **EXECUTES** the guarded tool (not gate-only),
>   and every Agent-driven path **DEGRADES GRACEFULLY** with no model (shared `NO_AGENT_NOTICE`,
>   Principle 8). See D12's "Wiring" note + spec FR-036–FR-038 / NFR-015.
> - **D9 + D11 (relay + PTY host)**: the relay was NOT built in `apps/cli/src/stream/`; it landed in
>   the consuming features (019-ui-plugin local; the hosted platform), where the PTY-host
>   decision now lives. The relay-frame contract is in platform 021.
> - **D7 (sessions)**: shipped as `.ever/sessions/<id>.json` + `DEFAULT_COMPACT_KEEP = 50`; the
>   "committed artifact vs local cache" clarification is answered (local cache), unstorage TODO(M2).
> - The console additionally gained feature **034**'s v2 primitives (fifth `plan` mode, sub-agents,
>   hooks, profiles, MCP-prompt slashes, `/rewind`) — a new decision **D12** records them.

---

## D1 — TUI: Ink 7 over the AI SDK `ToolLoopAgent`

**Decision.** The console is an Ink (React-for-terminal) app driven by the Vercel AI SDK 6
`ToolLoopAgent`. The render tree is small — an append-only transcript, a live step panel, a
status footer, and a prompt line — and the real work is the model plus the data repo. The
turn loop is streaming-first: assemble context → call the model → stream the reply →
dispatch tool calls mid-stream → feed results back until the turn is done.

**Rationale.** §39: "Running bare `0` opens a terminal UI built with Ink (React for the
terminal) over the AI SDK
agent loop … the streaming-first loop … (the AI SDK ToolLoopAgent)." §24.5: the TUI "is itself
a small React tree … the terminal is just another rendering target." Appendix L.4 Table 37:
"oclif + Ink … Ink (React TUI) for the agentic console (§39)." Ref §43 footnote 1 (Ink),
footnote 3 (AI SDK 6).

**Alternatives considered.** Clipanion + raw Ink (the explicit Appendix L.4 alternative);
citty "if cold-start matters" (§43 Table 21) — both lost to the Ink/oclif pairing that matches
the familiar terminal-agent idiom. A bespoke ANSI renderer — rejected: reinvents Ink.

---

## D2 — Bare `0` dispatch: one oclif binary, two faces

**Decision.** The `0` binary is a single oclif program. Invoked with **no arguments** it
mounts the Ink console; invoked with a verb (`dev`, `build`, `deploy`, `content`, `add`, …)
it routes to the conventional command. The console is not a separate generator — it drives the
same resolved `AgentProvider` the site uses.

**Rationale.** §38: "Run `0` with no arguments and you chat with your site, the way `claude`
opens Claude Code … built on oclif, the one mainstream Node CLI framework with a real
third-party plugin system (dynamic command loading, topic routing, runtime
`plugins:install`)." §43 Listing 15: `cli — the 0 binary (oclif verbs) + the Ink agentic
console`. Constitution Principle 2: the console MUST NOT be a separate codegen path.

**Alternatives considered.** A second binary for the console — rejected: the doc puts both
faces in one binary (§38). A non-oclif router — rejected: oclif's runtime plugin model is
exactly what lets §40 extensions add `0 <topic>:<cmd>` with no core change.

---

## D3 — Permission model: four modes, one gate, parallel reads / serial edits

**Decision.** A four-mode state machine — **read-only**, **accept-edits** (auto-apply data
edits + rebuild), **prompt** (confirm each write), **bypass**. Every
write/build passes a single gate. Read-only tools may run in parallel; edits and builds run
sequentially. Allow-rules the user grants ("always allow X for this repo") persist per repo
across sessions and sessions resume into the last mode.

**Rationale.** §39: "A permission model: read-only, accept-edits
(auto-apply data edits + rebuild), prompt (confirm each write), bypass. Read-only tools run in
parallel; edits and builds run sequentially; allow-rules persist per repo." Satisfies
FR-006/FR-007/FR-008. The gate is the choke point that also enforces Principle 1 (no code into
the repo) and NFR-006 (contributed tools gated identically).

**Alternatives considered.** A binary allow/deny without modes — rejected: the doc names four
explicit modes. Per-session (non-persisted) allow-rules — rejected: the doc says "persist per
repo." Edge case handled: declining a `prompt`-mode confirmation must stop the pending write
**cleanly**, leaving no half-applied repo state.

---

## D4 — Edits land as data + guidance + journal, never code

**Decision.** Each turn maps intent to a repo edit and a re-render. Facts and corrections become
**content** files (Markdown/YAML/JSON); preferences, rules, and tone become **lasting guidance**
under `.ever/` (`instructions.md`, `skills/`); every teaching command is appended in order to the
**teaching journal** `.ever/journal/`. Components/styles the agent produces are built and cached
**outside** the repo. The console never writes a hand-written component into the repo.

**Rationale.** §39: "Every tool the console runs edits data in the repo (§24.4) and re-renders
— never a hand-written component. What you teach becomes content (data) and lasting guidance
(skills / instructions under `.ever/`, §13)." §38.1: "Facts and corrections become content;
preferences, rules, and tone become durable guidance under `.ever/`. … Every teaching command
… is appended, in order, to a teaching journal in the data repo (`.ever/journal/`)." Appendix H
shows the literal writes (`content/home.md`, `.ever/instructions.md`, `.ever/skills/…`).
Constitution Principle 1.

**Alternatives considered.** Writing generated components into the repo for caching — rejected
outright: that admits code into the data repo (Principle 1). A database for facts — rejected:
facts live in Git; the repo "reads like a description of the business."

---

## D5 — Slash commands: one registry, four registers, three sources

**Decision.** A single slash-command registry serves four registers — **teach** (`/fact`,
`/correct`, `/forget`, `/prefer`, `/always`, `/never`, `/tone`, `/learn`, `/connect`), **direct**
(`/goal`, `/loop`, `/workflow`), **inspect** (`/why [url]`, `/sources`, `/diff`, `/undo`), and
**operate** (`/preview`, `/deploy`, `/eval`, `/mode`, `/cost`, `/clear`) — from three sources:
built-in, plugin-contributed, and user-defined in `.ever/commands/`. All are permission-gated.
Malformed slash input is rejected with guidance, never silently sent as a prompt.

**Rationale.** §39.1 enumerates exactly these four registers and their commands, plus "Your own
— custom slash commands in `.ever/commands/` (or contributed by a plugin, §40): a named prompt
or workflow you reuse." §39: "/preview, /deploy,
/content, /mode, /cost, /clear, plus any a plugin contributes." Satisfies FR-009 through FR-012,
FR-017, FR-018. The teaching slashes are the §38.1 verbs in-session.

**Alternatives considered.** Hard-coding only built-ins — rejected: §40 requires plugin and
user contribution. Treating malformed `/x` as free text — rejected by the spec edge case
(predictable rejection required).

---

## D6 — Contributed tools via the kernel + MCP, least-privilege, same gate

**Decision.** Extensions contribute console tools as AI-SDK `tool()` definitions **or** as an
MCP server (so a tool may be written in any language). They join the agent's tool set through
the kernel's typed lifecycle and capability registry, are granted only the capabilities they
declare (`needs`, least privilege), and pass the **same** permission gate as built-in tools.
A contributed tool cannot perform a write the active mode would block.

**Rationale.** §40: "New console tools — an extension exports AI-SDK `tool()` definitions (or
an MCP server, so tools can be written in any language) that join the agent's tool set, gated
by the permission system. This is how `0 add graphql` lets the console wire a GraphQL API …"
Discovery uses the `@ever-zero/plugin-NAME` manifest the kernel reads (§31/§40). Appendix L.4:
`@modelcontextprotocol/sdk` is the MCP choice. Satisfies FR-016, NFR-006; honors Principle 9.

**Alternatives considered.** A bespoke tool-plugin format — rejected: the doc reuses AI-SDK
`tool()` + MCP + the kernel manifest. Trusting contributed tools — rejected: §33/§40 hold them
to least privilege and the same gate (the spec's "elevated capability" edge case).

---

## D7 — Durable sessions: conversation on unstorage, teaching in the repo

**Decision.** The **conversation** (turns, append-only transcript, current mode, active goal,
token/cost, bound repo + branch) persists in a durable session store over `unstorage` so a
session resumes with compaction rather than restarting. **Teaching** persists separately and
durably *in the repo* (content, `.ever/instructions.md`, `.ever/skills/`, `.ever/journal/`),
because that is a fact about how the site was taught and is replayable (`0 replay`). After
compaction, `/why` (provenance) and `/diff` (pending changes) must still answer.

**Rationale.** §39: "Durable sessions. Context persists with resume and compaction, so teaching
the site is a continuing conversation, not a one-shot." §38.1: the teaching journal is "facts
about how the site was taught … versioned and reviewable" and replayable. Appendix L.1/L.4:
unstorage is the one KV API across memory/FS/Redis/KV, already in Nitro. Keeping the
conversation store distinct from repo facts honors Principle 1 (no code/transient chat in the
facts repo) while keeping teaching durable in Git.

**Alternatives considered.** Storing the whole transcript in the repo — partially rejected: the
*teaching journal* belongs in the repo, but the raw conversation/UI state does not pollute the
facts repo. A database — rejected: unstorage is the chosen store; facts stay in Git.
`[NEEDS CLARIFICATION: whether a committed `.ever/sessions/` artifact backs resume, and exactly
how much transcript/provenance survives compaction.]`

---

## D8 — Browser display: wterm, no iframe, model never in the browser

**Decision.** The browser displays the console via **wterm** (Vercel Labs' WASM/DOM web
terminal — a generic WebSocket byte-stream client) rendering the identical Ink output with real
selection, copy, and find. The browser is **only the screen**; the model never runs in it. No
iframe is used.

**Rationale.** §67: "its terminal output is streamed to the browser and rendered by wterm
(Vercel Labs' WASM/DOM web terminal — a generic WebSocket byte-stream client that shows the Ink
TUI with real selection / copy / find). … the browser is only the screen." §68 reuses the same
wterm. Appendix L refs #6 (github.com/vercel-labs/wterm). Satisfies FR-019/FR-020; honors
Principle 6 (no iframes — wterm is a WASM/DOM terminal, not an iframe).

**Alternatives considered.** xterm.js — a viable terminal emulator but the doc specifically
names wterm as a byte-stream client paired with the relay; recorded as the next-best. An iframe
embed — forbidden by Principle 6.

---

## D9 — The relay: a small Ever Zero-owned PTY ↔ socket bridge, long-lived, runnable as a job

**Decision.** Ever Zero supplies a small relay that bridges the host process's pseudo-terminal (PTY)
to a long-lived WebSocket the browser's wterm connects to. It runs where the console runs:
locally for `0 ui`, or as a **durable background job** (e.g. Trigger.dev) when hosted. The
hosted relay lives on the job or a durable WebSocket service — **never** a plain serverless
route, which cannot hold a long-lived socket. The host session survives a browser disconnect
and is reconnectable.

**Rationale.** §67: "Ever Zero supplies the small relay between the process's PTY and the socket; the
browser is only the screen." §68: "Ever Zero owns the relay from the job's PTY to the browser socket;
it lives on the job or a durable WebSocket service, not a plain serverless route (which cannot
hold a long-lived socket)." §41A/§68: hosted runs as "a durable background job (e.g.
Trigger.dev)." Satisfies FR-021/FR-022, NFR-009/NFR-010.

**Alternatives considered.** A serverless WebSocket route — explicitly rejected by §68 (cannot
hold a long-lived socket). SSE-only streaming — rejected: loses the bidirectional input wterm
needs. `[NEEDS CLARIFICATION: the reconnection/session-identity model for a dropped browser
re-attaching to the hosted background session.]`

---

## D10 — Model swappability surfaces at the footer

**Decision.** The console never names a model vendor. It calls the resolved `AgentProvider`
(feature 007), routed hosted-first through the AI Gateway with failover; the status footer's
"model" field reflects whatever the Gateway currently routed (and its fallback).

**Rationale.** §39: the footer shows "the model, mode, token/cost, branch, and the live preview
URL." Appendix H shows `model anthropic>openai` — the primary-and-fallback routing surfaced
live. Appendix L.2: AI SDK 6 + AI Gateway, hosted-first; the Agent is swappable behind
`AgentProvider`. Constitution Principle 8 / NFR-005: swap the model without touching the console.

**Alternatives considered.** Baking a vendor SDK into `apps/cli` — rejected: that hard-wires a
swappable provider (Principle 8, a review-blocking defect).

---

## D11 — PTY host library

**Decision (provisional).** Use `node-pty` to spawn/attach the console process inside a
pseudo-terminal as the byte source for the relay, on Node 24 (the authoring runtime).

**Rationale.** The doc names **wterm** (the browser terminal) and "the process's PTY" (§67) but
does **not** name the host-side PTY library. `node-pty` is the conventional, well-supported
choice for a Node PTY and matches the Node-24 authoring runtime (§43: the authoring tool stays
on Node).

**Alternatives considered.** A pure-JS PTY shim — weaker terminal fidelity. Running Ink without
a PTY (raw pipe) — rejected: loses the resize/selection fidelity wterm expects.
`[NEEDS CLARIFICATION: the design doc does not specify a PTY host library; node-pty is chosen
for runtime fit, not from the doc.]`

> **Alignment.** D9 (relay) and D11 (PTY host) MOVED with the relay implementation to the consuming
> features (019-ui-plugin local; the hosted platform). The 006 console core shipped without an
> in-`apps/cli` relay; these two decisions are owned and finalized there. D9's transport guarantees
> are concretely enforced in the hosted platform (`isRelayWebSocketUrl`, the durable Trigger.dev job).

---

## D12 — v2 console primitives (feature 034), layered additively on the 006 core

**Decision.** After the 006 core shipped, feature **034-cli-ops-verbs** layered the v2 console
primitives onto it, vendored at `apps/cli/src/console/contracts-v2.ts`: a fifth **propose-only `plan`**
permission mode (`permission/{modes.ts (FiveModeGate), plan-mode.ts}`); **specialist sub-agents** under
`.ever/agents/` (`agents/{registry.ts, dispatch.ts, agent-def.schema.json}`); **console hooks** over the
existing kernel bus (`hooks/{events.ts, decision.ts, bus-bridge.ts}`); named **`--profile` overlays**
(`profiles/resolve.ts`); **MCP-prompt slashes** `/mcp__<server>__<prompt>` (`commands/mcp-prompts.ts`);
**checkpoint/`/rewind`** of data + conversation together (`session/rewind.ts`); and the expanded slash
set + built-in `/help` (`slash-registry.ts`). Each primitive WIDENS what the console can DO; none opens
a BYPASS — every one routes through the one permission gate + the `PreToolUse` hook path.

**Rationale.** §39/§39.1 (five-mode model, `/plan`, `/agents`, `/mcp__…`, `/rewind`), §38.1/§38.2
(teaching/memory verbs, `.ever/agents/`), §70.2 (the console capabilities — Plan / Sub-agents / Hooks /
Profiles / Memory rows), §70.4 (extends at runtime, governed by the one permission model). The 006
four-mode gate and original slash set are reused verbatim by the five-mode gate and the extended
registry — extension, not replacement (Principle 9, NFR-013).

**Alternatives considered.** A parallel hook bus — rejected: hooks register on the EXISTING
`@ever-zero/kernel` `hookable` (NFR-005). Replacing the four-mode gate — rejected: `FiveModeGate` reuses it.

**Wiring (now real, not a stub).** The console core is end-to-end wired:
- **The contributed-tool host EXECUTES the guarded tool** (`tool-host.ts` `guard`), it is no longer
  gate-only: read tools pass through; write/build/deploy clear the gate + the `PreToolUse` hook path
  (`hooks/decision.ts` `resolvePreToolUse`) BEFORE any side effect, then `guard` calls `tool.invoke`
  with the possibly hook-modified input, then re-asserts the produced `RepoEdit` is not-code AND
  re-gates it for the REAL path. A `deny`/`ask`/`defer` means `invoke` never runs (FR-036). An
  optional `ConsoleTool.previewEdit` lets the gate see the concrete edit before execution (FR-037).
- **The turn loop drives the resolved `AgentProvider`** (`turn-loop.ts` `runTurn`) and projects the
  mounted tools into the agent's AI-SDK `ToolSet` via `gatedToolSet` so the bounded loop can only
  reach a tool THROUGH `host.guard`; bounded by the §9.1 budget (FR-002, NFR-004/-012).
- **`plan` mode drives the Agent** (`permission/plan-mode.ts` `proposePlan` → `agent.generate`) to
  produce the batched DATA diff, surfacing a propose-only `PlanProposal` (applies nothing; FR-025).
- **Graceful degrade with no model** (Principle 8, FR-038/NFR-015): a shared vendor-free
  `NO_AGENT_NOTICE`; `runTurn` returns `degraded: true`, `submit` degrades by default
  (`throwWhenNoAgent` opt-in), `proposePlan` falls back to a single objective-scoped data edit — no
  crash, no model vendor on the degrade path.

---

## Known gaps / follow-ups & alignment (added after the shipped console)

Docs-only observations recorded here (no code edited in this pass). None is a code defect; they are
scope/location alignments and open Governance items.

1. **Relay not in `apps/cli/src/stream/`.** The PTY→WebSocket→wterm relay (FR-019–FR-022) was not
   built in this app; it lives in 019-ui-plugin (local) and the hosted platform. The 006
   plan/tasks `stream/` references are superseded — annotated, not removed.
2. **Ink 5, not Ink 7** (`apps/cli/package.json`). Functionally fine; the version target in the plan
   is corrected to "Ink" with a shipped-version note.
3. **`builtin-tools.ts` is not a standalone module.** The built-in AI-SDK tool set is realized via the
   resolved provider's toolset + the gated `tool-host`; T034's `builtin-tools.ts` is folded into that
   path. (Follow-up only if a dedicated built-in tool module is later desired.)
4. **Custom `.ever/commands/` user slash commands** (FR-018) — the registry supports `source: 'user'`
   commands, but loading raw prompts from `.ever/commands/*.md` is a [NEEDS CLARIFICATION] in 034
   (open-q 4: ship alongside Skills?). Currently not in the built-in v2 set pending Governance.
5. **Several spec `[NEEDS CLARIFICATION]` are now answered by shipped defaults** — footer pre-render
   (`(no preview yet)`/`resolving…`), compaction tail (`DEFAULT_COMPACT_KEEP = 50`); see the updated
   list below.

---

## Open clarifications (carried from the spec, routed to Governance)

> Status added after the shipped console. RESOLVED items are answered by shipped defaults or by a
> consuming feature; the rest remain genuine Governance decisions.

1. **RESOLVED** Footer state/placeholder for the live preview URL **before** the first successful
   render — `(no preview yet)` + `resolving…` model (`footer-state.ts`).
2. **RESOLVED (default; tunable)** How much transcript/provenance survives **compaction** — the last
   `DEFAULT_COMPACT_KEEP` (50) entries as a tail; teaching/provenance lives in the repo (`session.ts`).
3. `/undo` depth/semantics — single last change vs. a multi-step stack — and the "nothing to
   revert" behavior. *(Partially mitigated by `/rewind`'s checkpoint stack; `/undo` semantics open.)*
4. A concrete first-preview latency SLO for "run `0` → first live preview" ("within seconds",
   §41, is not a number). **Still open.**
5. Concurrency/locking when the same data repo is driven from two front-ends (local terminal +
   browser stream) or by two teammates. **Still open** (owned by the data-plane / GitProvider).
6. **RESOLVED in the consuming feature** Reconnection guarantees + session-identity for a
   dropped-and-re-attached browser — owned by the hosted platform (attach-authorization + durable job).
7. **MOVED** The PTY host library — decided in the consuming features where the PTY runs.
8. *(v2, from 034)* `plan` as a fifth first-class mode vs a transient state; sub-agent context
   (separate vs scoped); which cross-vendor hook events ship in the MVP — modeled as five modes / six
   events / `context: separate` defaults pending Governance.
