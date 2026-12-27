/**
 * @ever-zero/plugin-runtime-eve · test/native-default.test.ts — T017 (RED-first zero-native-cost guard).
 *
 * Role under test: NFR-001/NFR-004 — with NO `runtime: eve` selection (or the plugin uninstalled),
 *   the NATIVE runtime stays the zero-config default and a code-free repo renders with zero Eve wiring.
 *   Loading THIS package imposes no cost on the native hot path: importing the barrel is side-effect-free
 *   (no `eve` import is triggered, no service is booted), and the plugin is INERT until its token is
 *   selected — its `provides` is the ONLY way it participates.
 *
 * FR/CON: FR-003/NFR-001/NFR-004 (native default; zero native cost; opt-in only), acceptance #2,
 *   Constitution P8 (a swappable plugin — selecting it touches no core).
 *
 * TDD: these assertions about the built plugin's inert-by-default behavior are RED until T031 keeps the
 *   plugin opt-in (a regression that auto-registered Eve, or eagerly booted a service on import, fails
 *   them). Creds-free + offline.
 */

import { describe, expect, it } from "vitest";

import { AgentRuntimeRef, createNativeRuntime } from "@ever-zero/core";
import type { AgentProvider, Output, RuntimeCtx } from "@ever-zero/core";

import plugin, { eveRuntimeProvider, parseEveConfig } from "../src/index.js";

// --- a fake AgentProvider (no live creds) — the native runtime wraps it ---------

function fakeAgent(): AgentProvider {
  return {
    generate: async (): Promise<Output> => {
      throw new Error("not called in these creds-free tests");
    },
    stream: (() => {
      throw new Error("not called in these creds-free tests");
    }) as unknown as AgentProvider["stream"],
  };
}

function fakeCtx(agent: AgentProvider): RuntimeCtx & { agent: AgentProvider } {
  return { options: {}, secret: () => undefined, agent };
}

// --- 1. importing this package does NOT replace the native default --------------

describe("native-default — the native runtime stays the zero-config default (NFR-004)", () => {
  it("the native runtime is selectable + functional WITHOUT touching this plugin", async () => {
    const agent = fakeAgent();
    const native = createNativeRuntime(agent);
    const handle = await native.boot(fakeCtx(agent));
    // The native hot path is byte-identical (the facet is the EXACT agent) — Eve imposes no cost.
    expect(native.requestFacet(handle)).toBe(agent);
    expect(native.capabilities.request).toBe(true);
    expect(native.capabilities.sessions.provided).toBe(false);
  });

  it("this plugin participates ONLY via its `provides` (no auto-registration on import)", () => {
    // The plugin is a plain definePlugin value; importing it registers nothing globally.
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]).toBe(eveRuntimeProvider);
    // It is NOT a default-set member: it carries no `default`/`auto`/`builtin` activation flag.
    const asRecord = plugin as unknown as Record<string, unknown>;
    expect(asRecord["default"]).toBeUndefined();
    expect(asRecord["builtin"]).toBeUndefined();
  });
});

// --- 2. importing the barrel is inert (no eve import, no service boot) -----------

describe("native-default — importing the Eve plugin barrel is side-effect-free (NFR-001)", () => {
  it("importing the barrel boots no service + triggers no eve import (the import already happened)", () => {
    // If importing src/index.js had eagerly loaded `eve` or booted a service, this test file would have
    // failed to import at all (eve is NOT installed). Reaching here proves the barrel is inert on load.
    expect(typeof plugin).toBe("object");
    expect(plugin.name).toBe("@ever-zero/plugin-runtime-eve");
  });

  it("the plugin provides the SAME @ever-zero/core token the native runtime does (one ref, one winner)", () => {
    // Selecting Eve REPLACES the native runtime behind the same ref — it never adds a second runtime.
    expect(eveRuntimeProvider.ref).toBe(AgentRuntimeRef);
  });
});

// --- 3. OSS-default-preserving — the creds-free default path uses no commercial host (T043) ----

describe("native-default — the OSS default path uses no commercial sandbox/host (NFR-004; CL-2)", () => {
  it("the resolved-default Eve config picks the OSS `just-bash` sandbox (never vercel)", () => {
    // Even WITHIN the opt-in Eve runtime, the default sandbox is the OSS one — vercel is opt-in-only.
    const config = parseEveConfig({});
    expect(config.sandbox).toBe("just-bash");
    expect(config.sandbox).not.toBe("vercel");
  });

  it("the resolved-default run mode is `subprocess` (no remote/hosted default; CL-1)", () => {
    const config = parseEveConfig({});
    expect(config.mode).toBe("subprocess");
  });

  it("the default config commits nothing to the data repo (P1 — code-free default)", () => {
    const config = parseEveConfig({});
    expect(config.commitGenerated).toBe(false);
  });

  it("opting into the commercial sandbox is explicit (the parser does not default to it)", () => {
    // vercel is reachable ONLY by an explicit opt-in-within-opt-in selection, never the default.
    const explicit = parseEveConfig({ sandbox: "vercel" });
    expect(explicit.sandbox).toBe("vercel");
    expect(parseEveConfig({}).sandbox).not.toBe(explicit.sandbox);
  });
});
