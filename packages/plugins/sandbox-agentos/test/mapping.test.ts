/**
 * @ever-zero/plugin-sandbox-agentos — egress + limit mapping (054, T012; FR-009/FR-010, NFR-009;
 * contract sandbox-agentos I4/I5/I6).
 *
 * Pure, creds-free: `toAgentosAllowlist([])` is a fail-closed deny-all; only listed hosts pass;
 * `toAgentosLimits` maps `limits.timeoutMs ?? hardTimeoutMs` onto the wall deadline and passes the
 * memory/cpu/output caps through; a kernel breach (timeout / limit / egress block) surfaces as
 * `terminated: true` — reported, never trusted.
 */

import { describe, it, expect } from "vitest";
import type { GatePass } from "@ever-zero/core";
import {
  createAgentosServerSandbox,
  permitsAgentosEgress,
  toAgentosAllowlist,
  toAgentosLimits,
} from "../src/index.js";
import type { AgentosVm } from "../src/index.js";

const PASS = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } } as unknown as GatePass;

describe("toAgentosAllowlist — deny-by-default egress (FR-009, I4)", () => {
  it("an EMPTY allowlist stays EMPTY — fail-closed deny-all, never allow-all", () => {
    const allowlist = toAgentosAllowlist([]);
    expect(allowlist).toEqual([]);
    expect(permitsAgentosEgress(allowlist, "api.example.com")).toBe(false);
  });

  it("only the listed hosts are permitted; entries are trimmed + de-duped", () => {
    const allowlist = toAgentosAllowlist([" api.example.com ", "api.example.com", "", "cdn.example.com"]);
    expect(allowlist).toEqual(["api.example.com", "cdn.example.com"]);
    expect(permitsAgentosEgress(allowlist, "api.example.com")).toBe(true);
    expect(permitsAgentosEgress(allowlist, "cdn.example.com")).toBe(true);
    expect(permitsAgentosEgress(allowlist, "evil.example.com")).toBe(false);
    expect(permitsAgentosEgress(allowlist, "")).toBe(false);
  });

  it("the mapped allowlist is what reaches the kernel session", async () => {
    const seen: string[][] = [];
    const vm: AgentosVm = {
      async createSession() {
        return {
          async exec(_code, opts) {
            seen.push([...opts.allowOutbound]);
            return { exitCode: 0 };
          },
          async dispose() {},
        };
      },
    };
    const sandbox = createAgentosServerSandbox({ vm });
    await sandbox.run(PASS, { egressAllow: ["api.example.com"], hardTimeoutMs: 100 });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(seen).toEqual([["api.example.com"], []]);
  });
});

describe("toAgentosLimits — honor-what-the-kernel-supports (FR-009, I5)", () => {
  it("the wall deadline is limits.timeoutMs ?? hardTimeoutMs, floored at 1ms", () => {
    expect(toAgentosLimits(2_000)).toEqual({ wallMs: 2_000 });
    expect(toAgentosLimits(2_000, { timeoutMs: 250 })).toEqual({ wallMs: 250 });
    expect(toAgentosLimits(0.4)).toEqual({ wallMs: 1 });
    expect(toAgentosLimits(2_000, { timeoutMs: -5 })).toEqual({ wallMs: 1 });
  });

  it("memory/cpu/output caps pass through ONLY when present (additive)", () => {
    expect(toAgentosLimits(1_000, { memoryMb: 128, cpuMs: 500, maxOutputBytes: 4_096 })).toEqual({
      wallMs: 1_000,
      memoryMb: 128,
      cpuMs: 500,
      maxOutputBytes: 4_096,
    });
    // No limits ⇒ byte-for-byte the prior hard-timeout-only behavior.
    expect(toAgentosLimits(1_000, {})).toEqual({ wallMs: 1_000 });
  });
});

describe("a kernel breach is a TERMINATION — reported, never trusted (FR-010, I6, NFR-009)", () => {
  function breachingVm(message: string): AgentosVm {
    return {
      async createSession() {
        return {
          async exec() {
            throw new Error(message);
          },
          async dispose() {},
        };
      },
    };
  }

  it.each([
    ["a wall-clock breach", "session wall deadline exceeded (timed out)"],
    ["a memory-cap breach", "memory limit exceeded: 128MiB"],
    ["a cpu-cap breach", "cpu quota exhausted (limit)"],
    ["an output-cap breach", "output cap exceeded"],
    ["an egress-firewall block", "outbound network egress denied: evil.example.com"],
  ])("%s ⇒ { ok: false, terminated: true }", async (_label, message) => {
    const sandbox = createAgentosServerSandbox({ vm: breachingVm(message) });
    await expect(
      sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 50, limits: { memoryMb: 128 } }),
    ).resolves.toEqual({ ok: false, terminated: true });
  });

  it("an ordinary kernel error is a FAILED run, NOT a termination", async () => {
    const sandbox = createAgentosServerSandbox({ vm: breachingVm("unexpected virtual-fs corruption") });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 50 })).resolves.toEqual({
      ok: false,
      terminated: false,
    });
  });
});
