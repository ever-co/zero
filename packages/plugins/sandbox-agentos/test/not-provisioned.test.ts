/**
 * @ever-zero/plugin-sandbox-agentos — typed not-provisioned, NEVER faked (054, T013; FR-003;
 * contract sandbox-agentos I7; Principle 6).
 *
 * With the backend absent — self-hosted mode without the `@rivet-dev/agentos-core` SDK installed
 * (true in this creds-free suite), or managed mode without the host / the BY-NAME token — `run`
 * throws the SAME typed `SandboxNotProvisionedError` the sandbox-vercel host throws (`code`
 * `'sandbox-not-provisioned'`), so the caller degrades to the bounded `node:vm` default. It NEVER
 * resolves a faked `{ ok: true }` for a run that did not happen, and NEVER attempts an install.
 */

import { describe, it, expect } from "vitest";
import { SandboxNotProvisionedError } from "@ever-zero/core";
import type { GatePass } from "@ever-zero/core";
import { createAgentosServerSandbox, createAgentosSandboxProvider } from "../src/index.js";
import type { AgentosVm } from "../src/index.js";

const PASS = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } } as unknown as GatePass;

const okVm: AgentosVm = {
  async createSession() {
    return { exec: async () => ({ exitCode: 0 }), dispose: async () => {} };
  },
};

describe("self-hosted mode with the SDK absent (the creds-free reality of this suite)", () => {
  it("run() throws the typed SandboxNotProvisionedError — never a faked ok", async () => {
    const sandbox = createAgentosServerSandbox(); // no injected vm; the optional SDK is not installed
    const attempt = sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    await expect(attempt).rejects.toBeInstanceOf(SandboxNotProvisionedError);
    await expect(
      sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 }),
    ).rejects.toMatchObject({ code: "sandbox-not-provisioned" });
  });

  it("setup() stays fail-soft (warm probe only) and run() still reports typed-pending after it", async () => {
    const sandbox = createAgentosServerSandbox();
    await expect(sandbox.setup?.()).resolves.toBeUndefined();
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).rejects.toMatchObject({
      code: "sandbox-not-provisioned",
    });
  });

  it("the provider's created host reports the same typed-pending (the degrade path input)", async () => {
    const provider = createAgentosSandboxProvider();
    await expect(
      provider.create().run(PASS, { egressAllow: [], hardTimeoutMs: 100 }),
    ).rejects.toBeInstanceOf(SandboxNotProvisionedError);
  });
});

describe("managed mode without host/token — typed-pending, BY NAME only (FR-017, NFR-002)", () => {
  it("a missing managed host throws typed-pending even with a live kernel surface injected", async () => {
    const sandbox = createAgentosServerSandbox({ mode: "managed", vm: okVm, env: {} });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).rejects.toMatchObject({
      code: "sandbox-not-provisioned",
    });
  });

  it("a missing BY-NAME token is reported by NAME — a value never appears", async () => {
    const sandbox = createAgentosServerSandbox({
      mode: "managed",
      vm: okVm,
      managed: { host: "agentos.example-managed-host.dev", tokenName: "AGENTOS_TOKEN" },
      env: {}, // the named token is unset
    });
    try {
      await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
      expect.unreachable("managed mode without its token must throw typed-pending");
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxNotProvisionedError);
      expect(String((err as Error).message)).toContain("AGENTOS_TOKEN"); // the NAME…
      expect(String((err as Error).message)).not.toMatch(/secret|value=/i); // …never a value
    }
  });

  it("a provisioned managed host runs — the token resolves BY NAME from the env boundary", async () => {
    const sandbox = createAgentosServerSandbox({
      mode: "managed",
      vm: okVm,
      managed: { host: "agentos.example-managed-host.dev", tokenName: "AGENTOS_TOKEN" },
      env: { AGENTOS_TOKEN: "tok-value-never-logged" },
    });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
  });
});
