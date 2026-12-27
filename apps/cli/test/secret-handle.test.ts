/**
 * `<source>:<NAME>` secret-handle parsing + routing (051-secrets-providers, T010; FR-003/FR-006).
 *
 * `parseSecretHandle`: `secret:X` → the resolved winner; `env:X` → the env provider; `@x` → the
 * legacy shorthand (UNCHANGED); a literal → `null` (never resolved). `createSecretHandleResolver`
 * routes each source to the right provider and surfaces the typed write-only / not-provisioned
 * states honestly. Creds-free, deterministic — fake providers only.
 */

import { describe, it, expect } from "vitest";
import type { SecretsProvider } from "@ever-zero/kernel";
import { WriteOnlyBackendError } from "@ever-zero/kernel";
import {
  parseSecretHandle,
  createSecretHandleResolver,
  resolveRefValues,
  secretNameOf,
  LocalDevSecretsProvider,
} from "../src/ops/secrets-provider.js";

describe("parseSecretHandle (FR-006)", () => {
  it("secret:NAME routes to the winner", () => {
    expect(parseSecretHandle("secret:AI_GATEWAY_API_KEY")).toEqual({
      source: "secret",
      name: "AI_GATEWAY_API_KEY",
    });
  });

  it("env:NAME routes to the env provider", () => {
    expect(parseSecretHandle("env:GITHUB_TOKEN")).toEqual({ source: "env", name: "GITHUB_TOKEN" });
  });

  it("the legacy @-shorthand keeps working UNCHANGED", () => {
    expect(parseSecretHandle("@db-url")).toEqual({ source: "at-shorthand", name: "db-url" });
    expect(secretNameOf("@db-url")).toBe("db-url"); // the pre-051 helper is untouched
  });

  it("a literal is NOT a handle — null, passed through unresolved", () => {
    expect(parseSecretHandle("postgres://localhost/dev")).toBeNull();
    expect(parseSecretHandle("plain-value")).toBeNull();
    expect(parseSecretHandle("")).toBeNull();
    // Edge: a bare prefix with no NAME is a literal, not a handle.
    expect(parseSecretHandle("secret:")).toBeNull();
    expect(parseSecretHandle("env:")).toBeNull();
    expect(parseSecretHandle("@")).toBeNull();
  });

  it("only the documented sources parse — other prefixes stay literals", () => {
    expect(parseSecretHandle("vault:NAME")).toBeNull();
    expect(parseSecretHandle("http://example.com")).toBeNull();
  });
});

describe("createSecretHandleResolver — routing (FR-006)", () => {
  const selected: SecretsProvider = {
    get: (name) => (name === "IN_BACKEND" ? "backend-value" : undefined),
    has: (name) => name === "IN_BACKEND",
  };
  const env: SecretsProvider = {
    get: (name) => (name === "IN_ENV" ? "env-value" : undefined),
    has: (name) => name === "IN_ENV",
  };
  const resolver = createSecretHandleResolver({ selected, env });

  it("secret: resolves through the WINNER, not env", async () => {
    await expect(resolver.resolve("secret:IN_BACKEND")).resolves.toBe("backend-value");
    await expect(resolver.resolve("secret:IN_ENV")).resolves.toBeUndefined();
  });

  it("env: bypasses the winner and resolves through env", async () => {
    await expect(resolver.resolve("env:IN_ENV")).resolves.toBe("env-value");
    await expect(resolver.resolve("env:IN_BACKEND")).resolves.toBeUndefined();
  });

  it("@shorthand resolves through the selected/default provider (unchanged)", async () => {
    await expect(resolver.resolve("@IN_BACKEND")).resolves.toBe("backend-value");
  });

  it("a literal reports provisioned-verbatim (already a value; never routed)", async () => {
    const r = await resolver.resolveStatus("plain-literal");
    expect(r).toEqual({ status: "provisioned", name: "plain-literal", value: "plain-literal" });
  });

  it("an absent name reports not-provisioned (typed, FR-003)", async () => {
    await expect(resolver.resolveStatus("secret:MISSING")).resolves.toEqual({
      status: "not-provisioned",
      name: "MISSING",
    });
  });
});

describe("createSecretHandleResolver — write-only honesty (FR-003, NFR-001)", () => {
  it("a backend with NO get surfaces the distinct write-only state (when has() says present)", async () => {
    const writeOnly: SecretsProvider = { has: () => true, list: async () => [], set: async () => {} };
    const resolver = createSecretHandleResolver({ selected: writeOnly });
    await expect(resolver.resolveStatus("secret:SEALED")).resolves.toEqual({
      status: "write-only",
      name: "SEALED",
    });
    // resolve() never fabricates a value for a write-only backend.
    await expect(resolver.resolve("secret:SEALED")).resolves.toBeUndefined();
  });

  it("a no-get backend whose has() answers false is honestly not-provisioned", async () => {
    const writeOnly: SecretsProvider = { has: () => false, set: async () => {} };
    const resolver = createSecretHandleResolver({ selected: writeOnly });
    await expect(resolver.resolveStatus("secret:ABSENT")).resolves.toEqual({
      status: "not-provisioned",
      name: "ABSENT",
    });
  });

  it("a get that THROWS the typed write-only signal maps to the same state", async () => {
    const throwing: SecretsProvider = {
      get: (name) => {
        throw new WriteOnlyBackendError(name);
      },
    };
    const resolver = createSecretHandleResolver({ selected: throwing });
    await expect(resolver.resolveStatus("secret:SEALED")).resolves.toEqual({
      status: "write-only",
      name: "SEALED",
    });
  });
});

describe("resolveRefValues — the env-injection map (FR-006/FR-014 back-compat)", () => {
  it("resolves @refs and secret: handles; keeps literals and unresolved refs verbatim", async () => {
    const provider = new LocalDevSecretsProvider({
      "db-url": "postgres://dev",
      AI_KEY: "k-123",
    });
    const out = await resolveRefValues(
      {
        DATABASE_URL: "@db-url", // shorthand → the provider map
        AI_KEY: "secret:AI_KEY", // secret: → the selected provider (051 additive)
        LITERAL: "not-a-ref", // literal → verbatim
        MISSING: "@nope", // unresolved → the raw reference stays visible
      },
      provider,
    );
    expect(out).toEqual({
      DATABASE_URL: "postgres://dev",
      AI_KEY: "k-123",
      LITERAL: "not-a-ref",
      MISSING: "@nope",
    });
  });

  it("env:NAME routes to process env — bypassing the selected provider", async () => {
    process.env["EVER_051_TEST_TOKEN"] = "from-process-env";
    try {
      const provider = new LocalDevSecretsProvider({ EVER_051_TEST_TOKEN: "from-backend" });
      const out = await resolveRefValues({ T: "env:EVER_051_TEST_TOKEN" }, provider);
      expect(out).toEqual({ T: "from-process-env" });
    } finally {
      delete process.env["EVER_051_TEST_TOKEN"];
    }
  });
});
