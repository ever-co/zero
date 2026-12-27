# Phase 0 — Research: The 0 CLI command surface

Decisions that must be locked before design. Each is **Decision / Rationale / Alternatives
considered**, grounded in the design doc (page/line anchors) and Appendix L (the decided MVP stack). Nothing here is
invented; genuine gaps carry `[NEEDS CLARIFICATION]`.

---

## D1 — Two registers over one binary

**Decision.** `0` is a single binary with two registers: typed with a verb it is a
deterministic, scriptable one-shot CLI; typed bare it opens the agentic console (or branches
on directory contents). The register is decided by the **presence of a verb**, resolved by
oclif's default (no-args) command vs a matched command — never by a model call.

**Rationale.** "`0` is a single oclif binary. Typed with a verb (`0 build`) it is a
deterministic, scriptable framework CLI. Typed bare (`0`) it opens the conversational console
of §39. Same binary, same `ever.yml`, same data repo, same Agent — only the register changes"
(§70, lines 4427–4429). §70.3 sharpens it: "an interactive shell and a scriptable binary …
if you can name the exact change, use a verb; if you can only name the intent, open the
console" (lines 4687, 4709). This feature owns the **dispatch**; the console internals are
feature 006 and the empty/non-empty branch is feature 011.

**Alternatives considered.** Two separate binaries (one for CI, one interactive) — rejected by
the doc's "same binary" framing (line 4428) and NFR-008/spec FR-001. A model deciding the
register — rejected: the branch must be an immediate, deterministic dispatch.

---

## D2 — oclif as the routing / flag / plugin substrate

**Decision.** Use **oclif** (`@oclif/core` + `@oclif/plugin-plugins`) for verb routing, flag
parsing, topic routing (`<topic>:<cmd>`), and runtime plugin install.

**Rationale.** Appendix L.4 Table 37 fixes "**oclif + Ink** — oclif for routing / flags /
plugins; Ink (React TUI) for the agentic console" (lines 7190–7192). §70 calls it out by name
("a single oclif binary", line 4427) and §70.4 makes oclif's plugin system load-bearing:
"New verbs. An oclif plugin registers `0 <topic>:<cmd>` … Loaded dynamically via oclif's
plugin system; the command appears in `0 --help` the moment the plugin is installed" (lines
4724–4726). Discovery follows "the npm/oclif model that Astro, Vite, and the Salesforce CLI
already proved" (line 2634; §70.4 cites the heroku/sf plugin model, line 4500).

**Alternatives considered.** **Clipanion / citty** — "citty if cold-start matters" (§43 Table
21, line 3217), Clipanion named in Appendix L.4's alternative column. Rejected for MVP because
neither offers oclif's mature third-party *runtime* plugin system, which is the load-bearing
"CLI grows without a core change" claim (§70.4 line 4719).

---

## D3 — `0 add`/`0 remove` over `0 plugins`; both delegate to the kernel

**Decision.** Two layers. `0 add <name>` / `0 remove <name>` is the **extension** verb: it
reads the package's `ever` manifest, installs into `node_modules`, and **wires one line into
`ever.yml` as a reviewable data diff**. `0 plugins <install/list/remove>` is the lower-level
oclif plugin manager. Both delegate manifest-read → install → wire → activate to
**`@ever-zero/kernel`** (feature 001); neither re-implements plugin loading.

**Rationale.** §70.1 separates them: `0 add <name>` "Install + configure an extension at
runtime (provider or contribution) — astro add"; `0 plugins` "Lower-level management of
third-party command plugins (oclif) — heroku/sf plugins" (lines 4494–4501). §70.4 gives the
exact lifecycle: "`0 add graphql` → resolve manifest → inspect contributions → install (no
rebuild) → **wire: append `graphql` to ever.yml › extensions (a reviewable data diff)** →
activate: kernel loads the plugin; verb `0 graphql:*` + the console tool appear" (lines
4736–4742). "There is no Ever Zero build step that bakes in a plugin … the kernel discovers it on
next load" (lines 4758–4760).

