/**
 * @ever-zero/core · instructions/contract.ts — VENDORED contract for the native instruction layer
 * (041-agent-instructions). The spec copy at
 * `docs/specs/041-agent-instructions/contracts/instruction-files.ts` is AUTHORITATIVE; this is a
 * byte-faithful in-source mirror so recognition reads ONE recognized set rather than hard-coding
 * scattered filename checks (FR-012; repo rule "spec contracts are vendored, not imported"). Keep
 * this file in sync with the spec copy; the spec copy wins on any divergence.
 *
 * NATIVE spec => GENERIC phrasing only. The role/slot/sink/preamble vocabulary here is the
 * authoritative type shape for 041 — it supersedes the looser concept/alias/assembly-order wording
 * in plan.md/tasks.md (which are illustrative). Conventional filenames appear ONLY as recognized
 * aliases (BUILTIN_ALIASES), never attributed to any product (NFR-007).
 *
 * TODO(T032) [NEEDS CLARIFICATION — route to Governance] the `ever.yml` `layout:` key NAMES that
 * widen the recognized instruction set (per-role alias overrides + `instructions.agentsFile.
 * recognizedHeadings`) must be RECONCILED with the 036 `ProjectLayoutRef` `layout:` schema
 * (`packages/core/src/onramp/layout/`), so 041 reads the SAME located inputs rather than defining a
 * parallel key namespace. The vendored contract here narrates these keys illustratively; the binding
 * schema is owned by 036. (Spec docs cite "035" for the resolver, but 035 is `AgentRuntimeRef`; the
 * `layout:` schema shipped under 036 — reconcile against 036.) Linked to plan "Complexity & Risks".
 *
 * --- BEGIN VENDORED SPEC COPY (instruction-files.ts) ----------------------------------------------
 *
 * Contract: the recognized instruction-file set, the unified `AGENTS.md` section model, and the
 * deterministic assembly order — the SINGLE source of truth (FR-012).
 *
 * Feature 041-agent-instructions. This is the one contract FR-012 mandates: source code that
 * recognizes instructions MUST consume this set rather than hard-coding scattered filename checks. It
 * enumerates the generic recognized roles (an identity file, a rules file, a duties file, a
 * prompt-template/framing file, the unified `AGENTS.md` fallback, and the native instructions file),
 * their recognized filename aliases, the unified-`AGENTS.md` section model + recognized headings, and
 * the DETERMINISTIC assembler that folds the recognized inputs + the canonical sink into one preamble
 * in a fixed slot order. (The sibling design-companion `agent-instructions.ts` re-exports this file.)
 *
 * Design refs: the design (native recognition of the instruction layer; the
 * assembly-order table; the canonical-sink rule; teaching never round-trips into authored files;
 * per-sub-agent identity) and feature 035 (`ProjectLayoutRef` — location, layout detection,
 * precedence, the `ever.yml` `layout:` schema, and `extends` flattening, all UPSTREAM of assembly).
 * UNIFY `AGENTS.md` — ONE file serves both repo/coding-assistant and
 * served-agent instructions, via sections; Ever Zero reads the whole file and routes the agent-relevant
 * sections into instruction assembly; backward-compatible with a plain `AGENTS.md`. Constitution:
 * Principle 1 (facts-never-code — instruction files are facts; no code is generated), Principle 2
 * (the Agent is the handler — these files feed the prompt the Agent assembles at request time),
 * Principle 3 (deterministic output — assembly is ordered concatenation, never a model call),
 * Principle 4 (cache-first — a deterministic preamble is cacheable by content), Principle 5 (no
 * executing instructions injected through data — a recognized file is read, never obeyed by the
 * runtime), Principle 8 (everything swappable / additive — recognition adds inputs, never replaces a
 * path), Principle 10 (reviewable, reversible — teaching lands in the writable sink as a Git change).
 *
 * Names are GENERIC; conventional filenames appear only as recognized aliases, never attributed to
 * any product. Locations/precedence/inheritance are NOT modeled here — `ProjectLayoutRef` (feature
 * 035) resolves them and hands the assembler a flat, located input set.
 *
 * LOAD-BEARING INVARIANT: instruction assembly is a DETERMINISTIC ordered concatenation (never a
 * model call), and the canonical writable sink (`.ever/instructions.md`, slot 7) is assembled LAST
 * among identity inputs and WINS on conflict; teaching (`0 always/never/prefer/tone/goal`) writes
 * ONLY the canonical sink and NEVER round-trips into any authored instruction file or `AGENTS.md`
 * section — so identical inputs always yield a byte-identical preamble + contentHash, and `git diff`
 * over the authored files explains every change to the agent's instructions.
 *
 * Proposed home (when this lands in the repo): packages/core/src/agentic/instructions.ts.
 * Illustrative TypeScript, not an implementation.
 */

