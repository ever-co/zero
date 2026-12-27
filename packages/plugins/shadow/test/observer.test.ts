/**
 * @ever-zero/shadow · test/observer.test.ts — T012 (TDD red-first; FR-003, FR-004, AS-2, FR-016).
 *
 * `Observer.capture()` records a `RequestResponsePair` (URL/params/headers/method/visitorClass +
 * status/bodyKind/body) and associates `UpstreamCall`s (a SPA XHR / headless back-end call observed
 * through the proxy) with the request they served; an `UpstreamCall` whose `observable:false` is
 * recorded so the learner can fall back (FR-016). Persistence flows through the injected in-memory
 * storage. The capture MUST run the PrivacyGate before persisting (asserted here via the gate
 * stamping `piiStripped:true`).
 *
 * RED until T035/T032/T033 land (`createObserver`/`createShadowStorage`/`createPrivacyGate` throw).
 */

import { describe, it, expect } from "vitest";
import { createObserver } from "../src/observer.js";
import { createShadowStorage } from "../src/storage.js";
import { createPrivacyGate } from "../src/privacy-gate.js";
import type { UpstreamCall } from "@ever-zero/core/shadow";

const tenantId = "t1";

describe("Observer.capture (FR-003/FR-004)", () => {
  it("records a full request/response pair, PII-stripped, into storage", async () => {
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId });

    const req = new Request("http://proxy.local/product/3?ref=home", {
      headers: { accept: "application/json" },
    });
    const res = new Response('{"product":{"id":"3"}}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    await observer.capture({
      req,
      res,
      upstream: [],
      visitorClass: { id: "anon", authenticated: false, tenantId },
    });

    const corpus = await storage.getCorpus(tenantId);
    expect(corpus.pairCount).toBe(1);
    const pair = corpus.pairs[0]!;
    expect(pair.request.method).toBe("GET");
    expect(pair.request.params).toMatchObject({ ref: "home" });
    expect(pair.response.status).toBe(200);
    expect(pair.response.bodyKind).toBe("json");
    expect(pair.piiStripped).toBe(true);
    expect(pair.tenantId).toBe(tenantId);
  });

  it("associates observed UpstreamCalls with the request they served (AS-2)", async () => {
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId });

    const upstream: UpstreamCall[] = [
      { id: "u1", tenantId, servesRequestId: "", endpoint: "https://api.internal/products", method: "GET", observable: true },
    ];

    await observer.capture({
      req: new Request("http://proxy.local/products"),
      res: new Response('{"products":[]}', { status: 200, headers: { "content-type": "application/json" } }),
      upstream,
      visitorClass: { id: "anon", authenticated: false, tenantId },
    });

    const corpus = await storage.getCorpus(tenantId);
    const pair = corpus.pairs[0]!;
    expect(pair.upstreamCallIds.length).toBe(1);
    // The recorded upstream call points back at the pair it helped serve.
    const recorded = corpus.upstreamCalls.find((u) => u.id === pair.upstreamCallIds[0]);
    expect(recorded).toBeDefined();
    expect(recorded!.servesRequestId).toBe(pair.id);
    expect(recorded!.observable).toBe(true);
  });

  it("records an observable:false upstream call so the learner can fall back (FR-016)", async () => {
    const storage = createShadowStorage({ tenantId });
    const gate = createPrivacyGate({ tenantId });
    const observer = createObserver({ gate, storage, tenantId });

    await observer.capture({
      req: new Request("http://proxy.local/products"),
      res: new Response("<html>monolith</html>", { status: 200, headers: { "content-type": "text/html" } }),
      // A monolith's in-process query is invisible to the edge proxy → observable:false.
      upstream: [{ id: "u2", tenantId, servesRequestId: "", endpoint: "(in-process)", method: "QUERY", observable: false }],
      visitorClass: { id: "anon", authenticated: false, tenantId },
    });

    const corpus = await storage.getCorpus(tenantId);
    expect(corpus.upstreamCalls.some((u) => u.observable === false)).toBe(true);
    // An HTML response is captured as bodyKind "html".
    expect(corpus.pairs[0]!.response.bodyKind).toBe("html");
  });
});
