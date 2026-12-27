# Data Model — Agent instruction files & unified `AGENTS.md`

**Feature**: `041-agent-instructions` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the instruction-layer recognition domain objects from the design (native recognition of identity / rules / duties / framing / fallback inputs, the
deterministic assembly order, the canonical-sink rule; the
unified, sectioned `AGENTS.md`). Locations, layout detection, and `extends` inheritance come from
`ProjectLayoutRef` and are referenced, not re-modeled here. Types are illustrative
TypeScript — the authoritative contracts live in `./contracts/agent-instructions.ts` and
`./contracts/agent-instructions.schema.json`. Every field traces to the design or a spec
requirement; nothing is invented. All names are **generic** (an *identity file*, a *rules file*, …);
conventional filenames appear only as recognized aliases. Anything not yet in the repos is
**proposed**.

---

## Entity overview & relationships

```
ProjectLayoutRef ──locates──> InstructionFile[] (one per recognized role, per directory)
                             ──detects──>  agentLayoutPresent: boolean   (gates per-directory scope, D6/D7)
                             ──flattens─>  inherited rules already merged (extends resolved upstream, D7)

InstructionAssembler.assemble(inputs, sink)  ──ordered concat──>  InstructionPreamble
   slots: 1 identity → 2 rules → 3 inherited-rules → 4 duties → 5 fallback(AGENTS.md agent sections)
          → 6 framing → 7 .ever/instructions.md  (CANONICAL SINK — wins on conflict, D3)
   deterministic (Principle 3) ⇒ cacheable by content (Principle 4); NEVER a model call

Unified AGENTS.md ──parse──> AgentsDocument { sections: AgentsSection[] }
   each section ──route──> role: 'agent' (→ assembly slot 5) | 'tooling' (→ NOT in the prompt)
   routed by: fenced marker (unambiguous opt-in) > recognized heading (conservative set) > default 'tooling'
   plain AGENTS.md (no agent section) ⇒ entirely 'tooling'  (backward compatible, D4)

Teaching (0 always/never/prefer/tone/goal)  ──writes ONLY──>  .ever/instructions.md  (the sink)
   NEVER round-trips into an authored instruction file (D3)
```

Recognition reads **declarative facts only** — no code is generated, no `Untrusted` artifact is
produced (D8). The policy gate (016) governs downstream tool/skill/memory actions, unchanged.

---

## InstructionRole (the generic recognized roles, FR-001/FR-002)

The fixed, generic vocabulary of instruction-layer roles Ever Zero recognizes. Each role names a
*purpose*, not a product; the conventional filenames are recognized **aliases**.

| Role | Generic meaning | Recognized alias(es) | Assembly slot | Writable? |
|---|---|---|---|---|
| `identity` | persona / voice / values (first-person) | `SOUL.md` | 1 | no (read-only input) |
| `rules` | hard constraints (must always / never / output) | `RULES.md` | 2 (+3 inherited) | no |
| `duties` | role + segregation-of-duties policy | `DUTIES.md` | 4 | no |
| `framing` | task framing + output format + tone | `PROMPT.md` | 6 | no |
| `fallback` | the unified sectioned `AGENTS.md` (agent sections) | `AGENTS.md` | 5 | no |
| `instructions` | native identity input **and** canonical writable sink | `.ever/instructions.md` | 7 (wins) | **yes** |

```ts
/** The generic instruction-layer roles Ever Zero recognizes (FR-001). Names a purpose, not a product. */
type InstructionRole =
  | 'identity'      // persona/voice/values            (alias: SOUL.md)
  | 'rules'         // hard constraints                 (alias: RULES.md)
  | 'duties'        // role + SoD policy                (alias: DUTIES.md)
  | 'framing'       // task framing + output + tone     (alias: PROMPT.md)
  | 'fallback'      // unified AGENTS.md agent sections (alias: AGENTS.md)
  | 'instructions'; // native input + canonical sink    (.ever/instructions.md)
```

**Validation.**
- The recognized role set MUST be fixed and generic; each role MUST list its recognized filename
  alias(es), recognized but never required, never attributed to any product (FR-001, FR-002; NFR-007
  — generic phrasing).
- Exactly one role — `instructions` (`.ever/instructions.md`) — is the **canonical writable sink**;
  all other roles are **read-only inputs** (Principle 10).

---

## InstructionFile (a recognized file located by the layout resolver)

A single recognized instruction file, located by `ProjectLayoutRef` within a directory. Holds the
role, the resolved path, and the raw body. `loadBody()` is lazy so empty/absent roles cost nothing.

