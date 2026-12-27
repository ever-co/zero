/**
 * @ever-zero/export-copilot — T025 register.test.ts (TDD: written to FAIL first).
 *
 * Role: the plugin registers against the EXPORT seam as an opt-in target and is dormant until named.
 * It `provides` a single-adapter `ExportAdapterRegistry` on the accumulating `ExportAdapterRef`
 * (companion ref minted in export-core, NOT a @ever-zero/core seam) so the resolved 037 provider + a future
 * `0 export copilot` can DISCOVER it; it declares a LEAST-PRIVILEGE `needs` (the outDir only, OUTSIDE
 * .ever/; empty network/secrets — `0 export` is creds-free); and it touches NEITHER
 * @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime NOR another adapter (the plugin only consumes seam types).
 *
 * FR/CON: FR-001 (named scope / opt-in), FR-014/FR-015 (registers + discoverable), NFR-004 (owns no
 *   engine), NFR-005 (no vendor edge crosses @ever-zero/core), Principle 9 (least privilege).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ExportAdapterRef } from "@ever-zero/export-core";
import plugin, { copilotAdapter, copilotRegistry } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, "..");

function pkgJson(): {
  name: string;
  dependencies?: Record<string, string>;
  ever?: { provides?: string[]; needs?: { network?: string[]; secrets?: string[]; filesystem?: string[] } };
} {
  return JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
}

describe("export-copilot — registers against the EXPORT seam (opt-in target)", () => {
  it("provides a single-adapter registry on ExportAdapterRef", () => {
    const provided = plugin.provides.find((p) => p.ref === ExportAdapterRef);
    expect(provided).toBeDefined();
    expect(provided?.impl).toBe(copilotRegistry);
  });

  it("the registry resolves only copilot, honestly undefined otherwise", () => {
    expect(copilotRegistry.get("copilot")).toBe(copilotAdapter);
    expect(copilotRegistry.get("claude-code")).toBeUndefined();
    expect(copilotRegistry.list().map((i) => i.target)).toEqual(["copilot"]);
  });

  it("declares the materialize + export provides ids (037 target + export companion)", () => {
    const provides = pkgJson().ever?.provides ?? [];
    expect(provides).toContain("ever.materialize");
    expect(provides).toContain("ever.export");
  });

  it("declares a least-privilege needs: outDir only, OUTSIDE .ever/, creds-free", () => {
    const needs = pkgJson().ever?.needs;
    expect(needs).toBeDefined();
    expect(needs?.network ?? []).toEqual([]);
    expect(needs?.secrets ?? []).toEqual([]);
    const fs = needs?.filesystem ?? [];
    expect(fs.length).toBeGreaterThan(0);
    for (const path of fs) {
      const norm = path.replace(/\\/g, "/");
      expect(norm.startsWith(".ever/")).toBe(false);
      expect(norm.includes("/.ever/")).toBe(false);
    }
  });

  it("depends only on the four allowed @ever-zero/* packages (no other adapter)", () => {
    const deps = Object.keys(pkgJson().dependencies ?? {}).filter((d) => d.startsWith("@ever-zero/"));
    const allowed = new Set(["@ever-zero/core", "@ever-zero/plugin", "@ever-zero/runtime", "@ever-zero/export-core"]);
    for (const d of deps) {
      expect(allowed.has(d)).toBe(true);
    }
    expect(deps.some((d) => d.startsWith("@ever-zero/export-") && d !== "@ever-zero/export-core")).toBe(false);
  });
});
