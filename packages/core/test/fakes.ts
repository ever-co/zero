/**
 * Minimal in-memory fakes that satisfy the seam contracts — the parameter the conformance suite
 * runs against. No vendor, no SDK: pure objects proving the INTERFACE is satisfiable by hosted-,
 * local-, and in-browser-style backends through one adapter shape (FR-006; §12; A4/D2s).
 *
 * @ever-zero/core · packages/core/test/fakes.ts
 */

import type {
  AgentProvider,
  GroundingProvider,
  DecodeBackend,
  Prompt,
  GenOpts,
  Output,
  Delta,
  PlanNode,
  SourceRef,
  Grammar,
  Token,
  StandardSchema,
} from "../src/index.js";
import { makeOutput, makeSourceRef, partial, final } from "../src/index.js";

/** A trivial always-valid StandardSchema (vendor "fake") — no validator library imported. */
export const fakeSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "fake",
    validate: (value: unknown) => ({ value }),
  },
};

/** Build a fixed structured plan for a label so different fakes are distinguishable in tests. */
function planFor(label: string): PlanNode {
  return { type: "Probe", props: { label }, children: [] };
}

/** Build a complete Output for a label. */
function outputFor(label: string): Output {
  return makeOutput({ plan: planFor(label), schema: fakeSchema });
}

/**
 * Make a fake AgentProvider. `label` distinguishes a "hosted"-style vs "local"-style vs
 * "browser"-style fake — all satisfy the identical contract (A4/D2s).
 */
export function makeFakeAgent(label = "hosted"): AgentProvider {
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return outputFor(label);
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ label });
      yield partial({ label, more: true });
      yield final(outputFor(label));
    },
  };
}

/**
 * Make a fake GroundingProvider over an in-memory "data repo". Demonstrates the built-in
 * default retriever: conforms with NO external backend. A query that matches nothing
 * returns a well-formed empty array.
 */
export function makeFakeGrounding(
  facts: ReadonlyArray<{ id: string; text: string }> = [
    { id: "fact-1", text: "conformance probe fact" },
  ],
  withEmbed = false,
): GroundingProvider {
  const base: GroundingProvider = {
    async retrieve(query: string): Promise<SourceRef[]> {
      const q = query.trim().toLowerCase();
      if (q.length === 0) return [];
      return facts
        .filter((f) => f.text.toLowerCase().includes(q) || f.id === q)
        .map((f, i) =>
          makeSourceRef({
            id: f.id,
            uri: `datarepo:facts/${f.id}.md`,
            dataVersion: "v0",
            snippet: f.text,
            score: 1 - i * 0.1,
          }),
        );
    },
  };
  if (!withEmbed) return base;
  return {
    ...base,
    async embed(text: string): Promise<number[]> {
      // deterministic toy embedding: char codes, no model.
      return Array.from(text).map((c) => c.charCodeAt(0) / 255);
    },
  };
}

/**
 * Make a fake DecodeBackend whose `constrain` emits tokens that, concatenated, always form the
 * fixed string `{"ok":true}` — structurally valid by construction against a JSON grammar.
 */
export function makeFakeDecode(): DecodeBackend {
  const tokens: Token[] = [
    { id: 1, text: '{"ok":' },
    { id: 2, text: "true" },
    { id: 3, text: "}" },
  ];
  return {
    async complete(_p: Prompt, _o?: GenOpts): Promise<string> {
      return "raw completion";
    },
    async *constrain(_p: Prompt, _g: Grammar): AsyncIterable<Token> {
      for (const t of tokens) yield t;
    },
  };
}
