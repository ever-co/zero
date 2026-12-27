/**
 * Compact creds-free provider fakes for the TPR whole-loop e2e — a faithful, minimal mirror of the
 * runtime suite's own `test/fakes.ts` (which is internal to @ever-zero/runtime and not exported).
 *
 * Every external/IO capability the runtime reaches is a small in-process object: an offline
 * AgentProvider streaming a canned structured plan (NO model/network), an in-memory GroundingProvider,
 * a deterministic RenderEngine, the runtime's REAL `createDefaultCache` (in-memory unstorage), and a
 * no-op Transformer. No credential, no network, no DB — the loop runs on the REAL runtime pipeline.
 */

import { createDefaultCache } from "@ever-zero/runtime";
import type {
  AgentProvider,
  GroundingProvider,
  RenderEngine,
  Transformer,
  ResolvedProviders,
  Projection,
} from "@ever-zero/runtime";

/** A minimal valid render plan whose provenance points at the fake grounding source. */
function planFor(label: string): unknown {
  return {
    ir: { type: "Page", props: { label }, children: [] },
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
    links: [],
  };
}

/** An offline AgentProvider: streams byte deltas then a terminal structured plan (NO model/network). */
function makeFakeAgent(onCall?: () => void): AgentProvider {
  return {
    async generate() {
      onCall?.();
      return planFor("synth") as unknown as never;
    },
    async *stream() {
      onCall?.();
      yield "<main>" as unknown as never;
      yield planFor("synth") as unknown as never;
    },
  };
}

/** An in-memory GroundingProvider over a single fact (no data repo / vector DB). */
function makeFakeGrounding(): GroundingProvider {
  return {
    async retrieve() {
      return [{ id: "datarepo:facts/fact-1.md", uri: "datarepo:facts/fact-1.md" }] as unknown as never;
    },
  };
}

/** A deterministic RenderEngine: lowers a plan to a byte stream (no real kit, no IO). */
function makeFakeRender(): RenderEngine {
  return {
    kitVersion: "kit-1",
    project(plan, audience): Projection {
      const label =
        plan.ir && typeof plan.ir === "object"
          ? ((plan.ir as { props?: { label?: string } }).props?.label ?? "")
          : "";
      const text = `audience=${audience};label=${label}`;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
      return { body, contentType: "text/html; charset=utf-8" };
    },
  };
}

/** A transformer stub (the Tier-3 novel-code path is not exercised by the loop). */
function makeFakeTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/** Assemble a full creds-free ResolvedProviders bundle for the loop e2e. */
export function makeLoopProviders(onAgentCall?: () => void): ResolvedProviders {
  return {
    agent: makeFakeAgent(onAgentCall),
    grounding: makeFakeGrounding(),
    cache: createDefaultCache(),
    render: makeFakeRender(),
    transformer: makeFakeTransformer(),
  };
}
