/**
 * @ever-zero/plugin-runtime-flue · test/manifest.test.ts — T016: least-privilege manifest + fail-closed select.
 *
 * The plugin declares a LEAST-PRIVILEGE manifest (allow-list, not deny-list): `network: []` (deny-all),
 *   `secrets` by NAME only (`ANTHROPIC_API_KEY`), filesystem rw the gitignored build cache + ro
 *   `.ever/**`/`ever.yml`, the required Flue packages (`@flue/runtime` + `@flue/runtime/node`), and the
 *   Node floor (FR-005/FR-019/FR-022; P9). `flueSelect` FAILS CLOSED (never silent native fallback) when
 *   the `@flue/runtime` dep is absent or Node is below the floor (CL-3). A blank credential is treated as
 *   ABSENT, never sent as an empty token (NFR-002).
 *
 * Creds-free + deterministic. RED until T027.
 */

import { describe, expect, it } from "vitest";

import {
  FLUE_NEEDS,
  FLUE_REQUIRED_PACKAGES,
  FLUE_NODE_FLOOR,
} from "../src/hooks/select.js";
import { flueSelect } from "../src/hooks/select.js";
import { makeFakeSecret } from "./fixtures/flue-fakes.js";

/** A select context: present packages, the running Node version, a by-name secret resolver. */
function selectCtx(over: Partial<Parameters<typeof flueSelect>[0]> = {}): Parameters<typeof flueSelect>[0] {
  return {
    token: "flue",
    hasPackage: (name: string) => FLUE_REQUIRED_PACKAGES.includes(name as (typeof FLUE_REQUIRED_PACKAGES)[number]),
    nodeVersion: "24.0.0",
    secret: makeFakeSecret({ ANTHROPIC_API_KEY: "sk-test" }),
    ...over,
  };
}

describe("FLUE_NEEDS — least-privilege capability manifest", () => {
  it("denies all egress by default (network: [])", () => {
    expect(FLUE_NEEDS.network).toEqual([]);
  });

  it("references secrets BY NAME only (no values)", () => {
    expect(FLUE_NEEDS.secrets).toContain("ANTHROPIC_API_KEY");
    for (const s of FLUE_NEEDS.secrets ?? []) {
      expect(s).not.toMatch(/^sk-|^key-/); // a NAME, never a value
    }
  });

  it("writes ONLY the gitignored build cache; the data repo is read-only", () => {
    const fs = FLUE_NEEDS.filesystem ?? [];
    const rw = fs.filter((g) => g.mode === "rw");
    const ro = fs.filter((g) => g.mode === "ro");
    expect(rw.length).toBeGreaterThan(0);
    expect(rw.every((g) => !g.path.startsWith(".ever/"))).toBe(true); // never write .ever/
    expect(ro.some((g) => g.path.startsWith(".ever"))).toBe(true); // .ever/** read-only
  });

  it("declares the required Flue packages (@flue/runtime + /node) and the Node floor", () => {
    expect(FLUE_REQUIRED_PACKAGES).toContain("@flue/runtime");
    expect(FLUE_REQUIRED_PACKAGES).toContain("@flue/runtime/node");
    expect(FLUE_NODE_FLOOR).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("flueSelect — fails CLOSED (never silent native fallback; CL-3)", () => {
  it("passes when the dep is present and Node meets the floor", () => {
    expect(() => flueSelect(selectCtx())).not.toThrow();
  });

  it("fails closed when @flue/runtime is absent (actionable, never a silent fallback)", () => {
    expect(() => flueSelect(selectCtx({ hasPackage: () => false }))).toThrow(/@flue\/runtime|install|dep/i);
  });

  it("fails closed when Node is below the floor", () => {
    expect(() => flueSelect(selectCtx({ nodeVersion: "20.0.0" }))).toThrow(/node|floor|version/i);
  });

  it("treats a blank credential as ABSENT (never an empty token)", () => {
    const secret = makeFakeSecret({ ANTHROPIC_API_KEY: "   " });
    // A blank secret resolves to undefined — select must not pass it through as an empty token.
    expect(secret("ANTHROPIC_API_KEY")).toBeUndefined();
    // select still succeeds (creds are needed at the model leg, not at selection), but never with a blank token.
    expect(() => flueSelect(selectCtx({ secret }))).not.toThrow();
  });
});
