/**
 * @ever-zero/plugin-runtime-eve · test/runtime-reload-materialize-arms.test.ts — the EveRuntimeProvider arms
 * the existing runtime/integration suites leave uncovered: the subprocess `reloadDirective` branches
 * (CL-6 honest seam) and the `materializeAgentArtifacts` already-rooted-path + default-targetContext arms.
 *
 * Role under test (runtime.ts U7):
 *   - `reloadDirective()` is the typed honest-seam directive a host consults on a regenerate-triggered
 *     reload. The materialize/error suites only pin the `attach ⇒ redeploy-required` arm; here we pin
 *     the two SUBPROCESS arms that are real, observable, distinct outcomes:
 *       · subprocess + dev   ⇒ `watch`   (the `eve dev` watch rebuilds + reloads in place);
 *       · subprocess + prod  ⇒ `restart` (a clean supervised child restart on regenerate).
 *     These are NOT equivalent mutants — `kind` differs (watch ≠ restart ≠ redeploy-required) and the
 *     host branches on it (watch = no action, restart = teardown→boot, redeploy = out-of-band).
 *   - `materializeAgentArtifacts` roots every produced artifact UNDER `codegen.outDir` (P1). The
 *     fixture engine returns manifest-relative paths (`agent/agent.ts`) that take the PREFIX arm; here
 *     a custom engine returns a path ALREADY under outDir to take the LEFT-AS-IS arm (the artifact is
 *     not double-prefixed), and an engine wired with NO injected `targetContext` exercises the synthetic
 *     default TargetContext arm. Both are observable: the written path / the boot succeeding unchanged.
 *
 * Every seam is an INJECTED creds-free fake (a scripted eve/client, a recording spawn + write sink, a
 * hand-rolled MaterializationProvider). No real `eve`, no network, no model, no disk.
 *
 * FR/CON: FR-004/FR-005 (declare + receive; never generate here), CL-6 (typed reload per mode),
 *   Constitution P1 (generated tree under the gitignored build dir, never `.ever/`).
 */

import { describe, expect, it, vi } from "vitest";

import { brandUntrusted } from "@ever-zero/core";
import type {
  FactBundle,
  MaterializationProvider,
  MaterializedArtifact,
  MaterializeKey,
  RuntimeCtx,
  TargetContext,
  TargetRef,
  Untrusted,
} from "@ever-zero/core";

import { createEveRuntime } from "../src/runtime.js";
import { createFakeEveClient, fakeSecret, fakeEveOptions } from "./fixtures/eve.js";
import type { EveClientApi, EveClientOptions } from "../src/service/eve-client.js";

// ---------------------------------------------------------------------------
// A spy spawn whose `eve build` exits 0 (supervisor proceeds), `start`/`dev` stay up.
// ---------------------------------------------------------------------------

function recordingSpawn() {
  const calls: { command: string; args: readonly string[]; cwd?: string }[] = [];
  const spawn = (command: string, args: readonly string[], opts: { cwd?: string }) => {
    calls.push({ command, args, ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }) });
    let exitListener: ((c: number | null) => void) | undefined;
    if (args[0] === "build") queueMicrotask(() => exitListener?.(0));
    return {
      kill: vi.fn(() => true),
      on: (_e: "exit", l: (c: number | null) => void) => {
        exitListener = l;
      },
    };
  };
  return { spawn, calls };
}

function recordingWriter() {
  const written: { path: string }[] = [];
  const writeArtifact = (artifact: MaterializedArtifact): Promise<void> => {
    written.push({ path: artifact.path });
    return Promise.resolve();
  };
  return { written, writeArtifact };
}

/**
 * A minimal hand-rolled 037 provider that returns EXACTLY the artifacts it is constructed with — used to
 * drive the runtime's path-rooting decision (prefix vs already-under-outDir) deterministically.
 */
function fixedArtifactsProvider(paths: readonly string[]): MaterializationProvider {
  return {
    requiredArtifacts(_target: TargetRef, _ctx: TargetContext) {
      return { target: "runtime:eve" as TargetRef, artifacts: [] };
    },
    async materialize(_facts: FactBundle, target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
      const artifacts: MaterializedArtifact[] = paths.map((p) => ({
        path: p,
        bytes: new TextEncoder().encode(`// stub for ${p}\n`),
        provenance: {
          target,
          artifact: p,
          dataVersion: "v",
          seed: 0,
          path: "det",
          generator: "fake",
          sourceFacts: [],
          validators: [],
          status: "Untrusted",
          timestamp: "1970-01-01T00:00:00.000Z",
        },
      }));
      return brandUntrusted(artifacts);
    },
    cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
      return { target, dataVersion, seed, artifactPath: "*" };
    },
  };
}

