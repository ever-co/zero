/**
 * @ever-zero/plugin-runtime-eve · test/config.test.ts — T007 (RED-first) for T018.
 *
 * Asserts the `runtime.eve` config parser (FR-008/FR-016/NFR-002, acceptance #5/#10):
 *   - `parseEveConfig` applies OSS-first defaults (mode `subprocess`, sandbox `just-bash`,
 *     `commitGenerated` false) and accepts `mode: subprocess|attach|remote`, the OSS sandbox
 *     choices (+ the opt-in `vercel`), `commit_generated`, `eveVersion`, and `codegen.outDir`;
 *   - the snake-cased ever.yml keys (`commit_generated`) map to the typed camel shape;
 *   - an UNKNOWN mode / sandbox / a `codegen.outDir` under `.ever/` FAILS LOUD (P1);
 *   - `assertNoInlineSecret` rejects anything that is not an ENV-VAR NAME (`^[A-Z][A-Z0-9_]*$`)
 *     so a secret VALUE (a URL, a token, lowercase, spaces) never lands in `ever.yml` (P9);
 *   - secrets are referenced BY NAME only; a blank/whitespace credential is treated as ABSENT
 *     (mirrors the kernel `makeSyncSecret` contract — never fights it).
 *
 * These tests are RED until T018 replaces the NotImplemented stubs.
 */

import { describe, expect, it } from "vitest";

import {
  parseEveConfig,
  assertNoInlineSecret,
  EveConfigSchema,
  DEFAULT_BASE_URL_SECRET,
} from "../src/index.js";

describe("config — parseEveConfig (FR-008; OSS-first defaults)", () => {
  it("applies OSS-first defaults for an empty block", () => {
    const config = parseEveConfig({});
    expect(config.mode).toBe("subprocess");
    expect(config.sandbox).toBe("just-bash");
    expect(config.commitGenerated).toBe(false);
    expect(config.eveVersion).toBeUndefined();
    expect(config.codegen).toBeUndefined();
    expect(config.baseUrlSecretName).toBe(DEFAULT_BASE_URL_SECRET);
  });

  it("accepts each run mode (subprocess | attach | remote)", () => {
    expect(parseEveConfig({ mode: "subprocess" }).mode).toBe("subprocess");
    expect(parseEveConfig({ mode: "attach" }).mode).toBe("attach");
    expect(parseEveConfig({ mode: "remote" }).mode).toBe("remote");
  });

  it("accepts the OSS sandbox choices and the opt-in vercel backend", () => {
    expect(parseEveConfig({ sandbox: "just-bash" }).sandbox).toBe("just-bash");
    expect(parseEveConfig({ sandbox: "docker" }).sandbox).toBe("docker");
    expect(parseEveConfig({ sandbox: "microsandbox" }).sandbox).toBe("microsandbox");
    expect(parseEveConfig({ sandbox: "vercel" }).sandbox).toBe("vercel");
  });

  it("maps the snake-cased commit_generated key to the camel shape", () => {
    expect(parseEveConfig({ commit_generated: true }).commitGenerated).toBe(true);
    expect(parseEveConfig({ commit_generated: false }).commitGenerated).toBe(false);
  });

  it("carries the pinned eveVersion and the codegen.outDir", () => {
    const config = parseEveConfig({
      eveVersion: "0.11.7",
      codegen: { outDir: "ever.output/eve" },
    });
    expect(config.eveVersion).toBe("0.11.7");
    expect(config.codegen?.outDir).toBe("ever.output/eve");
  });

  it("rejects an unknown run mode (fail loud)", () => {
    expect(() => parseEveConfig({ mode: "frobnicate" })).toThrow(/mode/i);
  });

  it("rejects an unknown sandbox backend (fail loud)", () => {
    expect(() => parseEveConfig({ sandbox: "qemu" })).toThrow(/sandbox/i);
  });

  it("rejects a codegen.outDir under .ever/ (P1 — never under the fact namespace)", () => {
    expect(() => parseEveConfig({ codegen: { outDir: ".ever/eve" } })).toThrow(/\.ever/);
    expect(() => parseEveConfig({ codegen: { outDir: ".ever/build/eve" } })).toThrow(/\.ever/);
  });

  it("rejects a blank codegen.outDir (fail loud, not silently defaulted)", () => {
    expect(() => parseEveConfig({ codegen: { outDir: "   " } })).toThrow(/outDir/i);
  });
});

describe("config — assertNoInlineSecret (P9; secrets by NAME)", () => {
  it("accepts a valid ENV-VAR NAME", () => {
    expect(() => assertNoInlineSecret("AI_GATEWAY_API_KEY")).not.toThrow();
    expect(() => assertNoInlineSecret("EVE_BASE_URL")).not.toThrow();
    expect(() => assertNoInlineSecret("X")).not.toThrow();
  });

  it("rejects an inlined value that looks like a URL", () => {
    expect(() => assertNoInlineSecret("https://eve.example.com/eve/v1")).toThrow();
  });

  it("rejects lowercase / mixed-case (a value, not a NAME)", () => {
    expect(() => assertNoInlineSecret("sk-abc123")).toThrow();
    expect(() => assertNoInlineSecret("apiKey")).toThrow();
  });

  it("rejects a name with spaces or leading digit", () => {
    expect(() => assertNoInlineSecret("MY KEY")).toThrow();
    expect(() => assertNoInlineSecret("1KEY")).toThrow();
  });

  it("names the offending field in the diagnostic when given", () => {
    expect(() => assertNoInlineSecret("sk-abc", "secrets.model")).toThrow(/secrets\.model/);
  });
});

describe("config — EveConfigSchema descriptor", () => {
  it("exposes the vendored schema $id", () => {
    expect(EveConfigSchema.$id).toContain("plugin-runtime-eve.schema.json");
  });
});