```ts
interface InstructionFile {
  role: InstructionRole;
  /** Resolved by ProjectLayoutRef — across .ever/ and recognized root conventions. */
  path: string;
  /** Which recognized alias matched (for the logged routing decision, NFR-003). */
  alias: string;
  /** The directory this file is scoped to: root agent, or a sub-agent dir (D6/D7). */
  scope: 'root' | { subAgent: string };
  /** Lazy: read the raw Markdown body (declarative facts only — never executed, D8). */
  loadBody(): Promise<string>;
}
```

**Validation.**
- An `InstructionFile` MUST be located by `ProjectLayoutRef`, never by a lookup re-implemented in the
  assembler (FR-005, FR-006; CON-002).
- A file inside a sub-agent directory MUST be scoped to that sub-agent, not the root agent (FR-015,
  D6) — `scope` carries the owning sub-agent id.
- The body MUST be treated as data — recognition MUST NOT execute instructions injected through it
  (FR-013; NFR-004 — Principle 5).

---

## AgentsDocument & AgentsSection (the unified, sectioned `AGENTS.md`, FR-003/FR-004/FR-010)

The parse of the **single** `AGENTS.md`. Ever Zero reads the whole file and splits it into sections; each
section is **routed** to the agent (→ assembly slot 5) or kept as repo-tooling (→ not in the prompt).
A plain `AGENTS.md` with no recognized agent section routes entirely to `tooling` (backward
compatible).

```ts
/** The whole AGENTS.md, parsed into routed sections (FR-003). One file, two audiences. */
interface AgentsDocument {
  path: string;
  sections: AgentsSection[];
  /** True iff at least one section routed to 'agent' (else the file is plain repo-tooling, D4). */
  hasAgentSections: boolean;
}

interface AgentsSection {
  /** Heading text (or marker label) of the section; '' for the document preamble before any heading. */
  heading: string;
  body: string;
  /** Where this section goes (FR-003). Default 'tooling' unless recognized as 'agent' (FR-004, D5). */
  route: SectionRoute;
  /** WHY it was routed — for the logged decision (NFR-003): which rule matched. */
  routedBy: 'fenced-marker' | 'recognized-heading' | 'default';
  /** When route==='agent', the instruction role this section feeds (default 'fallback'). */
  as?: InstructionRole;
}

type SectionRoute = 'agent' | 'tooling';
```

**Validation.**
- Ever Zero MUST recognize a **single** unified `AGENTS.md` carrying both general and agent-instruction
  sections; it MUST read the whole file and route **only the agent-relevant sections** into
  instruction assembly (FR-003).
- A section MUST be routed `agent` when it is inside a fenced agent marker **or** carries a recognized
  agent-facing heading; otherwise it MUST default to `tooling` (FR-004, D5).
- A plain `AGENTS.md` with no recognized agent section MUST be treated entirely as repo-tooling
  guidance (today's behavior) — no existing file changes meaning (FR-004, FR-010; NFR-006, backward
  compatibility).
- The resolver MUST **log** each section's route and `routedBy` reason (FR-006, FR-009; NFR-003).
- `[NEEDS CLARIFICATION: the closed set of recognized agent-facing heading titles — interim minimal
  set shipped + the fenced marker as the unambiguous opt-in (research D5). Routed to Governance.]`

### Section routing rule (precedence, D5)

| Precedence | Signal | Result | `routedBy` |
|---|---|---|---|
| 1 | inside `<!-- ever:agent -->` … `<!-- /ever:agent -->` (proposed) | `agent` (slot 5) | `fenced-marker` |
| 2 | heading in the recognized agent-facing set (case-insensitive) | `agent` (slot 5) | `recognized-heading` |
| 3 | anything else | `tooling` (not in the prompt) | `default` |

---

## InstructionAssembler & InstructionPreamble (deterministic assembly, FR-007/FR-008)

The proposed assembler (home: `packages/core/src/agentic/instructions.ts`, proposed) gathers the
recognized inputs (already located + flattened by `ProjectLayoutRef`, D7), orders them by slot, and
emits one preamble. It is a **deterministic ordered concatenation**, never a model call.

