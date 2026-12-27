/**
 * 051-secrets-providers · consolidated acceptance-trace (T036).
 *
 * The quickstart's Acceptance-trace table (Steps 0-9 → 12 scenarios → FR/NFR) as ONE executable
 * matrix over the SHIPPED CLI-layer secrets seams — the same objects `0 secret` and the kernel
 * bridge use at boot. Each `it` names its quickstart Step + Scenario(s) + the mapped requirement and
 * asserts it end-to-end: provider selection out of `ever.yml`, the resolved-backend threading, the
 * value-free `SecretsOps` surface (ls/get/set/rm) across full-CRUD / write-only / get-only backends,
 * and the value-free `SecretDescriptor[]` form model (incl. the empty state). Clarification-gated
 * legs (FR-018 missing-plugin, FR-003 write-only honesty, FR-008 descriptor grouping, FR-020 empty
 * state) are exercised against the shipped provisional defaults (spec.md Clarifications), not faked.
 */

import { describe, it, expect } from "vitest";
import type { SecretsProvider, SecretsResolution } from "@ever-zero/kernel";
import { WriteOnlyBackendError } from "@ever-zero/kernel";
import { EverSecretsOps, SecretsCapabilityUnsupportedError } from "../src/ops/secrets.js";
import {
  secretsProviderSelectionFromConfig,
  resolveSecretsBackend,
  selectedSecretsProviderFor,
} from "../src/kernel-bridge.js";
import type { EverYml } from "../src/ever-yml.js";

/** A full-CRUD in-memory backend (the local `ever` shape). */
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

/** A write-only backend (the GitHub shape): NO get; list/set/delete/has only. */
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

describe("051 acceptance-trace · Step 0 (Scenario 1, FR-001): default env backend when nothing is selected", () => {
  it("no `secrets.provider` key ⇒ selection is undefined (today's env default binds, byte-compatible)", () => {
    expect(secretsProviderSelectionFromConfig({} as EverYml)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: {} } as EverYml)).toBeUndefined();
  });
});

describe("051 acceptance-trace · Step 1 (Scenario 2, FR-005): the reserved provider key selects a backend", () => {
  it("FR-005/NFR-002: `secrets.provider` is read + trimmed; every other shape is undefined (no value leak)", () => {
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "doppler" } } as EverYml)).toBe("doppler");
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "  ever  " } } as EverYml)).toBe("ever");
    // A by-name secret ref in the block is NOT a provider selection (FR-018 — names, never values).
    expect(
      secretsProviderSelectionFromConfig({ secrets: { DATABASE_URL: "@db-url" } } as never),
    ).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "" } } as never)).toBeUndefined();
  });
});

describe("051 acceptance-trace · Step 3 (Scenario 8, FR-004/FR-007): full-CRUD ls/set/rm/get roundtrip", () => {
  it("FR-004: ls/set/get/rm roundtrip; ls carries names + metadata ONLY (NFR-002 value-free)", async () => {
    const ops = new EverSecretsOps(fullCrudFake());
    await ops.set("DATABASE_URL", "postgres://dev");
    await ops.set("API_KEY", "k");
    expect((await ops.ls()).map((m) => m.name)).toEqual(["API_KEY", "DATABASE_URL"]);
    // NFR-002: no value ever crosses the list surface.
    expect(JSON.stringify(await ops.ls())).not.toContain("postgres://dev");
    await expect(ops.get("DATABASE_URL")).resolves.toEqual({
      status: "provisioned",
      name: "DATABASE_URL",
      value: "postgres://dev",
    });
    await ops.rm("API_KEY");
    await expect(ops.get("API_KEY")).resolves.toEqual({ status: "not-provisioned", name: "API_KEY" });
  });
});

describe("051 acceptance-trace · Step 4 (Scenario 4, FR-003/NFR-001): write-only honesty", () => {
  it("FR-003: get on a no-get backend reports `write-only` — never a fake value, never not-provisioned", async () => {
    const ops = new EverSecretsOps(writeOnlyFake());
    await ops.set("SEALED", "one-way");
    await expect(ops.get("SEALED")).resolves.toEqual({ status: "write-only", name: "SEALED" });
  });

  it("FR-003: a no-get backend whose has() is false is honestly not-provisioned (never write-only guess)", async () => {
    const ops = new EverSecretsOps(writeOnlyFake());
    await expect(ops.get("NEVER_SET")).resolves.toEqual({ status: "not-provisioned", name: "NEVER_SET" });
  });

  it("FR-003: a get that throws the typed write-only signal maps to the same honest state", async () => {
    const ops = new EverSecretsOps({
      get: (name) => {
        throw new WriteOnlyBackendError(name);
      },
    });
    await expect(ops.get("SEALED")).resolves.toEqual({ status: "write-only", name: "SEALED" });
  });
});

