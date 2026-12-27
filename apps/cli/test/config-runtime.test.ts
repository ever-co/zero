/**
 * T030 — the ever.yml `runtime.flue` / `providers.agent: flue` recognizer → kernel selection.
 *
 * The HOST (apps/cli) parses ever.yml and canonicalizes the OPT-IN Flue runtime selection into the
 * kernel `DeclarativeSelection` (the `runtime:` selection LAYER; the kernel never opens ever.yml,
 * Principle 1). Strictly ADDITIVE to the CLI config surface (the native default and the existing
 * generation-layer projection are untouched). Asserts:
 *   - a NATIVE config (no Flue selection) ⇒ NOT selected (native default; additive no-op);
 *   - `providers.agent: flue` ⇒ canonicalized to the `runtime:` layer (`providers.runtime === "flue"`);
 *   - the top-level `runtime: flue` sugar ⇒ the same `runtime:` layer;
 *   - the `runtime.flue` options block is parsed + carried (mode/sandbox/commit_generated), with the
 *     OSS-safe defaults applied; an invalid block is rejected with a human-readable error;
 *   - `secrets:` are mapped BY NAME (Principle 9), never values.
 *
 * RED first (TDD): drives `flueSelectionFromEverYml` (apps/cli/src/config/runtime.ts) before it exists.
 * Creds-free + offline-deterministic (pure parse; no kernel boot, no network, no @flue install).
 */

import { describe, expect, it } from "vitest";
import {
  flueSelectionFromEverYml,
  FLUE_RUNTIME_LAYER,
  type FlueSelectionResult,
} from "../src/config/runtime.js";

function ok(raw: unknown): FlueSelectionResult & { ok: true } {
  const r = flueSelectionFromEverYml(raw);
  if (!r.ok) throw new Error(`expected ok, got error: ${r.error}`);
  return r;
}

describe("flueSelectionFromEverYml — native default (no Flue selection)", () => {
  it("a bare config is NOT a Flue selection (native default; additive no-op)", () => {
    const r = ok({});
    expect(r.selected).toBe(false);
    expect(r.selection.providers[FLUE_RUNTIME_LAYER]).toBeUndefined();
  });

  it("a non-Flue runtime selection is NOT a Flue selection (opt-in only)", () => {
    const r = ok({ runtime: "native" });
    expect(r.selected).toBe(false);
  });
});

describe("flueSelectionFromEverYml — canonicalizes the Flue selection to the runtime: layer", () => {
  it("`providers.agent: flue` ⇒ providers.runtime = 'flue' (the canonical runtime: layer; CL-4)", () => {
    const r = ok({ providers: { agent: "flue" } });
    expect(r.selected).toBe(true);
    expect(r.selection.providers[FLUE_RUNTIME_LAYER]).toBe("flue");
  });

  it("the top-level `runtime: flue` sugar ⇒ the same runtime: layer", () => {
    const r = ok({ runtime: "flue" });
    expect(r.selected).toBe(true);
    expect(r.selection.providers[FLUE_RUNTIME_LAYER]).toBe("flue");
  });

  it("accepts the canonical token aliases (@ever-zero/plugin-runtime-flue / ever-plugin-runtime-flue)", () => {
    expect(ok({ runtime: "@ever-zero/plugin-runtime-flue" }).selected).toBe(true);
    expect(ok({ providers: { agent: "ever-plugin-runtime-flue" } }).selected).toBe(true);
  });
});

describe("flueSelectionFromEverYml — the runtime.flue options block", () => {
  it("applies OSS-safe defaults when the block is omitted (mode in-process, sandbox ever)", () => {
    const r = ok({ runtime: "flue" });
    expect(r.options?.mode).toBe("in-process");
    expect(r.options?.sandbox).toBe("ever");
    expect(r.options?.commit_generated).toBe(false);
  });

  it("parses a valid runtime.flue block (deploy mode + a deploy target)", () => {
    const r = ok({
      runtime: "flue",
      runtime_flue: { mode: "deploy", sandbox: "runtime", deployTarget: "node", commit_generated: true },
    });
    expect(r.options?.mode).toBe("deploy");
    expect(r.options?.sandbox).toBe("runtime");
    expect(r.options?.deployTarget).toBe("node");
    expect(r.options?.commit_generated).toBe(true);
  });

  it("also reads a nested `runtime: { flue: { ... } }` options block", () => {
    const r = ok({ runtime: { target: "flue", flue: { sandbox: "runtime" } } });
    expect(r.selected).toBe(true);
    expect(r.options?.sandbox).toBe("runtime");
  });

  it("REJECTS an invalid runtime.flue block (deploy without a deployTarget) with a readable error", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { mode: "deploy" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/deployTarget|deploy/i);
  });

  it("REJECTS an unknown sandbox host", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { sandbox: "wat" } });
    expect(r.ok).toBe(false);
  });
});

describe("flueSelectionFromEverYml — secrets BY NAME (Principle 9)", () => {
  it("maps secrets into selection.secrets by NAME", () => {
    const r = ok({ runtime: "flue", secrets: { model: "ANTHROPIC_API_KEY" } });
    expect(r.selection.secrets?.model).toBe("ANTHROPIC_API_KEY");
  });
});