// ---------------------------------------------------------------------------
// reloadDirective — the subprocess `watch` + `restart` arms (CL-6).
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider.reloadDirective — subprocess honest-seam arms (CL-6)", () => {
  it("subprocess + dev ⇒ 'watch' (the `eve dev` watch reloads in place; no host action)", () => {
    const ctx: RuntimeCtx = {
      options: { ...fakeEveOptions, dev: true },
      secret: fakeSecret(),
    };
    const runtime = createEveRuntime(ctx);
    const directive = runtime.reloadDirective();
    expect(directive.kind).toBe("watch");
    expect(directive.detail).toMatch(/watch/i);
  });

  it("subprocess + prod ⇒ 'restart' (a clean supervised child restart on regenerate)", () => {
    // No `dev` injected ⇒ the production subprocess arm: reload = teardown→boot, surfaced as `restart`.
    const ctx: RuntimeCtx = {
      options: { ...fakeEveOptions },
      secret: fakeSecret(),
    };
    const runtime = createEveRuntime(ctx);
    const directive = runtime.reloadDirective();
    expect(directive.kind).toBe("restart");
    expect(directive.detail).toMatch(/restart/i);
  });

  it("the three arms are mutually distinct (watch ≠ restart ≠ redeploy-required)", () => {
    const dev = createEveRuntime({ options: { ...fakeEveOptions, dev: true }, secret: fakeSecret() });
    const prod = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    const remote = createEveRuntime({ options: { mode: "remote" }, secret: fakeSecret() });
    const kinds = [dev.reloadDirective().kind, prod.reloadDirective().kind, remote.reloadDirective().kind];
    expect(new Set(kinds).size).toBe(3);
    expect(kinds).toEqual(["watch", "restart", "redeploy-required"]);
  });
});

// ---------------------------------------------------------------------------
// materializeAgentArtifacts — the already-rooted path arm + default-targetContext arm.
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider — materialize path-rooting arms (P1)", () => {
  function bootCtx(opts: {
    provider: MaterializationProvider;
    writeArtifact: (a: MaterializedArtifact) => Promise<void>;
    outDir: string;
    includeTargetContext: boolean;
  }): RuntimeCtx {
    const client = createFakeEveClient();
    return {
      options: {
        ...fakeEveOptions,
        codegen: { outDir: opts.outDir },
        spawn: recordingSpawn().spawn,
        makeClient: (_o: EveClientOptions): EveClientApi => client,
        readiness: { maxAttempts: 1, intervalMs: 0 },
        materialization: opts.provider,
        writeArtifact: opts.writeArtifact,
        // The default-targetContext arm is exercised when this key is ABSENT (the runtime synthesizes one).
        ...(opts.includeTargetContext
          ? {
              targetContext: {
                layout: { where: () => undefined },
                config: {},
                capabilities: new Set<string>(),
              } satisfies TargetContext,
            }
          : {}),
      },
      secret: fakeSecret(),
    };
  }

  it.each(["../outside", "agent/../../facts", "agent\\agent.ts", ".ever/x", "/tmp/file",
    "agent/undeclared.ts", "agent/agent.ts"])("rejects a bad batch before writing %s", async (path) => {
    const writer = recordingWriter();
    const ctx = bootCtx({
      provider: fixedArtifactsProvider(["agent/agent.ts", path]),
      writeArtifact: writer.writeArtifact,
      outDir: "build",
      includeTargetContext: true,
    });
    await expect(createEveRuntime(ctx).boot(ctx)).rejects.toThrow("undeclared service artifact");
    expect(writer.written).toEqual([]);
  });

  it("an artifact path ALREADY under outDir is left AS-IS (never double-prefixed)", async () => {
    const outDir = ".ever-build/eve";
    const alreadyRooted = `${outDir}/agent/agent.ts`;
    const writer = recordingWriter();
    const ctx = bootCtx({
      provider: fixedArtifactsProvider([alreadyRooted]),
      writeArtifact: writer.writeArtifact,
      outDir,
      includeTargetContext: true,
    });
    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    expect(writer.written).toEqual([{ path: alreadyRooted }]);
    // The left-as-is arm must NOT produce a double-prefixed path.
    expect(writer.written[0]?.path).not.toContain(`${outDir}/${outDir}`);
  });

  it("a manifest-relative artifact path is rooted UNDER outDir (the prefix arm; the contrast case)", async () => {
    const outDir = ".ever-build/eve";
    const writer = recordingWriter();
    const ctx = bootCtx({
      provider: fixedArtifactsProvider(["agent/instructions.md"]),
      writeArtifact: writer.writeArtifact,
      outDir,
      includeTargetContext: true,
    });
    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    expect(writer.written).toEqual([{ path: `${outDir}/agent/instructions.md` }]);
  });

  it("boots with materialization ON and NO injected targetContext (synthesizes the default TargetContext)", async () => {
    const outDir = ".ever-build/eve";
    const writer = recordingWriter();
    const ctx = bootCtx({
      provider: fixedArtifactsProvider(["agent/agent.ts"]),
      writeArtifact: writer.writeArtifact,
      outDir,
      includeTargetContext: false, // ⇒ the runtime falls back to the synthetic default TargetContext.
    });
    const runtime = createEveRuntime(ctx);
    // The default-context arm must not throw — boot completes and the artifact is still persisted.
    await expect(runtime.boot(ctx)).resolves.toBeDefined();
    expect(writer.written).toEqual([{ path: `${outDir}/agent/agent.ts` }]);
  });
});