**Alternatives considered.** Folding both into one verb — rejected: the doc keeps the
extension verb (manifest + `ever.yml` wiring) distinct from raw oclif plugin management.
Re-implementing loading in the CLI — rejected by Constitution Principle 9 and §70.4 ("the
fixed substrate is the oclif command tree, the kernel, and the AI SDK tool loop", line 4720).

---

## D4 — Teaching verbs are intent, never CRUD

**Decision.** Every teaching verb (`fact`, `correct`, `forget`, `prefer`, `always`, `never`,
`tone`, `learn`, `connect`, `goal`, and the v2 `init`) submits an **intent string to the
`AgentProvider`** (or, for `init`, scaffolds guidance + journal); the **model** decides what
changes and where, and the result is proposed as a **reviewable diff**. The CLI declares the
*expected destination* (content vs `.ever/`) but does not itself write the field. **v2: there is
no `0 content update` verb** — editing content IS teaching (§24.4/§38.1). The single permitted
direct edit is **`0 memory <edit>`**, scoped to durable guidance (`.ever/instructions.md`),
never content; `0 import`/`0 validate` are non-teaching data verbs.

**Rationale.** §38.1: "You do not edit fields in a database — you tell the model what is true …
and the model decides what changes in the data repo. The unit is intent, never a CRUD
operation" (lines 2931–2933). "`0 fact` is not a hardcoded field write — it is a prompt the
model interprets, deciding where the fact belongs and what else it implies, then proposing a
reviewable diff" (lines 2981–2982). Table 30 fixes destinations: `fact/correct/forget` →
content; `prefer/always/never/tone` → `.ever/instructions.md`; `learn` → content + skills;
`connect` → `.ever/` + a skill; `goal` → a goal the loop works; `why` → read-only (lines
2937–2977). The §71.4 transcript confirms split landing: "`/always` … appended
`.ever/instructions.md` ← durable GUIDANCE, not content" (line 4997).

**Alternatives considered.** Direct field writes for speed — rejected by the constitution
(Principle 1/10) and §24.4/§38.1: in v2 there is no content field-write verb at all ("there is
no separate `0 content update` verb", §38.1 Table 30 line 3332). The only direct edit is
`0 memory <edit>`, scoped to guidance (not content) — the named-memory escape hatch (§38.1
Table 30 line 3320).

**RESOLVED in code (spec FR-009d).** The shipped `apps/cli` keeps the `0 content` name but SCOPES it
to `import|validate` (`apps/cli/src/commands/content.ts`, action options `["import", "validate"]` —
no `update`), AND exposes a TOP-LEVEL `0 validate` (`commands/validate.ts`, read-only, non-zero exit
on problems). `0 memory <edit>` (`commands/memory.ts`) is the single direct guidance edit. There is
no standalone top-level `0 import` (ingest = `0 content import`). The no-`content update` invariant
is upheld; the import/validate surface-shape clarification is resolved by keeping both forms.

---

## D5 — Journal append semantics

**Decision.** Every teaching command appends **one ordered, append-only entry** to
`.ever/journal/`, written through the **`GitProvider`** (isomorphic-git + Octokit), not a
shelled-out `git`. An entry records at least: the verb, the intent text, an order index /
timestamp, an optional tag, and the resulting commit ref — enough for `0 replay` to re-run it.

**Rationale.** "Every teaching command — every fact, correct, prefer, goal — is appended, in
order, to a teaching journal in the data repo (`.ever/journal/`). The journal is facts about
how the site was taught (§45), **not code** … Because an Ever Zero site is a function of its data and
its teaching, that history is replayable: `0 replay` re-runs the sequence of intents over a new
model, a new kit, or a forked repo" (§38.1 lines 2985–2990). §45 Listing 16: "`journal/`
ordered teaching prompts — replayable over a new model" (line 3336). Appendix L.4 fixes the Git
data-plane as isomorphic-git + Octokit (lines 7184–7186).

**Alternatives considered.** Storing only end-state (current content + instructions) —
explicitly rejected: "Storing only the end state … loses why the site is the way it is. The
journal keeps the ordered intents" (§38.1 lines 2991–2992).

---

## D6 — `0 replay` flag set

**Decision.** `0 replay [--since <tag>]` is the table form. `--model <name>` appears in a
§71.4 transcript ("`0 replay --model anthropic-next`", line 5011). MVP supports `--since`;
**`--model` is treated as a strong candidate but flagged** until confirmed against the §70.1
tables.

**Rationale.** §70.1 / §38.2 list only `0 replay [--since <tag>]` (lines 4530, 3010). The
`--model` flag is real in narration ("the day a better model ships … she replays:
`0 replay --model anthropic-next`", §71.4 lines 5010–5011) but is not enumerated in the command
tables. The doc's intent — "re-derive the site on a new model" (line 5017) — clearly implies a
model selector, but the exact flag set is not pinned.

**Alternatives considered.** Treat `--model` as out of scope — rejected: it is demonstrated in
a flow. Treat it as confirmed — deferred to clarification rather than asserted.

**RESOLVED in code (spec FR-033).** The shipped `apps/cli/src/commands/replay.ts` accepts
`--since <tag>`, `--model <name>`, `--kit <name>`, and `--fork <repo>` — the replay target triple
`{ model?, kit?, forkRepo? }` (omitted = current config). Replay re-runs the journalled intents in
original order, **never auto-promotes** (a separate gated adoption step), and **never re-runs
side-effecting entries** (`isExcluded(entry) === entry.sideEffecting`, reported under
`skippedSideEffecting`). So `--model` is confirmed in the supported set.

`[STILL OPEN: what a --since <tag> references (a journal entry tag? a Git tag? a date?) — the only
remaining sub-question, carried on the journal-schema `tag` field.]`

---

## D7 — Loop / goal bounding (denial-of-wallet)

**Decision.** `0 loop "<goal>"` and `0 goal "<objective>"` MUST express and be bounded by an
**eval-quality bar + budget + tool-call + file-touch ceilings**, sharing the same caps as the
self-improvement loop. A cap hit is a **traced, surfaced event**, never a silent stop. The CLI
refuses to start an autonomous run without these caps; enforcement is the runtime's (feature
003/013), the CLI wires and surfaces them.

**Rationale.** §38.2 Table 31: "a loop is autonomous work toward a goal, bounded by an eval bar
and a budget so it cannot run away (§25)" (lines 3017–3018). §76.5: "an autonomous loop is
itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that
keep `0 loop` from running away" (lines 6198–6199); "a cap hit is a traced event and an anomaly
signal, not a silent failure" (line 6207); "a loop is bounded by an eval bar and a budget, so
it 'cannot run away' in either quality or cost" (lines 6218–6220).

**Alternatives considered.** Unbounded loop with a manual kill — rejected by §76.5's
denial-of-wallet threat model and spec NFR-004.

---

## D8 — Same binary, both deploy targets

**Decision.** `dev/build/deploy/promote/rollback/alias/inspect/logs/env/link` are thin
pass-throughs to the resolved **`DeployTarget`** provider (Nitro presets). The *same* binary
serves self-hosted and hosted targets; only `0 link` and the deploy provider differ, both as
lines in `ever.yml`.

**Rationale.** §70.5: "the local CLI is the same binary whether you deploy to your own
Node/Cloudflare target or to one-app.ever.co — only `0 link` and the deploy provider differ, and
both are lines in `ever.yml`, not a different tool" (lines 4777–4779). §70.1 maps each verb to
its Vercel/Git analogue ("vercel promote", "vercel rollback", "vercel env", etc., lines
4459–4491), and "every verb … that an operator runs in CI … has the same name and the same
shape as the tool it replaces. The deliberate boredom is the point" (lines 4557–4558).

**Alternatives considered.** Bespoke per-target verbs — rejected: the idiom is reused
deliberately (spec FR-029), and a deploy *target* may add its own `0 <target>:logs` via the
plugin path (§70.4 line 4725), not by forking the core verbs.

---

## D9 — `0 why` is read-only by construction

**Decision.** `0 why <url>` opens **no write path**. It submits a provenance question to the
model and renders the answer; the command has no diff/commit/journal side effect.

**Rationale.** §38.1 Table 30: `0 why` "teaches the model… nothing — it asks the model to
explain its render … (read-only)" (lines 2974–2977). §70.5: "`0 why` is read-only by
construction; it asks the model to explain, never to change" (line 4776). The §71.4 transcript
shows it surfacing provenance — "`/about ← content/about.md (offices, headcount) + instructions
(tone: warm, cite stats)` ← read-only (§15.2)" (line 4999).

**Alternatives considered.** None — the read-only property is an explicit invariant (spec
FR-015 / NFR-006), enforced by the `EverCommand` contract.

---

## D10 — Behaviour of a verb outside an Ever Zero repo

**Decision.** A non-scaffold verb run where there is no `ever.yml`/`.ever/` MUST give a clear
outcome and a non-zero exit, not a silent failure. The exact code/message is unspecified in the
doc.

**Rationale.** The two-register / branch logic covers bare `0` (empty → scaffold; content →
autodiscover; app → in-place init; Ever Zero repo → console — §24.7 lines 2251–2253). But the doc
does not specify the outcome of, e.g., `0 build` in a non-Ever Zero, non-init-candidate directory.
The one-shot contract demands a status-code exit (§70.3 line 4691), so the *shape* of the
answer (error + non-zero) is constrained even though the *code* is not.

`[NEEDS CLARIFICATION: exact behaviour/exit code when a verb other than init/scaffold runs
outside an Ever Zero repo (spec Clarification 1).]`

---

## D11 — Core-vs-plugin verb collision

**Decision.** Contributed verbs use the namespaced `0 <topic>:<cmd>` form (oclif topic
routing), which structurally avoids collision with flat core verbs. The precedence rule when a
contributed name *does* clash with a core verb is unspecified.

**Rationale.** §70.4: "an oclif plugin registers `0 <topic>:<cmd>` — an analytics extension
adds `0 analytics report`; a deploy target adds its own `0 <target>:logs`" (lines 3074, 4724).
The colon namespace is the design's collision-avoidance mechanism, but the doc does not state
what happens if a plugin tries to shadow a core verb name directly.

`[NEEDS CLARIFICATION: collision/precedence rule between a core verb and a plugin-contributed
verb (spec Clarification 2).]`

---

## D12 — Shipped additive verbs: `0 agents`, `0 migrate` (v2)

**Decision.** Beyond the original §70.1 tree, the shipped CLI carries two additive verbs:
`0 agents <list|create>` (manage specialist sub-agents under `.ever/agents/`, the one-shot facet of
the §38.2 sub-agent primitive) and `0 migrate [<section>]` (the feature-015 detect→import→map→
verify→cut-over source migration). Both are registered in the canonical tree; their deep behavior is
owned by sibling specs (006/034/027 for sub-agents; 015 for migration).

**Rationale.** §38.2 names sub-agents as a teaching/automation primitive; the migration on-ramp is a
first-class adoption path (the bare-`0` "detected-app" branch offers `0 migrate` alongside `0 init`).
Carrying the verbs here keeps the canonical command tree complete (`0 --help`) while deferring
semantics. Spec FR-009e / FR-009f.

**Alternatives considered.** Leaving them entirely to their sibling specs — rejected: the verbs must
resolve in the `0` tree, and `0 --help` must list them, so the registration belongs here.

---

## D13 — Shipped command-base seams: `requiresBoot`, `--profile`, richer context (v2)

**Decision.** The shipped `EverCommand` base adds a `requiresBoot` capability guard (read-only /
no-provider verbs skip kernel boot) and reads a universal `--profile <name>` overlay from raw argv
(honored by any verb). The kernel-bridge `CommandContext` carries `repo`/`resolved`/`journal`/
`config`/`profile`/`log` with a nullable `agent`, and `JournalEntry` gains an optional
`sideEffecting?` flag (replay-excluded).

**Rationale.** These are additive seams that preserve every observable contract: a verb stays a
one-shot with machine output, a status-code exit, and no prompt (FR-002), while gaining cheaper
read-only execution (no provider boot) and a declarative `--profile` overlay (the `0` surface of the
§034 `--profile` primitive). The `sideEffecting` flag implements the replay-exclusion of mutation
intents (FR-024). Spec FR-031 / FR-032 / FR-033.

**Alternatives considered.** Always-boot (no `requiresBoot`) — rejected: it forces read-only
diagnostics to resolve providers they never use. Per-verb `--profile` redeclaration — rejected: the
base reads it once from argv so every verb honors it uniformly.

---

## Cross-stack confirmations (Appendix L)

- **CLI = oclif + Ink** (Appendix L.4 Table 37, lines 7190–7192) — confirmed for both registers.
- **Agent = AI SDK 6 + AI Gateway, hosted-first** (Appendix L.2 Table 35, lines 7088–7093) —
  every teaching/`loop`/`why` verb reaches the model through this `AgentProvider` default.
- **Git data-plane = isomorphic-git + Octokit** (Appendix L.4, lines 7184–7186) — journal +
  `ever.yml` writes go through `GitProvider`, never a shelled-out `git`.
- **Config = `ever.yml` declarative YAML**; `ever.config.ts` rejected (executable) (Appendix L.1
  Table 34, lines 7074–7081) — `0 config`/`0 add`/`0 env` operate on YAML, never code.
- **Auth = Better Auth** (Appendix L.4, lines 7200–7203) — `0 login` authenticates through it
  (or a configured Git host, §70.5).
- **Runtime split = develop on Node 24, deploy on Node/Bun/Deno/edge** (Appendix L.5, lines
  3234–3240) — the `0` authoring binary is a Node CLI; what it deploys is runtime-agnostic.

---

## Known gaps / follow-ups (docs-only; NO code changed in this pass)

Recorded here per the docs-only alignment pass. None is a blocking defect; each is a note for a
future code or governance follow-up. **No source or tests were edited.**

1. **`why`/`validate` read-only is body-level, not type-level.** The contract
   `contracts/cli-command.ts` models read-only verbs with `run(ctx: Omit<CommandContext, "git" |
   "secrets">)` to make a write statically un-typeable. The shipped `commands/why.ts` and
   `commands/validate.ts` instead extend the ordinary `EverCommand` (`oneShot(ctx)`) and uphold
   read-only **by construction at the body level** (no write socket is ever resolved; `validate`
   returns `mutated: false`, `why` returns `readOnly: true`). The invariant holds (zero repo writes,
   no journal append), but the *compile-time* guarantee the contract envisions is not yet realized.
   FOLLOW-UP (optional, code): introduce a `ReadOnlyEverCommand` base whose `oneShot` context omits
   the write sockets, so the read-only invariant is enforced by the type system (tasks T013/T048).

2. **`why`/`content`/`memory` bodies are stubbed (`TODO(M2)`).** The shipped `why.ts` returns a
   placeholder provenance shape pending trace wiring; `content.ts` marks the bulk import/validation as
   `TODO(M2)`; `base-command.ts` `submitIntent` returns a placeholder commit (`"0000000"`) pending the
   GitProvider projection. These are honest stubs that keep the contract shape; they are tracked in
   code as `TODO(M2)`, not silent gaps. No spec change needed — the WHAT is specified; the HOW lands
   with the runtime/GitProvider wiring (features 002/003).

3. **`--since <tag>` vocabulary still open.** `0 replay --since` is supported, but whether the tag is
   a journal-entry tag, a Git tag, or a date is not pinned (carried on the journal-schema `tag`
   field). Governance follow-up; no code change.

4. **oclif `topicSeparator` is a SPACE in the shipped `package.json`** while the design text writes
   topic verbs as `0 <topic>:<cmd>` (colon). Equivalent at runtime; a docs/canonical-form decision
   for governance, not a code defect.

5. **Verb-outside-a-Ever Zero-repo exit code and core-vs-plugin collision** remain open per
   the original clarifications. The shipped commands consistently `fail({ error: "not-an-ever-repo",
   hint: "run \`0 init\` first" }, 2)` (exit code 2) when run outside an Ever Zero repo — which is a *de
   facto* resolution of D10's "clear outcome + non-zero exit" shape (exit 2). FOLLOW-UP (governance):
   ratify exit-code 2 as the canonical "not an Ever Zero repo" code, then fold it into spec Clarification 1.
