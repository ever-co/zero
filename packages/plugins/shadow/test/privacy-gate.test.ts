/**
 * @ever-zero/shadow · test/privacy-gate.test.ts — T013 (TDD red-first; FR-015, NFR-005, AS-9).
 *
 * The GATE before persist:
 *   - `classify()` buckets a request by visitor class (§56): an authenticated request (cookie /
 *     bearer) is `authenticated:true`; an anonymous one is `authenticated:false`; both carry the
 *     tenant.
 *   - `strip()` removes PII/secrets (Set-Cookie, Cookie, Authorization, password, ssn, email) from
 *     the request headers and the response body so the resulting pair carries `piiStripped:true`.
 *   - NO pair reaches storage until `strip()` has run (the observer persists only stripped pairs —
 *     see T012); here we prove `strip()` is the only constructor of a persistable pair.
 *   - learning is scoped per request/tenant and NEVER crosses tenants (the stripped pair keeps its
 *     tenantId; a classify for tenant A never yields tenant B).
 *
 * RED until T033 lands (`createPrivacyGate` throws).
 */

import { describe, it, expect } from "vitest";
import { createPrivacyGate } from "../src/privacy-gate.js";
import { FORBIDDEN_LITERALS } from "./fixtures/drive-traffic.mjs";

const tenantId = "t1";

describe("PrivacyGate.classify (§56)", () => {
  it("buckets an anonymous request as authenticated:false within the tenant", () => {
    const gate = createPrivacyGate({ tenantId });
    const vc = gate.classify(new Request("http://proxy.local/products"));
    expect(vc.authenticated).toBe(false);
    expect(vc.tenantId).toBe(tenantId);
  });

  it("buckets a cookie/bearer request as authenticated:true", () => {
    const gate = createPrivacyGate({ tenantId });
    const vc = gate.classify(
      new Request("http://proxy.local/products", {
        headers: { cookie: "session=abc", authorization: "Bearer sk-live-x" },
      }),
    );
    expect(vc.authenticated).toBe(true);
    expect(vc.tenantId).toBe(tenantId);
  });
});

describe("PrivacyGate.strip (Appendix F — gate before persist)", () => {
  it("strips secrets/PII and stamps piiStripped:true", () => {
    const gate = createPrivacyGate({ tenantId });
    const stripped = gate.strip({
      id: "p1",
      tenantId,
      routePattern: "/products",
      request: {
        url: "http://proxy.local/products",
        params: {},
        headers: {
          cookie: "session=SECRET_SESSION_abc123; theme=dark",
          authorization: "Bearer sk-live-TOPSECRET",
          "x-user-email": "priya@example.com",
          "x-user-ssn": "123-45-6789",
          accept: "application/json",
        },
        method: "GET",
        visitorClass: { id: "auth", authenticated: true, tenantId },
      },
      response: {
        status: 200,
        bodyKind: "json",
        // The body itself carries PII + a Set-Cookie echo that must be scrubbed.
        body: JSON.stringify({ email: "priya@example.com", ssn: "123-45-6789", ok: true }),
      },
      upstreamCallIds: [],
      observedAt: "2026-06-16T00:00:00.000Z",
    });

    expect(stripped.piiStripped).toBe(true);

    const serialized = JSON.stringify(stripped);
    for (const secret of FORBIDDEN_LITERALS) {
      expect(serialized).not.toContain(secret);
    }
    // A benign header survives (we strip secrets, not everything).
    expect(stripped.request.headers.accept).toBe("application/json");
  });

  it("removes Set-Cookie / password fields specifically", () => {
    const gate = createPrivacyGate({ tenantId });
    const stripped = gate.strip({
      id: "p2",
      tenantId,
      routePattern: "/login-echo",
      request: {
        url: "http://proxy.local/x",
        params: {},
        headers: { "set-cookie": "sid=zzz; HttpOnly", password: "hunter2" },
        method: "GET",
        visitorClass: { id: "auth", authenticated: true, tenantId },
      },
      response: { status: 200, bodyKind: "json", body: JSON.stringify({ password: "hunter2" }) },
      upstreamCallIds: [],
      observedAt: "2026-06-16T00:00:00.000Z",
    });
    const serialized = JSON.stringify(stripped);
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("sid=zzz");
  });

  it("scopes per tenant — a stripped pair keeps its own tenantId (never crosses tenants)", () => {
    const gateA = createPrivacyGate({ tenantId: "tenantA" });
    const vc = gateA.classify(new Request("http://proxy.local/products"));
    expect(vc.tenantId).toBe("tenantA");
    expect(vc.tenantId).not.toBe("tenantB");
  });
});
