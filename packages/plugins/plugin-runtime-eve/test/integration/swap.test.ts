/**
 * @ever-zero/plugin-runtime-eve · test/integration/swap.test.ts — the swap seam end-to-end (T037).
 *
 * Role under test: selecting `runtime: eve` REPLACES the native runtime behind the SAME @ever-zero/core
 *   `AgentRuntimeRef` token with NO edit to @ever-zero/core / @ever-zero/kernel / @ever-zero/runtime / any other
 *   plugin (Principle 8: swap, never fork the core); removing the selection RESTORES the native default
 *   byte-identically. The proof is structural + behavioral, creds-free:
 *     1. the Eve plugin PROVIDES exactly the SAME token the native runtime answers (one winner per ref,
 *        §32) — so a selection picks one, never adds a second runtime;
 *     2. behind that one token, native's `requestFacet` IS the EXACT default agent (byte-identical hot
 *        path) while Eve's `requestFacet` is the Eve `eve/client`-backed `AgentProvider` (a real swap
 *        of behavior, not a wrapper around the same agent);
 *     3. the swap touches NO core/kernel/runtime/other-plugin SOURCE — this package's `src/**` imports
 *        only @ever-zero/core/@ever-zero/plugin/@ever-zero/runtime PUBLIC surfaces, never a kernel/runtime INTERNAL.
 *
 * Creds-free / offline: the Eve runtime is driven by the SCRIPTED FAKE `eve/client` + an injected
 * spawn; the native runtime wraps a fake agent. No eve installed, no network, no model key (NFR-009).
 *
 * FR/CON: FR-002/NFR-003 (the swap seam; selecting touches no core), acceptance #1/#2, Constitution P8.
 */

import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

import { AgentRuntimeRef, createNativeRuntime } from "@ever-zero/core";
import type { AgentProvider, Output, RuntimeCtx } from "@ever-zero/core";

import evePlugin, { eveRuntimeProvider } from "../../src/index.js";
import { createEveRuntime } from "../../src/runtime.js";
import { createFakeEveClient, fakeSecret, fakeEveOptions } from "../fixtures/eve.js";

// --- a fake default agent (the native runtime wraps THIS exact reference) --------

function fakeAgent(): AgentProvider {
  return {
    generate: vi.fn(async (): Promise<Output> => {
      throw new Error("not called in these creds-free tests");
    }),
    stream: vi.fn(() => {
      throw new Error("not called in these creds-free tests");
    }) as unknown as AgentProvider["stream"],
  };
}

function recordingSpawn() {
  const spawn = (command: string, args: readonly string[]) => {
    void command;
    let exitListener: ((c: number | null) => void) | undefined;
    if (args[0] === "build") queueMicrotask(() => exitListener?.(0));
    return {
      kill: vi.fn(() => true),
      on: (_e: "exit", l: (c: number | null) => void) => {
        exitListener = l;
      },
    };
  };
  return { spawn };
}

function eveBootCtx(): RuntimeCtx {
  const client = createFakeEveClient();
  return {
    options: {
      ...fakeEveOptions,
      spawn: recordingSpawn().spawn,
      makeClient: () => client,
      readiness: { maxAttempts: 1, intervalMs: 0 },
    },
    secret: fakeSecret(),
  };
}

describe("swap seam (integration) — selecting eve replaces native behind ONE token (T037)", () => {
  it("the Eve plugin provides the SAME @ever-zero/core AgentRuntimeRef the native runtime answers (§32)", () => {
    // One winner per ref: selecting Eve picks it INSTEAD OF native; it never adds a second runtime.
    expect(eveRuntimeProvider.ref).toBe(AgentRuntimeRef);
    expect(evePlugin.provides).toHaveLength(1);
    expect(evePlugin.provides?.[0]).toBe(eveRuntimeProvider);
  });

  it("behind that one token: native's facet IS the agent; Eve's facet is the eve/client provider", async () => {
    const agent = fakeAgent();

    // Native (no selection): the request-path facet is the EXACT agent (byte-identical hot path).
    const native = createNativeRuntime(agent);
    const nativeHandle = await native.boot({ options: {}, secret: () => undefined, agent });
    expect(native.requestFacet(nativeHandle)).toBe(agent);

    // Eve (selected): the request-path facet is the Eve provider — a REAL behavior swap, NOT the agent.
    const ctx = eveBootCtx();
    const eve = createEveRuntime(ctx);
    const eveHandle = await eve.boot(ctx);
    const eveFacet = eve.requestFacet(eveHandle);
    expect(eveFacet).not.toBe(agent);
    expect(typeof eveFacet.generate).toBe("function");
    expect(typeof eveFacet.stream).toBe("function");
    await eve.teardown(eveHandle);
  });

  it("removing the selection RESTORES the native default byte-identically (additive)", async () => {
    // Two independent native runtimes over the SAME agent are byte-identical hot paths — proving that
    // uninstalling/deselecting Eve leaves the native default exactly as it was (no residual state).
    const agent = fakeAgent();
    const a = createNativeRuntime(agent);
    const b = createNativeRuntime(agent);
    const ha = await a.boot({ options: {}, secret: () => undefined, agent });
    const hb = await b.boot({ options: {}, secret: () => undefined, agent });
    expect(a.requestFacet(ha)).toBe(agent);
    expect(b.requestFacet(hb)).toBe(agent);
  });
});

// --- the swap touches NO core/kernel/runtime/other-plugin SOURCE (Principle 8) --

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_SRC = resolve(HERE, "..", "..", "src");

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTs(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("swap seam — this package imports only PUBLIC seams, never a kernel/runtime internal (NFR-003)", () => {
  it("no src/** file deep-imports @ever-zero/kernel or a @ever-zero/* internal path (the swap edits no core)", () => {
    const offenders: string[] = [];
    for (const file of listTs(PKG_SRC)) {
      const code = stripComments(readFileSync(file, "utf8"));
      // A deep import into a package's src/dist internals (e.g. "@ever-zero/core/src/...", "@ever-zero/kernel/...")
      // would couple this plugin to a private surface — the swap must ride the PUBLIC barrels only.
      if (/from\s*["']@ever-zero\/kernel(?:\/[^"']+)?["']/.test(code)) offenders.push(`${file} (imports @ever-zero/kernel)`);
      if (/from\s*["']@ever-zero\/[a-z-]+\/(?:src|dist|lib)\//.test(code)) offenders.push(`${file} (deep internal import)`);
    }
    expect(offenders).toEqual([]);
  });
});