```ts
/** Proposed: packages/core/src/agentic/instructions.ts. Deterministic — NEVER a model call (FR-008). */
interface InstructionAssembler {
  /** Assemble the recognized inputs + the canonical sink into ONE preamble, in slot order. */
  assemble(inputs: AssemblyInputs): Promise<InstructionPreamble>;
}

interface AssemblyInputs {
  /** Recognized read-only inputs, located by ProjectLayoutRef; inherited rules already flattened. */
  files: InstructionFile[];
  /** The unified AGENTS.md agent sections (slot 5), already routed. */
  agentSections: AgentsSection[];
  /** The canonical writable sink (slot 7) — .ever/instructions.md; wins on conflict (D3). */
  sink: InstructionFile;        // role === 'instructions'
  /** The directory scope being assembled (root agent or one sub-agent, D6/D7). */
  scope: 'root' | { subAgent: string };
}

/** The assembled identity preamble; deterministic ⇒ cacheable by content hash (Principle 4). */
interface InstructionPreamble {
  text: string;
  /** Ordered provenance — each slot that contributed, for `git diff`-grade traceability. */
  parts: ReadonlyArray<{ slot: AssemblySlot; role: InstructionRole; from: string }>;
  /** Stable hash over (ordered parts); identical inputs ⇒ identical hash (FR-008, NFR-003). */
  contentHash: string;
}

/** The fixed identity-prefix slot order. 1..7; sink last (D2/D3). */
type AssemblySlot = 1 | 2 | 3 | 4 | 5 | 6 | 7;
```

The fixed slot order (the published contract):

| Slot | Source role | Notes |
|---|---|---|
| 1 | `identity` | first-person persona/voice; else the `instructions` identity section |
| 2 | `rules` | hard constraints |
| 3 | inherited `rules` | parent rules via `extends`, appended after own rules (flattened upstream, D7) |
| 4 | `duties` | role + SoD; SoD *semantics* belong to the compliance feature |
| 5 | `fallback` | the unified `AGENTS.md` **agent** sections (D4) |
| 6 | `framing` | task framing + output format + tone |
| 7 | `instructions` | **canonical sink** — the writable surface; **wins on conflict** (D3) |

**Validation.**
- Assembly MUST follow the fixed slot order (FR-007); the canonical sink MUST be last among identity
  inputs and MUST win on conflict (D2/D3).
- Assembly MUST be deterministic (ordered concatenation, no model call), so identical inputs yield a
  **byte-identical** preamble + `contentHash` (FR-008; NFR-003 — Principle 3 boundary); the
  deterministic preamble is therefore cacheable (Principle 4).
- The preamble MUST carry ordered provenance (`parts`) so `git diff` over authored files explains a
  preamble change (FR-008; NFR-003).
- A missing/empty/whitespace-only role MUST be treated as absent and skipped without error (a bare
  repo with only some files still assembles) (FR-010).

---

## TeachingTarget (teaching always writes the sink — never round-trips, D3)

A typed statement of where the `0` teaching family writes. Not a runtime object so much as an
invariant the teaching verbs and the assembler share.

```ts
/** Where teaching lands. Frozen: the ONLY writable instruction target is the canonical sink (D3). */
const TEACHING_TARGET = {
  writesTo: '.ever/instructions.md',  // the canonical sink (role 'instructions')
  authoredFilesAreReadOnly: true,     // 0 always/never/prefer/tone/goal NEVER edit SOUL/RULES/etc.
  conflictWinner: 'sink',             // slot 7 overrides slots 1..6 (D2/D3)
} as const;
```

**Validation.**
- The teaching verbs MUST write only `.ever/instructions.md`; they MUST NOT edit any recognized
  authored instruction file or any `AGENTS.md` section (D3; Principle 10).
- Reflecting teaching back into an authored file MUST be an explicit, eval-gated **materialization**
  export (the generation layer), never a silent in-place edit (cross-ref the generation/
  materialization layer; Principle 10).

---

## Relationship to existing features (CON-002)

| Concern | Owner | This feature's relationship |
|---|---|---|
| File location, layout detection, precedence, `layout:` schema, `extends` flattening | `ProjectLayoutRef` | **Consumes** the resolved view; never re-implements it (D7). |
| Sub-agent recognition / `agents/<n>/` recursion | sub-agent recognition feature | Provides the per-directory scope this feature's `scope` honors (D6). |
| Memory / knowledge / skills / workflows recognition (later slots) | their own features | This feature owns only the identity prefix (slots 1–7); later slots referenced, not specified. |
| Tool/skill/memory access gating | 016-policy-gate / 027-agentic-primitives | Unchanged — downstream of assembly; recognition executes nothing (D8). |
| Emitting a runtime's instruction form (export) | generation/materialization layer | The only path that may write back to an authored file (D3) — out of scope here. |
