/**
 * 037 materialize engine — step 3 GENERATE (deterministic): a 1:1 template, NO model call (T027).
 * @ever-zero/runtime · packages/runtime/src/materialize/generate-deterministic.ts
 *
 * Role: produce a BYTE-STABLE artifact from facts where a 1:1 fact→artifact map exists — instructions,
 * sandbox/schedule modules, channels, an agent scaffold, an export-adapter file, a tool with a
 * concrete impl. It is a PURE template function: no model is ever called (it does NOT touch the
 * AgentProvider, even when one is wired), so the same facts → byte-identical output (FR-007, NFR-002).
 * Output is born `Untrusted` (the eval + policy gates clear it later — never here).
 *
 * Depends ONLY on the `@ever-zero/core` seam shapes + the sibling gather/provenance helpers — NO model SDK,
 * NO guest-runtime, NO vendor (CON-001, NFR-007). Makes T010 green.
 */

import {
  factBundleKey,
  MissingFactError,
  type ArtifactDescriptor,
  type AgentProvider,
  type FactBundle,
  type FactRef,
  type MaterializedArtifact,
} from "@ever-zero/core";
import { dataVersionFor } from "./gather.js";
import { buildProvenance } from "./make-provenance.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Options for {@link generateDeterministic} — the target id, the seed (for provenance), an optional agent. */
export interface DeterministicOpts {
  readonly target: string;
  readonly seed: number;
  /**
   * An AgentProvider MAY be wired into the engine, but the deterministic path NEVER calls it — it is
   * accepted only so a caller can pass one uniform deps object across all three strategies. Present
   * here purely so a test can assert it is NOT invoked on this path (NFR-002).
   */
  readonly agent?: AgentProvider;
  /** The template id recorded in provenance (defaults to a per-kind id). */
  readonly templateId?: string;
}

/** Read one source fact's NORMALIZED text, or throw {@link MissingFactError} (never generate from a hole). */
function factText(ref: FactRef, facts: FactBundle, artifactPath: string): string {
  const key = factBundleKey(ref);
  const entry = facts.entries.get(key);
  if (entry === undefined) throw new MissingFactError(key, artifactPath);
  return decoder.decode(entry.bytes);
}

/**
 * Template the artifact body from its source facts — a pure, deterministic mapping per kind. The
 * generated file is a BUILD ARTIFACT carrying a generic, native-phrased header (no product names) and
 * the verbatim fact content folded in 1:1. Byte-stable: same facts → same bytes (no timestamp, no
 * model, no randomness in the BODY).
 */
function templateBody(descriptor: ArtifactDescriptor, facts: FactBundle): string {
  const banner = `// generated artifact — ${descriptor.kind} (deterministic 1:1 map; build artifact, not a fact)`;
  const parts = descriptor.sourceFacts.map((ref) => {
    const text = factText(ref, facts, descriptor.path);
    return `// fact ${factBundleKey(ref)}\n${text}`;
  });

  switch (descriptor.kind) {
    case "instructions":
      // The assembled identity/instructions artifact — the instruction fact content, verbatim.
      return `${banner}\n${descriptor.sourceFacts.map((r) => factText(r, facts, descriptor.path)).join("\n\n")}\n`;
    case "sandbox-module":
      return `${banner}\nexport const sandbox = ${JSON.stringify(
        factText(descriptor.sourceFacts[0] ?? { source: "sandbox", key: "sandbox" }, facts, descriptor.path).trim(),
      )};\n`;
    case "schedule-module":
      return `${banner}\nexport const schedule = ${JSON.stringify(parts.join("\n"))};\n`;
    case "agent-entry":
      return `${banner}\nexport default {\n  // 1:1 scaffold from the resolved facts\n${parts
        .map((p) => `  // ${p.split("\n")[0]}`)
        .join("\n")}\n};\n`;
    default:
      // channel-module / route-handler / framework-prompt / tool-with-concrete-impl / others.
      return `${banner}\n${parts.join("\n\n")}\n`;
  }
}

/**
 * Produce a deterministic, byte-stable {@link MaterializedArtifact} from facts — NO model call. The
 * returned artifact is born `Untrusted` (its provenance `status` is `"Untrusted"`; the gates clear it
 * later). The same `descriptor` + `facts` always yield the same bytes (NFR-002).
 */
export async function generateDeterministic(
  descriptor: ArtifactDescriptor,
  facts: FactBundle,
  opts: DeterministicOpts,
): Promise<MaterializedArtifact> {
  const dataVersion = dataVersionFor(descriptor, facts);
  const bytes = encoder.encode(templateBody(descriptor, facts));
  const provenance = buildProvenance({
    target: opts.target,
    descriptor,
    dataVersion,
    seed: opts.seed,
    path: "det",
    generator: opts.templateId ?? `template:${descriptor.kind}`,
  });
  return { path: descriptor.path, bytes, provenance };
}
