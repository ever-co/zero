/**
 * @ever-zero/core · instructions/index.ts — the single PURE entry for the always-on native instruction
 * layer (041-agent-instructions). No new token, no new kernel seam — 041 is always-on native
 * behavior (CON-001); it CONSUMES the already-landed 036 `ProjectLayoutRef` for *where* files live.
 *
 * Re-exports the VENDORED contract surface (the spec copy at
 * `docs/specs/041-agent-instructions/contracts/instruction-files.ts` is authoritative — see
 * ./contract.ts), the design-companion `agent-instructions` re-export name, and the pure
 * recognizer/parser/precedence/assembler entry points. The assembled preamble is the instruction
 * portion of the existing `Prompt` path; it is a distinct surface from grounded data (Principle 5).
 *
 * NATIVE spec => GENERIC phrasing only. PURE — NO `node:fs`/`node:path`: @ever-zero/core is IO-free by
 * design (Constitution Principle 8); the kernel supplies the read-only `loadBody`/layout view at boot.
 */

// --- the vendored contract surface (authoritative spec names) -----------------
export type {
  InstructionRole,
  RecognizedAlias,
  AssemblySlot,
  InstructionScope,
  InstructionFile,
  SectionRoute,
  SectionRoutedBy,
  AgentsSection,
  AgentsDocument,
  AgentsDocumentParser,
  AssemblyInputs,
  PreamblePart,
  InstructionPreamble,
  InstructionAssembler,
} from './contract.js';
export {
  BUILTIN_ALIASES,
  ROLE_SLOT,
  CANONICAL_SINK_ROLE,
  AGENT_SECTION_HEADINGS,
  AGENT_FENCE_OPEN,
  AGENT_FENCE_CLOSE,
  TEACHING_TARGET,
} from './contract.js';

// --- the pure entry points (U2: real implementations) -------------------------
export { recognizeInstructions } from './recognize.js';
export type { RecognizeOptions } from './recognize.js';
export { parseAgentsDocument, createAgentsDocumentParser } from './agents-md.js';
export { applyInstructionPrecedence } from './precedence.js';
export type {
  PrecedenceCandidate,
  PrecedenceInputs,
  PrecedenceResult,
  InstructionPrecedenceEvent,
  SourceChosenEvent,
  DedupEvent,
} from './precedence.js';
export { assembleInstructionLayer } from './assemble.js';
// The always-on ORCHESTRATOR (041 FR-014): folds recognize → precedence → assemble into ONE preamble
// the live prompt path consumes. The runtime/CLI host calls it ONCE at boot with the 036 located
// layout + an injected `readBody` reader; an empty repo yields an empty (zero-cost) preamble.
export { assembleInstructionPreamble } from './orchestrate.js';
export type { AssemblePreambleOptions } from './orchestrate.js';

// --- the contract-declared PURE helpers (U2 supplies the runtime values) -------
// The vendored contract DECLARES these as ambient `declare function` (type-only); the runtime
// implementations live in ./helpers.ts so the contract names resolve to real values.
export { isAgentSection, compareBySlot, roleForAlias, stableHash } from './helpers.js';
