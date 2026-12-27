/**
 * T038 — the ever.yml `runtime:`/`materialize:` parser → kernel `DeclarativeSelection`.
 *
 * The HOST (apps/cli) parses ever.yml and maps the declarative generation-layer block into the kernel
 * selection surface — the kernel NEVER opens ever.yml (Principle 1). Asserts:
 *   - native (no `runtime:`/`materialize:`) ⇒ an EMPTY selection (the generation seam stays dormant,
 *     FR-023); existing boot behavior is unchanged;
 *   - a bare `runtime: "a"` ⇒ `providers.runtime === "a"` (the kernel's `runtime:` layer);
 *   - the structured `runtime: { target, codegen }` ⇒ `providers.runtime === target`;
 *   - `materialize:` config is validated + carried (commit/seed/eval/regenerate/maxRetries) but
 *     does NOT itself add a `providers.materialize` layer unless a target name selects one;
 *   - `secrets:` are mapped BY NAME into `selection.secrets` (Principle 9) — never values;
 *   - an INVALID block (e.g. a non-`always` typecheck, a secret VALUE, an outDir under .ever/) is
 *     rejected with a human-readable error, not silently dropped.
 *
 * RED first (TDD): drives `selectionFromEverYml` (apps/cli/src/config/materialize.ts) before it
 * exists. Creds-free + offline-deterministic (pure parse; no kernel boot, no network).
 */

import { describe, expect, it } from "vitest";
import {
  selectionFromEverYml,
  type EverYmlSelectionResult,
} from "../src/config/materialize.js";

function ok(raw: unknown): EverYmlSelectionResult & { ok: true } {
  const r = selectionFromEverYml(raw);
  if (!r.ok) throw new Error(`expected ok, got error: ${r.error}`);
  return r;
}

describe("selectionFromEverYml — native default (no generation-layer keys)", () => {
  it("maps a bare config to an EMPTY selection (the seam stays dormant, FR-023)", () => {
    const r = ok({});
    expect(r.selection.providers).toEqual({});
    expect(r.selection.extensions).toEqual([]);
    expect(r.selection.secrets ?? {}).toEqual({});
  });

  it("ignores unrelated top-level keys (brand etc.) — still native", () => {
    const r = ok({ brand: { voice: "friendly" } });
    expect(r.selection.providers).toEqual({});
    expect(r.config.runtime).toBeUndefined();
  });
});

describe("selectionFromEverYml — runtime: selects the kernel runtime layer", () => {
  it("maps a bare `runtime: a` to providers.runtime = 'a'", () => {
    const r = ok({ runtime: "a" });
    expect(r.selection.providers.runtime).toBe("a");
    expect(r.config.runtime).toBe("a");
  });

  it("maps the structured `runtime: { target, codegen }` to providers.runtime = target", () => {
    const r = ok({ runtime: { target: "a", codegen: { outDir: ".ever-build" } } });
    expect(r.selection.providers.runtime).toBe("a");
    expect(r.config.codegen?.outDir).toBe(".ever-build");
  });
});

describe("selectionFromEverYml — materialize: config is validated + carried", () => {
  it("carries a valid materialize block without inventing a providers layer", () => {
    const r = ok({
      runtime: "a",
      materialize: { commit: false, seed: 7, eval: { golden: "on-commit" }, maxRetries: 2 },
    });
    expect(r.config.materialize?.commit).toBe(false);
    expect(r.config.materialize?.seed).toBe(7);
    expect(r.config.materialize?.maxRetries).toBe(2);
    // materialize: config alone does not add a providers.materialize layer (it is config, not a
    // provider selection — the kernel arms the seam from runtime: / an explicit materialize: name).
    expect(r.selection.providers.materialize).toBeUndefined();
  });

  it("REJECTS a non-`always` L1 typecheck (it cannot be silently disabled)", () => {
    const r = selectionFromEverYml({ runtime: "a", materialize: { eval: { typecheck: "off" } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/typecheck|always/i);
  });

  it("REJECTS an outDir under .ever/ (the fact namespace, Principle 1)", () => {
    const r = selectionFromEverYml({ runtime: { target: "a", codegen: { outDir: ".ever/build" } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/\.ever|outDir/i);
  });
});

describe("selectionFromEverYml — secrets BY NAME (Principle 9)", () => {
  it("maps secrets into selection.secrets by NAME", () => {
    const r = ok({ runtime: "a", secrets: { model: "MODEL_API_KEY" } });
    expect(r.selection.secrets?.model).toBe("MODEL_API_KEY");
    expect(r.config.secrets?.model).toBe("MODEL_API_KEY");
  });

  it("REFUSES a secret that looks like an inline credential value, not a NAME", () => {
    const literal = "sk-live-" + "A1b2C3d4E5f6G7h8I9j0K1l2";
    const r = selectionFromEverYml({ runtime: "a", secrets: { model: literal } });
    expect(r.ok).toBe(false);
  });

  it("`secrets.provider` is the backend SELECTION token, not a reference: a hyphenated id is accepted and not carried", () => {
    const r = selectionFromEverYml({ secrets: { provider: "ever-one", model: "AI_GATEWAY_API_KEY" } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.selection.secrets).toEqual({ model: "AI_GATEWAY_API_KEY" });
    const only = selectionFromEverYml({ secrets: { provider: "ever-one" } });
    expect(only.ok).toBe(true);
    if (only.ok) expect(only.selection.secrets).toBeUndefined();
    // the other entries are still checked by NAME
    expect(selectionFromEverYml({ secrets: { provider: "ever-one", model: "sk-live-" + "A1b2C3d4" } }).ok).toBe(false);
  });
});
