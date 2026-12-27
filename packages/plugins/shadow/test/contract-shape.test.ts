/**
 * @ever-zero/shadow · test/contract-shape.test.ts — T009 (TDD red-first; FR-015, R2, R3).
 *
 * Validates the Zod sketches in `@ever-zero/shadow/src/schemas.ts` (the runtime mirror of the pure-type
 * `@ever-zero/core/shadow` contract — relocated here because @ever-zero/core stays vendor-free and may not
 * import zod) against fixture data:
 *   - `zRequestResponsePair` REJECTS a pair whose `piiStripped` is not `literal(true)` (FR-015);
 *   - `zParityScore.contentParity` is constrained to [0,1] and rejects 1.4 (data-model "ParityScore");
 *   - `zCutoverBar` requires `requireBoundDataSource` (R3);
 *   - `zRouteKind` / `zRouteState` reject unknown members (data-model "Enumerations").
 *
 * RED until T025 (core member-lists) + the schemas module land — the import chain resolves only once
 * `@ever-zero/core/shadow` exports `ROUTE_KINDS`/`ROUTE_STATES`/`BODY_KINDS`.
 */

import { describe, it, expect } from "vitest";
import {
  zRequestResponsePair,
  zParityScore,
  zCutoverBar,
  zRouteKind,
  zRouteState,
} from "../src/schemas.js";

const validPair = {
  id: "p1",
  tenantId: "t1",
  routePattern: "/products",
  request: {
    url: "http://127.0.0.1:8787/products",
    params: {},
    headers: { accept: "application/json" },
    method: "GET",
    visitorClass: { id: "anon", authenticated: false, tenantId: "t1" },
  },
  response: { status: 200, bodyKind: "json", body: '{"products":[]}' },
  upstreamCallIds: [],
  observedAt: "2026-06-16T00:00:00.000Z",
  piiStripped: true as const,
};

describe("zRequestResponsePair (FR-015)", () => {
  it("accepts a well-formed, PII-stripped pair", () => {
    expect(zRequestResponsePair.safeParse(validPair).success).toBe(true);
  });
  it("REJECTS a pair whose piiStripped is not literal true", () => {
    expect(zRequestResponsePair.safeParse({ ...validPair, piiStripped: false }).success).toBe(false);
  });
  it("REJECTS a pair missing piiStripped entirely (no persist before the gate)", () => {
    const { piiStripped, ...withoutFlag } = validPair;
    void piiStripped;
    expect(zRequestResponsePair.safeParse(withoutFlag).success).toBe(false);
  });
});

describe("zParityScore (data-model 'ParityScore')", () => {
  const base = {
    routePattern: "/products",
    tenantId: "t1",
    contentParity: 0.96,
    latencyVsOrigin: 0.4,
    scoredAt: "2026-06-16T00:00:00.000Z",
  };
  it("accepts contentParity within [0,1]", () => {
    expect(zParityScore.safeParse(base).success).toBe(true);
  });
  it("REJECTS contentParity = 1.4 (out of [0,1])", () => {
    expect(zParityScore.safeParse({ ...base, contentParity: 1.4 }).success).toBe(false);
  });
  it("REJECTS a negative latencyVsOrigin", () => {
    expect(zParityScore.safeParse({ ...base, latencyVsOrigin: -0.1 }).success).toBe(false);
  });
});

describe("zCutoverBar (R3 bind-before-promote)", () => {
  it("requires requireBoundDataSource", () => {
    expect(zCutoverBar.safeParse({ minContentParity: 0.9 }).success).toBe(false);
    expect(zCutoverBar.safeParse({ minContentParity: 0.9, requireBoundDataSource: true }).success).toBe(true);
  });
});

describe("zRouteKind / zRouteState (data-model 'Enumerations')", () => {
  it("zRouteKind accepts known members and rejects unknown", () => {
    expect(zRouteKind.safeParse("read").success).toBe(true);
    expect(zRouteKind.safeParse("mutation").success).toBe(true);
    expect(zRouteKind.safeParse("unknown").success).toBe(true);
    expect(zRouteKind.safeParse("delete").success).toBe(false);
  });
  it("zRouteState accepts known members and rejects unknown", () => {
    for (const s of ["observed", "cold", "learning", "shadowing", "eligible", "cutover", "excluded"]) {
      expect(zRouteState.safeParse(s).success).toBe(true);
    }
    expect(zRouteState.safeParse("promoted").success).toBe(false);
  });
});
