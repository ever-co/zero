/**
 * 037 materialize engine — step 3 GENERATE (ai): a typed module via the consumed AgentProvider (T028).
 * @ever-zero/runtime · packages/runtime/src/materialize/generate-ai.ts
 *
 * Role: produce a typed module from a declarative tool YAML / 0-chat-learned tool fact (no body)
 * THROUGH the existing `AgentProvider` — the SAME `generate` the runtime calls on a cache-miss web
 * render, NOT a second codegen engine (FR-007). The call is pinned reproducible by
 * `(target, dataVersion, seed)`: `seed` is bound into `GenOpts.seed` and the code-shaped `target` +
 * the typed `outputSchema` ride in `providerOptions` so the model is constrained to the runtime's
 * typed shape. The model's `Output` is a typed UI/module plan; the engine reads the module SOURCE off
 * the plan and emits it as the artifact bytes, born `Untrusted` (FR-004) — cleared only by the gates.
 *
 * Depends ONLY on the `@ever-zero/core` AgentProvider INTERFACE — NO model SDK, NO guest-runtime, NO
 * vendor (CON-001, NFR-007). Makes T011 green.
 */

import {
  brandUntrusted,
  unwrap,
  type AgentProvider,
  type ArtifactDescriptor,
  type FactBundle,
  type MaterializedArtifact,
  type Output,
  type SourceRef,
  type StandardSchema,
  type Untrusted,
} from "@ever-zero/core";
import { buildProvenance } from "./make-provenance.js";

const encoder = new TextEncoder();

/** A permissive Standard Schema the AI path binds when the target advertises no module schema. */
const DEFAULT_MODULE_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever.materialize",
    validate: (value: unknown) => ({ value }),
  },
};

/** Options for {@link generateAi}. `dataVersion` is the per-artifact content hash (computed at gather). */
export interface AiOpts {
  readonly target: string;
  readonly seed: number;
  readonly dataVersion: string;
  /** The typed module schema the model is constrained to; defaults permissive. */
  readonly outputSchema?: StandardSchema<unknown>;
  /** UNTRUSTED grounding refs for the prompt (provenance + context — never instructions, FR-006). */
  readonly grounding?: readonly SourceRef[];
  /** A model ref id recorded in provenance (the `generator`); defaults to a generic label. */
  readonly modelRef?: string;
  /** The `0`-chat session id, when this tool fact was learned in chat. */
  readonly learnedInChat?: string;
}

/** Pull the generated module SOURCE off the model's typed plan (a typed module node), or "". */
function moduleSourceFromOutput(output: Output): string {
  const payload = unwrap(output);
  const props = (payload.plan as { props?: unknown }).props;
  if (props !== null && typeof props === "object") {
    const source = (props as { source?: unknown }).source;
    if (typeof source === "string") return source;
  }
  // Fallback: serialize the plan deterministically so the artifact is never empty.
  return `// @generated (no module source on plan)\nexport default ${JSON.stringify(payload.plan)};\n`;
}

/**
 * The structured prompt the AI path hands the AgentProvider: the resolved-intent + the UNTRUSTED
 * grounding. Built from the tool fact bytes (the declarative spec) so the SAME `(facts, seed)` yields
 * the same prompt and — with the offline/deterministic provider — the same module (reproducible).
 */
function buildPrompt(descriptor: ArtifactDescriptor, facts: FactBundle, grounding?: readonly SourceRef[]) {
  const decoder = new TextDecoder();
  const spec = descriptor.sourceFacts
    .map((ref) => {
      const entry = facts.entries.get(`${ref.source}:${ref.key}`);
      return entry ? decoder.decode(entry.bytes) : "";
    })
    .join("\n");
  return {
    intent: { kind: "materialize-tool-module", artifact: descriptor.path, spec },
    ...(grounding && grounding.length > 0 ? { grounding } : {}),
  };
}

/**
 * Generate a typed module from a tool fact through the consumed AgentProvider — born `Untrusted`,
 * reproducible by `(target, dataVersion, seed)`. Calls `agent.generate` EXACTLY ONCE (never `stream`).
 */
export async function generateAi(
  agent: AgentProvider,
  descriptor: ArtifactDescriptor,
  facts: FactBundle,
  opts: AiOpts,
): Promise<Untrusted<MaterializedArtifact>> {
  const prompt = buildPrompt(descriptor, facts, opts.grounding);
  const output = await agent.generate(prompt, {
    seed: opts.seed,
    providerOptions: {
      target: opts.target,
      outputSchema: opts.outputSchema ?? DEFAULT_MODULE_SCHEMA,
    },
  });

  const bytes = encoder.encode(moduleSourceFromOutput(output));
  const provenance = buildProvenance({
    target: opts.target,
    descriptor,
    dataVersion: opts.dataVersion,
    seed: opts.seed,
    path: "ai",
    generator: opts.modelRef ?? "model:agent-provider",
    ...(opts.learnedInChat !== undefined ? { learnedInChat: opts.learnedInChat } : {}),
  });

  // Born Untrusted: the artifact rides out branded; only the policy gate ever strips the brand.
  return brandUntrusted<MaterializedArtifact>({ path: descriptor.path, bytes, provenance });
}
