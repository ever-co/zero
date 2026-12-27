/**
 * 054-server-sandbox-providers — additive-seam guarantee (T006; FR-013, NFR-005; contract
 * sandbox-provider-seam I1/I2).
 *
 * Feature 054 EXTENDS the existing `@ever-zero/core` server-sandbox seam and MUST NOT change its
 * meaning: `createDefaultServerSandbox()` / `createDefaultSandboxProvider()` still satisfy the
 * (unchanged) `ServerSandbox` / `SandboxProvider` shapes, a `@ever-zero/plugin-sandbox-vercel`-shaped
 * host still satisfies them, and the no-selection default stays byte-compatible `node:vm`.
 */

import { describe, it, expect } from "vitest";
import {
  createDefaultSandboxProvider,
  createDefaultServerSandbox,
  DEFAULT_SERVER_SANDBOX_BACKEND,
} from "../src/index.js";
import type {
  GatePass,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxResult,
} from "../src/index.js";

// A GatePass is normally minted only by the gate; the seam tests synthesize a minimal one.
const PASS: GatePass = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } };

describe("054 — the existing seam shapes are reused UNCHANGED (FR-013)", () => {
  it("createDefaultServerSandbox() still satisfies ServerSandbox and reports the locked default backend", async () => {
    const sandbox: ServerSandbox = createDefaultServerSandbox();
    expect(sandbox.backend).toBe(DEFAULT_SERVER_SANDBOX_BACKEND);
    const result: ServerSandboxResult = await sandbox.run(PASS, {
      egressAllow: [],
      hardTimeoutMs: 1_000,
    });
    expect(result).toEqual({ ok: true, terminated: false });
  });

  it("createDefaultSandboxProvider() still satisfies SandboxProvider — byte-compatible node:vm floor", async () => {
    const provider: SandboxProvider = createDefaultSandboxProvider();
    expect(provider.backend).toBe("node:vm");
    const sandbox = provider.create();
    expect(sandbox.backend).toBe("node:vm");
    // A default (empty-program) run stays the prior behavior: ok, not terminated.
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 500 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
  });

  it("the clearedJs accessor still threads into the node:vm default — the run executes the cleared artifact", async () => {
    // The cleared artifact exports a payload larger than the honored maxOutputBytes cap. If the
    // clearedJs accessor were dropped (an empty-program no-op), the cap could never trip — so a
    // `terminated` result PROVES the cleared JS actually executed (contract I12; the P2 fix).
    const provider = createDefaultSandboxProvider(() => 'module.exports = "x".repeat(64);');
    const sandbox = provider.create({ maxOutputBytes: 8 });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 500 });
    expect(result).toEqual({ ok: false, terminated: true });
  });

  it("a sandbox-vercel-shaped host still satisfies the (unchanged) ServerSandbox seam", async () => {
    // Structural stand-in for the @ever-zero/plugin-sandbox-vercel host: backend + run only.
    const vercelShaped: ServerSandbox = {
      backend: "vercel-sandbox",
      async run(_cleared: GatePass, _opts): Promise<ServerSandboxResult> {
        return { ok: true, terminated: false };
      },
    };
    expect(vercelShaped.backend).toBe("vercel-sandbox");
    await expect(vercelShaped.run(PASS, { egressAllow: ["api.vercel.com"], hardTimeoutMs: 1 })).resolves.toEqual({
      ok: true,
      terminated: false,
    });
  });

  it("an agentos-shaped provider satisfies the same SandboxProvider factory shape (no seam fork)", () => {
    const agentosShaped: SandboxProvider = {
      backend: "agentos",
      create(): ServerSandbox {
        return {
          backend: "agentos",
          async run(): Promise<ServerSandboxResult> {
            return { ok: false, terminated: true };
          },
        };
      },
    };
    expect(agentosShaped.create().backend).toBe("agentos");
  });
});
