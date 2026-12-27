/**
 * Additive coverage for the hardened base + five-mode permission gate: the configurable
 * code-extension set (current default preserved), the exported `matchesRule` glob, target/landable
 * predicates, and the five-mode metadata (`describePermissionMode`, `modeCanWrite`). None of these
 * change observable behavior for existing callers — the no-arg gate is identical to before.
 */

import { describe, expect, it } from "vitest";
import {
  PermissionGate,
  isCodeShaped,
  isAllowedTarget,
  matchesRule,
  DEFAULT_CODE_EXTENSIONS,
  CODE_EXTENSIONS,
} from "../../src/console/permission.js";
import {
  FiveModeGate,
  PERMISSION_MODES,
  PERMISSION_MODE_DESCRIPTIONS,
  describePermissionMode,
  modeCanWrite,
} from "../../src/console/permission/modes.js";
import type { RepoEdit, AllowRule } from "../../src/console/contracts.js";

const dataEdit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };

describe("base gate — default behavior is unchanged (zero regression)", () => {
  it("isCodeShaped keeps the historical default extension set", () => {
    expect(isCodeShaped("src/Page.tsx")).toBe(true);
    expect(isCodeShaped("content/home.md")).toBe(false);
    expect(CODE_EXTENSIONS).toEqual(DEFAULT_CODE_EXTENSIONS);
  });

  it("normalizes backslash paths so a Windows-style path is still classified", () => {
    expect(isCodeShaped("src\\Page.tsx")).toBe(true);
  });

  it("a no-arg gate evaluates identically to before", () => {
    const gate = new PermissionGate();
    expect(gate.evaluate({ mode: "accept-edits", edit: dataEdit, allowRules: [] })).toBe("allow");
    expect(gate.evaluate({ mode: "read-only", edit: dataEdit, allowRules: [] })).toBe("deny");
  });
});

describe("base gate — configurable code-extension set (additive, only widens rejection)", () => {
  it("a broader set rejects an extra extension while keeping the defaults", () => {
    const gate = new PermissionGate({ codeExtensions: [...DEFAULT_CODE_EXTENSIONS, ".py"] });
    expect(gate.isCodeShaped("scripts/build.py")).toBe(true); // newly rejected.
    expect(gate.isCodeShaped("src/Page.tsx")).toBe(true); // default still rejected.
    expect(gate.isCodeShaped("content/home.md")).toBe(false); // data still allowed.
  });

  it("isLandable combines the target check and the code check", () => {
    const gate = new PermissionGate();
    expect(gate.isLandable(dataEdit)).toBe(true);
    expect(gate.isLandable({ path: "src/x.ts", target: "content", diff: "" })).toBe(false);
    expect(gate.isLandable({ path: "x.md", target: "code" as never, diff: "" })).toBe(false);
  });

  it("assertNotCode names the offending target separately from a code extension", () => {
    const gate = new PermissionGate();
    expect(() => gate.assertNotCode({ path: "x.md", target: "code" as never, diff: "" })).toThrow(
      /target "code"/,
    );
    expect(() => gate.assertNotCode({ path: "x.ts", target: "content", diff: "" })).toThrow(
      /code-shaped/i,
    );
  });
});

describe("isAllowedTarget + matchesRule (exported)", () => {
  it("isAllowedTarget accepts the three data targets only", () => {
    expect(isAllowedTarget("content")).toBe(true);
    expect(isAllowedTarget("guidance")).toBe(true);
    expect(isAllowedTarget("journal")).toBe(true);
  });

  it("matchesRule supports *, exact target, prefix glob, and exact path", () => {
    const rule = (pattern: string): AllowRule => ({ repoRoot: "/r", pattern, grantedAt: "t" });
    expect(matchesRule(rule("*"), dataEdit)).toBe(true);
    expect(matchesRule(rule("content"), dataEdit)).toBe(true);
    expect(matchesRule(rule("content/*"), dataEdit)).toBe(true);
    expect(matchesRule(rule("content/home.md"), dataEdit)).toBe(true);
    expect(matchesRule(rule("content/other.md"), dataEdit)).toBe(false);
  });

  it("matchesRule normalizes slashes so a rule matches on every OS", () => {
    const winEdit: RepoEdit = { path: "content\\blog\\post.md", target: "content", diff: "" };
    expect(matchesRule({ repoRoot: "/r", pattern: "content/blog/*", grantedAt: "t" }, winEdit)).toBe(
      true,
    );
  });

  it("a prompt-mode write is short-circuited by a matching allow-rule (regression intact)", () => {
    const gate = new PermissionGate();
    const allow: AllowRule = { repoRoot: "/r", pattern: "content/*", grantedAt: "t" };
    expect(gate.evaluate({ mode: "prompt", edit: dataEdit, allowRules: [allow] })).toBe("allow");
    expect(gate.evaluate({ mode: "prompt", edit: dataEdit, allowRules: [] })).toBe("confirm");
  });
});

describe("five-mode metadata (additive)", () => {
  it("every mode has a non-empty description", () => {
    for (const mode of PERMISSION_MODES) {
      expect(PERMISSION_MODE_DESCRIPTIONS[mode].length).toBeGreaterThan(0);
      expect(describePermissionMode(mode).length).toBeGreaterThan(0);
    }
    expect(describePermissionMode("nope")).toBe("");
  });

  it("modeCanWrite is false for plan and read-only, true for the rest", () => {
    expect(modeCanWrite("plan")).toBe(false);
    expect(modeCanWrite("read-only")).toBe(false);
    expect(modeCanWrite("accept-edits")).toBe(true);
    expect(modeCanWrite("prompt")).toBe(true);
    expect(modeCanWrite("bypass")).toBe(true);
  });

  it("FiveModeGate exposes isCodeShaped and still denies every write in plan mode", () => {
    const gate = new FiveModeGate();
    expect(gate.isCodeShaped("src/x.ts")).toBe(true);
    expect(gate.evaluate({ mode: "plan", edit: dataEdit, allowRules: [] })).toBe("deny");
  });

  it("FiveModeGate forwards a broader code-extension set to the base gate", () => {
    const gate = new FiveModeGate({ codeExtensions: [...DEFAULT_CODE_EXTENSIONS, ".rb"] });
    expect(gate.isCodeShaped("lib/app.rb")).toBe(true);
    expect(() => gate.assertNotCode({ path: "lib/app.rb", target: "content", diff: "" })).toThrow(
      /code-shaped/i,
    );
  });
});
