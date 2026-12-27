/**
 * `0 secret` — the SecretsOps facade + the kernel-bridge backend resolution (051, T015;
 * FR-002/FR-003/FR-004/FR-007, NFR-001/NFR-002).
 *
 * `EverSecretsOps` delegates ls/set/rm/get to the ONE resolved backend and reports capability
 * limits HONESTLY: `get` on a write-only backend yields the `write-only` resolution (never a fake
 * value); ls/set/rm on a backend lacking the member throw the typed capability-unsupported error
 * naming it. `resolveSecretsBackend`/`selectedSecretsProviderFor` read the boot-resolved
 * `ResolvedRuntime.secrets` seam. Creds-free — fakes only.
 */

import { describe, it, expect } from "vitest";
import type { SecretsProvider, SecretsResolution } from "@ever-zero/kernel";
import { WriteOnlyBackendError } from "@ever-zero/kernel";
import { EverSecretsOps, SecretsCapabilityUnsupportedError } from "../src/ops/secrets.js";
import { resolveSecretsBackend, selectedSecretsProviderFor } from "../src/kernel-bridge.js";

/** A full-CRUD in-memory fake (the `ever` backend shape). */
function fullCrudFake(): SecretsProvider & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    get: (name) => store.get(name),
    has: (name) => store.has(name),
    list: async () => [...store.keys()].sort().map((name) => ({ name })),
    set: async (name, value) => void store.set(name, value),
    delete: async (name) => void store.delete(name),
  };
}

/** A write-only fake (the GitHub shape): NO get; list/set/delete/has only. */
function writeOnlyFake(): SecretsProvider & { store: Set<string> } {
  const store = new Set<string>();
  return {
    store,
    has: (name) => store.has(name),
    list: async () => [...store.values()].sort().map((name) => ({ name })),
    set: async (name) => void store.add(name),
    delete: async (name) => void store.delete(name),
  };
}

describe("EverSecretsOps over a full-CRUD backend (FR-004/FR-007)", () => {
  it("ls/set/rm/get roundtrip; ls carries names + metadata only", async () => {
    const ops = new EverSecretsOps(fullCrudFake());
    await ops.set("DATABASE_URL", "postgres://dev");
    await ops.set("API_KEY", "k");
    expect((await ops.ls()).map((m) => m.name)).toEqual(["API_KEY", "DATABASE_URL"]);
    expect(JSON.stringify(await ops.ls())).not.toContain("postgres://dev"); // value-free (NFR-002)
    await expect(ops.get("DATABASE_URL")).resolves.toEqual({
      status: "provisioned",
      name: "DATABASE_URL",
      value: "postgres://dev",
    });
    await ops.rm("API_KEY");
    await expect(ops.get("API_KEY")).resolves.toEqual({ status: "not-provisioned", name: "API_KEY" });
  });
});

describe("write-only honesty (FR-003, NFR-001)", () => {
  it("get on a no-get backend reports write-only — never a fake value, never not-provisioned", async () => {
    const ops = new EverSecretsOps(writeOnlyFake());
    await ops.set("SEALED", "one-way");
    await expect(ops.get("SEALED")).resolves.toEqual({ status: "write-only", name: "SEALED" });
  });

  it("a no-get backend whose has() answers false is honestly not-provisioned", async () => {
    const ops = new EverSecretsOps(writeOnlyFake());
    await expect(ops.get("NEVER_SET")).resolves.toEqual({
      status: "not-provisioned",
      name: "NEVER_SET",
    });
  });

  it("a get throwing the typed write-only signal maps to the same state", async () => {
    const ops = new EverSecretsOps({
      get: (name) => {
        throw new WriteOnlyBackendError(name);
      },
    });
    await expect(ops.get("SEALED")).resolves.toEqual({ status: "write-only", name: "SEALED" });
  });
});

describe("capability-unsupported reporting (FR-007)", () => {
  const getOnly: SecretsProvider = { get: () => undefined, has: () => false };

  it("ls/set/rm on a get/has-only backend throw the TYPED error naming the capability", async () => {
    const ops = new EverSecretsOps(getOnly);
    await expect(ops.ls()).rejects.toBeInstanceOf(SecretsCapabilityUnsupportedError);
    await expect(ops.ls()).rejects.toMatchObject({ capability: "list" });
    await expect(ops.set("X", "v")).rejects.toMatchObject({ capability: "set" });
    await expect(ops.rm("X")).rejects.toMatchObject({ capability: "delete" });
    await expect(ops.set("X", "v")).rejects.toThrow(/does not support `set`/);
  });
});

describe("kernel-bridge backend resolution (FR-002, NFR-007)", () => {
  const provider = fullCrudFake();
  const resolution: SecretsResolution = { provider, source: "plugin", selected: "ever" };

  it("resolveSecretsBackend reads ResolvedRuntime.secrets; null when boot skipped/failed", () => {
    const ctx = { resolved: { secrets: resolution } as never };
    expect(resolveSecretsBackend(ctx)).toBe(resolution);
    expect(resolveSecretsBackend({ resolved: null })).toBeNull();
    // an injected resolution (tests) takes precedence
    const injected: SecretsResolution = { provider, source: "env-default" };
    expect(resolveSecretsBackend({ resolved: null }, injected)).toBe(injected);
  });

  it("selectedSecretsProviderFor threads the winner ONLY when a plugin backend won (FR-014)", () => {
    expect(selectedSecretsProviderFor({ resolved: { secrets: resolution } as never })).toBe(provider);
    // env-default / options winners do NOT shadow the creds-free local `0 env` fallback.
    const envWin: SecretsResolution = { provider, source: "env-default" };
    expect(
      selectedSecretsProviderFor({ resolved: { secrets: envWin } as never }),
    ).toBeUndefined();
    expect(selectedSecretsProviderFor({ resolved: null })).toBeUndefined();
  });
});
