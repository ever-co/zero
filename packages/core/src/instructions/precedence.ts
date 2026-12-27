/**
 * @ever-zero/core · instructions/precedence.ts — multi-source precedence + de-duplication for the
 * instruction layer (041-agent-instructions; FR-006/FR-009).
 *
 * When ONE role has multiple candidate sources, precedence is `ever.yml layout:` (config) > `.ever/`
 * (dotever) > the single present convention (detected) > the greenfield default — the SAME tier
 * order the 036 `ProjectLayoutRef` uses upstream; the CHOSEN source is logged (NFR-003). When the
 * SAME constraint appears in BOTH a dedicated instruction file AND an `AGENTS.md` agent section, it
 * is de-duplicated ONCE, dedicated-file-first, and the merge is logged (FR-009).
 *
 * Logging rides a PURE data-event callback the kernel wires to the existing `ObservabilityPoint`
 * (no new kernel seam — CON-001); core only EMITS the event shape. NATIVE => GENERIC phrasing only.
 *
 * TODO(T032) [NEEDS CLARIFICATION — route to Governance]: the de-dup GRANULARITY is the interim default
 * of normalized line-text, dedicated-file-first, log-on-drop; the truncation/budget policy preserves
 * rules/duties first and logs on trim. Both are swappable defaults pending ratification.
 */

import type { LocationSource } from "../onramp/layout/index.js";
import type { AgentsSection, InstructionFile, InstructionRole } from "./contract.js";

/** A candidate file optionally tagged with the precedence tier it came from (036 `LocationSource`). */
export type PrecedenceCandidate = InstructionFile & {
  /** Which precedence tier provided it; defaults to 'detected' when a host omits it. */
  readonly source?: LocationSource;
};

/** The chosen-source decision for one role (logged; NFR-003). */
export interface SourceChosenEvent {
  readonly kind: "source-chosen";
  readonly role: InstructionRole;
  /** The winning path. */
  readonly chosen: string;
  /** The precedence tier that won. */
  readonly source: LocationSource;
  /** Every candidate path considered for the role (winner included). */
  readonly considered: readonly string[];
}

/** The de-dup merge decision for one constraint (logged; FR-009/NFR-003). */
export interface DedupEvent {
  readonly kind: "deduped";
  /** The normalized constraint text dropped from the duplicate location. */
  readonly constraint: string;
  /** The dedicated file the kept copy came from (dedicated-file-first). */
  readonly keptFrom: string;
  /** The AGENTS.md section heading the duplicate copy was dropped from. */
  readonly droppedFrom: string;
}

/** The pure data events the precedence pass emits on the existing ObservabilityPoint (CON-001). */
export type InstructionPrecedenceEvent = SourceChosenEvent | DedupEvent;

/** Inputs to one precedence + de-dup pass. */
export interface PrecedenceInputs {
  /** Recognized read-only candidate files (possibly >1 per role from different sources). */
  readonly files: readonly PrecedenceCandidate[];
  /** The unified AGENTS.md agent sections (already routed). */
  readonly agentSections: readonly AgentsSection[];
  /** Optional pure data-event sink (the kernel wires it to the ObservabilityPoint). */
  readonly log?: (event: InstructionPrecedenceEvent) => void;
}

/** The resolved input set after precedence + de-dup. */
export interface PrecedenceResult {
  /** One file per role (precedence applied). */
  readonly files: readonly InstructionFile[];
  /** The agent sections with duplicated constraints removed (may have fewer/edited bodies). */
  readonly agentSections: readonly AgentsSection[];
}

/** Precedence tier rank — higher wins. Mirrors 036 `LocationSource` order. */
const TIER_RANK: Readonly<Record<LocationSource, number>> = {
  config: 3,
  dotever: 2,
  detected: 1,
  default: 0,
};

/** Normalize a constraint line for de-dup comparison (interim granularity: trimmed, list-marker- and case-insensitive). */
function normalizeConstraint(line: string): string {
  return line
    .replace(/^\s*[-*+]\s+/, "") // drop a leading markdown list marker
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Split a body into candidate constraint lines (non-empty, non-heading). */
function constraintLines(body: string): string[] {
  return body
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0 && !/^#{1,6}\s/.test(l));
}

/**
 * Apply precedence (one source per role, logged) then de-duplicate a constraint that appears in both
 * a dedicated file and an AGENTS.md agent section (dedicated-file-first, logged). Async because the
 * de-dup must read the lazy file bodies. Deterministic over its inputs.
 */
export async function applyInstructionPrecedence(
  inputs: PrecedenceInputs,
): Promise<PrecedenceResult> {
  const log = inputs.log ?? (() => {});

  // --- (1) precedence: keep the highest-tier candidate per role, log the choice ---
  const byRole = new Map<InstructionRole, PrecedenceCandidate[]>();
  for (const file of inputs.files) {
    const list = byRole.get(file.role) ?? [];
    list.push(file);
    byRole.set(file.role, list);
  }

  const chosenFiles: PrecedenceCandidate[] = [];
  for (const [role, candidates] of byRole) {
    const ranked = [...candidates].sort(
      (a, b) => TIER_RANK[b.source ?? "detected"] - TIER_RANK[a.source ?? "detected"],
    );
    const winner = ranked[0]!;
    chosenFiles.push(winner);
    log({
      kind: "source-chosen",
      role,
      chosen: winner.path,
      source: winner.source ?? "detected",
      considered: candidates.map((c) => c.path),
    });
  }

  // --- (2) de-dup: drop a constraint already carried by a dedicated file from the AGENTS.md sections ---
  // Build the set of normalized constraints present across the dedicated files (the kept copies).
  const fileConstraints = new Map<string, string>(); // normalized -> dedicated file path
  for (const file of chosenFiles) {
    const body = await file.loadBody();
    for (const line of constraintLines(body)) {
      const norm = normalizeConstraint(line);
      if (norm.length > 0 && !fileConstraints.has(norm)) fileConstraints.set(norm, file.path);
    }
  }

  const resolvedSections: AgentsSection[] = [];
  for (const section of inputs.agentSections) {
    const kept: string[] = [];
    for (const rawLine of section.body.split(/\r?\n/)) {
      const norm = normalizeConstraint(rawLine);
      const keptFrom = norm.length > 0 ? fileConstraints.get(norm) : undefined;
      if (keptFrom !== undefined) {
        log({
          kind: "deduped",
          constraint: norm,
          keptFrom,
          droppedFrom: section.heading,
        });
        continue; // dedicated-file-first: drop the duplicate from the section
      }
      kept.push(rawLine);
    }
    const newBody = kept.join("\n").trim();
    if (newBody.length > 0) {
      resolvedSections.push(Object.freeze({ ...section, body: newBody }));
    }
  }

  return Object.freeze({
    files: Object.freeze(chosenFiles.map((c) => c as InstructionFile)),
    agentSections: Object.freeze(resolvedSections),
  });
}
