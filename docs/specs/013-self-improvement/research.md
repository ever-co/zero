# Phase 0 Research: Self-improvement loop, teaching journal & replay

**Feature**: `013-self-improvement` · **Plan**: ./plan.md · **Spec**: ./spec.md

Each decision is **Decision / Rationale / Alternatives considered**, grounded in the design doc. Anchors cite the extracted design text. Items the design itself leaves open are carried as **[NEEDS CLARIFICATION]** with a conservative default that does not bake in a contested choice.

---

## D1 — Journal on-disk shape & ordering (FR-001, FR-002)

**Decision.** One diffable JSON file per teaching command under `.ever/journal/`, named with a zero-padded, monotonically increasing ordinal + a short slug — e.g. `0001-fact-team-locations.json`. The filename ordinal *is* the canonical replay order. Each append is its own Git commit.

**Rationale.** §38.1: "every fact, correct, prefer, goal — is appended, in order, to a teaching journal in the data repo (`.ever/journal/`)." §45 / §13.1: the journal is "facts about how the site was taught … versioned and reviewable like everything else." One file per teaching makes a single teaching a single reviewable diff (FR-004 "diffable, reviewable artifact") and makes "diff two teachings" (§38.1 "Why a journal") a `git diff` of two files. The ordinal preserves "the order it was issued" (FR-002) independent of filesystem sort quirks.

**Alternatives considered.** A single rolling append-only file (`journal.jsonl`) — rejected: a single teaching is no longer an isolated diff, and concurrent appends contend on one file. A DB/SQLite log — rejected: violates constitution §1 (the repo must read like a description of the business, code-/binary-free) and breaks portability with the repo (FR-010, §13.1 "any runtime can pick it up").

---

## D2 — What a journal entry records (FR-003, FR-005)

**Decision.** An entry records: the teaching **verb** (`fact | correct | forget | prefer | always | never | tone | goal | learn | connect` — §39.1), the natural-language **intent text**, an **ordinal**, an ISO **timestamp**, the **author**, a reference to the **resulting repo diff** (commit SHA), and a **side-effecting** flag (D7). It records *no code* and *no patch body* — only a description of the teaching plus a pointer to the change it produced.

**Rationale.** §38.1: "The journal is facts about how the site was taught (§45), not code." §24.4 / §38.1: "`0 fact` is not a hardcoded field write — it is a prompt the model interprets, deciding where the fact belongs … then proposing a reviewable diff." FR-005 wants the *why* auditable, two teachings diffable, and the site re-derivable — all satisfied by storing the intent + provenance, not the mechanical patch. The commit-SHA reference keeps the entry small while letting a reviewer follow the actual content change through Git.

**Alternatives considered.** Embedding the produced diff/patch in the entry — rejected: that is storing code/output, not the *teaching*, and would bloat every entry and re-introduce code into the repo. Storing only the end state (no journal) — explicitly rejected by the design (§38.1 "Why a journal, not just the final state": storing only the end state "loses why the site is the way it is").

---

## D3 — Literal `content update` escape-hatch entries  **[NEEDS CLARIFICATION]**

**Decision (proposed).** Record a literal content edit (the rare escape hatch, §24.4) as a **distinct entry kind** (`kind: literal`) so it stays in the ordered history (history must remain complete and replayable — spec Edge case) but replay can apply it verbatim instead of re-interpreting it through the model.

