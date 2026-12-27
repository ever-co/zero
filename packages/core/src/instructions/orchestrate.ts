/**
 * @ever-zero/core · instructions/orchestrate.ts — the always-on native ORCHESTRATOR that folds the
 * recognized instruction layer into ONE {@link InstructionPreamble} for the live prompt path
 * (041-agent-instructions; FR-001/FR-005/FR-006/FR-007/FR-008/FR-010/FR-014; CON-001).
 *
 * WHY: every piece of 041 already existed PURE + tested — `recognizeInstructions` (where the files
 * live, FR-005), `applyInstructionPrecedence` (one source per role + de-dup, FR-006/FR-009), and
 * `assembleInstructionLayer` (the deterministic ordered concatenation, FR-007/FR-008) — but NO unit
 * composed them into the single preamble the running Agent's prompt consumes (FR-014). This is that
 * missing seam: a pure, IO-free coordinator the runtime / CLI host calls ONCE at boot with the 036
 * located `ProjectLayout` view + an injected read-only `readBody` reader (Constitution Principle 8 —
 * core stays IO-free; the kernel/host supplies fs) and an OPTIONAL already-parsed unified `AGENTS.md`. It returns the byte-stable preamble (`text` + `contentHash`) the Agent prepends as the
 * leading `<instructions>` block, distinct from grounded data (Principle 5; FR-013).
 *
 * ZERO-COST WHEN EMPTY (FR-010): a repo with no instruction file of any kind recognizes nothing, so
 * the assembler returns an empty preamble (no parts, empty text, a stable hash) — the host treats an
 * empty-text preamble as ABSENT and threads nothing onto the prompt, byte-identical to before. The
 * layer is default-on but adds nothing when there is nothing to add.
 *
 * The canonical writable sink (`.ever/instructions.md`, slot 7) is split out of the recognized set and
 * passed to the assembler as `AssemblyInputs.sink` so it is assembled LAST and wins on conflict (D3);
 * when no sink file is recognized, a synthetic EMPTY sink (a `loadBody` that resolves to '') is used so
 * the assembler's required `sink` field is always present and contributes no block (it is whitespace-
 * only ⇒ ABSENT). Recognition for a sub-agent scope returns only that scope's files (no bleed, FR-015).
 *
 * NATIVE spec => GENERIC phrasing only. PURE / IO-free; bodies are read lazily through the injected
 * `readBody` reader. Deterministic over its inputs (FR-008).
 */

import type { ProjectLayout } from "../onramp/layout/index.js";
import { BUILTIN_ALIASES, CANONICAL_SINK_ROLE } from "./contract.js";
import type {
  AgentsDocument,
  AgentsSection,
  AssemblyInputs,
  InstructionFile,
  InstructionPreamble,
  InstructionScope,
} from "./contract.js";
import { isAgentSection } from "./helpers.js";
import { recognizeInstructions } from "./recognize.js";
import {
  applyInstructionPrecedence,
  type InstructionPrecedenceEvent,
} from "./precedence.js";
import { assembleInstructionLayer } from "./assemble.js";

/** The default `.ever/` path the canonical sink lives at (the recognized `instructions` alias). */
const SINK_DEFAULT_PATH =
  BUILTIN_ALIASES.find((a) => a.role === CANONICAL_SINK_ROLE)!.filename;

/** Options for {@link assembleInstructionPreamble}: the located layout view + injected reader. */
export interface AssemblePreambleOptions {
  /** The 036 located layout view (`ProjectLayout.locate('instructions')`) — WHERE files live. */
  readonly layout: ProjectLayout;
  /** Maps a located repo-relative path → its lazy `loadBody()` closure (the host supplies fs). */
  readonly readBody: (path: string) => () => Promise<string>;
  /**
   * The already-parsed unified `AGENTS.md`. When present, ONLY its agent-routed sections enter
   * assembly (slot 5); the repo-tooling portion is left out of the served prompt (FR-003/FR-004).
   * ABSENT ⇒ no AGENTS.md sections contribute (additive).
   */
  readonly agentsDoc?: AgentsDocument;
  /** Which directory scope to assemble for (root agent or one sub-agent). Default 'root' (FR-015). */
  readonly scope?: InstructionScope;
  /** Optional pure data-event sink for the precedence/de-dup decisions (the host wires logging). */
  readonly log?: (event: InstructionPrecedenceEvent) => void;
}

/** A synthetic, recognized-shaped sink whose body is empty (used when no sink file is present). */
function emptySink(scope: InstructionScope): InstructionFile {
  return Object.freeze({
    role: CANONICAL_SINK_ROLE,
    path: SINK_DEFAULT_PATH,
    alias: SINK_DEFAULT_PATH,
    scope,
    loadBody: () => Promise.resolve(""),
  });
}

/** Pull only the agent-routed sections from a parsed unified AGENTS.md (FR-003/FR-004). */
function agentSectionsOf(doc: AgentsDocument | undefined): readonly AgentsSection[] {
  if (!doc) return [];
  return doc.sections.filter(
    (s) => s.route === "agent" || isAgentSection(s),
  );
}

/**
 * Fold the recognized instruction layer into ONE deterministic {@link InstructionPreamble} for the
 * live prompt path. Composes the three already-landed pure units in order:
 *
 *   1. recognize  — the present instruction files for the scope across the located layout (FR-005);
 *   2. precedence — one source per role + de-dup against the AGENTS.md agent sections (FR-006/FR-009);
 *   3. assemble   — the byte-stable ordered concatenation, sink last + wins (FR-007/FR-008; D3).
 *
 * Returns an EMPTY preamble (no parts, empty text, a stable hash) when nothing is recognized
 * (FR-010) — the host treats an empty-text preamble as ABSENT and threads nothing onto the prompt
 * (zero-cost). PURE / IO-free; deterministic over its inputs.
 */
export async function assembleInstructionPreamble(
  opts: AssemblePreambleOptions,
): Promise<InstructionPreamble> {
  const scope: InstructionScope = opts.scope ?? "root";

  // (1) WHERE the files live (036) — recognized read-only Markdown facts for this scope (FR-005).
  const recognized = await recognizeInstructions(opts.layout, {
    readBody: opts.readBody,
    scope,
  });

  // (2) one source per role + de-dup a constraint shared with an AGENTS.md agent section (FR-006/9).
  const agentSections = agentSectionsOf(opts.agentsDoc);
  const resolved = await applyInstructionPrecedence({
    files: recognized,
    agentSections,
    ...(opts.log ? { log: opts.log } : {}),
  });

  // Split the canonical writable sink out of the resolved set (it is assembled LAST + wins, D3).
  // A repo with no `.ever/instructions.md` recognizes no sink ⇒ a synthetic empty sink (ABSENT).
  const sink =
    resolved.files.find((f) => f.role === CANONICAL_SINK_ROLE) ?? emptySink(scope);
  const files = resolved.files.filter((f) => f.role !== CANONICAL_SINK_ROLE);

  // (3) the deterministic ordered concatenation → the byte-stable preamble (FR-007/FR-008).
  const inputs: AssemblyInputs = {
    files,
    agentSections: resolved.agentSections,
    sink,
    scope,
  };
  return assembleInstructionLayer(inputs);
}
