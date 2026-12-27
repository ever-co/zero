/**
 * @ever-zero/shadow · test/classify-kind.test.ts — T015 (TDD red-first; FR-013, AS-7, R10).
 *
 * `Learner.classifyKind()` is DEFAULT-DENY:
 *   - a GET / idempotent read → "read";
 *   - a `POST /cart` (and any side-effecting method) → "mutation";
 *   - anything ambiguous (mixed methods, unknown method, no safe evidence) → "unknown".
 * A `mutation`/`unknown` route MUST land in `state:"excluded"` (proven via `learn` producing the
 * specialised route) and is never replayed nor auto-promoted (FR-013). This pins the authoritative
 * classifier that supersedes the CLI's interim `isMutationRoute` keyword heuristic (FR-022).
 *
 * RED until T036 lands (`createLearner` throws).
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

function pair(routePattern: string, method: string): RequestResponsePair {
  return {
    id: `${routePattern}:${method}`,
    tenantId,
    routePattern,
    request: {
      url: `http://127.0.0.1:8787${routePattern}`,
      params: {},
      headers: {},
      method,
      visitorClass: { id: "anon", authenticated: false, tenantId },
    },
    response: { status: method === "POST" ? 201 : 200, bodyKind: "json", body: "{}" },
    upstreamCallIds: [],
    observedAt: "2026-06-16T00:00:00.000Z",
    piiStripped: true,
  };
}

describe("Learner.classifyKind (default-deny — FR-013/R10)", () => {
  const learner = createLearner({ agent: silentAgent(), tenantId });

  it("classifies a GET-only route as read", () => {
    expect(learner.classifyKind("/products", [pair("/products", "GET"), pair("/products", "GET")])).toBe("read");
  });

  it("classifies a POST /cart route as mutation", () => {
    expect(learner.classifyKind("/cart", [pair("/cart", "POST")])).toBe("mutation");
  });

  it("classifies any side-effecting method (PUT/PATCH/DELETE) as mutation", () => {
    expect(learner.classifyKind("/account", [pair("/account", "PUT")])).toBe("mutation");
    expect(learner.classifyKind("/account", [pair("/account", "DELETE")])).toBe("mutation");
  });

  it("classifies an ambiguous/mixed or unknown-method route as unknown (default-deny)", () => {
    // Mixed GET + POST on the same pattern is not safely a read → unknown.
    expect(learner.classifyKind("/mixed", [pair("/mixed", "GET"), pair("/mixed", "POST")])).toBe("unknown");
    // No evidence at all → unknown, never read.
    expect(learner.classifyKind("/empty", [])).toBe("unknown");
  });
});

describe("learn() lands mutation/unknown routes in state:excluded (FR-013)", () => {
  function corpusOf(pairs: RequestResponsePair[]): LearningCorpus {
    return { tenantId, originId: "o1", pairCount: pairs.length, pairs, upstreamCalls: [] };
  }

  it("a POST /cart route is kind:mutation AND state:excluded — never auto-promoted", async () => {
    const learner = createLearner({ agent: silentAgent(), tenantId });
    const routes = await learner.learn(corpusOf([pair("/cart", "POST"), pair("/products", "GET")]));
    const cart = routes.find((r) => r.routePattern === "/cart")!;
    expect(cart.kind).toBe("mutation");
    expect(cart.state).toBe("excluded");
    // The read route is NOT excluded by the presence of a sibling mutation.
    const products = routes.find((r) => r.routePattern === "/products")!;
    expect(products.kind).toBe("read");
    expect(products.state).not.toBe("excluded");
  });
});
