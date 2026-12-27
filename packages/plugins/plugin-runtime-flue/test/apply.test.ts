/**
 * @ever-zero/plugin-runtime-flue · test/apply.test.ts — T007: opt-in `apply` (Flue token only).
 *
 * The plugin is OPT-IN: it contributes NOTHING unless `ever.yml` selects the Flue runtime by one of
 *   its canonical tokens (`@ever-zero/plugin-runtime-flue` / `ever-plugin-runtime-flue` / `flue`). The
 *   native Ever Zero runtime stays the OSS default (FR-019/FR-021; P8/P9). `matchesFlueToken` canonicalizes
 *   the host-parsed `runtime:` / `providers.agent` value; the plugin `apply` predicate is true ONLY for
 *   a selecting config.
 *
 * Creds-free + deterministic. RED until T027/T019.
 */

import { describe, expect, it } from "vitest";

import plugin from "../src/index.js";
import { matchesFlueToken } from "../src/hooks/select.js";
import { FLUE_TOKENS } from "../src/contracts.js";
import type { Config, Env } from "@ever-zero/plugin";

/** Invoke a plugin's `apply` predicate with a config + env (false when `apply` is a Mode string). */
function applies(cfg: Record<string, unknown>): boolean {
  const apply = plugin.apply;
  if (typeof apply !== "function") return false;
  return apply(cfg as unknown as Config, {} as Env);
}

describe("matchesFlueToken — canonicalizes the ever.yml selection value (opt-in)", () => {
  it("matches every canonical Flue token form", () => {
    for (const tok of FLUE_TOKENS) {
      expect(matchesFlueToken(tok)).toBe(true);
    }
  });

  it("does NOT match the native runtime or any other token", () => {
    expect(matchesFlueToken("native")).toBe(false);
    expect(matchesFlueToken("@ever-zero/runtime-native")).toBe(false);
    expect(matchesFlueToken("some-other-runtime")).toBe(false);
  });

  it("is robust to whitespace/case but never matches a non-Flue token", () => {
    expect(matchesFlueToken("  flue  ")).toBe(true);
    expect(matchesFlueToken("FLUE")).toBe(true);
    expect(matchesFlueToken(undefined)).toBe(false);
    expect(matchesFlueToken(42)).toBe(false);
    expect(matchesFlueToken("")).toBe(false);
  });
});

describe("plugin.apply — true ONLY when the Flue runtime is selected (FR-019)", () => {
  it("applies when providers.agent selects flue", () => {
    expect(applies({ providers: { agent: "flue" } })).toBe(true);
  });

  it("applies when the runtime: layer selects a canonical Flue token", () => {
    expect(applies({ runtime: "flue" })).toBe(true);
    expect(applies({ runtime: "@ever-zero/plugin-runtime-flue" })).toBe(true);
    expect(applies({ runtime: { token: "ever-plugin-runtime-flue" } })).toBe(true);
  });

  it("does NOT apply for the native default or another runtime (contributes nothing)", () => {
    expect(applies({})).toBe(false);
    expect(applies({ runtime: "native" })).toBe(false);
    expect(applies({ providers: { agent: "native" } })).toBe(false);
  });
});
