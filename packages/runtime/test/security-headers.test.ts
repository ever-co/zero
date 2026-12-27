/**
 * WHOLE-FLOW: the strict CSP + Trusted-Types RESPONSE HEADER is set on a served human-html response
 * through createRuntime().handle() (016 FR-013 + the runtime half of FR-006/Acceptance-9, NFR-004; 026
 * FR-013). The companion of the pure `buildCsp` unit (csp.test.ts) — this drives the REAL pipeline end
 * to end (a real `Request` → a real 200 `Response`) and asserts `content-security-policy` on the wire,
 * exactly the same harness + assertion SHAPE as the existing `x-ever-placement` wiring test.
 *
 * Previously NO shipped builder set a CSP header on the human render path (the 016 spec's own "Known
 * gaps"). This proves the header is now present on a real serve, default-on, config-gated, and that a
 * non-human audience / an explicit disable correctly omits it (additive — existing clients unaffected).
 */

import { describe, it, expect } from "vitest";
import { createRuntime } from "../src/index.js";
import type { RouteManifest } from "../src/index.js";
import { makeProviders } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

describe("WHOLE-FLOW · CSP + Trusted-Types header on a served human-html response (016 FR-013)", () => {
  it("DEFAULT (on): a human-html 200 carries require-trusted-types-for 'script' + the no-iframe floor", async () => {
    // No security config → createRuntime binds the strict builder, enabled by default (NFR-004).
    const runtime = createRuntime(makeProviders(), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);

    const csp = res.headers.get("content-security-policy");
    expect(csp).toBeTruthy();
    // Trusted Types is ENFORCED on the served page (FR-013) — the headline gap this closes.
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain("trusted-types ever-default");
    // The constitutional no-iframe floor rides on the served header (FR-017, NFR-001).
    expect(csp).toContain("frame-src 'none'");
    // The strict baseline is present.
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    // connect-src always allows 'self' (016 FR-006 baseline).
    expect(csp).toMatch(/connect-src[^;]*'self'/);
  });

  it("sources connect-src from the configured profile host allowlist (016 FR-006), never widened", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      security: { csp: { extraConnectSrc: ["api.acme.test", "data.acme.test", "*"] } },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    const csp = res.headers.get("content-security-policy")!;
    // The exact profile hosts appear on connect-src…
    expect(csp).toMatch(/connect-src 'self' api\.acme\.test data\.acme\.test(;|$)/);
    // …and the wildcard host was DROPPED, never widened (NFR-001) — no `*` anywhere in the policy.
    expect(csp).not.toContain("*");
  });

  it("honors a custom Trusted-Types policy name on the served header", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      security: { csp: { policyName: "my-app" } },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get("content-security-policy")).toContain("trusted-types my-app");
  });

  it("a NON-human audience (agent-json) is NOT given the CSP header (it is the human render path)", async () => {
    // An Accept header that resolves to a machine audience must not receive the human CSP header.
    const runtime = createRuntime(makeProviders(), { manifest });
    const res = await runtime.handle(
      new Request("https://site.local/jobs", { headers: { accept: "application/json" } }),
    );
    expect(res.status).toBe(200);
    // The body is the machine projection — and no CSP header was attached.
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("can be DISABLED explicitly (security.csp.enabled:false) — no header, request still serves", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      security: { csp: { enabled: false } },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("the CSP header is ADDITIVE: the body + the prior placement header are unchanged", async () => {
    // Proves the hardening did not alter WHAT is served — placement still server-edge, body byte-stable.
    const runtime = createRuntime(makeProviders(), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get("x-ever-placement")).toBe("server-edge"); // prior behaviour preserved
    const body = await res.text();
    expect(body).toContain("audience=human-html"); // the projection is unchanged (WHERE, not WHAT)
  });
});
