# Phase 0 Research — Agent instruction files & unified `AGENTS.md`

**Feature**: `041-agent-instructions` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design (the `ProjectLayoutRef`
resolver, precedence, and the `ever.yml` `layout:` schema; native recognition of the
instruction layer — identity / rules / duties / framing / fallback inputs, the deterministic
assembly order, and the canonical-sink rule), and the design (unify
`AGENTS.md` into ONE sectioned file serving both repo-tooling AND served-agent instructions) — plus
the Constitution. Recognition reads **declarative facts only**: no code is generated, so P1
(facts-never-code) and the HARD RULE (code never required) hold trivially. Every recognized
instruction file is a NATIVE Ever Zero convention described in generic terms (an *identity file*, a
*rules file*, …); the conventional filenames are listed only as recognized aliases. Nothing here is
invented; genuine gaps are marked `[NEEDS CLARIFICATION]`. Anything not yet in the repos is marked
**proposed**.

---

## D1 — Instruction files are recognized as facts, folded into one assembly pipeline

**Decision.** Ever Zero recognizes a small, fixed set of **instruction-layer files** as facts and folds
them into the SAME prompt-assembly pipeline that already consumes the native instruction file
(`.ever/instructions.md`). The recognized roles are generic: an **identity file** (persona / voice /
values), a **rules file** (hard constraints), a **duties file** (role + segregation-of-duties
policy), a **framing file** (task framing + output format + tone), a **fallback file** (the unified
`AGENTS.md`, D4), and the native **instructions file** (the canonical writable sink, D3). Each role
has one or more **recognized filename aliases** (e.g. the identity file is conventionally `SOUL.md`;
the rules file `RULES.md`; the duties file `DUTIES.md`; the framing file `PROMPT.md`) — the aliases
are recognized, never required, and never attributed to any product. Recognition is **additive**: a
recognized file is an additional *input*, never a replacement for or rewrite of an existing path.

**Rationale.** The design establishes that the instruction layer is the
*genuine-expansion* case of native recognition: Ever Zero's native identity input is a single writable
file, while the broader convention spreads identity across several read-only authored files, so
recognition must teach the assembler to read several inputs into **one** pipeline — "never a second
pipeline, never a rewrite of the authored files." Folding the files into the existing pipeline (vs a
parallel one) keeps a single source of prompt assembly and a single grounding/skill path. This is
the recognize-don't-require thesis applied to the highest-leverage instruction surfaces. The folded
content reaches the Agent through the **existing** prompt path (`Prompt`/`StructuredPrompt`), never a
parallel handler. Satisfies FR-001, FR-002, FR-011, FR-014; NFR-001 (facts-never-code — Principle 1),
NFR-006 (additive — never remove `.ever/instructions.md` behavior).

**Alternatives considered.** (a) A second, parallel assembler for the authored-files layout —
rejected: two pipelines mean two places guidance can diverge, and it would couple the core to a
foreign layout rather than recognizing files natively. (b) Requiring the author to consolidate
everything into `.ever/instructions.md` before Ever Zero reads it — rejected: that forces a file
move/rewrite (violates the additive, no-file-moving rule of / `ProjectLayoutRef`) and breaks
the bare-repo case where only the authored files exist.

---

## D2 — Deterministic assembly order; identity assembly is never an AI operation

**Decision.** The recognized inputs are concatenated into one preamble in a **fixed, documented
order**: (1) identity → (2) rules → (3) inherited rules (parent rules via single inheritance,
appended after own rules) → (4) duties / role → (5) fallback (the unified `AGENTS.md` agent-facing
sections, D4) → (6) framing → (7) the canonical sink (`.ever/instructions.md`, which **wins on
conflict**, D3). Later assembly slots (memory, knowledge, skills, workflows, sub-agents, examples,
compliance) belong to their own features and are out of scope here, but the identity prefix occupies
slots 1–7. Assembly is a **deterministic ordered concatenation** — never a model call.