// ---------------------------------------------------------------------------
// (1) Recognized instruction roles — generic; conventional filenames are aliases (FR-001/FR-002)
// ---------------------------------------------------------------------------

/** The generic instruction-layer roles Ever Zero recognizes. A role names a PURPOSE, not a product. */
export type InstructionRole =
  | 'identity'      // persona / voice / values (first-person).  Alias: SOUL.md          → slot 1
  | 'rules'         // hard constraints (must always / never / output).  Alias: RULES.md → slot 2 (+3)
  | 'duties'        // role + segregation-of-duties policy.  Alias: DUTIES.md            → slot 4
  | 'framing'       // task framing + output format + tone.  Alias: PROMPT.md            → slot 6
  | 'fallback'      // the unified sectioned AGENTS.md (agent sections).  Alias: AGENTS.md → slot 5
  | 'instructions'; // native input AND the canonical writable sink (.ever/instructions.md) → slot 7

/** A recognized filename alias for a role — recognized, never required, never product-attributed. */
export interface RecognizedAlias {
  role: InstructionRole;
  /** e.g. 'SOUL.md' for identity, 'RULES.md' for rules. The default `.ever/` path for instructions. */
  filename: string;
}

/**
 * The built-in recognized aliases (FR-002). Additive: a site MAY widen these via ever.yml
 * `instructions.aliases` (agent-instructions.schema.json); the built-ins are always recognized.
 */
export const BUILTIN_ALIASES: readonly RecognizedAlias[] = [
  { role: 'identity', filename: 'SOUL.md' },
  { role: 'rules', filename: 'RULES.md' },
  { role: 'duties', filename: 'DUTIES.md' },
  { role: 'framing', filename: 'PROMPT.md' },
  { role: 'fallback', filename: 'AGENTS.md' },
  { role: 'instructions', filename: '.ever/instructions.md' },
] as const;

/** The fixed identity-prefix slot order. 1..7; the sink is last (slot 7). */
export type AssemblySlot = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Maps each role to its assembly slot. Inherited rules occupy slot 3 (appended after own rules). */
export const ROLE_SLOT: Readonly<Record<InstructionRole, AssemblySlot>> = {
  identity: 1,
  rules: 2,
  duties: 4,
  fallback: 5,
  framing: 6,
  instructions: 7,
} as const;

/** The one writable role; every other role is a read-only input (Principle 10). */
export const CANONICAL_SINK_ROLE: InstructionRole = 'instructions';

// ---------------------------------------------------------------------------
// (2) A recognized instruction file, located by ProjectLayoutRef (feature 035) (FR-005/FR-006)
// ---------------------------------------------------------------------------

/** Which directory a recognized file belongs to: the root agent, or one sub-agent (D6/D7). */
export type InstructionScope = 'root' | { readonly subAgent: string };

/** A single recognized instruction file. Located by ProjectLayoutRef; body is declarative facts. */
export interface InstructionFile {
  readonly role: InstructionRole;
  /** Resolved by ProjectLayoutRef across the `.ever/` layout and recognized root conventions. */
  readonly path: string;
  /** Which recognized alias matched — surfaced in the logged routing decision (NFR-003). */
  readonly alias: string;
  readonly scope: InstructionScope;
  /** Lazy read of the raw Markdown body. Treated as DATA — never executed (FR-013; Principle 5). */
  loadBody(): Promise<string>;
}

// ---------------------------------------------------------------------------
// (3) The unified, sectioned AGENTS.md (FR-003/FR-004/FR-010)
// ---------------------------------------------------------------------------

/** Where a section goes: into the served agent's prompt, or kept as repo-tooling guidance. */
export type SectionRoute = 'agent' | 'tooling';

/** WHY a section was routed — for the logged decision (FR-006/NFR-003). */
export type SectionRoutedBy = 'fenced-marker' | 'recognized-heading' | 'default';

/** One section of the unified AGENTS.md, routed to the agent (slot 5) or to repo-tooling. */
export interface AgentsSection {
  /** Heading text (or marker label); '' for the preamble before any heading. */
  readonly heading: string;
  readonly body: string;
  /** Default 'tooling' unless recognized as agent-facing (FR-004, D5). */
  readonly route: SectionRoute;
  readonly routedBy: SectionRoutedBy;
  /** When route === 'agent', the instruction role this section feeds (default 'fallback'). */
  readonly as?: InstructionRole;
}

