/**
 * @ever-zero/shadow · test/cold-routes.test.ts — T019 (TDD red-first; FR-014, AS-8, R5).
 *
 * A route with little/no traffic is `state:"cold"` and stays on the origin; a cold route MUST NOT
 * block promotion of an already-`eligible` route; it leaves `cold` only when the §8.1 traffic signal
 * marks enough traffic. The learner classifies cold-ness from the corpus pair count per route against
 * a `coldThreshold` (R5 — reuse the §8.1 traffic signal rather than a new counter).
 *
 * RED until T040 lands the cold-route handling in the learner (`createLearner` throws).
 */

import { describe, it, expect } from "vitest";
import { createLearner } from "../src/learner.js";
import type { AgentProvider, Prompt, GenOpts, Output, Delta } from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import type { RequestResponsePair, LearningCorpus } from "@ever-zero/core/shadow";

const tenantId = "t1";

function silentAgent(): AgentProvider {
  const out: Output = makeOutput({
    plan: { type: "shadow.proposals", props: { kitSchemas: [], tools: [] } },
    schema: { "~standard": { version: 1, vendor: "mock", validate: (v: unknown) => ({ value: v }) } } as never,
  });
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return out;
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield { kind: "final", output: out };
    },
  };
}

function pairs(routePattern: string, n: number): RequestResponsePair[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${routePattern}:${i}`,
    tenantId,
    routePattern,
    request: {
      url: `http://127.0.0.1:8787${routePattern}`,
      params: {},
      headers: {},
      method: "GET",
      visitorClass: { id: "anon", authenticated: false, tenantId },
    },
    response: { status: 200, bodyKind: "json" as const, body: '{"ok":true}' },
    upstreamCallIds: [],
    observedAt: "2026-06-16T00:00:00.000Z",
    piiStripped: true as const,
  }));
}

function corpusOf(...routes: RequestResponsePair[][]): LearningCorpus {
  const all = routes.flat();
  return { tenantId, originId: "o1", pairCount: all.length, pairs: all, upstreamCalls: [] };
}

describe("cold routes (FR-014/R5)", () => {
  it("a route below the cold traffic threshold is state:cold", async () => {
    const learner = createLearner({ agent: silentAgent(), tenantId, coldThreshold: 3 });
    // /rare has 1 pair (< threshold 3) → cold; /products has 5 (≥ threshold) → not cold.
    const routes = await learner.learn(corpusOf(pairs("/rare", 1), pairs("/products", 5)));
    const rare = routes.find((r) => r.routePattern === "/rare")!;
    const products = routes.find((r) => r.routePattern === "/products")!;
    expect(rare.state).toBe("cold");
    expect(products.state).not.toBe("cold");
  });

  it("a cold route does NOT block a warm/eligible sibling", async () => {
    const learner = createLearner({ agent: silentAgent(), tenantId, coldThreshold: 3 });
    const routes = await learner.learn(corpusOf(pairs("/rare", 1), pairs("/products", 10)));
    // The presence of the cold /rare route does not force /products cold.
    expect(routes.find((r) => r.routePattern === "/products")!.state).not.toBe("cold");
    expect(routes.some((r) => r.state === "cold")).toBe(true);
  });

  it("a route leaves cold once enough traffic accrues (R5 traffic signal)", async () => {
    const learner = createLearner({ agent: silentAgent(), tenantId, coldThreshold: 3 });
    const cold = await learner.learn(corpusOf(pairs("/warming", 2)));
    expect(cold.find((r) => r.routePattern === "/warming")!.state).toBe("cold");
    // After more traffic crosses the threshold, the route is no longer cold.
    const warm = await learner.learn(corpusOf(pairs("/warming", 5)));
    expect(warm.find((r) => r.routePattern === "/warming")!.state).not.toBe("cold");
  });
});