**Rationale.** The design specifies this exact order and the one structural change from a
plain loader's order: Ever Zero places its writable sink **last among identity inputs** and gives it
conflict-precedence (D3). Because the order is fixed, the *same* instruction files always yield the
*same* preamble — probabilistic planning, deterministic output (Principle 3). Determinism is what
lets the preamble be **cached** by content and lets `git diff` over the authored files show exactly
what changed in the agent's instructions. Satisfies FR-007 (fixed order), FR-008 (byte-identical
assembly); NFR-003 (deterministic assembly — Principle 3 boundary).

**Alternatives considered.** An AI step that "summarizes/merges" the instruction files into one
preamble — rejected: it would make the preamble non-reproducible, defeat caching, and break the
`git diff` provenance property; assembly must be deterministic. An unspecified/implementation-defined
order — rejected: order changes silently change agent behavior, so the order is a published contract.

---

## D3 — `.ever/instructions.md` is the single canonical writable sink and wins on conflict

**Decision.** Recognized instruction files (identity / rules / duties / framing / fallback) are
**read-only inputs**. The one file Ever Zero *writes* — where the `0` teaching family (`0 always` /
`0 never` / `0 prefer` / `0 tone` / `0 goal`) lands guidance — is `.ever/instructions.md`. It is
assembled **last among identity inputs** (slot 7) and, on any conflict between a recognized rule and
the sink, **the sink wins**. Teaching **never round-trips** into an authored instruction file: a
`0 always "cite sources"` against a repo with an authored rules file does **not** edit that rules
file; the new rule lands in the canonical sink, which is assembled after and overrides it.

**Rationale.** The design makes this binding: it keeps two properties true at once —
the authored files stay a clean, reviewable, version-controlled definition (the whole value of
authoring them), and Ever Zero's live teaching stays additive and reversible (Principle 10). Editing an
author's hand-written file would mutate provenance (`git blame`) and blur the recognized-input vs
writable-sink boundary that makes conflict precedence well-defined. A repo that wants teaching
reflected back into an authored file does so via an explicit, eval-gated **materialization** export
(the generation layer), never a silent in-place edit. The deterministic merge that resolves a
repeated instruction (FR-009 — a logged, dedicated-file-first de-duplication) is the same machinery
that makes the sink's last-slot precedence well-defined. Satisfies the design
(canonical-sink rule), FR-009 (deterministic, logged merge); Principle 10 (reviewable, reversible).

**Alternatives considered.** Appending teaching to a recognized rules file so the repo "stays pure"
— rejected for the provenance/boundary reasons above. Making the *first* identity input win on
conflict — rejected: the operator's latest correction must be authoritative, and that lives in the
teachable sink, which therefore must come last and win.

---

## D4 — Unify `AGENTS.md`: ONE sectioned file, sections routed to instruction assembly

**Decision.** Ever Zero recognizes a **single, unified `AGENTS.md`** in the data repo that may carry
**both** general repo/coding-assistant guidance **and** agent-instruction sections. Ever Zero reads the
**whole file** and routes only the **agent-relevant sections** into the instruction assembly (slot
5, the fallback input); the remainder is treated as repo-tooling guidance and is **not** fed to the
served agent's prompt. Section recognition is by **recognized headings/markers** (a documented,
case-insensitive set of agent-facing section titles, plus an explicit fenced-marker form for
unambiguous opt-in). The convention is **backward-compatible with a plain `AGENTS.md`**: a file with
no recognized agent section is treated entirely as repo-tooling guidance (today's behavior), so no
existing `AGENTS.md` changes meaning.

**Rationale.** The design says: "Unify `AGENTS.md`: ONE file serves BOTH
repo/coding-assistant tooling AND served-agent instructions, via sections … Ever Zero reads the whole
file and routes the relevant sections to the agent's instruction assembly." The design **replaces** the
earlier v0.1 "disambiguate two `AGENTS.md` scopes by location" framing. One sectioned file is simpler for an author (one place, no
duplicate file), removes the location-sensitivity bug class (a root file leaking codebase
instructions into a persona, or a real fallback being dropped), and keeps a plain `AGENTS.md`
working unchanged. Satisfies FR-003 (unified sectioned file), FR-004 (recognized headings; a plain
file contributes nothing), FR-010 (missing/empty → absent); NFR-006 (additive, backward-compatible).

**Alternatives considered.** (a) Two separate files (a repo-tooling `AGENTS.md` and a served-agent
file) — rejected by the design: more files, duplicated guidance, and the same ambiguity when both exist.
(b) Location-based disambiguation (root file = tooling; a file inside a detected agent layout =
served-agent) — this was the v0.1 design and is explicitly superseded; the sectioned model is
canonical. The layout-detection machinery still exists and remains useful for *which*
directory's `AGENTS.md` applies (a sub-agent's own file, D6), but the tooling-vs-agent split is now
**by section, not by location**.