/** The WHOLE AGENTS.md, parsed into routed sections (FR-003). One file, two audiences. */
export interface AgentsDocument {
  readonly path: string;
  readonly sections: readonly AgentsSection[];
  /** True iff ≥1 section routed to 'agent'; else the file is plain repo-tooling (FR-010, D4). */
  readonly hasAgentSections: boolean;
}

/**
 * The recognized agent-facing heading set (case-insensitive) + the fenced-marker form (FR-004).
 * Conservative: a heading not in the set defaults to 'tooling' (D5). The set is a swappable constant
 * so it can widen (ever.yml `instructions.agentsFile.recognizedHeadings`) without a shape change.
 * [NEEDS CLARIFICATION: the closed heading-title set is editorial — interim minimal set below.]
 */
export const AGENT_SECTION_HEADINGS: readonly string[] = [
  'agent instructions',
  'agent',
  'persona',
  'identity',
  'rules',
  'duties',
] as const;

/** The unambiguous opt-in markers (proposed). A section inside this region always routes 'agent'. */
export const AGENT_FENCE_OPEN = '<!-- ever:agent -->';
export const AGENT_FENCE_CLOSE = '<!-- /ever:agent -->';

/** Parse a single unified AGENTS.md into routed sections. Deterministic; reads data only. */
export interface AgentsDocumentParser {
  parse(path: string): Promise<AgentsDocument>;
}

// ---------------------------------------------------------------------------
// (4) The deterministic assembler (FR-007/FR-008) — proposed instructions.ts
// ---------------------------------------------------------------------------

/** Inputs to one assembly pass — already located + flattened by ProjectLayoutRef (D7). */
export interface AssemblyInputs {
  /** Recognized read-only inputs; inherited rules already merged into slot 3 (D7). */
  readonly files: readonly InstructionFile[];
  /** The unified AGENTS.md agent sections (slot 5), already routed. */
  readonly agentSections: readonly AgentsSection[];
  /** The canonical writable sink (slot 7) — role 'instructions'; wins on conflict (D3). */
  readonly sink: InstructionFile;
  /** Which directory scope is being assembled (root agent or one sub-agent, D6/D7). */
  readonly scope: InstructionScope;
}

/** Ordered provenance for one contributing slot — `git diff`-grade traceability (FR-008/NFR-003). */
export interface PreamblePart {
  readonly slot: AssemblySlot;
  readonly role: InstructionRole;
  /** The path (or AGENTS.md section heading) this part came from. */
  readonly from: string;
}

/** The assembled identity preamble. Deterministic ⇒ cacheable by `contentHash` (Principle 4). */
export interface InstructionPreamble {
  readonly text: string;
  readonly parts: readonly PreamblePart[];
  /** Stable hash over the ordered parts; identical inputs ⇒ identical hash (FR-008; NFR-003). */
  readonly contentHash: string;
}

/**
 * Fold the recognized inputs + the canonical sink into ONE preamble, in fixed slot order.
 * MUST be a deterministic ordered concatenation — NEVER a model call (the LOAD-BEARING INVARIANT).
 * The assembled preamble is exposed to the Agent through the EXISTING prompt path (FR-014).
 */
export interface InstructionAssembler {
  assemble(inputs: AssemblyInputs): Promise<InstructionPreamble>;
}

// ---------------------------------------------------------------------------
// (5) Teaching target — teaching writes ONLY the sink, never round-trips (D3)
// ---------------------------------------------------------------------------

/** Frozen invariant the teaching verbs and the assembler share (Principle 10). */
export const TEACHING_TARGET = {
  /** The ONLY writable instruction target. */
  writesTo: '.ever/instructions.md',
  /** 0 always/never/prefer/tone/goal NEVER edit an authored file (SOUL/RULES/AGENTS section/…). */
  authoredFilesAreReadOnly: true,
  /** The sink (slot 7) overrides slots 1..6 on conflict (D2/D3). */
  conflictWinner: 'sink',
} as const;

// ---------------------------------------------------------------------------
// (6) Illustrative helpers (the as-shipped @ever-zero/core would export typed-identity validators)
// ---------------------------------------------------------------------------

/** True iff a section is agent-facing by either recognized signal (marker wins over heading). */
export declare function isAgentSection(
  section: Pick<AgentsSection, 'heading' | 'routedBy'>,
): boolean;

/** The deterministic comparator that orders contributing inputs by slot (then by appearance). */
export declare function compareBySlot(a: PreamblePart, b: PreamblePart): number;

/** Resolve a recognized filename to its role (e.g. 'RULES.md' → 'rules'); undefined if unknown. */
export declare function roleForAlias(filename: string): InstructionRole | undefined;

// --- END VENDORED SPEC COPY -----------------------------------------------------------------------
