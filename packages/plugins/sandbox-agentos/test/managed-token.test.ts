/**
 * @ever-zero/plugin-sandbox-agentos — managed-mode token resolved BY NAME through the 051 SecretsProvider
 * (054, T025; NFR-002/FR-017; Principle 9).
 *
 * The audit flagged that the managed AgentOS access token was read from a RAW env map, never through
 * the 051 secrets PROVIDER — an untested leg of NFR-002 ("resolved through the secrets provider"). The
 * host now accepts an injected {@link AgentosSecretsResolver} (the structural 051 `SecretsProvider.get`
 * subset). This suite drives the managed provider against a REAL provider-shaped resolver and asserts:
 *   1 · the token is fetched THROUGH the provider (`get(name)`), by NAME — the env map is NOT consulted;
 *   2 · a provisioned token → the run proceeds (the provider resolved it);
 *   3 · a provider that has the token absent → typed-pending, BY NAME (never a value in the message);
 *   4 · a blank/whitespace provider value is treated as ABSENT (never sent as an empty token);
 *   5 · the injected provider WINS over the env map (a vault-backed deployment reads via 051, not env).
 */

import { describe, it, expect } from "vitest";
import { SandboxNotProvisionedError } from "@ever-zero/core";
import type { GatePass } from "@ever-zero/core";
import { createAgentosServerSandbox } from "../src/index.js";
import type { AgentosVm, AgentosSecretsResolver } from "../src/index.js";

const PASS = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } } as unknown as GatePass;
const okVm: AgentosVm = {
  async createSession() {
    return { exec: async () => ({ exitCode: 0 }), dispose: async () => {} };
  },
};

/** A REAL 051-shaped SecretsProvider resolver over an in-memory vault — records every BY-NAME read. */
function vaultResolver(vault: Record<string, string>): AgentosSecretsResolver & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async get(name: string): Promise<string | undefined> {
      reads.push(name);
      return vault[name];
    },
  };
}

const MANAGED = { host: "agentos.example-managed-host.dev", tokenName: "AGENTOS_TOKEN" };

describe("managed mode — access token resolved through the 051 SecretsProvider (NFR-002)", () => {
  it("resolves the token BY NAME through the provider; the env map is NOT consulted", async () => {
    const secrets = vaultResolver({ AGENTOS_TOKEN: "vault-token-never-logged" });
    const sandbox = createAgentosServerSandbox({
      mode: "managed",
      vm: okVm,
      managed: MANAGED,
      secrets,
      env: {}, // env is EMPTY — the provider is the only source; a raw-env read would fail-close.
    });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
    // The token was read THROUGH the provider, by NAME (the 051 boundary), not the env map.
    expect(secrets.reads).toContain("AGENTOS_TOKEN");
  });

  it("a provider with the token ABSENT → typed-pending, reported BY NAME (never a value)", async () => {
    const secrets = vaultResolver({}); // the vault does not hold the token
    const sandbox = createAgentosServerSandbox({ mode: "managed", vm: okVm, managed: MANAGED, secrets, env: {} });
    try {
      await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
      expect.unreachable("managed mode without its token must throw typed-pending");
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxNotProvisionedError);
      expect(String((err as Error).message)).toContain("AGENTOS_TOKEN"); // the NAME…
      expect(String((err as Error).message)).not.toMatch(/vault-token|value=/i); // …never a value
    }
    expect(secrets.reads).toContain("AGENTOS_TOKEN"); // it DID try the provider by name
  });

  it("a blank/whitespace provider value is treated as ABSENT (never an empty token)", async () => {
    const secrets = vaultResolver({ AGENTOS_TOKEN: "   " });
    const sandbox = createAgentosServerSandbox({ mode: "managed", vm: okVm, managed: MANAGED, secrets, env: {} });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).rejects.toBeInstanceOf(
      SandboxNotProvisionedError,
    );
  });

  it("the injected 051 provider WINS over the env map (vault-backed reads never touch env)", async () => {
    // The env map holds a (stale) value; the provider holds the real one. The provider must win.
    const secrets = vaultResolver({ AGENTOS_TOKEN: "the-real-vault-token" });
    const sandbox = createAgentosServerSandbox({
      mode: "managed",
      vm: okVm,
      managed: MANAGED,
      secrets,
      env: { AGENTOS_TOKEN: "" }, // an empty env value would fail-close IF env were consulted…
    });
    // …but the provider wins, so the run proceeds.
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
    expect(secrets.reads).toEqual(["AGENTOS_TOKEN"]);
  });

  it("with NO provider injected, the env-map fallback still resolves the token by name (creds-free)", async () => {
    // Additive: the pre-existing env-map path is preserved when no 051 provider is threaded.
    const sandbox = createAgentosServerSandbox({
      mode: "managed",
      vm: okVm,
      managed: MANAGED,
      env: { AGENTOS_TOKEN: "env-token" },
    });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
  });
});
