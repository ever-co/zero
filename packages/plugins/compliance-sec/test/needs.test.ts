/**
 * @ever-zero/compliance-sec — T022: SEC_NEEDS is a frozen, least-privilege, EMPTY-by-default manifest
 * (Principle 9, FR-010, NFR-002, NFR-008).
 *
 * Creds-free / offline-deterministic. Asserts the plugin's declared `needs` follow the deploy-vercel
 * VERCEL_NEEDS frozen-manifest precedent BUT default to nothing — the creds-free path (an in-memory
 * 17a-4-conforming sink + a declared disclosure set) needs no network, secret, or filesystem. A network
 * host / by-name secret is populated ONLY for an opt-in external WORM/archive transport, and secrets are
 * NAMES, never values.
 */

import { describe, expect, it } from "vitest";

import { parseSecConfig } from "../src/config.js";
import { SEC_NEEDS, secNeedsFor } from "../src/needs.js";

describe("@ever-zero/compliance-sec — SEC_NEEDS least-privilege manifest (T022, P9/NFR-008)", () => {
  it("is EMPTY by default — the creds-free path needs no network/secret/filesystem (NFR-008)", () => {
    expect(SEC_NEEDS.network ?? []).toEqual([]);
    expect(SEC_NEEDS.secrets ?? []).toEqual([]);
    expect(SEC_NEEDS.filesystem ?? []).toEqual([]);
  });

  it("is a frozen manifest (the manifest can never drift at runtime — deploy-vercel precedent)", () => {
    expect(Object.isFrozen(SEC_NEEDS)).toBe(true);
  });

  it("derives a least-privilege manifest for an opt-in external WORM transport (host + secret NAME)", () => {
    const cfg = parseSecConfig({
      audit: { sink: "@acme/audit-worm", transportSecret: "SEC_WORM_TOKEN" },
    });
    const needs = secNeedsFor(cfg, { host: "worm.example.com" });
    expect(needs.network).toContain("worm.example.com");
    expect(needs.secrets).toContain("SEC_WORM_TOKEN");
    expect(needs.filesystem ?? []).toEqual([]);
  });

  it("declares secrets as NAMES only — never an inlined value (P9)", () => {
    const cfg = parseSecConfig({ audit: { transportSecret: "SEC_WORM_TOKEN" } });
    const needs = secNeedsFor(cfg, { host: "worm.example.com" });
    for (const name of needs.secrets ?? []) {
      // A NAME is a short identifier; a real token value is long / carries non-identifier chars.
      expect(name).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);
      expect(name.length).toBeLessThanOrEqual(32);
    }
  });

  it("stays EMPTY when no external transport is configured (in-memory path)", () => {
    expect(secNeedsFor(undefined)).toEqual(SEC_NEEDS);
    expect(secNeedsFor({})).toEqual(SEC_NEEDS);
    expect(secNeedsFor({ disclosures: { present: ["relationship"] } })).toEqual(SEC_NEEDS);
  });

  it("declares the secret NAME even without a host (the transport name alone is least-privilege)", () => {
    const cfg = parseSecConfig({ audit: { transportSecret: "SEC_WORM_TOKEN" } });
    const needs = secNeedsFor(cfg);
    expect(needs.secrets).toContain("SEC_WORM_TOKEN");
    expect(needs.network ?? []).toEqual([]); // no host known => no network grant
  });

  it("the derived manifest is also frozen (immutable least-privilege grant)", () => {
    const cfg = parseSecConfig({ audit: { transportSecret: "SEC_WORM_TOKEN" } });
    const needs = secNeedsFor(cfg, { host: "worm.example.com" });
    expect(Object.isFrozen(needs)).toBe(true);
  });
});