**Rationale.** Spec Edge case: "both are still recorded so the history stays complete and replayable." Distinguishing the kind lets replay-over-a-new-model re-interpret *teaching verbs* (where a better model should do better) while leaving a deliberate literal edit literal (re-interpreting it would defeat the user's explicit override).

**Open.** Spec Clarification leaves open "whether literal `content update` edits are appended to the journal identically to interpreted teaching verbs, or recorded as a distinct kind of entry." Defaulting to a distinct kind is reversible and does not lose information either way.

**Alternatives considered.** Treat literal edits identically to verbs — rejected by default because replay would re-interpret a user's explicit literal override on a new model, changing it.

---

## D4 — Conflict / supersession semantics (FR-002)  **[NEEDS CLARIFICATION]**

**Decision (proposed).** Replay applies entries strictly **in order**; a later intent that addresses the same fact **supersedes** the earlier one (last-writer-wins per addressed fact), exactly as the original live teaching sequence resolved it. Replay is not a merge — it re-runs the sequence.

**Rationale.** Spec Edge case: "A journal whose intents conflict or are superseded by later intents (e.g. a fact later corrected) — replaying in order must yield the same resolved end state as the original teaching sequence." Re-running the ordered sequence (rather than merging) is the only construction that *by definition* reproduces the original resolution: the same inputs in the same order through an interpreter.

**Open.** Spec Clarification: "How replay resolves conflicting or superseded intents … replay-in-order semantics vs. last-writer-wins." The proposed default unifies the two — replay-in-order *is* last-writer-wins when a later intent overwrites the same fact. Asserted by `supersede.test.ts`.

**Alternatives considered.** A CRDT/merge of intents — rejected: would not reproduce the original ordered resolution and adds machinery the design never calls for.

---

## D5 — `--since <tag>` selector grammar (FR-008)  **[NEEDS CLARIFICATION]**

**Decision (proposed).** `--since` accepts a **Git tag** *or* a **journal ordinal** (`--since 0042`); both resolve to "entries strictly after this point." Git commit-ish is accepted as a superset where the `GitProvider` supports it.

**Rationale.** §38.2 Table 31: "`0 replay [--since <tag>]`." FR-008: "re-applies only the journalled intents recorded after the given tag." A journal ordinal is the most natural marker because the journal *is* ordinal-ordered (D1); Git tags are what the design's example syntax names.

**Open.** Spec Clarification: "Whether `--since` accepts only Git tags or any commit-ish / journal marker." Accepting both is the least surprising and is a strict superset of the doc's `<tag>`.

**Alternatives considered.** Git tag only — rejected as needlessly restrictive given the journal already has a natural ordinal marker.

---

## D6 — Does `0 replay` auto-promote? (FR-009)  **[NEEDS CLARIFICATION]**

**Decision (proposed).** **No.** `0 replay` only *reconstructs the learned behaviour and reports golden-eval scores* (FR-009). Adopting the reconstructed result on a new model/kit is a **separate, owner-driven** step that flows through the same propose → preview → gate → promote pipeline (FR-024/025).

**Rationale.** Spec scenario 2/3 and Edge case: "the owner needs the scores reported so they can decline to adopt the new target." §38.1: replay "reconstructs the site's learned behaviour … the education is portable across models." Nothing in the design grants replay an autonomous promote; promotion is always the alias-re-point step (§62, §76.4) under the gate. Keeping replay report-only also keeps a *worse* new model from silently landing.

**Open.** Spec Clarification: "Whether `0 replay` ever auto-promotes its reconstructed result, or only reconstructs + reports." Report-only is the safe default and matches Principle 10 (every production-affecting change is gated and reviewed).

**Alternatives considered.** Auto-promote when the new model's eval scores beat the incumbent — rejected for MVP: violates "reviewed-PR flow first" (§14, Principle 10) and the explicitly-open auto-promote bar.

---

## D7 — Side-effect exclusion (FR-011)

**Decision.** A teaching/intent that triggers a side-effecting action (a mutation / POST, or a capability/tool call — §13 "capabilities become actions") is **tagged at journal time** (`sideEffecting: true`) and is **never re-run** by replay or by the loop. The action stays on the origin.

**Rationale.** Spec Edge case: "A side-effecting action (e.g. a mutation / POST) must never be learned by replay and never promoted — it stays on the origin and is never re-run." FR-011: "Replay MUST NOT re-run side-effecting actions." Tagging at journal time (when the verb/capability is known) is the only point where the runtime reliably knows an entry is side-effecting; replay then filters by the tag.

**Alternatives considered.** Detect side effects at replay time by inspecting the intent — rejected: unreliable and risks a double-fire (re-POSTing) if mis-classified; tag-at-source is fail-safe.

---

## D8 — Loop trigger / cadence (FR-030)  **[NEEDS CLARIFICATION]**

**Decision (proposed).** This feature ships the **invokable** surfaces only: `0 review` (run the review/propose pass — §38.2 / §44 "run the self-improvement review pass"), `0 loop "<goal>"` (bounded autonomous run toward a stop bar — §38.2), and the read-only `observe` reader. **Scheduling/headless cadence** (`0 schedule "0 review" nightly`, continuous) is the **automation feature's** concern (§38.2 Table 31 lists `0 schedule` separately) and is out of scope here.

**Rationale.** §38.2: "these commands automate the agent — and they are the self-improvement loop (§14) and traffic-aware prebake (§8.1) exposed as something you can invoke." The loop is "the slowest loop, runs offline" (§75.1 "hours to days"). Separating *invokable* from *scheduled* keeps 013 focused and lets the scheduler feature own cadence.

**Open.** Spec Clarification: "The cadence/trigger model for the offline loop (scheduled, manual `0 review`, or continuous) and whether headless/nightly invocation is in scope for this feature vs. the automation/scheduling feature." Default: invokable here, scheduled there.

**Alternatives considered.** Build a scheduler into 013 — rejected: duplicates `0 schedule` (§38.2) and over-scopes the feature.

---

## D9 — The auto-promote eval bar (FR-027)  **[NEEDS CLARIFICATION — open in the design itself]**

**Decision (proposed).** Default to **human-approved on every route**; expose a per-route `autonomy:` dial keyed on the route's faithfulness history (§76.3). A route with "a long, stable, high-faithfulness record" can have promotions auto-merged once gates pass; a "freshly-migrated or low-confidence route" stays human-approved. The *numeric* bar is operator-set, never hard-coded, until the design closes it.

**Rationale.** §76.4: "The loop's autonomy is graduated, not binary … an operational dial per route, set by the per-route faithfulness history of §76.3." But §28 / §44-M5 explicitly list as *still genuinely open*: "the exact eval bar at which a self-improvement may auto-promote without a human in the loop." So the *mechanism* (per-route graduated dial) is decided; the *threshold* is deliberately not.

**Open.** Spec Clarification flags this as the open design question (§28 "still genuinely open"). FR-027 "needs a concrete default threshold" — the concrete default is **fully human-approved**, which is always safe and matches "ship as a reviewed-PR flow first" (§14).

**Alternatives considered.** Pick a fixed numeric bar (e.g. golden-eval ≥ 0.95 + faithfulness non-regression for N cycles) — rejected for MVP: the design explicitly says this is open; hard-coding it would contradict §28.

---

## D10 — Proposal scope enforcement: "tunes delivery, not truth" (FR-017, FR-018)

**Decision.** The proposer's allowed **write-set is mechanically restricted** to delivery paths: `.ever/instructions.md`, `.ever/kit/`, `.ever/state.json`, the `improve:`/`cache:`/`models:` config blocks, and the model token. **Content folders are read-only to the loop.** A proposal whose diff touches a content fact is **rejected before a PR is opened**.

**Rationale.** §52 / Table 26: "the loop only ever makes responses cheaper and faster (promotion) or safer (blocking a regression). Changing what the site says is always a human or agent acting through the console … never the loop acting on its own. 'Improves itself' means it tunes its own delivery, not its own truth." Appendix C.5 / Listing 9 confirms the shape: the loop's example edit is to `.ever/instructions.md` ("The data did not change; the generation did"). A *mechanical* write-set restriction, not just a prompt instruction, is what makes FR-017/018 testable (`propose-never-push.test.ts`).

**Alternatives considered.** Rely on the review prompt to "not change facts" — rejected: a prompt is not an invariant; the write-set restriction is enforced by construction.

---

## D11 — Budget, ceilings & denial-of-wallet (FR-028, NFR-008)

**Decision.** The loop and replay are treated as **agent runs** and inherit (a) per-run **tool-call and file-touch ceilings** (§76.4) and (b) per-client/per-route **budget caps** (§76.5). On a cap breach the run **degrades to the cheap-tier default** and emits a **traced anomaly event** — never a silent failure or runaway.

**Rationale.** §76.4: "an autonomous loop is itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that keep `0 loop` (§38.2) from running away." §76.5 / §38.2: "a loop is bounded by an eval bar and a budget, so it 'cannot run away' in either quality or cost terms"; on breach "the runtime degrades to the cheap-tier default … A cap hit is a traced event and an anomaly signal, not a silent failure." NFR-008 restates this. The same caps already defend the request path (denial-of-wallet, Appendix F), so the loop reuses, not reinvents, them.

**Alternatives considered.** A loop-specific budget system — rejected: §76.4/§76.5 deliberately reuse the existing per-run ceilings and per-route caps.

---

## D12 — Promote / rollback as alias re-points on a data/model/kit triple (FR-024–026)

**Decision.** Landing an approved improvement is a **versioned Git commit** plus an **alias re-point** at an already-rendered immutable `ever.output/` artifact — **no rebuild, no code redeploy** (consumed from feature 010). Rollback **pins the previous data/model/kit triple** (content via Git, model/kit via config). The eval justification is recorded in the landing commit.

**Rationale.** §76.4: "Promote and rollback are alias re-points. `0 promote` re-points the production alias at an existing rendered artifact (`ever.output/`); there is no rebuild. `0 rollback` does the reverse. Because data, model, and kit are versioned as a triple, reverting is pinning the previous triple — content via Git, model/kit via config — with no code redeploy." §62 confirms instant promote/rollback. Appendix C.5: the landed edit is "versioned, reversible, eval-justified." FR-024 requires recording the eval justification.

**Alternatives considered.** Re-render on promote — rejected: contradicts "no rebuild" (§76.4) and the immutable-artifact model (§62).

---

## D13 — Bi-modal proposal review: HTML for humans, Markdown/JSON for agents (FR-019–021, NFR-006)

**Decision.** Every proposal renders into its **own immutable preview environment at a unique URL**, opened **as a link, never an iframe**. The same artifact is reviewable as **rendered HTML** (humans) and as a **Markdown/JSON projection** (agents) — one source, two projections (constitution §7).

**Rationale.** §76.4: "The PR is a diff a human or agent reads — humans read the rendered HTML in the preview, agents diff the Markdown/JSON projection of the same artifact." §62: "you open it as a link — never an iframe (§9.4), diff it (humans read HTML, agents diff the Markdown/JSON)." NFR-006 / constitution §6: links, never iframes; nothing bypasses the policy gate before it executes.

**Alternatives considered.** A single human-only HTML diff — rejected: agents are a first-class review audience (constitution §7); the design mandates both projections.

---

## D14 — Where the loop's learned state is written back (FR-029, NFR-003)

**Decision.** The loop writes its evolving instructions and learned state back into the **data repo under `.ever/`** — `.ever/instructions.md` (standing instructions) and `.ever/state.json` (learned preferences, A/B outcomes) — committed and reviewable.

**Rationale.** §13.1 / Appendix C.1: "`.ever/` is the framework's folder … the agent's `instructions.md` and `state.json` … This is where self-improvement (§14) writes back." §13.1: "Agent state lives in `.ever/` … versioned with the repo, so any runtime can pick it up and continue — self-improvement is portable." FR-029 / NFR-003 restate the durability + portability requirement. Appendix C.5 shows the concrete edit to `instructions.md`.

**Alternatives considered.** An external state store (DB, vendor) — rejected: breaks portability (FR-010/029) and constitution §1 (state belongs in the repo, not "a vendor's training run", §38.1).

---

## Summary of open items carried into the plan

| Item | Status | Default chosen |
|---|---|---|
| D3 literal-edit journal kind | open (spec) | distinct `kind: literal`, kept in-order |
| D4 supersession semantics | open (spec) | replay-in-order = last-writer-wins per fact |
| D5 `--since` grammar | open (spec) | Git tag **or** journal ordinal |
| D6 replay auto-promote | open (spec) | report-only; promote is separate & gated |
| D8 loop cadence | open (spec) | invokable here; scheduling is the automation feature |
| D9 auto-promote eval bar | **open in the design (§28)** | human-approved default; per-route operator dial |

All other decisions (D1, D2, D7, D10, D11, D12, D13, D14) are settled directly by the design doc and the constitution.

---

## D15 — As-built implementation map (added during the docs↔code alignment pass)

The Phase-1 plan sketched a single `packages/runtime/src/improve/` subsystem. The **shipped** open-core layout distributes this feature's three arms across the packages that already owned the surrounding concerns, rather than one new runtime sub-tree. This section records the **as-built** map so every spec reference resolves to real code. **Nothing was removed** — the same responsibilities exist; they live where the rest of their concern already lives.

**Decision (as-built).** The 013 subsystem ships as three cooperating locations:

| Concern (FR) | Shipped location | Notes |
|---|---|---|
| Teaching journal — append-only, ordered (FR-001–005) | `apps/cli/src/journal.ts` (`TeachingJournalStore`) | One `.ever/journal/<ordinal>-<slug>.json` per teaching; 0-based, zero-padded `index`. |
| Journal append from a teaching verb (FR-004) | `apps/cli/src/base-command.ts` (`TeachingEverCommand.appendJournal`/`teach`) + `apps/cli/src/author.ts` (`resolveAuthor`) | Each teaching verb (`fact`/`correct`/…/`connect`/`goal`) appends exactly one entry after its diff lands. `why` does not (`appendsJournal: false`). |
| Journal / loop entry shapes (FR-002/003/011, FR-028) | `apps/cli/src/contracts.ts` (`JournalEntry`, `LoopBudget`, `LoopStop`) | The authoritative TS shapes the `0` binary carries; mirror the design contracts in `contracts/`. |
| `0 replay` — re-run journal, `--since/--model/--kit/--fork` (FR-006–011) | `apps/cli/src/commands/replay.ts` (`isExcluded`, `applySince`, `ReplayRun`) | Selects + filters entries now; the re-run-through-Agent + eval-score collection is `TODO(M2)`. |
| `0 loop "<goal>"` — bounded autonomous run (FR-028/030) | `apps/cli/src/commands/loop.ts` + `apps/cli/src/loop-budget.ts` (`parseLoopBudget`) | Refuses to start without an eval bar + a ceiling (NFR-008); the loop drive is `TODO(M2)`. |
| `0 review` — propose-only pass (FR-015/016/030) | `apps/cli/src/commands/review.ts` | Returns the propose-only shape; the runtime Reviewer drive is `TODO(M2)`. |
| `0 goal` — state a loop objective (FR-030) | `apps/cli/src/commands/goal.ts` | Teaching verb; appends a `goal` journal entry (`destination: loop-goal`). |
| Serve-time demand harvest + shared self-building shapes (FR-014/031, demand ledger) | `packages/runtime/src/demand/**` (`contracts.ts`, `harvest.ts`, `spool.ts`, `signals.ts`, `index.ts`) | The runtime owns only the cheap fire-and-forget harvest + the `DemandEvent`/`DemandLedger`/`RouteManifest(Entry)`/`RouteProposal`/`ContentGap` shapes; re-exported from the `@ever-zero/runtime` barrel. |
| Traffic rollup signals (FR-014) | `packages/runtime/src/traffic/{record,rollup}.ts` | The `.ever/traffic/` rollup the loop observes. |
| Generation-trace provenance + offline trace replay (NFR-007) | `packages/runtime/src/trace/{trace,replay,telemetry}.ts` | `replay.ts` reconstructs a response from its trace and exposes `isReplayable`/`replayDrift` over the data/model/kit triple. This is the *trace* replay (NFR-007); the *journal* replay is the CLI `0 replay`. |
| **Self-building engine (v2) — genesis → rollup → cluster → ground-check → propose/gap → gate → commit (FR-031–039, NFR-011)** | `packages/plugins/self-building/**` (`@ever-zero/plugin-self-building`, feature **028**) | The offline shape-growth engine, surfaced as the `0 synthesize` command. Owns route synthesis, the content-gap guardrail, grounded-route gating, route-manifest grow/retire, autonomy (`faithfulnessBarFor`/`reviewModeFor`), and the shape proposer (`asShapeChange`/`SHAPE_DIMENSIONS`). |
| Self-improvement loop *seam* in the example app | `ever/examples/jobs-site.test/src/seams/self-improvement.ts` (`SelfImprovementSeam`) | The injectable §14 distil-to-Tier-2 fake mirroring the 013 contract — swapped for the real loop behind a flag once it lands (CON-001). |

**Rationale.** The shipped repo already organises by concern: the journal + every teaching verb live in `ever-zero-cli` (the surface that *issues* teachings), demand harvest + provenance live in `@ever-zero/runtime` (the request path that *produces* the signals), and the v2 shape-growth engine lives in its own Apache-2.0 plugin `@ever-zero/plugin-self-building` (feature 028, exactly the boundary D-v2-12 anticipated). The `improve/` single-tree of the original plan would have *duplicated* the journal (already in the CLI) and the demand/trace shapes (already in the runtime). Keeping the as-built map additive preserves every requirement while pointing each at real code.

**No requirement, ID, or behaviour was removed by this remap** — only the file paths the spec *references* were corrected to the shipped tree (see plan.md "Project Structure — as-built note" and tasks.md "As-built location note").

---

## D16 — Journal entry on-disk field names (as-built; refines D1/D2)

**Decision (as-built).** The shipped `JournalEntry` (`apps/cli/src/contracts.ts`) is:

```ts
interface JournalEntry {
  index: number;          // 0-based, strictly increasing — the canonical replay order (D1)
  verb: string;           // fact | correct | … | goal (§39.1)
  intent: string;         // the exact operator text — facts about the teaching, never code (FR-003)
  at: string;             // ISO timestamp
  tag?: string;           // optional marker for `0 replay --since <tag>` (D5)
  commit?: string;        // resulting Git commit ref (provenance, D2)
  author?: string;        // who taught it (resolveAuthor, provenance)
  sideEffecting?: boolean; // excluded from replay when true (FR-011, D7)
}
```

**Differences from the D1/D2 design sketch (additive clarifications, nothing dropped):**
- The ordinal field is named **`index`** and is **0-based** (the first entry is `index: 0`, file `0000-<slug>.json`), not the 1-based `ordinal`/`0001-` the sketch showed. Zero-padding to 4 digits keeps lexical sort == numeric sort (proven by `apps/cli/test/journal.test.ts`).
- The timestamp field is **`at`** (not `issuedAt`); the commit pointer is **`commit`** (not `commitRef`); both `commit` and `author` are **optional** on the shipped shape.
- `--since` is resolved against the entry's own **`tag`** field *or* a numeric **`index`** comparison (`e.index > Number(since)`), not against a Git-tag lookup through the `GitProvider` (D5's "Git tag or journal ordinal" is realised as "an entry `tag` marker or a journal index"). This is a strict, simpler superset that still satisfies FR-008.
- The `kind: 'interpreted' | 'literal'` discriminator and the `literalContent` payload (D3) are **not yet present** on the shipped entry — the literal escape-hatch entry kind remains a documented `[NEEDS CLARIFICATION]` / future field (D3, T053), tracked below as a known gap rather than removed.

