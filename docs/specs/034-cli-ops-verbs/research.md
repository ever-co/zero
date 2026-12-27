# Phase 0 Research — CLI ops verbs + console primitives

**Feature**: `034-cli-ops-verbs` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §38 / Table 20
(the conventional command surface), §38.1 / Table 30 (teaching verbs), §38.2 / Table 31
(automation + sub-agents), §39 / §39.1 (the agentic console — permission modes, slash commands,
`/rewind`, MCP prompts), §62 / Table 33 (environments + ops CLI), §70.1–§70.5 (the
CLI in depth + the console capabilities), §40 / §70.4 (runtime extension surfaces), §58 (the policy
gate), §64 (`@ever-zero/proto-mcp`) — plus the two research briefs `research/03-vercel-cli.md` and
`research/04-agent-clis.md`. Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]` and routed to Governance.

---

## D1 — Ops-verb parity: conventional names, semantics adapted to the immutable render

**Decision.** `0` exposes the full deployment-lifecycle verb set — `env`, `link`, `pull`,
`promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`, plus `deploy --prebuilt/--target` —
with the **same names and shapes** as the Vercel CLI, so CI snippets and muscle memory port with
zero translation. The one adaptation: Ever Zero's immutable artifact is the **rendered** output
(`ever.output/`, the Build-Output-API analog), not source.

**Rationale.** §38 Table 20 lists the ops verbs in the primary surface; §62 Table 33 maps each to
its Vercel analogue and states "muscle memory and CI snippets port directly. The immutable artifact
is rendered output, never source — the data repo stays code-free (§45)." §70.1: "the
deployment-lifecycle verbs … keep the names developers
already know." The design settles
the naming decision and the render-artifact adaptation. Satisfies FR-001, FR-005, NFR-001.

**Alternatives considered.** An Ever Zero-native ops vocabulary — rejected: §70.1 "the deliberate boredom
is the point." Mirroring source-based deploy semantics — rejected: Ever Zero's artifact is the render
(Constitution Principle 1 keeps the repo code-free), so promote/deploy act on `ever.output/`.

---

## D2 — Promote/rollback are instant alias re-points against an immutable render, never a rebuild

**Decision.** `0 promote <id>` and `0 rollback [id]` **re-point a production alias at an existing
immutable render** with no rebuild and no re-render; `0 promote status` / `0 rollback status` report
the pending operation; undoing a rollback is `0 promote`. `0 deploy --prebuilt` deploys an existing
`0 build` render without re-rendering. There is **no rebuild entry point on the promote/rollback
path**.

**Rationale.** §62: "Promote and rollback are instant — they re-point an alias at an existing
immutable rendered artifact (`ever.output/`, the Build-Output-API analog), so there is no rebuild; a
bad release is a one-command revert." Table 33: "instant alias re-point, no re-render; status reports
the pending operation." §70.1: "Promote an existing build to production without rebuilding."
The design finding `promote`/`rollback` + §17/§18. This is the load-bearing semantic of the whole ops
layer and is what makes the artifact pinnable (Constitution Principle 3) and a release reversible in
one command (Principle 10). Satisfies FR-002, FR-003, FR-004.

**Alternatives considered.** Re-render on promote — rejected: breaks determinism and the
instant-revert promise. A separate `0 redeploy` to rebuild — `[NEEDS CLARIFICATION]`: possibly redundant given the promote/self-improvement loop; left out of MVP.

---

## D3 — Deploy delegates to the resolved `DeployTarget` provider; `apps/cli` stays vendor-free

**Decision.** `0 promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`/`deploy` own the *verb shape*
and the *immutable-render contract*; the host-specific work (re-point an alias, stream logs, attach a
domain) is delegated to the **`DeployTarget` provider** resolved one-per-environment by the kernel.
`apps/cli` depends on the provider **interface**, never a concrete target.

**Rationale.** §37 / §48 Table 23: the deploy target is a provider (Ever Zero / Vercel / Cloudflare /
Node / Docker), resolved by config. §70.5: "the local CLI is the same binary whether you deploy to
your own Node/Cloudflare target or to one-app.ever.co — only `0 link` and the deploy provider differ,
and both are lines in `ever.yml`." Constitution Principle 8 — everything swappable except the fixed
substrate; the CLI is part of the substrate but carries no vendor edge (Listing 15: "the core carries
no vendor dependency; plugins do"). Satisfies CON-001, NFR-001, and the Principle-8 check.

**Alternatives considered.** Baking a default target (e.g. Vercel) into `apps/cli` — rejected:
reintroduces a vendor edge into the substrate. A separate ops binary per target — rejected: §70.4
"One binary, two registers."

---

## D4 — The fifth permission mode: `plan` (propose-only)

**Decision.** The console permission model is **five modes**: `plan`, `read-only`, `accept-edits`,
`prompt`, `bypass`. `plan` is propose-only — it produces a **batched data diff + a preview render and
applies nothing** — the §70.2 "review the page, not the patch" acceptance taken to its limit. Reads
run in parallel; edits + rebuilds run sequentially; rules persist per repo.

**Rationale.** §39: "A permission model: plan (propose data diffs + a preview
render, apply nothing — the §70.2 'read the page, not the patch' acceptance taken to its limit),
read-only, accept-edits …, prompt …, bypass." §70.2 "Plan mode" row: "`/plan` = propose data diff +
preview render, apply nothing — the native fit for 'review the page, not the patch.'" §39.1 Operate
group: "`/plan` (enter propose-only mode)." Satisfies FR-014, FR-015.

**Alternatives considered.** `plan` as a transient state layered over the four existing modes —
`[NEEDS CLARIFICATION]`: the CLIs treat plan as a mode/state, not a permission
tier; the doc lists it as a fifth mode, so the spec follows the doc but flags the overlap with
`prompt` (which already confirms each write — `plan` differs by *batching* a multi-file proposal +
one preview render).

---

## D5 — Specialist sub-agents under `.ever/agents/` (own context window + scoped tool set)

**Decision.** Specialist sub-agents are definitions under `.ever/agents/`, each with its **own
context window and a scoped tool set**, managed by `/agents` and `0 agents <list|create>`. A
`0 loop` / `0 workflow` may **dispatch one as a background worker** so a long render, eval sweep, or
refresh runs without blocking the console. An agent's tool set is gated by the **same permission
model** as the console.

**Rationale.** §38.2: "it can dispatch specialist sub-agents — each with its own context window and a scoped
tool set, defined under `.ever/agents/` — so a long render, an eval sweep, or a background refresh
proceeds without blocking the console." §70.1 `0 agents`: "Manage specialist sub-agents under
`.ever/agents/` (own context window + tools); `0 loop`/`0 workflow` may dispatch them as background
workers." §70.2 "Sub-agents" row. §70.4: all contribution surfaces "governed by the one permission
model." Satisfies FR-016, FR-017, FR-018.

**Alternatives considered.** A single global agent with no scoping — rejected: §70.4 requires
per-surface permission gating; an unscoped agent could touch a seam it should not. Separate model
*context* vs. a scoped prompt over the same repo — `[NEEDS CLARIFICATION]`:
affects whether `.ever/agents/` defs need per-agent tool/permission scoping (they likely do).

---

## D6 — Console hooks over the existing `@ever-zero/kernel` `hookable` bus (not a new system)

**Decision.** The console exposes a **hook surface over the existing UnJS `hookable` kernel bus**
(§31), mirroring the cross-vendor event set — at minimum `SessionStart`, `UserPromptSubmit`,
`PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`. A `PreToolUse` hook returns
`allow | deny | ask | defer` and may **modify tool input before execution**, routed through the
policy-before-execution gate (§58). The console's hook surface is a *contribution to the kernel bus*,
not a parallel event system.

**Rationale.** §70.2 "Hooks / lifecycle" row: "Console hooks over the §31 kernel bus + the
policy-before-execution gate (§58)" the design +
finding `hooks` (12 events, `PreToolUse` can `allow|deny|ask|defer` and modify input). §58 is the
policy gate; §31 is the `hookable` bus (already chosen in `001-plugin-kernel`). This is the missing
per-session governance layer and the natural home for the policy gate. Satisfies FR-019, FR-020,
NFR-004, NFR-005.

**Alternatives considered.** A standalone console event emitter — rejected: NFR-005 and §70.2 require
reuse of the one kernel bus (one extension mechanism). Full 12-event parity in the MVP —
`[NEEDS CLARIFICATION]`: the likely first subset is `PreToolUse`/`PostToolUse`
(policy gate) + `SessionStart` (context refresh); the rest deferred behind the bus.

---

## D7 — Named profiles + project/user config scope (`--profile`, `.ever/` + `~/.ever/`)

**Decision.** The CLI/console support **named profiles** via `--profile <name>` — a named config
overlay applied on top of `ever.yml` — with **project (`.ever/`) and user (`~/.ever/`) scope** (the
Codex `config.toml` profiles analogue). Overlays are declarative; secrets stay by-name.

**Rationale.** §70.1 `0 config`: "`--profile <name>` selects a named config overlay — the Codex
`config.toml` profiles analogue, project `.ever/` + user `~/.ever/` scope." §70.2 "Config & profiles"
row: "`ever.yml` + `.ever/` project / `~/.ever/` user scope; named profiles via `--profile`" — the design + finding (Codex `--profile` overlays, project +
user scope). Constitution Principle 1 — declarative, non-executable, Agent-editable; Principle 9 —
secrets by name via a secrets provider. Satisfies FR-021, NFR-006.

**Alternatives considered.** An executable per-profile config (`ever.<profile>.ts`) — rejected by
Principle 1 / Appendix L ("rejected: executable"). A single flat config with no overlays — rejected:
the per-environment model (cheap local model in preview vs hosted in prod, §62) needs overlays.

---

## D8 — MCP-server prompts surfaced as `/mcp__<server>__<prompt>` (bidirectional with `@ever-zero/proto-mcp`)

**Decision.** The console surfaces connected MCP-server prompts as **`/mcp__<server>__<prompt>`**
slash commands, dynamically discovered, alongside built-in / Skill / plugin command types. Ever Zero is on
**both sides** of MCP: the console consumes external server prompts; `@ever-zero/proto-mcp` (§64) exposes Ever Zero's
own flows as `/mcp__ever__<prompt>` inside other hosts (Claude Code / Codex).

**Rationale.** §39 / §39.1: "MCP-server prompts surfaced as `/mcp__<server>__<prompt>` — and any a
plugin contributes." §64: "Ever Zero's MCP prompts (`ever.*` flows) appear as `/mcp__ever__<prompt>` slash
commands inside both hosts." §70.2 "MCP" row: "Console consumes MCP tools too … and `0 add mcp` makes
the site itself an MCP server … so Ever Zero is on both sides of MCP"
The design Appendix B impl-stack ref 18 (MCP TS SDK). Satisfies FR-022.

**Alternatives considered.** Surfacing MCP tools but not prompts — rejected: both vendors surface
server *prompts* as slash commands; §39.1 names the exact `/mcp__<server>__<prompt>` form.

---

## D9 — Checkpoint / `/rewind` (data repo + conversation roll back together)

**Decision.** Durable sessions support **checkpoint / `/rewind`** — `/rewind` rolls the **data repo
state + the conversation back together** to a prior checkpoint, alongside
resume and compaction.

**Rationale.** §39 "Durable sessions": "Context persists with resume, compaction, and
checkpoint/rewind (roll the data repo + conversation back to a prior point — Claude Code's
`/rewind`), so teaching the site is a continuing conversation, not a one-shot." + finding
(`/rewind`). Satisfies FR-023.

**Alternatives considered.** Conversation-only rewind (no data repo) — rejected: §39 explicitly says
"the data repo + conversation." Boundary vs `0 rollback` (production alias) is `[NEEDS CLARIFICATION]`
(spec edge case): `/rewind` is a session/data concept; `0 rollback` re-points a live alias — the two
must not be conflated.

---

## D10 — Teaching/memory verbs: `0 init` (in place), `0 memory <edit>`, `0 validate` (read-only)

**Decision.** Name the memory primitive as first-class verbs: `0 init` scaffolds
`.ever/instructions.md` + the teaching journal **in place** in the current repo (distinct from
`create-ever-zero`'s new-repo scaffold); `0 memory <edit>` edits the durable guidance file directly;
`0 validate` checks the data repo against its schemas and flags stale/contradictory facts,
**read-only**. `.ever/instructions.md` + the ordered journal are Ever Zero's `CLAUDE.md`/`AGENTS.md`
equivalent — but **ordered and replayable** (`0 replay`), where the vendor CLIs keep only the latest
state.

**Rationale.** §38.1 Table 30: rows for `0 init` ("scaffold `.ever/instructions.md` + the journal —
the `CLAUDE.md`/`AGENTS.md` analogue"), `0 memory <edit>` ("edit the durable guidance file directly —
the named memory primitive"), `0 validate` ("check the data repo against its schemas … read-only").
§70.1 confirms `0 init` (in-place init, §24.7), `0 memory <edit>`, and the journal framing. §38.1:
"`.ever/instructions.md` + the teaching journal are Ever Zero's `CLAUDE.md`/`AGENTS.md`: durable,
repo-versioned guidance — but ordered and replayable, where the agent CLIs keep only the latest
state." Constitution Principle 2 (teach, the model edits; `0 memory` is the explicit
escape hatch), Principle 5 (validate = grounding/consistency), Principle 10 (ordered/replayable).
Satisfies FR-024, FR-025, FR-026, NFR-007, NFR-008.

**Alternatives considered.** Folding memory into `prefer`/`always`/`never` only — rejected: the design notes both CLIs make memory a *named, first-class* primitive; the teaching table needs an explicit
"edit the instructions file" verb. Storing only the final state (no journal) — rejected: §38.1 "Why a
journal, not just the final state" (loses *why* the site is the way it is; the journal is replayable).

---

## D11 — Additive hardening seams realized in `apps/cli` (documented post-implementation)

**Decision.** The shipped `apps/cli` realizes the spec contracts and additively hardens them; these
seams are recorded so the spec stays aligned with — and slightly ahead of — the code. All are
additive (remove nothing, widen no bypass).

1. **Deterministic, creds-free op plan (FR-030, NFR-010).** Every ops verb separates a real,
   side-effect-free planning half (`ops/plan.ts` `buildOpPlan`/`planRoutes`/`planTarget`/`planRenders`,
   and `DeployOps.pullPlan`) from the live, credentialed half (marked `TODO(infra)`). The plan —
   routes, resolved target name, per-env model, env refs by name, existing render — runs identically
   for self-host or hosted (Principle 8) and never prompts, so a creds-less CI environment still gets a
   reviewable plan. `0 deploy` surfaces it on a `plan` field even when no target resolves.
2. **Slash-registry guardrails (FR-031).** `slash-registry.ts` enforces "built-ins cannot be removed"
   via `registerStrict` + `BuiltinOverrideError`, allows `unregister` of non-built-ins only, renders a
   register-grouped read-only `/help`, and rejects malformed `/name` with guidance (never a free-text
   fallthrough). `v2SlashCommandSet(mcp)` returns the grouped tuple with the MCP slot filled at runtime.
3. **Widen-only configurable code-shaped-write rejection (FR-032, NFR-011).** `console/permission.ts`
   exposes `DEFAULT_CODE_EXTENSIONS` (frozen), keeps `CODE_EXTENSIONS` as a `@deprecated` alias, and
   accepts `PermissionGateOptions.codeExtensions` that can only widen the rejected set; `FiveModeGate`
   threads the same options. The no-arg constructor preserves the exact historical behavior.
4. **PreToolUse decision aggregation (FR-033).** `hooks/decision.ts` folds multiple hook decisions to
   the most-restrictive (`deny > ask > defer > allow`) via `DECISION_RANK`/`moreRestrictive`/
   `aggregateDecisions`/`resolvePreToolUse`; even an `allow` is still subject to the active mode + the
   code-shaped rejection. `hooks/events.ts` adds recoverable namespaced bus keys
   (`hookKey`/`parseHookKey`/`HOOK_KEY_PREFIX`).
5. **Profile secret-leak guard (FR-034).** `profiles/resolve.ts` rejects an inlined literal secret in a
   `--profile` overlay (`looksLikeSecretValue`/`assertSecretsByName`) and applies overlays via a
   declarative deep-merge (`applyProfile`/`resolveWithProfile`), keeping secrets-by-name honest.
6. **Sub-agent registry/dispatch ergonomics (FR-016–FR-018).** `agents/registry.ts` validates
   front-matter against `agent-def.schema.json` (draft-2020-12 via `Ajv2020`), exposes
   `has`/`load`/`list`/`create`/`directory`, and the schema additively accepts an `effort` field;
   `agents/dispatch.ts` exposes `resolveBackground`/`assertScopedTool`/`assertScopedTools` and
   normalizes a rejecting background runner into a `{ stopped, reason }` result.

**Rationale.** These are the natural enforcement points the spec's invariants imply (deterministic
one-shot output §70.3; built-ins unshadowable §39.1; data-not-code Principle 1; one gate / no bypass
§70.4 / NFR-004; secrets-by-name §33). Documenting them keeps spec↔code aligned with zero removal.

**Alternatives considered.** Leaving them undocumented (spec drifts behind code) — rejected: the
alignment pass requires the spec to reflect shipped behavior. Re-specifying base behavior they extend —
rejected: CON-002 holds; these are additive deltas, referenced not re-specified.

---

## D12 — Now-real seams confirmed in the alignment pass (catalog `0 add`, ToolHost execution, gated turn)

**Decision.** Three capabilities earlier drafts called deferred/stubbed are confirmed SHIPPED in
`apps/cli`; document them additively (spec FR-035…FR-037, data-model "Additive shipped seams",
tasks Phase G), name the residual live halves honestly, remove nothing.

1. **Catalog-driven `0 add` (FR-035).** `commands/add.ts` dispatches by install KIND through
   `@ever-zero/catalog`. A catalogued **Skill** (`isCatalogSkill`) is **really installed** into
   `.ever/skills/<name>/SKILL.md` by `installSkill` — REAL: catalog-row resolution, level-1
   `validateSkillManifest` (fails loud, never writes a broken skill), deterministic byte-stable
   open-format front-matter, idempotent write-through via an injected `SkillFileSink` (`apps/cli`
   passes a Node-FS sink; `@ever-zero/catalog` keeps no `node:fs` edge), placed as a FACT (Principle 1).
   Otherwise the name resolves **catalog-first** (`package-name.ts` `resolvePluginPackage` →
   `@ever-zero/catalog` `resolveCatalogPackage`: a curated alias → its real `@ever-zero/*` package, e.g.
   `ui`→`@ever-zero/plugin-ui`, `mcp`→`@ever-zero/proto-mcp`, `rest`→`@ever-zero/proto-rest`; an already-qualified
   reference unchanged; an unknown bare name → `ever-plugin-<name>`) and is wired into `ever.yml`
   `plugins:`. Residual `TODO(M2)` live halves: the node_modules package install/uninstall
   (`commands/{add,remove}.ts`) and the skill-registry levels-2/3 fetch (`installSkill.bodyPending`).
   Realizes the 027-agentic-primitives §72.8 residual inside `apps/cli`.

2. **ToolHost EXECUTES the guarded tool (FR-036).** `console/tool-host.ts` `ToolHost.guard()` —
   the ONLY path a contributed/MCP/sub-agent tool reaches the agent — gates via `resolvePreToolUse`
   (most-restrictive-wins) + the `FiveModeGate`, NEVER calls `invoke` on a `deny`/`ask`/`defer`,
   and on clear **runs `tool.invoke`** with the hook-modified input, then asserts the produced
   `RepoEdit` is not-code and RE-gates it against the actually-produced edit (so `prompt`/`deny`/an
   allow-rule apply to the REAL write). `ConsoleTool.previewEdit(args, ctx)` lets the gate see the
   real target/path before any side effect (omitting it keeps the historical synthetic probe edit).
   `ToolHostOptions { gate?: PermissionGateOptions, enforceCapabilities? }` are additive
   (defaults preserve behavior). The gate widens DOING, never BYPASS (NFR-004).

3. **The gated turn driver is real (FR-036).** `console/turn-loop.ts` `gatedToolSet(host, ctx)`
   projects mounted `ConsoleTool`s into the AI-SDK `ToolSet` with each `execute` routed through
   `host.guard`, bounded by the §9.1 budget (default `stepCountIs(20)`); a gate stop surfaces as a
   tool error (never a silent bypass). `console/launch.ts` `launchConsole(...).submit(input)` drives
   one streaming turn via `runTurn` with the gated host and **degrades gracefully** with no agent
   (`TurnResult { degraded: true }` + `NO_AGENT_NOTICE`; `SubmitOptions.throwWhenNoAgent` opts back
   into the throw — Principle 8). Residual `TODO(M2)`: the interactive Ink input line + the
   `prompt`-confirm dialog + the PTY→socket browser relay (007-provider-ai-sdk owns the mid-stream
   tool-loop mechanics behind `AgentProvider.stream`).

**Rationale.** Keeps spec↔code aligned: these are the natural realizations of FR-029 (runtime
contribution + `0 add`), §16b.3 (the gated tool loop), and §39 (the durable console). Documenting
them additively, with the residual halves named, satisfies the "mark IMPLEMENTED; say where a
capability is infra-gated; fix stale TODO notes" discipline without re-specifying base behavior
(CON-002). Test-backed by `packages/plugins/catalog/test/install.test.ts` +
`apps/cli/test/{package-name,console/tool-host-execute,console/tool-host-preview-gate,console/turn-loop-gated,console/turn-loop-no-agent}.test.ts`.

**Alternatives considered.** Leaving the prior "TODO(M2)/stub" notes in place — rejected: they are
stale; the code resolved them. Re-specifying the base console turn loop (`006-cli-console`) —
rejected: CON-002; these are additive deltas, referenced not re-specified.

---

## Known gaps / follow-ups (docs-only observations — no code changed in this pass)

These are recorded per the docs-only rule; none were modified here.

- **`SubAgentDef` contract vs `effort` schema field.** `agent-def.schema.json` accepts an optional
  `effort` field, but the `SubAgentDef` TS contract (`console-primitives.ts` / `contracts-v2.ts`)
  carries only `model?`. The schema is the authoritative front-matter manifest, so the gap is benign,
  but a future additive pass could surface `effort?: string` on `SubAgentDef` for parity. Not a defect.
- **`tasks.md` "State of the tree" is now stale.** The note described flat M2 stubs and absent
  `commands/ops/`, `console/permission/`, etc.; the shipped tree has the full v2 surface implemented
  (`src/ops/*`, `console/{permission,agents,hooks,profiles,session,commands}/*`). The structure also
  landed FLAT under `src/commands/*.ts` and `src/ops/*` (not the nested `commands/ops/` /
  `commands/teach/` the plan sketched) — an equivalent, valid layout. The tasks file is updated in this
  pass to mark completed work done; this note records the layout reconciliation. Not a code defect.
- **`init.ts` is a real command, not a stub.** The plan/tasks called `init.ts` an "M2 stub"; the shipped
  `commands/init.ts` + `memory-ops.ts` `RepoMemoryOps.init()` perform the in-place teaching scaffold.
  Docs updated to reflect shipped behavior.

- **`0 add` is a real catalog resolver, not a plugin-only stub (resolved in this pass).** Earlier drafts
  framed `0 add` as plugin-wiring only with the install half deferred; the shipped `commands/add.ts`
  REALLY installs a catalogued Skill into `.ever/skills/` via `@ever-zero/catalog` `installSkill` and resolves
  packages catalog-first (`package-name.ts`). Documented as FR-035 / D12. The node_modules package
  install and the skill-registry levels-2/3 fetch (`bodyPending`) remain the named `TODO(M2)` live
  halves — the deterministic creds-free half is real. Not a defect.

- **The console turn loop EXECUTES tools and the gated `submit` is real (resolved in this pass).** Earlier
  drafts noted the turn loop / `launchConsole` as `TODO(M2)`-area work; the shipped `console/tool-host.ts`
  `ToolHost.guard()` runs `tool.invoke` after the gate clears (with `previewEdit` real-edit gating + a
  post-execution re-gate + not-code assertion), `console/turn-loop.ts` `gatedToolSet`/`runTurn` hand the
  agent the gated toolset under the §9.1 budget, and `console/launch.ts` `submit` drives a real gated
  turn that degrades-not-crashes with no agent. Documented as FR-036 / D12. The interactive Ink input
  line + `prompt`-confirm dialog + the PTY→socket browser relay remain the named `TODO(M2)` live half.
  Not a defect.
- **`DeployOps.link`/`pull` carry `TODO(infra)` for the credentialed half.** The deterministic,
  creds-free halves (`pullPlan`, the reviewable `ever.yml` link diff written by `commands/link.ts`) are
  real; the live hosted-project fetch + token mint are unimplemented and clearly marked. This is the
  documented creds-free/live split (NFR-010), not a defect.

---

## Open items routed to Governance (genuine brief-03/04 doc gaps)

- **[NEEDS CLARIFICATION] Rollback depth / render retention.** How far back `0 rollback` can go and
  the retention window for immutable `ever.output/` renders; Vercel gates further-back rollbacks behind
  Pro.
- **[NEEDS CLARIFICATION] `0 pull` vs `0 env pull`.** Keep Vercel's two-command split (settings+env →
  config vs env → local file) or collapse to one `0 pull`, given the data-repo-is-facts model may not
  need a `.vercel/`-style local settings cache.
- **[NEEDS CLARIFICATION] Custom environments / `--target`.** §62 commits to exactly three
  environments; `--target` selects a custom one. In scope to support named custom envs (and a
  `0 target` verb), or is three + per-PR previews the whole model?
- **[NEEDS CLARIFICATION] `0 redeploy` / `0 list` parity.** Is `redeploy` redundant given the
  promote/self-improvement loop, and do `0 logs`/dashboard already cover `list`?
- **[NEEDS CLARIFICATION] `plan` as a fifth mode vs a transient state.** The CLIs treat plan as a
  mode/state, not a permission tier; the doc lists five modes.
- **[NEEDS CLARIFICATION] Sub-agent context model.** Separate model context vs scoped prompt over the
  same data repo; whether `.ever/agents/` needs per-agent tool/permission scoping.
- **[NEEDS CLARIFICATION] Hook-event subset for the MVP console.** Which of the 12 events ship first
  (likely `PreToolUse`/`PostToolUse` + `SessionStart`) vs deferred behind the kernel bus.
- **[NEEDS CLARIFICATION] Custom commands vs Skills.** Ship the `.ever/commands/` raw-prompt path, or
  make Skills (SKILL.md) the only custom-command unit, since both upstreams are retiring raw prompt
  files?
- **[NEEDS CLARIFICATION] `/rewind` vs `0 rollback`.** Is `/rewind` purely a local session + data-repo
  concept, or can it affect a deployed production alias (spec edge case)?
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no specific unit-test runner; Vitest
  is chosen for consistency with the Vite 8 substrate (Appendix L), not from the doc.
