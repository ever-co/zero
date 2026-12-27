/**
 * PermissionGate + isCodeShaped — the single gate every console write/build passes (§39, FR-006/
 * -007/-008). The gate REJECTS any code-shaped write outright (Principle 1, NFR-001): the console
 * edits DATA + `.ever/` guidance only, never application code.
 */

import { describe, expect, it } from "vitest";
import { PermissionGate, isCodeShaped } from "../src/console/permission.js";
import type { RepoEdit, AllowRule, PermissionMode } from "../src/console/contracts.js";

const gate = new PermissionGate();

function edit(over: Partial<RepoEdit> = {}): RepoEdit {
  return { path: "content/home.md", target: "content", diff: "+ hi", ...over };
}

describe("isCodeShaped — code extensions are rejected by construction", () => {
  it.each([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro"])(
    "flags %s as code",
    (ext) => {
      expect(isCodeShaped(`src/app${ext}`)).toBe(true);
    },
  );

  it("does NOT flag data/guidance files", () => {
    expect(isCodeShaped("content/home.md")).toBe(false);
    expect(isCodeShaped(".ever/instructions.md")).toBe(false);
    expect(isCodeShaped("ever.yml")).toBe(false);
  });

  it("is case-insensitive", () => {
    expect(isCodeShaped("Component.TSX")).toBe(true);
  });
});

describe("PermissionGate.evaluate — mode matrix (FR-006/-007/-008)", () => {
  it("DENIES a code-shaped write in EVERY mode (Principle 1 overrides mode)", () => {
    const codeEdit = edit({ path: "src/Page.tsx", target: "content" });
    for (const mode of ["read-only", "accept-edits", "prompt", "bypass"] as PermissionMode[]) {
      expect(gate.evaluate({ mode, edit: codeEdit, allowRules: [] })).toBe("deny");
    }
  });

  it("DENIES an off-target edit (e.g. target outside content/guidance/journal)", () => {
    const offTarget = { path: "secrets.txt", target: "secret", diff: "" } as unknown as RepoEdit;
    expect(gate.evaluate({ mode: "bypass", edit: offTarget, allowRules: [] })).toBe("deny");
  });

  it("denies any write in read-only mode", () => {
    expect(gate.evaluate({ mode: "read-only", edit: edit(), allowRules: [] })).toBe("deny");
  });

  it("allows a data edit in accept-edits and bypass modes", () => {
    expect(gate.evaluate({ mode: "accept-edits", edit: edit(), allowRules: [] })).toBe("allow");
    expect(gate.evaluate({ mode: "bypass", edit: edit(), allowRules: [] })).toBe("allow");
  });

  it("CONFIRMS in prompt mode when no allow-rule matches", () => {
    expect(gate.evaluate({ mode: "prompt", edit: edit(), allowRules: [] })).toBe("confirm");
  });

  it("a standing allow-rule short-circuits the prompt (FR-008)", () => {
    const rule: AllowRule = { repoRoot: "/r", pattern: "content", grantedAt: "2026-01-01T00:00:00Z" };
    expect(gate.evaluate({ mode: "prompt", edit: edit(), allowRules: [rule] })).toBe("allow");
  });

  it("a wildcard allow-rule matches any target", () => {
    const rule: AllowRule = { repoRoot: "/r", pattern: "*", grantedAt: "2026-01-01T00:00:00Z" };
    expect(gate.evaluate({ mode: "prompt", edit: edit({ target: "guidance" }), allowRules: [rule] })).toBe("allow");
  });

  it("a prefix-glob allow-rule matches by path prefix", () => {
    const rule: AllowRule = { repoRoot: "/r", pattern: "content/*", grantedAt: "2026-01-01T00:00:00Z" };
    expect(
      gate.evaluate({ mode: "prompt", edit: edit({ path: "content/blog/post.md" }), allowRules: [rule] }),
    ).toBe("allow");
    expect(
      gate.evaluate({ mode: "prompt", edit: edit({ path: "guidance/x.md", target: "guidance" }), allowRules: [rule] }),
    ).toBe("confirm");
  });
});

describe("PermissionGate.assertNotCode — throws on a code-shaped write", () => {
  it("throws for a .tsx edit", () => {
    expect(() => gate.assertNotCode(edit({ path: "app/Page.tsx" }))).toThrow(/Refusing a code-shaped write/i);
  });

  it("does not throw for a data edit", () => {
    expect(() => gate.assertNotCode(edit())).not.toThrow();
  });
});