**Rationale.** These are the names the shipped `TeachingJournalStore` reads/writes and the `journal.test.ts` asserts; aligning the spec to them keeps every reference accurate. The semantics (ordered, append-only, code-free, one-commit-per-teaching, side-effect flag) are unchanged from D1/D2.

---

## Known gaps / follow-ups (recorded during the docs↔code pass — DOCS-ONLY, no code edited)

These are real spec↔code deltas observed while aligning the docs. Per the docs-only stance they are **recorded here, not fixed in code**:

- **G1 — `connect` is journalled `sideEffecting: false` (FR-011 risk).** `TeachingEverCommand.teach` (`apps/cli/src/base-command.ts:155`) hard-codes `sideEffecting: false` for *every* teaching verb, including `0 connect` (which binds a live data source / capability). The 013 fixture (`0005-connect-slack.json`, tasks T007) and FR-011 / D7 expect a side-effecting teaching (`connect`) to be flagged `sideEffecting: true` so `0 replay` skips it. As shipped, a `connect` entry would *not* be excluded by `isExcluded` (which keys solely on `entry.sideEffecting === true`). **Follow-up:** thread a per-verb `sideEffecting` flag through `teach()` (e.g. mark `connect` and any capability-binding verb side-effecting) so replay's exclusion is correct. *No code changed in this pass.*
- **G2 — CLI verbs are M2-stubbed.** `0 replay`, `0 loop`, and `0 review` select/validate inputs and return the correct result *shape* but do not yet drive the runtime Replayer / loop / Reviewer (each carries an explicit `TODO(M2)`): `replay` returns `evalScores: []`, `loop`/`review` return `proposals: []`. The behavioural FRs (FR-006 re-run, FR-009 eval scores, FR-015 review) are therefore *surface-complete, behaviour-pending*. **Follow-up:** land the M2 runtime drive. *Tracked as a not-yet-done behaviour in tasks.md, not as a removal.*
- **G3 — `improve:` / `selfBuild:` ever.yml block not yet a runtime config schema.** The `ImproveConfig` Zod block in `contracts/journal-entry.schema.ts` is design-only; the shipped autonomy/budget config is realised as the plugin's `SelfBuildingConfig` (`packages/plugins/self-building/src/config.ts`, gated by `faithfulnessBarFor`/`reviewModeFor`) plus the CLI's `parseLoopBudget`. The unified `improve:` boot-time parse (plan task T049) is **not yet wired** into runtime config loading. **Follow-up:** add the `improve:`/`selfBuild:` parse to runtime config when the loop drive (G2) lands. *No code changed.*
- **G4 — Literal escape-hatch entry kind (D3) not yet on disk.** See D16. The `kind`/`literalContent` fields are absent from the shipped `JournalEntry`; the literal-edit distinction remains an open clarification, not a shipped behaviour.
