/**
 * @ever-zero/plugin-runtime-eve · test/integration/materialize.test.ts — the 037 hand-off end-to-end (T033/T034).
 *
 * Role under test: with the FAKE 037 `MaterializationProvider` enabled (T005), booting the Eve runtime
 *   in subprocess mode:
 *     1. DECLARES `EVE_REQUIRED_ARTIFACTS` to the engine (the provider records the Eve manifest);
 *     2. RECEIVES deterministic stub artifacts into `codegen.outDir` (written via an INJECTED write
 *        sink — no real disk in the creds-free suite);
 *     3. points the supervised `eve build` at that SAME `codegen.outDir` (cwd);
 *   and proves the data repo stays CODE-FREE and NOTHING lands in `.ever/` (every written path is under
 *   `codegen.outDir`, none under `.ever/`; the generated tree is a BUILD ARTIFACT, never a fact — P1).
 *
 * T034 (reload-on-regenerate, CL-6): `eve dev` watch in development; a clean child RESTART in
 *   production (subprocess); a typed "redeploy required" for attach/remote — exercised via the run mode.
 *
 * The seam under build (the runtime) is REAL; the 037 engine + `eve/client` + the spawn are scripted
 * fakes (NFR-009). Creds-free / offline.
 *
 * FR/CON: FR-004/FR-005 (declare the manifest; receive artifacts; never generate here), FR-012 (build
 *   off the materialized dir), CON-002, Constitution P1 (`.ever/` stays code-free), CL-5/CL-6.
 */

import { describe, expect, it, vi } from "vitest";

import type { MaterializedArtifact, RuntimeCtx } from "@ever-zero/core";

import { createEveRuntime } from "../../src/runtime.js";
import { declareEveManifest, EVE_TARGET_ID } from "../../src/manifest.js";
import {
  createFakeEveClient,
  fakeSecret,
  fakeEveOptions,
} from "../fixtures/eve.js";
import {
  createFakeMaterializationProvider,
  createFakeTargetContext,
} from "../fixtures/materialize.js";

// ---------------------------------------------------------------------------
// A subprocess boot context with a fake 037 provider + an injected write sink.
// ---------------------------------------------------------------------------

