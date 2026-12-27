/**
 * @ever-zero/export-claude-code — T012 register.test.ts (TDD: written to FAIL first).
 *
 * Role: the plugin registers against the EXPORT seam as an opt-in target and is dormant until named.
 * It `provides` a single-adapter `ExportAdapterRegistry` on the accumulating `ExportAdapterRef`
 * (companion ref minted in export-core, NOT a @ever-zero/core seam) so the resolved 037 provider + a future
 * `0 export claude-code` can DISCOVER it; it declares a LEAST-PRIVILEGE `needs` (the outDir only,
 * OUTSIDE .ever/; empty network/secrets — `0 export` is creds-free); and it touches NEITHER
 * @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime NOR another adapter (the plugin only consumes seam types).
 *
 * FR/CON: FR-001 (named scope / opt-in), FR-002 (declares its manifest), NFR-004 (owns no engine),
 *   NFR-005 (no vendor edge crosses @ever-zero/core), Principle 9 (least privilege).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ExportAdapterRef } from "@ever-zero/export-core";
import plugin, {
  claudeCodeAdapter,
  claudeCodeRegistry,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, "..");

function pkgJson(): {
  name: string;
  dependencies?: Record<string, string>;
  ever?: { provides?: string[]; needs?: { network?: string[]; secrets?: string[]; filesystem?: string[] } };
} {
  return JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
}

describe("export-claude-code — registers against the EXPORT seam (opt-in target)", () => {
  it("provides a single-adapter registry on ExportAdapterRef", () => {
    const provided = plugin.provides.find((p) => p.ref === ExportAdapterRef);
    expect(provided).toBeDefined();
    expect(provided?.impl).toBe(claudeCodeRegistry);
  });

  it("the registry resolves only claude-code, honestly undefined otherwise", () => {
    expect(claudeCodeRegistry.get("claude-code")).toBe(claudeCodeAdapter);
    expect(claudeCodeRegistry.get("openai")).toBeUndefined();
    expect(claudeCodeRegistry.list().map((i) => i.target)).toEqual(["claude-code"]);
  });

  it("declares the materialize + export provides ids (037 target + export companion)", () => {
    const provides = pkgJson().ever?.provides ?? [];
    expect(provides).toContain("ever.materialize");
    expect(provides).toContain("ever.export");
  });

  it("declares a least-privilege needs: outDir only, OUTSIDE .ever/, creds-free", () => {
    const needs = pkgJson().ever?.needs;
    expect(needs).toBeDefined();
    // 0 export is creds-free: no network, no secrets.
    expect(needs?.network ?? []).toEqual([]);
    expect(needs?.secrets ?? []).toEqual([]);
    // Exactly the export outDir, and never under .ever/ (a materialized export is a build artifact).
    const fs = needs?.filesystem ?? [];
    expect(fs.length).toBeGreaterThan(0);
    for (const path of fs) {
      const norm = path.replace(/\\/g, "/");
      expect(norm.startsWith(".ever/")).toBe(false);
      expect(norm.includes("/.ever/")).toBe(false);
    }
  });

  it("depends only on the four allowed @ever-zero/* packages (no @ever-zero/core/kernel/runtime/cli edit, no other adapter)", () => {
    const deps = Object.keys(pkgJson().dependencies ?? {}).filter((d) => d.startsWith("@ever-zero/"));
    const allowed = new Set(["@ever-zero/core", "@ever-zero/plugin", "@ever-zero/runtime", "@ever-zero/export-core"]);
    for (const d of deps) {
      expect(allowed.has(d)).toBe(true);
    }
    // No other @ever-zero/export-* adapter (cross-adapter edge).
    expect(deps.some((d) => d.startsWith("@ever-zero/export-") && d !== "@ever-zero/export-core")).toBe(false);
  });
});
