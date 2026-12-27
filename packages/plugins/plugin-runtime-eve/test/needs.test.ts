/**
 * @ever-zero/plugin-runtime-eve · test/needs.test.ts — T015 (RED-first) for T019.
 *
 * Asserts the least-privilege `RuntimeNeeds` (FR-016/NFR-002, acceptance #10):
 *   - `EVE_NEEDS` is a FROZEN base allow-list (network host(s), by-name secrets, filesystem
 *     write scope) that mirrors the package.json `ever.needs` (the VERCEL_NEEDS precedent);
 *   - `needsFor(config)` narrows by run mode:
 *       subprocess → the codegen.outDir write scope + the model-cred + route-bearer secrets;
 *       attach/remote → the remote Eve origin (network) + the EVE_BASE_URL secret, NO filesystem
 *       write scope (nothing is supervised, nothing is generated locally);
 *   - every declared secret is a NAME (`^[A-Z][A-Z0-9_]*$`), never a value (P9);
 *   - the filesystem write scope NEVER includes the data repo / `.ever/` (P1).
 *
 * RED until T019 replaces the NotImplemented stubs.
 */

import { describe, expect, it } from "vitest";

import { EVE_NEEDS, needsFor, DEFAULT_BASE_URL_SECRET } from "../src/index.js";
import type { EveConfig } from "../src/index.js";

const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/;

const subprocessConfig: EveConfig = {
  mode: "subprocess",
  sandbox: "just-bash",
  commitGenerated: false,
  codegen: { outDir: "ever.output/eve" },
  baseUrlSecretName: DEFAULT_BASE_URL_SECRET,
};

const attachConfig: EveConfig = {
  mode: "attach",
  sandbox: "just-bash",
  commitGenerated: false,
  baseUrlSecretName: DEFAULT_BASE_URL_SECRET,
};

describe("needs — EVE_NEEDS (frozen base least-privilege allow-list)", () => {
  it("is frozen (a deny-by-default allow-list, never mutated at runtime)", () => {
    expect(Object.isFrozen(EVE_NEEDS)).toBe(true);
  });

  it("declares a non-empty by-name secrets allow-list (model cred at least)", () => {
    expect(EVE_NEEDS.secrets?.length ?? 0).toBeGreaterThan(0);
    for (const name of EVE_NEEDS.secrets ?? []) {
      expect(name).toMatch(SECRET_NAME);
    }
  });

  it("declares a non-empty network allow-list (the model endpoint host)", () => {
    expect(EVE_NEEDS.network?.length ?? 0).toBeGreaterThan(0);
  });

  it("never grants write access to the data repo / .ever/ (P1)", () => {
    for (const grant of EVE_NEEDS.filesystem ?? []) {
      expect(grant.path.startsWith(".ever")).toBe(false);
    }
  });
});

describe("needs — needsFor (per-mode narrowing)", () => {
  it("subprocess: grants the codegen.outDir write scope + the model/route secrets by name", () => {
    const needs = needsFor(subprocessConfig);
    const fsPaths = (needs.filesystem ?? []).map((g) => g.path);
    expect(fsPaths).toContain("ever.output/eve");
    expect((needs.filesystem ?? []).every((g) => g.mode === "rw")).toBe(true);
    expect(needs.secrets ?? []).toContain("AI_GATEWAY_API_KEY");
    expect(needs.secrets ?? []).toContain("EVE_ROUTE_AUTH_TOKEN");
    for (const name of needs.secrets ?? []) {
      expect(name).toMatch(SECRET_NAME);
    }
  });

  it("subprocess: never writes under .ever/ (P1)", () => {
    const needs = needsFor(subprocessConfig);
    for (const grant of needs.filesystem ?? []) {
      expect(grant.path.startsWith(".ever/")).toBe(false);
      expect(grant.path === ".ever").toBe(false);
    }
  });

  it("attach/remote: grants the EVE_BASE_URL secret + no filesystem write scope (nothing supervised)", () => {
    const needs = needsFor(attachConfig);
    expect(needs.secrets ?? []).toContain(DEFAULT_BASE_URL_SECRET);
    expect(needs.filesystem ?? []).toHaveLength(0);
  });

  it("attach/remote share an identical needs grant (remote is an alias of attach)", () => {
    const remoteConfig: EveConfig = { ...attachConfig, mode: "remote" };
    expect(needsFor(remoteConfig)).toEqual(needsFor(attachConfig));
  });

  it("returns a frozen needs record (least-privilege, immutable)", () => {
    expect(Object.isFrozen(needsFor(subprocessConfig))).toBe(true);
  });
});