/** A spy spawn recording the cwd each child was spawned with; `eve build` exits 0, `eve start` stays up. */
function recordingSpawn() {
  const calls: { command: string; args: readonly string[]; cwd?: string }[] = [];
  const spawn = (
    command: string,
    args: readonly string[],
    opts: { cwd?: string },
  ) => {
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

/** A recording write sink: captures (path, bytes) without touching the real filesystem. */
function recordingWriter() {
  const written: { path: string }[] = [];
  const writeArtifact = (artifact: MaterializedArtifact): Promise<void> => {
    written.push({ path: artifact.path });
    return Promise.resolve();
  };
  return { written, writeArtifact };
}

function bootCtx(opts: {
  spawn: ReturnType<typeof recordingSpawn>["spawn"];
  provider?: ReturnType<typeof createFakeMaterializationProvider>;
  writeArtifact?: (a: MaterializedArtifact) => Promise<void>;
  outDir?: string;
  mode?: string;
}): RuntimeCtx {
  const client = createFakeEveClient();
  const codegen = { outDir: opts.outDir ?? ".ever-build/eve" };
  return {
    options: {
      ...fakeEveOptions,
      ...(opts.mode === undefined ? {} : { mode: opts.mode }),
      codegen,
      spawn: opts.spawn,
      makeClient: () => client,
      readiness: { maxAttempts: 1, intervalMs: 0 },
      // The 037 hand-off is INJECTED (the runtime declares + materializes through these; additive):
      ...(opts.provider === undefined ? {} : { materialization: opts.provider }),
      ...(opts.writeArtifact === undefined ? {} : { writeArtifact: opts.writeArtifact }),
      targetContext: createFakeTargetContext(),
    },
    secret: fakeSecret(),
  };
}

describe("materialize (integration) — boot declares EVE_REQUIRED_ARTIFACTS + writes into codegen.outDir (T033)", () => {
  it("boot DECLARES the Eve manifest to the 037 provider (the engine owns produce/eval-gate/cache)", async () => {
    const { spawn } = recordingSpawn();
    const provider = createFakeMaterializationProvider((ctx) => declareEveManifest(ctx));
    const writer = recordingWriter();
    const ctx = bootCtx({ spawn, provider, writeArtifact: writer.writeArtifact });

    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    // The provider recorded a request for the GENERIC Eve target id (no product name in 037).
    expect(provider.requestedTargets).toContain(EVE_TARGET_ID);
    // The declared manifest is the Eve agent/ manifest (the always-on root entry is present).
    expect(provider.lastManifest?.artifacts.some((a) => a.path === "agent/agent.ts")).toBe(true);
  });

  it("RECEIVES stub artifacts into codegen.outDir — every path is under outDir, NONE under .ever/ (P1)", async () => {
    const { spawn } = recordingSpawn();
    const provider = createFakeMaterializationProvider((ctx) => declareEveManifest(ctx));
    const writer = recordingWriter();
    const outDir = ".ever-build/eve";
    const ctx = bootCtx({ spawn, provider, writeArtifact: writer.writeArtifact, outDir });

    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    // Stub artifacts were written (the fake engine returned one per declared path).
    expect(writer.written.length).toBeGreaterThan(0);
    for (const w of writer.written) {
      // The data repo stays CODE-FREE: every generated artifact lands under the gitignored build dir.
      expect(w.path.startsWith(outDir + "/")).toBe(true);
      // NOTHING lands in the fact namespace .ever/ (Principle 1).
      expect(w.path.includes(".ever/")).toBe(false);
    }
  });

  it("points the supervised `eve build` at the SAME codegen.outDir (cwd)", async () => {
    const { spawn, calls } = recordingSpawn();
    const provider = createFakeMaterializationProvider((ctx) => declareEveManifest(ctx));
    const writer = recordingWriter();
    const outDir = ".ever-build/eve";
    const ctx = bootCtx({ spawn, provider, writeArtifact: writer.writeArtifact, outDir });

    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    const build = calls.find((c) => c.args[0] === "build");
    expect(build?.cwd).toBe(outDir);
  });

  it("materialization OFF (no provider): boot writes NOTHING + still supervises eve build (additive)", async () => {
    const { spawn, calls } = recordingSpawn();
    const writer = recordingWriter();
    // No provider injected ⇒ the runtime does not generate; it boots exactly as before (FR-005).
    const ctx = bootCtx({ spawn, writeArtifact: writer.writeArtifact });

    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);

    expect(writer.written.length).toBe(0);
    expect(calls.map((c) => c.args[0])).toEqual(["build", "start"]);
  });
});

describe("materialize (integration) — reload-on-regenerate per run mode (T034; CL-6)", () => {
  it("development (`dev`) supervises a single `eve dev` watch (build+serve+reload in one)", async () => {
    const { spawn, calls } = recordingSpawn();
    const client = createFakeEveClient();
    const ctx: RuntimeCtx = {
      options: {
        ...fakeEveOptions,
        codegen: { outDir: ".ever-build/eve" },
        dev: true,
        spawn,
        makeClient: () => client,
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
    };
    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);
    // dev mode runs ONE long-lived `eve dev` (the watch reloads on regenerate; CL-6) — no `eve start`.
    expect(calls.map((c) => c.args[0])).toEqual(["dev"]);
  });

  it("production (subprocess) clean child RESTART: a fresh boot after teardown re-supervises (CL-6)", async () => {
    const { spawn, calls } = recordingSpawn();
    const ctx = bootCtx({ spawn });
    const runtime = createEveRuntime(ctx);

    const handle = await runtime.boot(ctx);
    await runtime.teardown(handle);
    // A regenerate-triggered reload is a CLEAN child restart in production: boot again re-supervises.
    await runtime.boot(ctx);

    // Two build+start cycles (the restart re-ran the supervised build → start).
    expect(calls.filter((c) => c.args[0] === "build").length).toBe(2);
    expect(calls.filter((c) => c.args[0] === "start").length).toBe(2);
  });

  it("attach mode reports a typed 'redeploy required' on reload (host owns the lifecycle; CL-6)", async () => {
    const client = createFakeEveClient();
    const ctx: RuntimeCtx = {
      options: {
        mode: "attach",
        makeClient: () => client,
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
    };
    const runtime = createEveRuntime(ctx);
    await runtime.boot(ctx);
    // The runtime exposes a typed reload directive: attach/remote cannot restart a service it does not
    // own — it surfaces "redeploy-required" (honest seam), never silently no-ops or fabricates a restart.
    const directive = runtime.reloadDirective();
    expect(directive.kind).toBe("redeploy-required");
  });
});