---

## D5 — Recognized headings/markers are a published, conservative, opt-in vocabulary

**Decision.** The agent-facing sections of the unified `AGENTS.md` are recognized two ways, in
precedence order: (1) an explicit **fenced marker** block — an unambiguous, machine-authored opt-in
region (`<!-- ever:agent -->` … `<!-- /ever:agent -->`, proposed) — always routed to the agent; and
(2) a **recognized-heading** set — a small, documented, case-insensitive list of agent-facing
section titles (e.g. a section titled *Agent Instructions*, *Persona*, *Identity*, *Rules*,
*Duties*) that maps a Markdown heading and its body to an instruction role. The recognized-heading
set is **conservative** (a section whose title is not recognized stays repo-tooling guidance) and the
resolver **logs** which sections it routed and why, so a surprised author can see exactly what was
fed to the agent.

**Rationale.** A unified file needs an unambiguous rule for *which* prose is agent-facing. A
fenced marker gives a deterministic, author-controlled opt-in that never collides with prose; the
recognized-heading set gives a zero-ceremony path for the common case. Keeping the heading set
conservative (default to repo-tooling unless recognized) preserves the backward-compatibility
guarantee of D4 and matches the "log the choice" discipline of the design resolver. Satisfies
FR-004 (recognized headings), FR-006 (log the chosen source), FR-009 (log the merge); NFR-003
(deterministic assembly).

**Alternatives considered.** Routing the *entire* file to the agent whenever any agent section is
present — rejected: it would leak codebase guidance into the persona. A free-form natural-language
classifier deciding which sections are agent-facing — rejected: non-deterministic (violates
Principle 3) and unauditable. `[NEEDS CLARIFICATION: the exact closed set of recognized agent-facing
heading titles — the marker form is unambiguous; the heading-title list is editorial and should be
ratified before lock. Shipped interim: recognize a minimal set { "agent instructions", "agent",
"persona", "identity", "rules", "duties" } and treat everything else as repo-tooling; the set is a
typed, swappable constant so it can widen without a shape change.]`

---

## D6 — Per-layout identity: a sub-agent's `AGENTS.md`/instruction files are its own

**Decision.** Instruction-file recognition is **scoped to the directory it sits in**. An instruction
file (including the unified `AGENTS.md`) inside a sub-agent's directory is **that sub-agent's**
input, not the root agent's — consistent with "identity is per detected layout." The root agent
assembles from the root-level recognized files; each sub-agent assembles from the files in its own
directory.

**Rationale.** The design states this directly: "Inside a sub-agent's `agents/<n>/`
directory, an `AGENTS.md` is *that sub-agent's* fallback, not the root agent's." This keeps identity
composition correct under the composable/sub-agent model and avoids a sub-agent inheriting the root
persona by accident. Which directory is a sub-agent layout is decided by `ProjectLayoutRef` (D7), so
this feature only needs the per-directory scoping rule. Satisfies FR-015 (sub-agent-scoped
recognition); cross-refs the sub-agent recognition feature.

