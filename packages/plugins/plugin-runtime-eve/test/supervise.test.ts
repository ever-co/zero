/**
 * @ever-zero/plugin-runtime-eve · test/supervise.test.ts — T012 (RED-first) for T024.
 *
 * Asserts the subprocess (DEFAULT) run topology (FR-006/FR-010/NFR-008, acceptance #4):
 *   - `createSupervisedService` spawns `eve build` THEN `eve start` (dev: `eve dev`) via an INJECTED
 *     `spawn` (creds-free, testable) and gates "ready" on the FAKE `/eve/v1` health route;
 *   - the supervised child env carries the by-NAME model + route secrets (never inlined, P9);
 *   - on teardown it REAPS the child idempotently (no orphan): `stop()` is safe to call twice;
 *   - an ATTACHED-only invariant does not apply here — this path OWNS the child;
 *   - a service that never becomes healthy FAILS LOUD with the run mode + the spawn target (NFR-008)
 *     and reaps the child it spawned (no orphan on the failure path).
 *
 * Creds-free + offline: injects a FAKE spawn + the FAKE EveClientApi (no real `eve`, no network).
 * RED until T024 replaces the NotImplemented stub.
 */

import { describe, expect, it } from "vitest";

import { createSupervisedService } from "../src/index.js";
import type { SpawnedChild } from "../src/service/supervise.js";
import type { EveConfig } from "../src/config.js";
import type { EveClientApi } from "../src/service/eve-client.js";
import { createFakeEveClient, fakeSecret } from "./fixtures/eve.js";

// ---------------------------------------------------------------------------
// A scripted FAKE spawn that records invocations + drives the child exit hook.
// ---------------------------------------------------------------------------

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
}

interface FakeSpawn {
  (
    command: string,
    args: readonly string[],
    options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> },
  ): SpawnedChild;
  readonly calls: readonly SpawnCall[];
  readonly children: readonly FakeChild[];
}

interface FakeChild extends SpawnedChild {
  readonly killed: () => boolean;
  readonly killCount: () => number;
  fireExit(code: number | null, signal: NodeJS.Signals | null): void;
}

/** Build a FAKE spawn. `crashOn` (a command) makes that child exit non-zero immediately. */
function makeFakeSpawn(crashOn?: string): FakeSpawn {
  const calls: SpawnCall[] = [];
  const children: FakeChild[] = [];
  let pidSeq = 1000;

  const spawn = ((command, args, options) => {
    calls.push({ command, args, cwd: options.cwd, env: options.env });
    let killed = false;
    let killCount = 0;
    const exitListeners: Array<(code: number | null, signal: NodeJS.Signals | null) => void> = [];
    const pid = pidSeq++;
    const child: FakeChild = {
      pid,
      kill(_signal?: NodeJS.Signals): boolean {
        killed = true;
        killCount += 1;
        // A reaped child fires its exit hook (real child_process behaviour).
        for (const l of exitListeners) l(null, "SIGTERM");
        return true;
      },
      on(_event: "exit", listener) {
        exitListeners.push(listener);
      },
      killed: () => killed,
      killCount: () => killCount,
      fireExit(code, signal) {
        for (const l of exitListeners) l(code, signal);
      },
    };
    children.push(child);
    const isBuild = args.includes("build");
    if (crashOn !== undefined && command === crashOn) {
      // Crash on the next tick so the supervisor has attached its exit hook.
      queueMicrotask(() => child.fireExit(1, null));
    } else if (isBuild) {
      // A one-shot `eve build` exits 0 on its own (real child_process behaviour).
      queueMicrotask(() => child.fireExit(0, null));
    }
    return child;
  }) as FakeSpawn;
  Object.defineProperty(spawn, "calls", { get: () => calls });
  Object.defineProperty(spawn, "children", { get: () => children });
  return spawn;
}

const SUBPROCESS_CONFIG: EveConfig = Object.freeze({
  mode: "subprocess",
  sandbox: "just-bash",
  commitGenerated: false,
  baseUrlSecretName: "EVE_BASE_URL",
  codegen: { outDir: ".ever-build/eve" },
});

const makeHealthyClient = (): ((o: { baseUrl: string }) => EveClientApi) => () =>
  createFakeEveClient({ healthy: true });

describe("service/supervise — createSupervisedService (FR-006/FR-010; subprocess)", () => {
  it("spawns `eve build` then `eve start` and gates ready on real health", async () => {
    const spawn = makeFakeSpawn();
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: makeHealthyClient(),
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();

    const commands = spawn.calls.map((c) => `${c.command} ${c.args.join(" ")}`);
    // build precedes start.
    const buildIdx = commands.findIndex((c) => c.includes("build"));
    const startIdx = commands.findIndex((c) => c.includes("start"));
    expect(buildIdx).toBeGreaterThanOrEqual(0);
    expect(startIdx).toBeGreaterThan(buildIdx);
    expect(service.baseUrl).toContain("/eve/v1");

    await service.stop();
  });

  it("runs `eve dev` (watch) instead of build+start in dev mode", async () => {
    const spawn = makeFakeSpawn();
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: makeHealthyClient(),
      resolveSecret: fakeSecret(),
      dev: true,
    });
    await service.startOrAttach();
    const commands = spawn.calls.map((c) => c.args.join(" "));
    expect(commands.some((c) => c.includes("dev"))).toBe(true);
    expect(commands.some((c) => c.includes("start"))).toBe(false);
    await service.stop();
  });

  it("forwards by-name model + route secrets into the supervised child env (P9, never inlined)", async () => {
    const spawn = makeFakeSpawn();
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: makeHealthyClient(),
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    // The long-running child (eve start) carries the resolved-by-name secrets in its env.
    const startCall = spawn.calls.find((c) => c.args.some((a) => a.includes("start")));
    expect(startCall?.env).toBeDefined();
    const env = startCall?.env ?? {};
    expect(env["AI_GATEWAY_API_KEY"]).toBe("fake-model-key");
    expect(env["EVE_ROUTE_AUTH_TOKEN"]).toBe("fake-route-bearer");
    await service.stop();
  });

  it("reaps the spawned child idempotently on teardown (no orphan; stop() twice is safe)", async () => {
    const spawn = makeFakeSpawn();
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: makeHealthyClient(),
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    await service.stop();
    await service.stop(); // idempotent — must not throw, must not double-kill orphans.
    const longLived = spawn.children[spawn.children.length - 1];
    expect(longLived?.killed()).toBe(true);
    expect(longLived?.killCount()).toBeLessThanOrEqual(1);
  });

  it("FAILS LOUD with the run mode + spawn target when the service never becomes healthy", async () => {
    const spawn = makeFakeSpawn();
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: () => createFakeEveClient({ healthy: false }),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 2, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/subprocess/i);
    // The child it spawned is reaped on the failure path (no orphan).
    const longLived = spawn.children[spawn.children.length - 1];
    expect(longLived?.killed()).toBe(true);
  });

  it("FAILS LOUD when `eve build` crashes before start", async () => {
    const spawn = makeFakeSpawn("eve");
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: makeHealthyClient(),
      resolveSecret: fakeSecret(),
    });
    await expect(service.startOrAttach()).rejects.toThrow();
  });
});
