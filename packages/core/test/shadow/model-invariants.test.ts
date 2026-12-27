/**
 * @ever-zero/core · shadow/test/model-invariants.test.ts — T010 (TDD red-first; FR-013, FR-015, FR-012).
 *
 * Positive + NEGATIVE type fixtures for the discriminated shadow model. The real assertion is the
 * COMPILE (run under tsconfig.shadow.json, `exactOptionalPropertyTypes: true`):
 *   - a `MutationRoute` with `kind:"mutation"` MUST also be `state:"excluded"`; a `// @ts-expect-error`
 *     proves `kind:"mutation"` + `state:"cutover"` fails `tsc` (FR-013, data-model "MutationRoute");
 *   - `Cutover.originFallback` and `RequestResponsePair.piiStripped` are `literal true` — a `false`
 *     assignment must `@ts-expect-error` (FR-012/FR-015).
 * A runtime smoke assertion keeps Vitest's count honest; the type checks are enforced by `tsc`.
 *
 * RED until T025/T026/T029 land the discriminated model types (the import currently resolves to the
 * empty stub, so every named import is a compile error → red).
 */

import { describe, it, expect } from "vitest";
import type {
  MutationRoute,
  ColdRoute,
  LearnedRoute,
  Cutover,
  RequestResponsePair,
} from "@ever-zero/core/shadow";

const tenantId = "t1";
const visitorClass = { id: "anon", authenticated: false, tenantId } as const;

// --- MutationRoute: kind "mutation" ⇒ state "excluded" (FR-013) -----------------------------------

const mutation: MutationRoute = {
  routePattern: "/cart",
  tenantId,
  kind: "mutation",
  state: "excluded",
  authorAsTool: true,
  extractedData: undefined,
  candidateKitSchemas: [],
  candidateTools: [],
  visitorClasses: [visitorClass],
};

const illegalMutation: MutationRoute = {
  routePattern: "/cart",
  tenantId,
  kind: "mutation",
  // @ts-expect-error — a mutation route can NEVER be in `state:"cutover"` (hard invariant, FR-013).
  state: "cutover",
  authorAsTool: true,
  extractedData: undefined,
  candidateKitSchemas: [],
  candidateTools: [],
  visitorClasses: [visitorClass],
};

// --- ColdRoute: state "cold" + a traffic signal (FR-014) ------------------------------------------

const cold: ColdRoute = {
  routePattern: "/rare",
  tenantId,
  kind: "read",
  state: "cold",
  trafficSignalRef: "sig:rare",
  extractedData: undefined,
  candidateKitSchemas: [],
  candidateTools: [],
  visitorClasses: [visitorClass],
};

// A plain learned (read) route in a promotable state — the positive control.
const readRoute: LearnedRoute = {
  routePattern: "/products",
  tenantId,
  kind: "read",
  state: "eligible",
  extractedData: { products: [] },
  candidateKitSchemas: [],
  candidateTools: [],
  visitorClasses: [visitorClass],
};

// --- literal-true invariants on Cutover + RequestResponsePair (FR-012/FR-015) ---------------------

const cutover: Cutover = {
  routePattern: "/products",
  tenantId,
  promotedAt: "2026-06-16T00:00:00.000Z",
  promotedBy: "owner@acme.example",
  originFallback: true,
  reversible: true,
};

const illegalCutover: Cutover = {
  routePattern: "/products",
  tenantId,
  promotedAt: "2026-06-16T00:00:00.000Z",
  promotedBy: "owner@acme.example",
  // @ts-expect-error — originFallback is `literal true`; the origin is ALWAYS retained (FR-012).
  originFallback: false,
  reversible: true,
};

const pair: RequestResponsePair = {
  id: "p1",
  tenantId,
  routePattern: "/products",
  request: {
    url: "http://127.0.0.1:8787/products",
    params: {},
    headers: {},
    method: "GET",
    visitorClass,
  },
  response: { status: 200, bodyKind: "json", body: "{}" },
  upstreamCallIds: [],
  observedAt: "2026-06-16T00:00:00.000Z",
  piiStripped: true,
};

const illegalPair: RequestResponsePair = {
  id: "p2",
  tenantId,
  routePattern: "/products",
  request: { url: "http://x/", params: {}, headers: {}, method: "GET", visitorClass },
  response: { status: 200, bodyKind: "json", body: "{}" },
  upstreamCallIds: [],
  observedAt: "2026-06-16T00:00:00.000Z",
  // @ts-expect-error — piiStripped is `literal true`; a pair is only persisted AFTER the gate (FR-015).
  piiStripped: false,
};

describe("shadow model invariants (T010 — enforced by tsc)", () => {
  it("constructs the positive fixtures; the negative ones are caught by @ts-expect-error", () => {
    // Reference each binding so it is not elided before tsc checks it.
    void illegalMutation;
    void illegalCutover;
    void illegalPair;
    expect(mutation.state).toBe("excluded");
    expect(cold.state).toBe("cold");
    expect(readRoute.kind).toBe("read");
    expect(cutover.originFallback).toBe(true);
    expect(pair.piiStripped).toBe(true);
  });
});