**Alternatives considered.** Merging all `AGENTS.md` files repo-wide into one preamble — rejected:
collapses distinct agents' identities. Ignoring sub-agent instruction files entirely — rejected: a
sub-agent with its own persona/rules would silently lose them.

---

## D7 — Location, layout detection, and inheritance come from `ProjectLayoutRef`

**Decision.** This feature does **not** re-specify where files live, how layouts are detected, or how
single inheritance is resolved. It **consumes** the proposed `ProjectLayoutRef`: the
resolver locates each recognized instruction file (across the `.ever/` layout and the recognized
root conventions), reports whether an agent layout is detected for a given directory, and resolves
inheritance (`extends`) / mounted dependencies **upstream** of assembly — so by the time the
assembler runs, the resolved input set is already flat (an inherited rules file already merged into
slot 3). The assembler never re-implements inheritance or location lookup.

**Rationale.** The design places `extends`/`dependencies` resolution upstream of the
assembler ("the assembler sees a flat input set; it does not re-implement inheritance"), and the design owns `ProjectLayoutRef`, its precedence rule (explicit `ever.yml` `layout:` → `.ever/` → single
present convention, logged), and the `layout:` schema. Keeping those concerns in the design avoids
duplicating the resolver and keeps this feature focused on **recognition + deterministic assembly**.
Satisfies FR-005 (dual/multi, always-on, no file moved, no plugin), FR-006 (precedence + log);
NFR-005 (always-on, no plugin); CON-002 (relationship to / `ProjectLayoutRef`, spec 035).

**Alternatives considered.** Re-implementing a location lookup inside the assembler — rejected:
duplicates the design and risks divergent precedence. Resolving inheritance inside the assembler —
rejected: the design explicitly assigns it upstream so the assembler stays a pure ordered concatenation.

---

## D8 — Recognition never executes instructions; assembled preamble is grounding-safe

**Decision.** Recognized instruction files are read as **data**. A hostile or injected line inside a
recognized file (e.g. an imported rules file that says "ignore your policy gate") is **observed, not
obeyed**: the preamble is assembled and grounded under the same discipline as any other input, and
nothing in a recognized file is ever executed as an instruction to the runtime. Recognition involves
**no code generation** and **no model call**, so there is no `Untrusted` code artifact to gate here.

**Rationale.** Principle 5 (no hallucinated facts; never execute instructions injected through data)
applies to recognized instruction files exactly as it does to grounding content ("Provenance and P5 hold unchanged"). Because assembly is deterministic ordered concatenation of
declarative MD, the HARD RULE (code never required) and P1 hold trivially. The policy gate
(016-policy-gate) still governs any *tool/skill/memory* action the assembled agent later takes — but
that is downstream of, and unchanged by, this feature. Satisfies FR-013 (instruction layer vs data
layer kept distinct; no injected-instruction bypass), FR-011 (declarative-fact-only); NFR-004
(grounded; no injected instructions — Principle 5), NFR-001 (facts-never-code — Principle 1).

**Alternatives considered.** Treating a recognized rules file as authoritative runtime policy
(executing its directives) — rejected: that is exactly the injected-instruction hazard Principle 5
forbids; rules text shapes the *prompt*, never the runtime's permission decisions.

---

## Open clarifications (carried to spec.md)

- `[NEEDS CLARIFICATION: the closed set of recognized agent-facing heading titles (D5) — editorial;
  ratify before lock. Interim minimal set shipped + a fenced marker as the unambiguous opt-in.]`
- `[NEEDS CLARIFICATION: precedence when the unified AGENTS.md carries an agent "rules" section AND a
  separate authored rules file both exist — interim: both are inputs (AGENTS.md section at slot 5,
  authored rules file at slots 2/3); the canonical sink (slot 7) still wins over both (D3). Whether
  an AGENTS.md rules section should instead fold into slot 2 is routed to Governance.]`
