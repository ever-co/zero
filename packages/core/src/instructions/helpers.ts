/**
 * @ever-zero/core · instructions/helpers.ts — the small PURE helpers the vendored contract DECLARES as
 * ambient (`isAgentSection`, `compareBySlot`, `roleForAlias`) plus a deterministic content hash for
 * the assembler (041-agent-instructions; FR-007/FR-008/FR-012).
 *
 * The contract (./contract.ts, the authoritative spec copy) declares these three helpers with
 * `declare function` (no runtime value); U2 supplies their implementations here so the contract's
 * names resolve to real values. The recognized-alias → role resolver reads the SINGLE recognized set
 * (BUILTIN_ALIASES) rather than re-hardcoding filename checks (FR-012). `contentHash` is a stable
 * non-cryptographic hash over the ordered preamble parts — computed WITHOUT a model call so identical
 * inputs yield an identical hash (Principle 3/Principle 4).
 *
 * NATIVE spec => GENERIC phrasing only. PURE — no `node:fs`/`node:path`; @ever-zero/core is IO-free
 * (Constitution Principle 8).
 */

import {
  BUILTIN_ALIASES,
  CANONICAL_SINK_ROLE,
  type AgentsSection,
  type InstructionRole,
  type PreamblePart,
} from "./contract.js";

/** The bare filename (last path segment), for matching an alias located at a nested path. */
function basename(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

/**
 * Resolve a recognized filename (or located path) to its instruction role, reading the single
 * recognized set (FR-012). Matches the full alias verbatim first (so `.ever/instructions.md` →
 * `instructions`), then falls back to the bare basename (so a located `agents/x/SOUL.md` →
 * `identity` and a sub-agent `instructions.md` → the sink role). `undefined` when unrecognized — a
 * code artifact (e.g. `*.ts`) is never an instruction (Principle 1).
 */
export function roleForAlias(filename: string): InstructionRole | undefined {
  if (filename.length === 0) return undefined;
  const exact = BUILTIN_ALIASES.find((a) => a.filename === filename);
  if (exact) return exact.role;
  const base = basename(filename);
  // The sink alias is a path (`.ever/instructions.md`); recognize its basename form too.
  if (base === basename(BUILTIN_ALIASES.find((a) => a.role === CANONICAL_SINK_ROLE)!.filename)) {
    return CANONICAL_SINK_ROLE;
  }
  const byBase = BUILTIN_ALIASES.find((a) => basename(a.filename) === base);
  return byBase?.role;
}

/**
 * True iff a section is agent-facing by either recognized signal. The fenced marker wins over a
 * recognized heading, which wins over the conservative default; both `fenced-marker` and
 * `recognized-heading` are agent-facing, `default` is not (FR-004, D5).
 */
export function isAgentSection(
  section: Pick<AgentsSection, "heading" | "routedBy">,
): boolean {
  return section.routedBy === "fenced-marker" || section.routedBy === "recognized-heading";
}

/** The deterministic comparator that orders contributing inputs by ascending slot (FR-008). */
export function compareBySlot(a: PreamblePart, b: PreamblePart): number {
  return a.slot - b.slot;
}

/**
 * A stable, non-cryptographic 32-bit FNV-1a hash of a string, hex-encoded. Used for the preamble
 * `contentHash`: deterministic, dependency-free, and IO-free (no `node:crypto` in core). Identical
 * input ⇒ identical hash (Principle 4). Not a security primitive — only a cache/identity key.
 */
export function stableHash(input: string): string {
  let h = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    // FNV prime 0x01000193, kept in 32-bit space via Math.imul
    h = Math.imul(h, 0x01000193);
  }
  // >>> 0 forces an unsigned 32-bit int; pad to 8 hex digits for a stable width.
  return (h >>> 0).toString(16).padStart(8, "0");
}
