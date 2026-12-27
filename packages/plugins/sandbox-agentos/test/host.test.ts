/**
 * @ever-zero/plugin-sandbox-agentos — the AgentOS host over an INJECTED fake kernel (054, T011;
 * FR-008/FR-010, NFR-001/NFR-008; contract sandbox-agentos I1/I2/I3/I8/I12).
 *
 * Creds-free + SDK-free: a fake `AgentosVm` (the sandbox-vercel `options.api` precedent) records
 * the seam's real behavior — `run(cleared, …)` calls `vm.createSession()` → `session.exec(...)` →
 * `session.dispose()` (teardown in a `finally`, EVEN when exec throws); `backend === 'agentos'`;
 * the cleared artifact's compiled JS (codeFor / the provider's `withClearedJs` threading) actually
 * reaches the kernel; results are `{ ok, terminated }` — reported, never trusted.
 */

import { describe, it, expect } from "vitest";
import type { GatePass, SandboxProvider } from "@ever-zero/core";
import {
  createAgentosSandboxProvider,
  createAgentosServerSandbox,
  AGENTOS_SANDBOX_BACKEND,
} from "../src/index.js";
import type { AgentosSession, AgentosVm } from "../src/index.js";

const PASS = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } } as unknown as GatePass;

interface FakeCall {
  readonly code: string;
  readonly allowOutbound: readonly string[];
  readonly wallMs: number;
}

/** A recording fake kernel: every session logs its exec + dispose into the shared journal. */
function fakeVm(behavior?: { exitCode?: number; execError?: Error }) {
  const journal: string[] = [];
  const calls: FakeCall[] = [];
  const vm: AgentosVm = {
    async createSession(): Promise<AgentosSession> {
      journal.push("createSession");
      return {
        async exec(code, opts) {
          journal.push("exec");
          calls.push({ code, allowOutbound: opts.allowOutbound, wallMs: opts.limits.wallMs });
          if (behavior?.execError) throw behavior.execError;
          return { exitCode: behavior?.exitCode ?? 0 };
        },
        async dispose() {
          journal.push("dispose");
        },
      };
    },
  };
  return { vm, journal, calls };
}

describe("the AgentOS host drives the kernel session lifecycle (FR-008, FR-010)", () => {
  it("run() = createSession → exec → dispose, backend 'agentos', ok on exit 0", async () => {
    const { vm, journal, calls } = fakeVm();
    const sandbox = createAgentosServerSandbox({ vm, codeFor: () => "module.exports = 1;" });
    expect(sandbox.backend).toBe(AGENTOS_SANDBOX_BACKEND);

    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 2_000 });
    expect(result).toEqual({ ok: true, terminated: false });
    expect(journal).toEqual(["createSession", "exec", "dispose"]);
    // The CLEARED artifact's compiled JS reached the kernel — never an unrelated program (NFR-001).
    expect(calls[0]!.code).toBe("module.exports = 1;");
    expect(calls[0]!.wallMs).toBe(2_000);
  });

  it("a non-zero exit is a failed (non-terminated) run — reported, never trusted", async () => {
    const { vm } = fakeVm({ exitCode: 3 });
    const sandbox = createAgentosServerSandbox({ vm });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).resolves.toEqual({
      ok: false,
      terminated: false,
    });
  });

  it("the session is disposed in a FINALLY — teardown even when exec throws (I8)", async () => {
    const { vm, journal } = fakeVm({ execError: new Error("wall deadline exceeded: timed out") });
    const sandbox = createAgentosServerSandbox({ vm });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(result).toEqual({ ok: false, terminated: true });
    expect(journal).toEqual(["createSession", "exec", "dispose"]);
  });

  it("setup()/teardown() are idempotent and safe to call around runs", async () => {
    const { vm, journal } = fakeVm();
    const sandbox = createAgentosServerSandbox({ vm });
    await sandbox.setup?.();
    await sandbox.setup?.();
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    await sandbox.teardown?.();
    await sandbox.teardown?.();
    // An INJECTED vm is retained across teardown (its lifecycle is the injector's), so a later
    // run still works — teardown never bricks the host.
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(journal.filter((e) => e === "exec")).toHaveLength(2);
  });
});

describe("the provider factory + the clearedJs threading seam (I12)", () => {
  it("create(defaultLimits) seeds the host limits; per-run limits still override", async () => {
    const { vm, calls } = fakeVm();
    const provider = createAgentosSandboxProvider({ vm });
    expect(provider.backend).toBe("agentos");

    const sandbox = provider.create({ timeoutMs: 5_000 });
    expect(sandbox.limits).toEqual({ timeoutMs: 5_000 });
    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(calls[0]!.wallMs).toBe(5_000); // the seeded default limit mapped onto the wall deadline

    await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100, limits: { timeoutMs: 7 } });
    expect(calls[1]!.wallMs).toBe(7); // the per-run limits take precedence
  });

  it("withClearedJs threads the boot resolver's accessor onto codeFor — the kernel runs the CLEARED artifact", async () => {
    const { vm, calls } = fakeVm();
    const provider: SandboxProvider = createAgentosSandboxProvider({ vm }).withClearedJs(
      () => 'module.exports = "cleared-artifact";',
    );
    await provider.create().run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(calls[0]!.code).toBe('module.exports = "cleared-artifact";');
  });

  it("without codeFor the host runs the empty liveness program (the documented default)", async () => {
    const { vm, calls } = fakeVm();
    await createAgentosServerSandbox({ vm }).run(PASS, { egressAllow: [], hardTimeoutMs: 100 });
    expect(calls[0]!.code).toBe("");
  });
});