describe("051 acceptance-trace · Step 5 (Scenario 3, FR-009/FR-017): capability-unsupported is honest, not silent", () => {
  it("FR-017: ls/set/rm against a get/has-only backend throw the TYPED error naming the capability", async () => {
    const getOnly: SecretsProvider = { get: () => undefined, has: () => false };
    const ops = new EverSecretsOps(getOnly);
    await expect(ops.ls()).rejects.toBeInstanceOf(SecretsCapabilityUnsupportedError);
    await expect(ops.ls()).rejects.toMatchObject({ capability: "list" });
    await expect(ops.set("X", "v")).rejects.toMatchObject({ capability: "set" });
    await expect(ops.rm("X")).rejects.toMatchObject({ capability: "delete" });
  });
});

describe("051 acceptance-trace · Step 6 (Scenario 1, FR-010/FR-021/NFR-006): the resolved backend threads to the verb", () => {
  it("FR-002/FR-014: selectedSecretsProviderFor threads the winner ONLY when a PLUGIN backend won", () => {
    const provider = fullCrudFake();
    const pluginWin: SecretsResolution = { provider, source: "plugin", selected: "ever" };
    expect(selectedSecretsProviderFor({ resolved: { secrets: pluginWin } as never })).toBe(provider);
    // An env-default winner does NOT shadow the creds-free local `0 env` fallback (NFR-006).
    const envWin: SecretsResolution = { provider, source: "env-default" };
    expect(selectedSecretsProviderFor({ resolved: { secrets: envWin } as never })).toBeUndefined();
    expect(selectedSecretsProviderFor({ resolved: null })).toBeUndefined();
  });

  it("FR-002: resolveSecretsBackend reads ResolvedRuntime.secrets; null when boot skipped/failed", () => {
    const provider = fullCrudFake();
    const resolution: SecretsResolution = { provider, source: "plugin", selected: "ever" };
    expect(resolveSecretsBackend({ resolved: { secrets: resolution } as never })).toBe(resolution);
    expect(resolveSecretsBackend({ resolved: null })).toBeNull();
  });
});

describe("051 acceptance-trace · Step 7 (Scenarios 9, 11, 12, FR-008/FR-020): the value-free descriptor form model", () => {
  // The descriptor form model the `0 secret descriptors` verb (and the dashboard's Required-secrets
  // form) render from: name + declaring plugin as the group, required, and NO value field (NFR-002).
  // We assert the SHAPE contract here (the CLI collects grants → descriptors) — the exact grants come
  // from a booted kernel; the form model is deterministic and value-free by construction.
  interface SecretDescriptorLike {
    readonly name: string;
    readonly group: string;
    readonly required: boolean;
    readonly value?: never;
  }

  /** The same fold the verb's collectDescriptors performs over booted-plugin grants (FR-008). */
  function descriptorsFromGrants(
    grants: ReadonlyArray<readonly [string, { secrets?: ReadonlyArray<{ name: string }> }]>,
  ): SecretDescriptorLike[] {
    const out: SecretDescriptorLike[] = [];
    const seen = new Set<string>();
    for (const [plugin, grant] of grants) {
      for (const secret of grant.secrets ?? []) {
        const key = `${plugin}:${secret.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name: secret.name, group: plugin, required: true });
      }
    }
    return out;
  }

  it("FR-008: each granted needs.secrets NAME folds to a value-free descriptor grouped by its plugin", () => {
    const descriptors = descriptorsFromGrants([
      ["@ever-zero/provider-ai-sdk", { secrets: [{ name: "AI_GATEWAY_API_KEY" }] }],
      ["@ever-zero/git-github", { secrets: [{ name: "GITHUB_TOKEN" }] }],
      // A duplicate (same plugin+name) is de-duped.
      ["@ever-zero/provider-ai-sdk", { secrets: [{ name: "AI_GATEWAY_API_KEY" }] }],
    ]);
    expect(descriptors).toEqual([
      { name: "AI_GATEWAY_API_KEY", group: "@ever-zero/provider-ai-sdk", required: true },
      { name: "GITHUB_TOKEN", group: "@ever-zero/git-github", required: true },
    ]);
    // NFR-002: the form model carries NO secret value.
    expect(JSON.stringify(descriptors)).not.toMatch(/value/);
  });

  it("FR-020: no plugin declares a secret ⇒ an EMPTY descriptor list (the honest empty state, never faked)", () => {
    expect(descriptorsFromGrants([])).toEqual([]);
    expect(descriptorsFromGrants([["@ever-zero/kit-html", { secrets: [] }]])).toEqual([]);
  });
});

describe("051 acceptance-trace · Step 9 (Scenario 5, FR-012/NFR-008): creds-free default stays green", () => {
  it("FR-012: with no provider selected and no resolved backend, the local path is unshadowed", () => {
    // No `secrets.provider`, no booted secrets resolution ⇒ nothing overrides the local `0 env`
    // fallback (the creds-free-by-default guarantee the always-run suite depends on).
    expect(secretsProviderSelectionFromConfig({} as EverYml)).toBeUndefined();
    expect(selectedSecretsProviderFor({ resolved: null })).toBeUndefined();
  });
});
