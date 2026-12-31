# Quickstart — Exercising the agentic 0 console (Ink + wterm)

**Feature**: `006-cli-console` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer verifies the console and its browser-streaming relay once built. Each step maps
to acceptance scenarios in `spec.md` and a design-doc anchor. Mirrors Appendix H ("A working
console session").

> **Implementation alignment (added after the shipped console; additive).** The console **core**
> ships under `apps/cli/src/console/` and is now **end-to-end wired**: the turn loop drives the
> resolved `AgentProvider` and hands it the GATED toolset (the contributed-tool host now EXECUTES the
> guarded tool's `invoke` after the gate + `PreToolUse` path clear); `plan` mode drives the Agent for
> the batched data diff; and every Agent-driven path DEGRADES GRACEFULLY (a clear vendor-free notice,
> never a crash) with no model. Steps 1–9 and 11 exercise the core directly. **Step 10 (the browser
> stream) is delivered by the consuming features**, not by an `apps/cli/src/stream/` relay — verify it
> via 019-ui-plugin locally, or the hosted platform when hosted.
> Several `[NEEDS CLARIFICATION]` notes below are now answered by shipped defaults (footer placeholder,
> compaction tail) — annotated inline. A new step 12 exercises the v2 primitives (`/plan`, `/agents`,
> hooks, `--profile`, `/mcp__…`, `/rewind`); a new step 13 exercises the no-model degrade path.

## Prerequisites

- Node ≥ 24 (Active LTS) — the authoring runtime (§43; Appendix L.1).
- The `0` binary on PATH (`apps/cli`), with the default plugin set including
  `provider-ai-sdk` (feature 007) so the console has a resolved `AgentProvider`.
- A model route configured for the Gateway (hosted-first, Appendix L.2) — locally via
  `0 login`/`ever.yml`; no GPU required.

## 1. Run `0` → the console opens (FR-001, scenario 1)

```bash
mkdir acme && cd acme
0
```

Expected: an Ink terminal chat opens (the way `claude` opens Claude Code) and prompts the user to
teach the site. A status footer shows the model, mode, branch, and a preview-URL state. No verb ran
— bare `0` is the console. *(Shipped: the seed line is `Ready. Type a sentence, or a /command.
/help lists commands.`, or a "No model resolved — run `0 add <provider>`…" notice when no
`AgentProvider` resolved. Before the first render the footer shows `model resolving…` and
`(no preview yet)` — `apps/cli/src/console/{launch.ts, footer-state.ts}`. Bare `0` first runs the
`decideBareBranch` filesystem gate; an Ever Zero repo opens the console — `apps/cli/src/dispatch.ts`.)*

## 2. Type one sentence → stream → preview URL (FR-002/-004/-014, scenario 2/3, NFR-008)

```
> a careers site for a robotics startup — jobs, about, contact; warm tone
```

Expected, in this cadence (delta → preview → final, §2/§60):
- the intent is acknowledged and the reply **streams**, with tool calls dispatched mid-stream;
- the transcript stays **append-only** and a **live panel** shows the current step;
- edits land as **data/guidance** — e.g. `+ wrote content/home.md, content/about.md, content/contact.md`
  and `+ wrote .ever/instructions.md (tone: warm, plain)` — **never a component**;
- a re-render fires and the footer's **live preview URL** (e.g. `http://localhost:3000`)
  resolves to a real, styled, navigable site within seconds.

Verify the invariant: `git status` in the repo shows only content and `.ever/` changes — **no
`.tsx`/`.ts`/component files** (Constitution Principle 1, NFR-001).

*(Shipped & wired: `turn-loop.ts` `runTurn` drives the resolved `AgentProvider.stream` and hands the
agent the GATED toolset (`gatedToolSet`) bounded by the §9.1 budget; the contributed-tool host
EXECUTES each guarded tool's `invoke` only AFTER the gate + `PreToolUse` hook path clear, then
re-asserts the produced edit not-code (FR-002/-016/-036). Programmatically this is the
`launchConsole(...).submit(input, opts?)` driver the keyboard loop wraps — `launch.ts`.)*

### Try the page tool

With a provider that supports tools, enter this in an initialized project with no home page.

> Create a home page using create-page with slug "index", title "Garden walks" and body "Meet at the lake."

The console tells the provider to use the slug `index` for the home page.
Check the proposed path as well as the text. A slug such as `garden-walks`
would create a separate page at `/garden-walks`.
In prompt mode, press `y` to allow the write or `n` to decline.
The title and optional one-line body must be plain text from this prompt.
The tool creates `content/index.md` and refuses to replace an existing page.
The automatic loopback preview shows the pages created in this session. It reads
their Markdown directly without asking the model to render them. Try a second
page with slug "saturday" to see navigation. The Markdown link opens the saved source.

Use `/preview` to render the full project through the configured provider on
the same port. The offline echo provider does not choose tools on its own.

The sample below uses two approved pages. A test provider requested the
writes. The browser captured the same files through the offline renderer
and through the automatic preview.

| Page | Offline render | Automatic preview |
| --- | --- | --- |
| Home at desktop width | [Plain HTML](images/plain-home.png) | [Garden walks](images/preview-home.png) |
| Detail at phone width | [Plain HTML](images/plain-walk.png) | [Saturday walk](images/preview-walk.png) |

## 3. Inspect the footer (FR-013, scenario 4, Appendix H)

Expected footer fields: `model` (the routed provider + fallback, e.g. `anthropic>openai`),
`mode`, `token/cost`, `branch`, the **live preview URL**, and — only after a deploy — the
**deployed URL**. The `model` field reflects whatever the Gateway routed (NFR-005); no vendor
is hard-coded.

## 4. Keep teaching → durable, compounding (FR-005, scenario 8)

```
> make the hero bolder
> the SF office is 200 people now
```

Expected: each turn edits data + re-renders; the conversation persists. Inspect the teaching
journal: `.ever/journal/` has an ordered entry per teaching command (§38.1) — reviewable,
revertible, replayable.

## 5. Slash commands across the four registers (FR-009–FR-012, scenario 5)

```
> /tone warm, plain-spoken          # teach
> /goal make /careers convert better # direct (FR-010)
> /why                               # explain the last recorded render
> /why /careers                      # explain the latest render of this route (NFR-003)
> /sources                           # inspect — connected data
> /diff                              # inspect — pending repo changes
> /mode prompt                       # operate — switch permission mode
> /cost                              # operate — token/cost
> /preview                           # operate — open/refresh the preview
```

The explanation lists the facts, skills, data sources and versions from the trace.
For a Git-backed preview, it can also show the commit that changed the rendered
file and the matching teaching journal number. An edit made after the render
doesn't change the explanation. If the rendered text differs from the committed
file, the console leaves the commit and journal number out. Older traces still
show their recorded sources. Inspecting a render never runs a teaching.

Malformed slash input (e.g. `/fac`) is **rejected with guidance**, never sent as a prompt
(edge case).

## 6. Permission modes (FR-006/-007/-008, scenario 6/7)

```
> /mode read-only
> add a benefits section          # expected: NO writes; the agent explains it cannot edit
> /mode prompt
> add a benefits section          # expected: a confirm dialog before applying; decline → clean, no half-apply
> /mode accept-edits
> add a benefits section          # expected: auto-applies the data edit + rebuilds
```

Grant an allow-rule once ("always allow for this repo") and confirm it **persists** on the next
session (FR-008). In a single turn, confirm read-only tools ran in **parallel** while the edit
and build ran **sequentially** (FR-007).

## 7. Review & revert (NFR-004, FR-011, scenario 5)

```
> /diff      # shows the pending repo changes
> /undo      # reverts the last repo change
```

Confirm `/undo` lands as a repo change (reviewable/reversible), not a hidden mutation.
`[NEEDS CLARIFICATION: single-step vs. multi-step undo; behavior with nothing to revert.]`
*(Note: `/rewind` (FR-030, `session/rewind.ts`) now provides multi-step checkpoint rollback of data
+ conversation together — exercise it in step 12. The single-vs-stack semantics of `/undo` for the
last repo change remain open.)*

## 8. Resume with compaction (FR-015, scenario 8)

Close the console and re-run `0` in the same folder. Expected: the prior conversation is
restored (compacted as needed) and continues rather than restarting. After compaction, `/why`
and `/diff` still answer.
*(Shipped: the session round-trips via `.ever/sessions/<id>.json`; `compact` keeps the last
`DEFAULT_COMPACT_KEEP` (50) transcript entries as a tail and never erases the whole transcript —
`apps/cli/src/console/session.ts`. The exact summary-vs-tail policy is the remaining Governance knob.)*

## 9. Extension tools & commands, permission-gated (FR-016/-017/-018, scenario 10)

```bash
0 add graphql            # installs an extension that contributes a console tool (§40)
```

Back in the console, confirm the contributed tool joined the agent's tool set and is **gated by
the same permission model** (under `read-only`, its write is denied; it cannot exceed its
declared capabilities). Drop a named prompt into `.ever/commands/` and confirm it loads as a
user slash command (FR-018).

## 10. Stream the SAME session into a browser via wterm (FR-019–FR-022, scenario 11/12, NFR-009/-010)

> **Where this is implemented:** the relay was NOT built in `apps/cli/src/stream/`. Exercise this
> step via the **consuming** features — locally through 019-ui-plugin (`0 add ui` → `0 ui`), or
> hosted through the hosted platform (the durable Trigger.dev job +
> wterm). The relay-frame contract + guards live in the hosted
> platform.

Open the project in the dashboard (`0 add ui` → `0 ui`, feature 019) or the hosted product.
Expected:
- the browser shows the **identical** Ink console through **wterm** — with working **text
  selection, copy, and find** — and you chat with the **very same agent** (no model in the
  browser);
- it is **not** an iframe (Constitution Principle 6);
- the relay holds a **long-lived** WebSocket (locally, or a durable background job when hosted —
  never a plain serverless route, §68);
- **drop the browser socket** → the host session **continues**; **reconnect** → you re-attach to
  the same live session (NFR-010).
  `[NEEDS CLARIFICATION: the session-identity handshake on reconnect — owned by the hosted platform.]`

## 11. Deploy (FR-012, Appendix H)

```
> /deploy --prod
```

Expected: build + deploy via the configured target (feature 010); the footer now also shows the
**deployed URL** alongside the live preview URL.

## 12. The v2 console primitives (FR-025–FR-032, from feature 034)

```
> /mode plan                         # propose-only: a batched data diff + a preview LINK, applies nothing
> /plan make /careers convert better # surfaces a PlanProposal { dataDiff, previewRender:{url}, applied:false }
> /agents                            # list .ever/agents/<name>.md sub-agents (own context, scoped tools)
> /mcp__ever__expose_graphql         # a connected-MCP-server prompt, gated by the one model
> /rewind                            # roll BOTH the data repo AND the conversation back to a checkpoint
> /help                              # every command, grouped by register (teach/direct/inspect/operate)
```

Expected, each gated by the ONE permission model (a primitive widens what the console can DO, never
what it may BYPASS):
- `plan` mode applies **nothing**; the preview is a **link**, never an iframe (Principle 6).
- a sub-agent cannot use a tool outside its scoped set, nor bypass the active mode/hooks;
- a `PreToolUse` hook (over the kernel bus) may `deny`/`ask`/`defer` a write before it executes;
- a `--profile <name>` overlay is declarative over `ever.yml`, secrets by name only;
- a plugin/user command **cannot** shadow a built-in (`BuiltinOverrideError`).

## 13. Degrade gracefully with NO model (FR-038, NFR-015, Principle 8)

Run `0` in a project with **no** `AgentProvider` provisioned (no model route configured). Expected —
the console **does not crash**:
- the seed/system line reads `No model resolved — run `0 add <provider>` to teach this site
  (Principle 8).` (the shared `NO_AGENT_NOTICE`), and the footer shows `model resolving…`;
- submitting a prompt returns a `TurnResult` carrying that same notice with `degraded: true` (no
  generation) — `turn-loop.ts` `runTurn`; the keyboard loop wraps `launchConsole(...).submit(...)`,
  which degrades by default (pass `{ throwWhenNoAgent: true }` for the historical hard throw);
- `/mode plan` + `/plan <objective>` still surfaces a propose-only `PlanProposal` (a single
  objective-scoped DATA edit, `applied: false`) — `permission/plan-mode.ts` `proposePlan`;
- the model vendor appears **nowhere** on the degrade path (Principle 8 / NFR-005).

Then configure a model route and re-submit — the same paths now drive the resolved Agent. Tests:
`test/turn-loop.test.ts` (the `degraded` branch), `test/console/propose-plan.test.ts` (the
null-agent plan fallback).

---

### Automated checks (Vitest)

> Shipped tests live under `apps/cli/test/` (and `test/console/`). `ink-testing-library` is **not** a
> dependency — the Ink tree is tested structurally without mounting a terminal. The relay byte-stream
> contract test lives with the relay in platform 021. The real files:

- `test/turn-loop.test.ts` + `test/console/{turn-loop-gated,turn-loop-budget}.test.ts` — streaming-first loop drives the resolved `AgentProvider.stream`, stops at the single `final`, append-only transcript; hands the agent the GATED toolset (`gatedToolSet`) bounded by the trajectory budget; DEGRADES (`degraded: true`, no crash) with no agent.
- `test/permission.test.ts` + `test/console/{one-permission-model,permission-extras,plan-mode}.test.ts` — four (+`plan`) modes; allow-rule matching; code-shaped write rejection.
- `test/slash-registry.test.ts` + `test/console/{slash-set,slash-registry-extras}.test.ts` — built-in/plugin/user registration, malformed-slash rejection, built-in override protection, `/help`.
- `test/console/{tool-host-execute,tool-host-extras}.test.ts` — a contributed tool routes through the gate + PreToolUse path; cannot bypass the mode or exceed declared capabilities.
- `test/session-footer.test.ts` + `test/console/session-extras.test.ts` — resume + compaction tail; footer fields + placeholders.
- `test/console/{agents,agents-dispatch,hooks,mcp-prompts,profiles,propose-plan,rewind}.test.ts` — the v2 primitives.
- `test/console/{app-tree,footer-format,page-not-patch}.test.ts` — structural Ink tree; `formatFooter` line; the review surface is the rendered page, not a patch.
- **Write-boundary assertion** — no test path produces a code-shaped repo write (Principle 1); `test/ops/no-vendor.test.ts` audits that `apps/cli` imports no model-vendor SDK.
