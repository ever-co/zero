/**
 * 037 materialize engine — step 3 GENERATE (copy): a SKILL.md copied byte-for-byte (T029).
 * @ever-zero/runtime · packages/runtime/src/materialize/copy-skill.ts
 *
 * Role: copy a portable Agent-Skills `SKILL.md` (+ assets) into the target's skill slot VERBATIM —
 * never generated, never AI-touched, never schema-transformed (FR-008). The `copy` strategy is a hard
 * zero-translation guarantee: the produced bytes EQUAL the source fact bytes exactly, and the
 * AgentProvider is NEVER called for a skill slot. Output is born `Untrusted` (cleared by the gates).
 *
 * Depends ONLY on the `@ever-zero/core` seam shapes + the sibling provenance helper — NO model SDK, NO
 * guest-runtime, NO vendor (CON-001, NFR-007). Makes T012 green.
 */

import {
  factBundleKey,
  MissingFactError,
  type AgentProvider,
  type ArtifactDescriptor,
  type FactBundle,
  type MaterializedArtifact,
} from "@ever-zero/core";
import { dataVersionFor } from "./gather.js";
import { buildProvenance } from "./make-provenance.js";

/** Options for {@link copySkill}. An optional agent may be threaded but is NEVER called (FR-008). */
export interface CopySkillOpts {
  readonly target: string;
  /** Accepted only for a uniform deps object; the copy path NEVER invokes it (asserted by T012). */
  readonly agent?: AgentProvider;
  /** Seed recorded in provenance (copy is seed-independent; defaults to 0). */
  readonly seed?: number;
}

/**
 * Copy the SKILL.md source fact bytes byte-for-byte into the target's skill slot. Throws
 * {@link MissingFactError} when the skill fact is absent (the engine never copies from a hole). The
 * produced `bytes` are the SAME `Uint8Array` content as the source fact — zero translation.
 */
export async function copySkill(
  descriptor: ArtifactDescriptor,
  facts: FactBundle,
  opts: CopySkillOpts,
): Promise<MaterializedArtifact> {
  // A skill artifact depends on exactly one skill fact (its SKILL.md); take the first skill ref.
  const ref = descriptor.sourceFacts.find((r) => r.source === "skill") ?? descriptor.sourceFacts[0];
  if (ref === undefined) {
    throw new MissingFactError("skill:<none>", descriptor.path);
  }
  const key = factBundleKey(ref);
  const entry = facts.entries.get(key);
  if (entry === undefined) {
    throw new MissingFactError(key, descriptor.path);
  }

  // Byte-for-byte: a fresh Uint8Array over the SAME bytes (a defensive copy, value-identical).
  const bytes = entry.bytes.slice();
  const dataVersion = dataVersionFor(descriptor, facts);
  const provenance = buildProvenance({
    target: opts.target,
    descriptor,
    dataVersion,
    seed: opts.seed ?? 0,
    path: "det", // copy is a deterministic, non-AI path (the trust split is det vs ai)
    generator: "copy:verbatim",
  });
  return { path: descriptor.path, bytes, provenance };
}
