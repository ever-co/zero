/**
 * @ever-zero/shadow · test/learner.test.ts — T014 (TDD red-first; FR-005..FR-008, FR-016, NFR-008).
 *
 * `Learner.learn(corpus)` infers routes (FR-005), the data behind each route from responses
 * (FR-006), repeated component shapes proposed as `candidateKitSchemas` (FR-007), and the
 * endpoint→route call graph proposed as `candidateTools` (FR-008). The Agent is reached ONLY through
 * an INJECTED `AgentProvider` — this test asserts via a MOCK provider (no direct AI-SDK import,
 * NFR-008): the mock records that it was called and returns a deterministic structured `Output`.
 * Where upstream calls are `observable:false`, `learn` falls back to response-diff inference (FR-016).
 *
 * RED until T036 lands (`createLearner` throws).
 */

import { describe, it, expect } from "vitest";
import { createLearner } from "../src/learner.js";
import type {
  AgentProvider,
  Prompt,
  GenOpts,
  Output,
  Delta,
} from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import type { LearningCorpus, RequestResponsePair, UpstreamCall } from "@ever-zero/core/shadow";

const tenantId = "t1";

/** A deterministic, creds-free mock AgentProvider. Records every call so the test can prove the
 *  learner reaches the Agent ONLY through this seam (NFR-008). `generate` returns a fixed plan whose
 *  props carry the proposed kit-schema + tool names the learner surfaces. */
function mockAgent(): AgentProvider & { calls: Array<Prompt> } {
  const calls: Array<Prompt> = [];
  const out: Output = makeOutput({
    plan: {
      type: "shadow.proposals",
      props: {
        kitSchemas: [{ name: "ProductCard", schema: { id: "string", name: "string", price: "number" } }],
        tools: [{ endpoint: "https://api.internal/products", routePattern: "/products" }],
      },
    },
    schema: { "~standard": { version: 1, vendor: "mock", validate: (v: unknown) => ({ value: v }) } } as never,
  });
  return {
    calls,
    async generate(p: Prompt, _o?: GenOpts): Promise<Output> {
      calls.push(p);
      return out;
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield { kind: "final", output: out };
    },
  };
}

function pair(routePattern: string, body: string, method = "GET"): RequestResponsePair {
  return {
    id: `${routePattern}:${body.length}`,
    tenantId,
    routePattern,
    request: {
      url: `http://127.0.0.1:8787${routePattern}`,
      params: {},
      headers: {},
      method,
      visitorClass: { id: "anon", authenticated: false, tenantId },
    },
    response: { status: 200, bodyKind: "json", body },
    upstreamCallIds: [],
    observedAt: "2026-06-16T00:00:00.000Z",
    piiStripped: true,
  };
}

function corpusOf(pairs: RequestResponsePair[], upstreamCalls: UpstreamCall[] = []): LearningCorpus {
  return { tenantId, originId: "o1", pairCount: pairs.length, pairs, upstreamCalls };
}

describe("Learner.learn (FR-005..FR-008 via injected AgentProvider — NFR-008)", () => {
  it("infers routes from the corpus and reaches the Agent only through the injected provider", async () => {
    const agent = mockAgent();
    const learner = createLearner({ agent, tenantId });

    const corpus = corpusOf([
      pair("/products", '{"products":[{"id":"1"}]}'),
      pair("/products", '{"products":[{"id":"1"},{"id":"2"}]}'),
      pair("/product/:id", '{"product":{"id":"1","name":"Aeron"}}'),
    ]);

    const routes = await learner.learn(corpus);

    // The injected Agent was used (NFR-008) — no direct SDK path.
    expect(agent.calls.length).toBeGreaterThan(0);

    const patterns = routes.map((r) => r.routePattern).sort();
    expect(patterns).toContain("/products");
    expect(patterns).toContain("/product/:id");
  });

  it("extracts the data behind a route from responses (FR-006)", async () => {
    const agent = mockAgent();
    const learner = createLearner({ agent, tenantId });
    const routes = await learner.learn(corpusOf([pair("/products", '{"products":[{"id":"1","name":"Aeron"}]}')]));
    const products = routes.find((r) => r.routePattern === "/products");
    expect(products).toBeDefined();
    expect(products!.extractedData).toBeDefined();
  });

  it("proposes candidate kit schemas + tools from the Agent output (FR-007/FR-008)", async () => {
    const agent = mockAgent();
    const learner = createLearner({ agent, tenantId });
    const routes = await learner.learn(corpusOf([pair("/products", '{"products":[]}')]));
    const products = routes.find((r) => r.routePattern === "/products")!;
    expect(products.candidateKitSchemas.some((s) => s.name === "ProductCard")).toBe(true);
    expect(products.candidateTools.some((t) => t.routePattern === "/products")).toBe(true);
  });

  it("falls back to response-diff inference where upstream calls are observable:false (FR-016)", async () => {
    const agent = mockAgent();
    const learner = createLearner({ agent, tenantId });
    const corpus = corpusOf(
      [pair("/products", '{"products":[{"id":"1"}]}'), pair("/products", '{"products":[{"id":"1"},{"id":"2"}]}')],
      [{ id: "u1", tenantId, servesRequestId: "/products:24", endpoint: "(in-process)", method: "QUERY", observable: false }],
    );
    // With no observable call graph, learn still produces a route (grounded in the response diff).
    const routes = await learner.learn(corpus);
    expect(routes.find((r) => r.routePattern === "/products")).toBeDefined();
  });
});
