# Implementation Plan: The agentic 0 console (Ink + wterm)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the bare-`0` agentic console (Ink TUI over the AI SDK agent loop) and its
> browser-streaming relay (PTY → WebSocket → wterm), both living in `apps/cli`
> alongside the conventional CLI verbs. The conventional verbs (`dev`/`build`/`deploy`/
> `content`/`add`), `create-ever-zero`, the `0 ui` dashboard as a whole, and the hosted
> `one-app.ever.co` accounts/billing are **out of scope** (separate features 005, 011, 019).
> This feature consumes — it does not define — the render runtime, tiers, cache, the
> `AgentProvider` (feature 007), the kernel/plugin lifecycle (feature 001), and the deploy
> targets (feature 010). Everything traces to the design doc (§38/§38.1/§38.2, §39/§39.1,
> §40, §43 + Listing 15, §67, §68, Appendix H, Appendix L.1–L.4); nothing is invented.

> **Implementation alignment (added after the shipped console; docs-only, additive).** The console
> **core** shipped under `apps/cli/src/console/`, and is now **end-to-end wired, not a static
> scaffold**: `tool-host.ts` `guard` EXECUTES the cleared tool's `invoke` (gate + `PreToolUse` path
> first); `turn-loop.ts` `runTurn` drives the resolved `AgentProvider` with the GATED toolset bounded
> by the §9.1 budget; `permission/plan-mode.ts` `proposePlan` drives the Agent for the batched plan
> diff; and every Agent-driven path DEGRADES GRACEFULLY (a clear vendor-free notice, never a crash)
> when no model is provisioned (Principle 8). See the updated Progress section + spec FR-036–FR-038 /
> NFR-015. Some divergences from this plan are reconciled below without removing anything:
> - **Ink 5** is the shipped version (`"ink": "^5.0.0"` + React 18), not Ink 7 — the choice and
>   rationale are unchanged; only the major version differs.
> - **The relay (`apps/cli/src/stream/`) was not built here.** The PTY→WebSocket→wterm relay landed
>   in the consuming features — 019-ui-plugin (local) and the hosted platform. The relay rows
>   below remain the contract; their *implementation site* moved. See the corrected Project Structure.
> - **The console gained feature 034's v2 primitives** (a fifth `plan` mode, sub-agents, hooks,
>   profiles, MCP-prompt slashes, `/rewind`) — vendored at `apps/cli/src/console/contracts-v2.ts`.
>   These extend the four-mode model and the slash set; they do not replace them.
> - **Shipped filenames differ** from the planned tree (e.g. `app.ts` not `app.tsx` + a `components/`
>   dir; `slash-registry.ts` not `slash/registry.ts`; `session.ts` carrying the store inline). The
>   Project Structure section is annotated with the real paths.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34 + §43 Table 21: latest LTS, above Vite 8's floor; "TypeScript wins the MVP because the model, the web, the CLI (Ink), the AI SDK … live in one ecosystem." Constitution Principle 12: single complete TS runtime; Python/Rust deferred and MUST NOT fork the contract. The authoring tool (the console) stays on Node 24 even though the rendered site deploys to Bun/Deno/edge (§43: "the authoring tool stays on Node"). |
| Terminal UI | **Ink** (React for the terminal) — *shipped: Ink 5 + React 18 (`apps/cli/package.json`)* | Appendix L.4 Table 37 ("oclif + Ink … Ink (React TUI) for the agentic console (§39)") + §39: "a terminal UI built with Ink." §24.5/§43 footnote 1 (Ink). Alternative beaten: Clipanion + raw Ink (L.4); citty "if cold-start matters" (§43 Table 21). The TUI is "a small React tree" so the chrome stays thin (§24.5). *(Shipped: the root tree is built with `React.createElement` (no JSX) in `apps/cli/src/console/app.ts` so the package compiles under the shared tsconfig with no `jsx` option.)* |
| CLI routing / verbs sibling | **oclif** (verbs, flags, plugins) | Appendix L.4 Table 37 + §38: "built on oclif, the one mainstream Node CLI framework with a real third-party plugin system (dynamic command loading, topic routing, runtime `plugins:install`)." Bare `0` (no args) opens the console; the verbs are the sibling. oclif's runtime plugin model is what lets extensions add `0 <topic>:<cmd>` with no core change (§40). |
| Agent loop | **Vercel AI SDK 6 `ToolLoopAgent`** (behind `AgentProvider`) | §39: "over the AI SDK agent loop … the AI SDK ToolLoopAgent" — streaming-first prompt → context → model → mid-stream tool calls → results fed back. The console MUST NOT hard-wire a vendor: the model sits behind the `AgentProvider` interface (feature 007) so it is swappable; Appendix L.2 Table 35 (AI SDK 6 + AI Gateway, hosted-first). Constitution Principle 2 (Agent is the handler) + Principle 8 (swappable). |
| Web terminal (browser) | **wterm (Vercel Labs)** — WASM/DOM web terminal, generic WebSocket byte-stream client | §67 + §68 + Appendix L (refs list #6, github.com/vercel-labs/wterm): "rendered by wterm … shows the Ink TUI with real selection / copy / find." The browser "is only the screen"; the model never runs in it. FR-019/FR-020. |
| PTY ↔ socket relay | **Ever Zero-owned small relay** bridging the host process's pseudo-terminal to a long-lived WebSocket — *shipped in the CONSUMING features, not in `apps/cli`* | §67: "Ever Zero supplies the small relay between the process's PTY and the socket." §68: hosted, the relay "lives on the job or a durable WebSocket service, not a plain serverless route (which cannot hold a long-lived socket)." Runs locally or as a durable background job (e.g. Trigger.dev, §68). FR-021/FR-022. *(Alignment: the relay was delivered by 019-ui-plugin (local) and the hosted platform, NOT by an `apps/cli/src/stream/` subtree. The relay-frame contract is defined by the hosted platform, and so is the hosted runner. The PTY-host-library clarification therefore moved to those features; node-pty remains the conventional pick there.)* |
| Structured output (tool args / IR) | **AI SDK 6 `Output.object` + Zod (Standard Schema)** | Appendix L.2 Table 35 + L.3: tool calls and the render plan are typed; `generateObject` is deprecated in v6, partial-object streaming is supported (the delta → preview → final cadence, §2/§60). Constitution Principle 3: the *render* output recovers to determinism downstream — the console invokes that path, it does not bypass it. |
| Data plane (writes) | **Edits to data in the repo via the GitProvider data-plane** (`isomorphic-git` default) | §39: "Every tool the console runs edits data in the repo (§24.4) and re-renders — never a hand-written component." Content → content files; guidance → `.ever/instructions.md` / `.ever/skills/`; teaching → `.ever/journal/` (§38.1). Appendix L.4 Table 37 (isomorphic-git + Octokit). Feature 008 owns the provider; the console writes *through* it. |
| Session / state storage | **Durable session store** (`unstorage` target) — *shipped: in-memory + JSON-on-disk fallback under `.ever/sessions/`; unstorage is a documented TODO(M2)* | Appendix L.1/L.4: unstorage is the one KV API already in Nitro. §39: "Durable sessions. Context persists with resume and compaction." The transcript is append-only; teaching itself is **already** in the repo (`.ever/journal/`, content, instructions) per Constitution Principle 1 — the session store holds the *conversation* (turns, mode, goal, cost), never code or facts that belong in the repo. *(Shipped: `apps/cli/src/console/session.ts` `SessionStore` persists each session to `.ever/sessions/<id>.json` (a local cache, not committed teaching) and `compact` keeps the last `DEFAULT_COMPACT_KEEP` (50) entries; the original clarification — local cache vs committed artifact, and how much survives compaction — is answered by these defaults, with the unstorage backing still a TODO(M2).)* |
| Permission model | **Four modes** — read-only · accept-edits · prompt · bypass; per-repo allow-rules persisted | §39: "A permission model … Read-only tools run in parallel; edits and builds run sequentially; allow-rules persist per repo." FR-006/FR-007/FR-008. Extension tools are gated by the **same** model (§40, NFR-006). |
| Testing | **Vitest** (turn-loop, permission gating, slash dispatch, session resume/compaction, the v2 primitives) | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). M2 (§44) proves "the end-user authoring loop" — these are the tests that prove it. *(Shipped: Vitest only, Node environment, `apps/cli/vitest.config.ts`. The Ink tree is tested STRUCTURALLY in `test/console/app-tree.test.ts` WITHOUT mounting a terminal — `ink-testing-library` is deliberately **not** a dependency; the footer line is covered via `formatFooter` in `footer-format.test.ts`. The relay byte-stream contract test lives with the relay in platform 021 — `decodeFrameBytesSafe`/`parseRelayFrame` tests there.)* [NEEDS CLARIFICATION: the doc names no specific unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | **Authoring on Node 24**; the streamed-to-hosted case runs as a durable background job (Trigger.dev) | §43: dev/authoring runs best on Node 24. §68: hosted console is "a durable background job (e.g. Trigger.dev)." The console is an authoring surface, not the per-request render path — it must not be assumed serverless (the long-lived socket forbids a plain serverless route, §68). |
| Performance & constraints | **Time-to-first-living-site**: intent acknowledged, work streams in (delta → preview → final), a styled navigable site reaches a preview URL within seconds (§2/§41). Read-only tools parallelize; edits/builds serialize. Hosted stream is byte-for-byte identical to local; survives browser disconnect. | §41 "the killer demo … within seconds"; §39 parallelism rule; §67/§68 identical-experience + resilience. NFR-008/NFR-009/NFR-010. [NEEDS CLARIFICATION: a concrete first-preview latency SLO is not given in the doc.] |

**Key dependencies (direct, with WHY):**

- `ink` (v7) — the React-for-terminal renderer that draws the transcript, the live step panel, and the status footer (§39, Appendix L.4).
- `@oclif/core` — routes the bare-`0` invocation to the console and the verbs to their commands; provides the runtime plugin surface extensions hook into (§38, §40, Appendix L.4).
- `ai` (Vercel AI SDK 6) — the `ToolLoopAgent` streaming loop and `Output.object` structured output; invoked **through** the resolved `AgentProvider`, never as a baked vendor SDK (§39, Appendix L.2; feature 007).
- `wterm` (Vercel Labs) — the browser-side WASM/DOM terminal that renders the streamed Ink output with selection/copy/find (§67, Appendix L refs #6).
- A PTY host (conventionally `node-pty`) + a WebSocket server — the Ever Zero-owned relay; byte-stream only, no model in the browser (§67, §68). [PTY lib is a Phase-0 decision — see research.md.]
- `@ever-zero/kernel` + `@ever-zero/plugin` (workspace) — to register extension-contributed console tools (AI-SDK `tool()` defs or an MCP server) and slash commands through the typed lifecycle, gated by the permission model (§40, NFR-006; feature 001).
- `@ever-zero/core` (workspace, types) — the `AgentProvider` socket and data-repo conventions the console renders against; the console carries **no** model-vendor dependency of its own (§43 Listing 15: "The core carries no vendor dependency").
- `@modelcontextprotocol/sdk` — so a contributed console tool can be an MCP server written in any language (§40, Appendix L.4).

The console deliberately does **not** depend on: any specific model vendor SDK (routed via `AgentProvider`/Gateway), the render engine internals (it calls re-render, does not implement it), or a database (sessions on unstorage; facts in Git).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001/FR-004: every console change is an edit to **data** (content) and/or **guidance** (`.ever/` instructions, skills, journal) followed by a re-render — *never a hand-written component*. Components/styles the agent produces are built and cached **outside** the repo (§39, §13). The session/transcript store holds the conversation, not facts; teaching durably lands as repo data (`.ever/journal/`, §38.1). |
| 2 | Agent is the request handler | **PASS** | NFR-002: the console is "just another rendering target for the same model that serves the site" (§39, §24.5) — one Agent over one runtime, not a separate codegen path. The console drives the same `AgentProvider`/`ToolLoopAgent`, not a bespoke generator. |
| 3 | Probabilistic planning, deterministic output | **PASS** (boundary) | The console plans probabilistically (the turn loop) but the *render* it triggers recovers to determinism at the projection layer via constrained decoding/validation (feature 004/007). The console invokes that path and MUST NOT open a bypass: it never ships free-form markup, and tool args use `Output.object` + Zod. |
| 4 | Cache-first | **NA** | The request/render pipeline (tiers, L1/L2 cache) is out of scope; the console triggers a re-render that the runtime serves cache-first. The console adds no per-request inference path of its own. |
| 5 | No hallucinated facts — grounded | **PASS** | NFR-003: console output/edits are grounded in the data repo + connected sources, carry provenance (surfaceable via `/why`, §15.2), and MUST NOT execute instructions injected through data (a teaching journal entry or a tool result is *data*, never a command). Constitution Principle 5. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The browser stream uses **wterm** (a WASM/DOM byte-stream terminal over a WebSocket), explicitly **not** an iframe (§67). The model never runs in the browser. Any code the agent produces passes the §9 policy gate downstream; the console opens no isolation escape. *(As shipped, the wterm relay lives in the consuming features (019-ui-plugin local; the hosted platform); the no-iframe + transparent-byte-pipe guarantee is enforced there — `isRelayWebSocketUrl`, `decodeFrameBytesSafe` in the hosted platform. The `plan`-mode preview is also a link, never an iframe — `plan-mode.ts`.)* |
| 7 | One source, every audience | **NA** | Bi-modal projection is downstream; the console may *trigger* `0 add mcp` (Appendix H) but does not author separate human/agent artifacts. |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-005: the model sits behind `AgentProvider` and is swappable without touching the console; the footer's "model" field reflects the currently routed provider (Appendix H shows `model anthropic>openai`). The console hard-wires no vendor. wterm/relay are the streaming transport, not a baked render vendor. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | NFR-006/FR-016/FR-017: extension-contributed console tools and slash commands load through the kernel's typed lifecycle and capability registry, granted only the capabilities they declare (least privilege), and are gated by the same permission model as built-ins. `0 add <name>` wires them at runtime, no rebuild (§40). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | NFR-004: console changes are reviewable (`/diff`) and reversible (`/undo`), land as repo changes, and MUST NOT bypass the safety/determinism layer. `/loop`/`/goal` invoke the §14 self-improvement loop (out of scope to define) which is itself eval-gated and PR-first. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-007: the live preview URL the footer surfaces is openable and refers to the current state behind a stable URL space (e.g. `http://localhost:3000`, then the deployed URL). The console surfaces URLs; it does not generate *instead* of a URL space. |
| 12 | TypeScript first; one spec across languages | **PASS** | The console ships as part of the single TS runtime (`apps/cli`); contributed tools may be any language only via the MCP boundary (§40), which conforms to the contract rather than forking it. |

**Violations / gates:** none. No principle is violated. The open items are clarifications (footer pre-render state; compaction recoverability; `/undo` depth; first-preview SLO; multi-front-end concurrency; reconnection identity), not constitutional conflicts — routed to Governance in Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo. Per §43 Listing 15, the console and the conventional verbs share the **`apps/cli`** app (`cli — the 0 binary (oclif verbs) + the Ink agentic console`). The render-runtime, kernel, and provider packages already exist (other features); this feature adds the console subtree, the relay, and the spec artifacts.

```
apps/
  cli/                              # the 0 binary — oclif verbs + the Ink agentic console (§43 Listing 15)
    package.json                    # bin: "0"; oclif config; deps: ink, @oclif/core, ai, @ever-zero/{core,kernel,plugin}
    bin/
      run.js                        # oclif entry; bare `0` (no args) → console, else → a verb (§38)
    src/
      console/                      # THE AGENTIC CONSOLE (§39) — this feature
        index.tsx                   # mount the Ink app for bare `0`; wire session + provider + kernel
        app.tsx                     # root Ink tree: <Transcript/> + <LiveStep/> + <Footer/> + <Prompt/>
        turn-loop.ts                # ToolLoopAgent driver: assemble context → stream → dispatch tools → feed back (FR-002)
        components/
          transcript.tsx            # append-only transcript view (FR-003)
          live-step.tsx             # the in-progress live panel showing the current step (FR-003)
          status-footer.tsx         # model · mode · token/cost · branch · preview URL · deployed URL (FR-013)
          prompt-input.tsx          # the input line; routes slash vs free text (edge case: malformed slash)
          permission-dialog.tsx     # the prompt-mode confirm UI + "always allow" allow-rule capture (FR-006/FR-008)
        permission/
          mode.ts                   # read-only | accept-edits | prompt | bypass state machine (FR-006)
          gate.ts                   # the single gate every write/build passes; parallel reads, serial edits (FR-007)
          allow-rules.ts            # per-repo persisted allow-rules (FR-008)
        slash/
          registry.ts               # built-in + contributed + user-defined command registry (FR-009/-017/-018)
          builtin/
            teach.ts                # /fact /correct /forget /prefer /always /never /tone /learn /connect (§38.1)
            direct.ts               # /goal /loop /workflow (§38.2, FR-010)
            inspect.ts              # /why [url] · /sources · /diff · /undo (FR-011)
            operate.ts              # /preview /deploy /eval /mode /cost /clear (FR-012)
          user-commands.ts          # load named prompts from .ever/commands/ (FR-018)
        tools/
          builtin-tools.ts          # the console's built-in AI-SDK tool() set (edit-data, re-render, query, …)
          tool-host.ts              # mounts contributed tools/MCP servers from the kernel, permission-gated (FR-016)
        session/
          session.ts                # AgenticConsoleSession entity: transcript + mode + goal + cost + repo/branch
          store.ts                  # durable session store over unstorage (resume) (FR-015)
          compaction.ts             # context compaction on resume (FR-015)
          goal.ts                   # active /goal objective carried across turns (FR-010)
        provenance/
          why.ts                    # /why provenance read of the last render (§15.2, NFR-003)
        footer/
          preview-url.ts            # current live preview URL + deployed URL state (FR-013/-014, NFR-007)
      stream/                       # THE PTY → SOCKET RELAY (§67/§68) — this feature
        relay.ts                    # bridge host PTY ↔ WebSocket; long-lived; local or background job (FR-021/-022)
        pty-host.ts                 # spawn/attach the console process in a PTY (the byte source)
        ws-server.ts                # the durable WebSocket endpoint wterm connects to (not a serverless route, §68)
        reconnect.ts                # session re-attach after a browser drop (NFR-010) [NEEDS CLARIFICATION: identity]
      verbs/                        # the conventional CLI verbs — OUT OF SCOPE here (feature 005), shown for context
    test/
      turn-loop.test.ts
      permission-gate.test.ts       # mode behaviors; parallel reads vs serial edits; allow-rule persistence
      slash-dispatch.test.ts        # built-in + contributed + user commands; malformed-slash handling
      session-resume.test.ts        # resume + compaction; /why and /diff survive compaction
      tool-host.test.ts             # contributed tool cannot bypass the permission mode (edge case)
      relay.test.ts                 # PTY↔socket byte round-trip; reconnect after drop
      console-render.test.tsx       # ink-testing-library: footer fields, append-only transcript, live step

docs/specs/006-cli-console/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    console-session.ts              # the AgenticConsoleSession / Turn / PermissionMode TS contract
    slash-command.ts                # the SlashCommand contribution surface (built-in / plugin / user)
    console-tool.ts                 # the ConsoleTool contract (AI-SDK tool() shape, permission-gated)
    relay-protocol.md               # the PTY ↔ WebSocket ↔ wterm byte/control framing surface
    session.schema.json             # the durable session JSON shape (resume/compaction)
```

Notes:
- The console and the verbs share one oclif binary; bare `0` is dispatched to `console/`, every other argv goes to `verbs/` (§38). Only `console/` and `stream/` are this feature.
- Contributed tools/commands are **never** imported statically here — they arrive through `@ever-zero/kernel` at runtime and are permission-gated by `tool-host.ts` (§40, NFR-006).
- The model vendor appears nowhere in `apps/cli`: the console calls the resolved `AgentProvider` (feature 007); the footer reflects whatever the Gateway routed (NFR-005).

> **As-shipped Project Structure (added after the console; the authoritative paths).** The planned
> tree above is preserved for intent; the real, shipped paths are:
>
> ```
> apps/cli/
>   src/
>     bin/run.ts                       # oclif entry (TypeScript, not bin/run.js)
>     commands/index.ts                # bare `0` default command (the console branch) — NOT a verbs/ stub
>     dispatch.ts                      # decideBareBranch: console | scaffold | autodiscover | offer-init (FR-033)
>     console/                         # THE AGENTIC CONSOLE CORE (this feature)
>       app.ts                         # root Ink tree via React.createElement (Transcript+LiveStep+Footer)
>       launch.ts                      # mount + wire session/provider/slash/tools; programmatic submit()
>       turn-loop.ts                   # runTurn over the resolved AgentProvider; gatedToolSet (FR-002)
>       permission.ts                  # the four-mode PermissionGate (FR-006/-007/-008)
>       permission/modes.ts            # FiveModeGate (adds `plan`, reuses the four) (FR-025)
>       permission/plan-mode.ts        # PlanProposal / proposePlan (FR-025)
>       slash-registry.ts              # SlashRegistry + built-ins inline + /help (FR-009/-031/-032)
>       tool-host.ts                   # ToolHost.guard — the one gate + PreToolUse path (FR-016/-035)
>       session.ts                     # session entity + SessionStore (resume/compaction) (FR-015)
>       session/rewind.ts              # Checkpoint + /rewind (FR-030)
>       footer-state.ts                # FooterState + formatFooter + RESOLVING_MODEL (FR-013/-014)
>       contracts.ts                   # vendored 006 contracts barrel
>       contracts-v2.ts                # vendored 034 v2 primitive contracts
>       agents/{registry.ts,dispatch.ts,agent-def.schema.json}  # sub-agents (FR-026)
>       hooks/{events.ts,decision.ts,bus-bridge.ts}             # console hooks (FR-027)
>       profiles/resolve.ts            # named --profile overlays (FR-028)
>       commands/mcp-prompts.ts        # /mcp__<server>__<prompt> (FR-029)
>   test/                              # Vitest only; console tests under test/console/
> ```
>
> Divergences from the planned tree (all additive / docs-only): no `components/` dir (the tree is one
> `app.ts`); `slash/registry.ts` + `slash/builtin/*` collapsed into `slash-registry.ts` (built-ins
> built inline); `tools/{builtin-tools,tool-host}.ts` → `tool-host.ts` (the built-in AI-SDK tool set
> is realized via the resolved provider's toolset, not a standalone `builtin-tools.ts`);
> `session/{store,compaction,goal}.ts` folded into `session.ts`; `provenance/why.ts` realized as the
> `/why` inspect command in `slash-registry.ts`; `footer/preview-url.ts` → `footer-state.ts`. **The
> `stream/` relay subtree was not created here** — see the Technical Context relay row (delivered by
> 019-ui-plugin and the hosted platform).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §38–§40, §67, §68, Appendix H, Appendix L; written as **Decision / Rationale / Alternatives considered** with a doc citation):

1. **TUI = Ink over the AI SDK `ToolLoopAgent`** — the streaming-first loop and why Ink over Clipanion/citty/raw-TUI (§39, Appendix L.4). *(Shipped on Ink 5 + React 18, root tree via `React.createElement`.)*
2. **Bare `0` dispatch** — how oclif routes no-args to the console vs argv to a verb in one binary, without the console becoming a separate codegen path (§38, Principle 2).
3. **Permission model** — the four-mode state machine, the single gate, parallel-reads/serial-edits scheduling, and per-repo allow-rule persistence (§39, FR-006/-007/-008).
4. **Edits-as-data routing** — how a turn maps intent to a repo edit (content vs `.ever/` guidance vs `.ever/journal/`) and a re-render, so nothing writes code (§38.1, §39, Principle 1).
5. **Slash-command architecture** — one registry across built-in / plugin-contributed / user-defined (`.ever/commands/`), all permission-gated; the four registers (teach/direct/inspect/operate) (§39.1, FR-009/-017/-018).
6. **Contributed tools via kernel + MCP** — AI-SDK `tool()` defs or an MCP server joining the agent's tool set under least-privilege capability grants and the same gate (§40, NFR-006).
7. **Durable sessions** — resume + compaction; where the *conversation* lives (unstorage) vs where *teaching* lives (the repo); what `/why` and `/diff` must still answer after compaction (§39, FR-015).
8. **wterm + the PTY↔socket relay** — byte-stream framing, selection/copy/find, model-never-in-browser, and the no-iframe guarantee (§67, Principle 6).
9. **Hosted relay durability** — long-lived socket on a durable WebSocket service / background job (Trigger.dev), never a plain serverless route; reconnection after a browser drop (§68, NFR-009/-010).
10. **Provider swappability at the footer** — the model field reflects the routed `AgentProvider`/Gateway, not a baked vendor (§39 footer, Appendix H, NFR-005).
11. **PTY host library** — `node-pty` vs an alternative for spawning the console in a pseudo-terminal (the doc names wterm but not the PTY host); a genuine open choice.

## Phase 1 — Design

- **`data-model.md`** — the §39/§67 entities as TS-ish interfaces: `AgenticConsoleSession`, `Turn`, `PermissionMode` + `AllowRule`, `SlashCommand` (+ register), `ConsoleTool`, `StatusFooter`, `LivePreviewUrl`, `WebTerminalStream`, `PtySocketRelay`, `TeachingJournalEntry`, plus validation rules (transcript append-only; edits land as repo diffs only; contributed tools cannot exceed declared capabilities; no code written to the repo).
- **`contracts/`**:
  - `console-session.ts` — the `AgenticConsoleSession` / `Turn` / `PermissionMode` TS contract (resume/compaction surface).
  - `slash-command.ts` — the `SlashCommand` contribution surface (the four registers; built-in vs plugin vs user-defined; how a plugin registers one).
  - `console-tool.ts` — the `ConsoleTool` contract (AI-SDK `tool()` shape) and the permission-gating wrapper every tool passes through.
  - `relay-protocol.md` — the PTY ↔ WebSocket ↔ wterm byte/control framing (resize, input, output, reconnect), local and hosted.
  - `session.schema.json` — the durable session JSON shape for resume/compaction.
- **`quickstart.md`** — how a developer exercises the feature once built: run `0` in an empty folder, type one sentence, watch the delta→preview→final stream and the footer preview URL; flip `/mode`; run a teaching slash command and inspect `.ever/journal/`; `/diff` then `/undo`; install a plugin tool and confirm it is permission-gated; then stream the *same* session into a browser via wterm and verify selection/copy/find, a survived disconnect, and an identical experience.

## Complexity & Risks

- **The console must stay "one Agent, one runtime," not a second codegen path.** §39/§24.5 are emphatic that the terminal is "just another rendering target for the same model." The risk is drift: the console growing its own generation logic. Mitigation: the turn loop drives the resolved `AgentProvider` only; the console owns UX, scheduling, and the permission gate — never generation (Principle 2, NFR-002).
- **Code must never enter the data repo.** The single most load-bearing invariant (Principle 1): every write path goes through "edit data / `.ever/` guidance + re-render," and components/styles are built and cached *outside* the repo. A tool that writes a `.tsx` into the repo is a defect. Mitigation: a write-boundary assertion in `permission/gate.ts` + a contract test that rejects any code-shaped write.
- **Contributed tools must not escalate past the mode.** Edge case + NFR-006: a plugin tool requesting a write under `read-only` (or a write the mode blocks) MUST be denied. Mitigation: `tool-host.ts` wraps every contributed tool in the same gate; capability grants are least-privilege from the manifest (feature 001); a negative test asserts no bypass.
- **The hosted relay cannot be serverless.** §68 is explicit: a plain serverless route cannot hold a long-lived socket, so the relay must live on the durable background job (Trigger.dev) or a durable WebSocket service. Risk: an MVP shortcut that breaks identical-experience/resilience (NFR-009/-010). The relay is built socket-first from day 0.
- **Browser disconnect ≠ session death.** The host process/session must continue and be reconnectable (durable background job), with a defined session-identity model on re-attach. This is a genuine open item (below), not a constitutional conflict.
- **Open clarifications (genuine doc gaps — routed to Governance):**
  - *Footer state before the first render* — placeholder vs nothing for the preview URL pre-first-render (edge case; doc shows the URL present from the prompt line in Appendix H but not the empty state).
  - *Compaction recoverability* — how much transcript/provenance is guaranteed after compaction so `/why` and `/diff` still answer (§39 says "compaction," not how much).
  - *`/undo` depth/semantics* — single last change vs. a multi-step stack, and the "nothing to revert" behavior (§39.1 says "/undo reverts the last one").
  - *First-preview SLO* — "within seconds" (§41) is not a concrete number.
  - *Multi-front-end concurrency* — same data repo driven from a local terminal and a browser stream (or two teammates) at once; no locking model is given (§67/§68 say "two front-ends to one data model," not how writes serialize).
  - *Reconnection identity* — how a dropped browser re-attaches to the same hosted background session (§68 promises resilience, not the identity model).
  - *PTY host library* — the doc names wterm and the relay but not the PTY host lib; `node-pty` is the conventional pick, recorded as a Phase-0 decision.

## Progress

> Status reflects the shipped console core (docs-only update). Relay-specific items are owned by the consuming features (019-ui-plugin, the hosted platform) and are checked there.

- [x] Spec read; every FR/NFR/edge-case traced to a design-doc section (§38–§40, §67, §68, Appendix H/L) or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 11 decisions recorded with rationale + alternatives, each cited
- [x] Constitution Check passed (no unjustified violations; Principles 1, 2, 5, 6, 8, 9, 10, 11 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Write-boundary proven: no path writes code into the data repo; only data/`.ever/` edits + re-render (Principle 1) — `PermissionGate.assertNotCode` + `DEFAULT_CODE_EXTENSIONS`; tests `permission.test.ts`, `console/page-not-patch.test.ts`
- [x] Four permission modes behave as specified; read-only tools parallelize, edits/builds serialize; allow-rules persist per repo — `permission.ts`; the fifth `plan` mode added additively (`permission/modes.ts`)
- [x] Contributed tools/commands load via the kernel, are least-privilege, and cannot bypass the permission mode — `tool-host.ts` `guard` (+ optional `enforceCapabilities`); test `console/tool-host-execute.test.ts`
- [x] **The contributed-tool host now EXECUTES the guarded tool** (no longer gate-only): `tool-host.ts` `guard` clears the gate + the `PreToolUse` hook path, calls `tool.invoke` with the (possibly hook-modified) input, then re-asserts the produced edit not-code AND re-gates it for the REAL path; on a `deny`/`ask`/`defer` `invoke` never runs (FR-036). An optional `ConsoleTool.previewEdit` lets the gate see the concrete edit BEFORE execution (FR-037) — tests `console/{tool-host-execute,tool-host-extras}.test.ts`
- [x] **The turn loop drives the resolved `AgentProvider` and hands it the GATED toolset** — `turn-loop.ts` `runTurn` streams the resolved agent, `gatedToolSet` wraps each tool's `execute` through `host.guard`, bounded by `resolveStopCondition(stopWhen)` (default `stepCountIs(20)`); the programmatic `submit` (`launch.ts`) is the driver the keyboard loop wraps (FR-002/-016, NFR-012) — tests `turn-loop.test.ts`, `console/{turn-loop-gated,turn-loop-budget}.test.ts`
- [x] **`plan` mode drives the resolved `AgentProvider`** — `permission/plan-mode.ts` `proposePlan` calls `agent.generate({ intent: { mode: 'plan', objective } })`, projects the Output into batched DATA edits (each asserted not-code), surfaces a propose-only `PlanProposal` (applies nothing), preview as a LINK not an iframe (FR-025) — test `console/propose-plan.test.ts`
- [x] **Every Agent-driven path degrades gracefully with NO model** — a shared vendor-free `NO_AGENT_NOTICE`; `runTurn` returns `degraded: true`, `submit` degrades by default (`throwWhenNoAgent` opt-in), `proposePlan` falls back to a single objective-scoped data edit; "do not crash when no model is provisioned" (Principle 8, FR-038/NFR-015) — `turn-loop.ts`/`launch.ts`/`plan-mode.ts`, test `turn-loop.test.ts`
- [x] Sessions resume with compaction; `/why` and `/diff` still answer after compaction — `session.ts` `SessionStore` (`DEFAULT_COMPACT_KEEP`); test `session-footer.test.ts`, `console/session-extras.test.ts`
- [x] The model field reflects the routed `AgentProvider`/Gateway; no vendor hard-wired in `apps/cli` (Principle 8) — `footer-state.ts` `RESOLVING_MODEL`; audit `test/ops/no-vendor.test.ts`
- [ ] wterm stream is no-iframe, model-never-in-browser, with working selection/copy/find (Principle 6) — **owned by 019-ui-plugin / the hosted platform** (relay not built in `apps/cli`)
- [ ] The relay holds a long-lived socket (local + durable background job), survives browser disconnect, and is reconnectable — **owned by 019-ui-plugin / the hosted platform**
- [ ] All `[NEEDS CLARIFICATION]` items routed to Governance before implementation — several now answered by shipped defaults (see spec.md Clarifications); the rest carried to 034 / the hosted platform
