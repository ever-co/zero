/**
 * looksLikeInlineSecret — the `0 connect` guard that refuses a DSN with an inlined credential
 * (`scheme://user:pass@host`); the secret must be referenced by name instead (Principle 9, FR-013).
 */

import { describe, expect, it } from "vitest";
import { looksLikeInlineSecret } from "../../src/commands/connect.js";

describe("looksLikeInlineSecret — reject inlined credentials (Principle 9)", () => {
  it.each([
    "postgres://user:pass@db.internal/app",
    "mysql://root:hunter2@127.0.0.1:3306/shop",
    "mongodb://admin:secret@cluster0.example.net",
  ])("flags an inlined user:pass@ DSN %s", (dsn) => {
    expect(looksLikeInlineSecret(dsn)).toBe(true);
  });

  it.each([
    "$DATABASE_URL",
    "postgres://db.internal/app",
    "postgres://db.internal/app?sslmode=require",
    "@vercel/blob-token",
    "redis://cache.internal:6379",
  ])("allows a host-only DSN or a secret reference by name %s", (dsn) => {
    expect(looksLikeInlineSecret(dsn)).toBe(false);
  });

  it("does NOT flag a port-bearing host (the colon is a port, not a password)", () => {
    expect(looksLikeInlineSecret("postgres://db.internal:5432/app")).toBe(false);
  });
});
