/**
 * 037 materialize engine — the per-artifact `Provenance` BUILDER used by the generators.
 * @ever-zero/runtime · packages/runtime/src/materialize/make-provenance.ts
 *
 * Role: a small, pure helper the GENERATE-half modules (deterministic / ai / copy) call to STAMP a
 * born-`Untrusted` {@link Provenance} record onto each artifact they produce — target, artifact path,
 * dataVersion, seed, the det/ai trust split, the generator id (template id on det/copy, model ref on
 * ai), the exact source facts, and the (initially empty) validator list the eval gate later fills.
 * The richer recording surface (`.ever/state.json` + the committed header + `assertInvariants`) is
 * EngineB's `provenance.ts` (T034) — this module ONLY builds the in-memory record at generation time,
 * deliberately a DISTINCT filename so it never collides with that work.
 *
 * Reuses the REAL `@ever-zero/core` `Provenance` shape; NO vendor (CON-001). FR-022.
 */

import { factBundleKey, type ArtifactDescriptor, type Provenance, type ValidatorResult } from "@ever-zero/core";

/** Inputs to {@link buildProvenance} — everything known at generation time (pre-gate). */
export interface BuildProvenanceArgs {
  readonly target: string;
  readonly descriptor: ArtifactDescriptor;
  readonly dataVersion: string;
  readonly seed: number;
  /** `det` for deterministic + copy; `ai` for the model path. */
  readonly path: "det" | "ai";
  /** Template id (det/copy) OR model ref (ai). */
  readonly generator: string;
  /** The `0`-chat session id, when the source tool fact was learned in chat (AI path only). */
  readonly learnedInChat?: string;
  /** Validator results known at build time (usually empty — the eval gate fills these). */
  readonly validators?: readonly ValidatorResult[];
}

/**
 * Build a born-`Untrusted` {@link Provenance} record for one produced artifact. The `sourceFacts` are
 * the descriptor's `${source}:${key}` refs (the exact inputs); `status` is always `"Untrusted"` at
 * generation time — only the policy gate ever flips it to `"Trusted"` (FR-004; the eval gate clears
 * NOTHING by itself). `timestamp` is ISO-8601.
 */
export function buildProvenance(args: BuildProvenanceArgs): Provenance {
  const base: Provenance = {
    target: args.target,
    artifact: args.descriptor.path,
    dataVersion: args.dataVersion,
    seed: args.seed,
    path: args.path,
    generator: args.generator,
    sourceFacts: args.descriptor.sourceFacts.map(factBundleKey),
    validators: args.validators ?? [],
    status: "Untrusted",
    timestamp: new Date().toISOString(),
  };
  return args.learnedInChat !== undefined ? { ...base, learnedInChat: args.learnedInChat } : base;
}
