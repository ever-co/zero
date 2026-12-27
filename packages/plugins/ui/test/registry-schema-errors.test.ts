/**
 * @ever-zero/plugin-ui — REAL tests for the registry-schema validator REJECTION arms (registry-schema.ts):
 * non-mapping inputs, missing/ill-typed fields, invalid enums, nested-object errors, and the
 * expectValid throw. Each drives a parse* function with a malformed object and asserts the typed
 * `{ ok:false, issues }` (or the thrown summary), exercising the per-field error branches.
 */

import { describe, expect, it } from "vitest";
import {
  parseWorkspaceConfig,
  parseTeamConfig,
  parseProjectEntry,
  parseRepoPointer,
  expectValid,
} from "../src/workspace/registry-schema.js";

describe("parseRepoPointer — rejection arms", () => {
  it("rejects a non-object input", () => {
    expect(parseRepoPointer("nope", "p").ok).toBe(false);
  });

  it("rejects a missing owner/repo and an ill-typed ref; defaults host to github", () => {
    expect(parseRepoPointer({ owner: "a" }, "p").ok).toBe(false); // repo missing
    const badRef = parseRepoPointer({ owner: "a", repo: "b", ref: 123 }, "p");
    expect(badRef.ok).toBe(false);
    if (!badRef.ok) expect(badRef.issues.some((i) => /ref/.test(i.path))).toBe(true);
  });

  it("rejects an empty-string owner (requireString minLength arm)", () => {
    const r = parseRepoPointer({ owner: "", repo: "b" }, "p");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /at least 1 char/.test(i.message))).toBe(true);
  });

  it("accepts a valid pointer and carries an explicit string ref", () => {
    const r = parseRepoPointer({ owner: "a", repo: "b", ref: "main" }, "p");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ host: "github", owner: "a", repo: "b", ref: "main" });
  });
});

describe("parseWorkspaceConfig — rejection arms", () => {
  it("rejects a non-mapping input", () => {
    expect(parseWorkspaceConfig("x").ok).toBe(false);
  });

  it("rejects a non-object defaults and an invalid visibility", () => {
    expect(parseWorkspaceConfig({ team: "acme", defaults: "nope" }).ok).toBe(false);
    const badVis = parseWorkspaceConfig({ team: "acme", defaults: { visibility: "secret" } });
    expect(badVis.ok).toBe(false);
    if (!badVis.ok) expect(badVis.issues.some((i) => /visibility/.test(i.path))).toBe(true);
  });

  it("accepts a fully-specified defaults object", () => {
    const r = parseWorkspaceConfig({
      team: "acme",
      defaults: { deployTarget: "node", visibility: "public", renderer: "solid" },
    });
    expect(r.ok).toBe(true);
  });
});

describe("parseTeamConfig — rejection arms", () => {
  it("rejects a non-mapping input + a non-object member entry", () => {
    expect(parseTeamConfig(42).ok).toBe(false);
    const badMember = parseTeamConfig({ members: ["not-an-object"] });
    expect(badMember.ok).toBe(false);
    if (!badMember.ok) expect(badMember.issues.some((i) => /members\[0\]/.test(i.path))).toBe(true);
  });
});

describe("parseProjectEntry — rejection arms", () => {
  it("rejects a non-mapping input", () => {
    expect(parseProjectEntry(null).ok).toBe(false);
  });

  it("rejects an invalid dataRepo (missing repo) + surfaces the nested issue", () => {
    const r = parseProjectEntry({ name: "p", dataRepo: { owner: "a" }, setup: {} });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /dataRepo/.test(i.path))).toBe(true);
  });

  it("rejects a non-object render/deploy (parseOptionalStringObject expected-an-object arm)", () => {
    const r = parseProjectEntry({
      name: "p",
      dataRepo: { owner: "a", repo: "b" },
      setup: {},
      render: "not-an-object",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /render/.test(i.path))).toBe(true);
  });

  it("rejects an invalid setup.seededFrom and a non-string setup.notes", () => {
    const badSeeded = parseProjectEntry({
      name: "p",
      dataRepo: { owner: "a", repo: "b" },
      setup: { seededFrom: "guessing" },
    });
    expect(badSeeded.ok).toBe(false);
    const badNotes = parseProjectEntry({
      name: "p",
      dataRepo: { owner: "a", repo: "b" },
      setup: { notes: 7 },
    });
    expect(badNotes.ok).toBe(false);
  });

  it("accepts a valid entry with render/deploy + an import seededFrom + notes", () => {
    const r = parseProjectEntry({
      name: "p",
      dataRepo: { owner: "a", repo: "b" },
      setup: { seededFrom: "import", notes: "from a template" },
      render: { renderer: "react" },
      deploy: { target: "node", domain: "p.example" },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.setup.seededFrom).toBe("import");
      expect(r.value.render?.renderer).toBe("react");
    }
  });
});

describe("expectValid", () => {
  it("returns the value on success and throws a readable summary on failure", () => {
    expect(expectValid(parseWorkspaceConfig({ team: "acme" }), "ever.yml").team).toBe("acme");
    expect(() => expectValid(parseWorkspaceConfig("x"), "ever.yml")).toThrow(/Invalid ever.yml/);
  });
});
