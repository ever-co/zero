/**
 * The human-render-path CSP + Trusted-Types HEADER builder (016 FR-013, FR-006 runtime half; 026
 * FR-013; NFR-001/004). REAL unit coverage of the pure {@link buildCsp} — exercises the actual builder
 * (no mock), asserting the strict policy, the Trusted-Types directives, the constitutional no-iframe
 * floor, the profile connect-src, and the never-widen fail-safe (a wildcard/malformed host is dropped).
 */

import { describe, it, expect } from "vitest";
import { buildCsp, DEFAULT_TRUSTED_TYPES_POLICY } from "../src/index.js";

/** Parse a CSP string into a directive→value-list map (deterministic, for precise assertions). */
function parse(csp: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    out[tokens[0]!] = tokens.slice(1);
  }
  return out;
}

describe("buildCsp — strict human-render-path CSP + Trusted Types (016 FR-013)", () => {
  it("emits require-trusted-types-for 'script' and trusted-types <default name> (FR-013)", () => {
    const csp = buildCsp();
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain(`trusted-types ${DEFAULT_TRUSTED_TYPES_POLICY}`);
    expect(DEFAULT_TRUSTED_TYPES_POLICY).toBe("ever-default");
  });

  it("carries the constitutional no-iframe floor: frame-src 'none' + frame-ancestors 'none' (FR-017, NFR-001)", () => {
    const dir = parse(buildCsp());
    expect(dir["frame-src"]).toEqual(["'none'"]);
    expect(dir["frame-ancestors"]).toEqual(["'none'"]);
  });

  it("the strict baseline: default-src/script-src/base-uri 'self', object-src 'none'", () => {
    const dir = parse(buildCsp());
    expect(dir["default-src"]).toEqual(["'self'"]);
    expect(dir["script-src"]).toEqual(["'self'"]);
    expect(dir["base-uri"]).toEqual(["'self'"]);
    expect(dir["object-src"]).toEqual(["'none'"]);
  });

  it("connect-src is 'self' PLUS exactly the profile hosts, in order (016 FR-006)", () => {
    const dir = parse(buildCsp({ connectSrc: ["api.acme.test", "data.acme.test"] }));
    expect(dir["connect-src"]).toEqual(["'self'", "api.acme.test", "data.acme.test"]);
  });

  it("accepts a full origin for a connect host and normalises it to the bare authority", () => {
    const dir = parse(buildCsp({ connectSrc: ["https://api.acme.test:8443/ignored/path"] }));
    expect(dir["connect-src"]).toEqual(["'self'", "api.acme.test:8443"]);
  });

  it("NEVER widens: a wildcard / empty / 'any' connect host is DROPPED, never emitted (NFR-001)", () => {
    for (const bad of ["*", "*.acme.test", "", "any", "https://*.evil.test", "  "]) {
      const dir = parse(buildCsp({ connectSrc: [bad] }));
      // Only 'self' survives — the wildcard/malformed host was dropped, not widened.
      expect(dir["connect-src"]).toEqual(["'self'"]);
      expect(buildCsp({ connectSrc: [bad] })).not.toContain("*");
    }
  });

  it("drops a malformed host (path/space/@/scheme-only) but keeps a valid sibling", () => {
    const dir = parse(
      buildCsp({ connectSrc: ["bad host", "a@b.test", "ok.acme.test", "ht!tp://x"] }),
    );
    expect(dir["connect-src"]).toEqual(["'self'", "ok.acme.test"]);
  });

  it("de-duplicates repeated connect hosts (each host appears at most once)", () => {
    const dir = parse(
      buildCsp({ connectSrc: ["api.acme.test", "data.acme.test", "api.acme.test"] }),
    );
    // 'self' is always first; each distinct host appears exactly once, in first-seen order.
    expect(dir["connect-src"]).toEqual(["'self'", "api.acme.test", "data.acme.test"]);
  });

  it("adds a per-render nonce to script-src when supplied (defense-in-depth, FR-013)", () => {
    const dir = parse(buildCsp({ nonce: "abc123" }));
    expect(dir["script-src"]).toEqual(["'self'", "'nonce-abc123'"]);
  });

  it("ignores an empty/whitespace nonce (never emits a malformed 'nonce-')", () => {
    expect(buildCsp({ nonce: "   " })).not.toContain("nonce-");
    const dir = parse(buildCsp({ nonce: "   " }));
    expect(dir["script-src"]).toEqual(["'self'"]);
  });

  it("honors a custom trusted-types policy name; a malformed name falls back to the default", () => {
    expect(buildCsp({ trustedTypesPolicy: "my-policy" })).toContain("trusted-types my-policy");
    // a name with whitespace / wildcard is rejected → the default name is used (never widened).
    expect(buildCsp({ trustedTypesPolicy: "bad name *" })).toContain(
      `trusted-types ${DEFAULT_TRUSTED_TYPES_POLICY}`,
    );
  });

  it("is DETERMINISTIC: identical options always produce byte-identical output (NFR-001)", () => {
    const opts = { connectSrc: ["api.acme.test"], nonce: "n", trustedTypesPolicy: "p" };
    expect(buildCsp(opts)).toBe(buildCsp(opts));
  });

  it("frame-src 'none' is locked even with hosts configured (the no-iframe floor is not a connect knob)", () => {
    // Configuring connect hosts must not leak into frame-src — the no-iframe floor is independent.
    const dir = parse(buildCsp({ connectSrc: ["api.acme.test", "https://cdn.acme.test"] }));
    expect(dir["frame-src"]).toEqual(["'none'"]);
  });
});
