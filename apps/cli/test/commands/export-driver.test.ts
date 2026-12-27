/**
 * T (046-export-adapters) — `0 export <named-target>` resolves a NAMED `ever.export` adapter through
 * the kernel and drives the REAL 037 materialize engine for it (FR-001/FR-002/FR-009; NFR-004).
 *
 * Asserts the `ops/export-driver.ts` adaptation boundary the command threads in:
 *   - `makeExportDriverForTarget(<named id>)` resolves the adapter from the kernel-bound accumulating
 *     `ever.export` registry, and the resulting ExportDriver drives the REAL engine to a brand-cleared
 *     `ExportReport` (paths/strategy/status/fidelity/outDir/gated projected honestly from 037);
 *   - an UNKNOWN id (or a dormant seam / no export plugin) ⇒ `undefined`, so the caller keeps the
 *     existing OPAQUE-ID path (back-compat — a bare opaque id behaves exactly as before).
 *
 * Creds-free / offline-deterministic: a real in-memory build cache + allow-all local gate + an
 * on-disk instructions fact read from a temp dir; the deterministic export path never calls a model.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Registry } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import {
  ExportAdapterRef,
  createBaseAdapter,
  buildAdapterFidelity,
  declareManifest,
  frameworkPrompt,
  instructionsArtifact,
  type ExportAdapter,
  type ExportAdapterInfo,
  type ExportAdapterRegistry,
} from "@ever-zero/export-core";
import type { FactRef, TargetContext } from "@ever-zero/core";
import { makeExportDriverForTarget } from "../../src/ops/export-driver.js";
import { runExport } from "../../src/ops/agent-verbs.js";
import { explainArtifact } from "../../src/materialize-provenance.js";

const PROMPT_PATH = "CLAUDE.md";
const INSTRUCTIONS_PATH = "AGENTS.md";
const INSTRUCTIONS_TEXT = "You are a terse triage assistant. Never invent a ticket.";

// All ten agent elements scored (the fidelity builder requires every element, FR-009). The
// load-bearing ones for the assertions: instructions=full, channels=absent.
const ELEMENTS = [
  { element: "instructions", level: "full" },
  { element: "tools", level: "partial", note: "no typed tool bodies" },
  { element: "skills", level: "full" },
  { element: "subagents", level: "absent", note: "no sub-agent model" },
  { element: "memory", level: "partial", note: "convention only" },
  { element: "hooks", level: "absent", note: "no lifecycle hooks" },
  { element: "workflows", level: "absent", note: "no workflow model" },
  { element: "channels", level: "absent", note: "export is not a runtime" },
  { element: "sandbox", level: "absent", note: "no sandbox selection" },
  { element: "model", level: "partial", note: "model hint only" },
] as const;

/** A REAL `@ever-zero/export-core` adapter for a fake named target (id reused from the family scope). */
function fakeNamedAdapter(): ExportAdapter {
  const info: ExportAdapterInfo = {
    target: "claude-code",
    label: "Claude Code",
    shape: "skills",
    emits: ["framework-prompt", "instructions"],
    fidelity: buildAdapterFidelity("claude-code", ELEMENTS),
    deterministicOffline: true,
  };
  return createBaseAdapter({
    id: "claude-code",
    info,
    declareManifest(ctx: TargetContext) {
      const present = ctx.layout.where("instructions", "instructions") !== undefined;
      const facts: readonly FactRef[] = present
        ? [{ source: "instructions", key: "instructions" }]
        : [];
      return declareManifest("claude-code", [
        frameworkPrompt(PROMPT_PATH, facts),
        instructionsArtifact(INSTRUCTIONS_PATH, facts),
      ]);
    },
  });
}

/** A single-adapter `ExportAdapterRegistry` (what a real `@ever-zero/export-*` plugin contributes). */
function singleRegistry(adapter: ExportAdapter): ExportAdapterRegistry {
  return {
    list: () => [adapter.info],
    get: (target) => (target === adapter.id ? adapter : undefined),
  };
}

/** A `ResolvedRuntime` whose registry binds the `ever.export` ref to the given registry (the kernel did). */
function resolvedWith(registryValue: ExportAdapterRegistry | undefined): ResolvedRuntime {
  const registry = new Registry();
  if (registryValue !== undefined) {
    registry.bindScoped("root", "@ever-zero/export-claude-code", ExportAdapterRef, registryValue);
  }
  return {
    registry,
    config: {},
    grants: new Map(),
    degraded: [],
  } as unknown as ResolvedRuntime;
}

let cwd: string;

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-export-driver-"));
});
afterEach(async () => {
  await fs.rm(cwd, { recursive: true, force: true });
});

describe("makeExportDriverForTarget — resolves a NAMED adapter + drives the real engine (046)", () => {
  it("a named adapter resolves and `0 export` materializes its expected files (Trusted, honest)", async () => {
    // Author the on-disk instructions fact the adapter sources its 1:1 artifacts from.
    await fs.writeFile(path.join(cwd, "instructions.md"), INSTRUCTIONS_TEXT, "utf8");
    const resolved = resolvedWith(singleRegistry(fakeNamedAdapter()));

    const driver = makeExportDriverForTarget("claude-code", { resolved, cwd });
    expect(driver).toBeDefined();

    const result = await runExport("claude-code", undefined, { resolved, driver });
    expect(result.exitCode).toBe(0);
    const report = result.json!;
    // The named target id is surfaced; the outDir is the gitignored build dir OUTSIDE the data repo.
    expect(report.target).toBe("claude-code");
    expect(report.outDir).not.toContain(".ever/");
    // The adapter's two declared artifacts were produced, each brand-cleared (born Untrusted, P6).
    const paths = new Set(report.artifacts.map((a) => a.path));
    expect(paths).toEqual(new Set([PROMPT_PATH, INSTRUCTIONS_PATH]));
    for (const a of report.artifacts) {
      expect(a.status).toBe("Trusted");
      // The deterministic 1:1 elements report the deterministic strategy (037 owns the split).
      expect((a as { strategy?: string }).strategy).toBe("deterministic");
    }
    // The gates cleared; the per-element fidelity is the adapter's honest map (a dropped element shown).
    expect(report.gated).toBe(true);
    expect(report.fidelity.get("instructions")).toBe("full");
    expect(report.fidelity.get("channels")).toBe("absent");
  });

  it("writes the produced artifacts to the gitignored build dir OUTSIDE the data repo (P1)", async () => {
    await fs.writeFile(path.join(cwd, "instructions.md"), INSTRUCTIONS_TEXT, "utf8");
    const resolved = resolvedWith(singleRegistry(fakeNamedAdapter()));
    const driver = makeExportDriverForTarget("claude-code", { resolved, cwd })!;
    await runExport("claude-code", undefined, { resolved, driver });
    // The engine wrote through the host emit seam to `.ever-build/` (never under `.ever/`).
    const written = await fs.readFile(path.join(cwd, ".ever-build", PROMPT_PATH), "utf8");
    expect(written).toContain(INSTRUCTIONS_TEXT);
    expect(written).toContain("generated artifact");
  });

  it("writes a provenance SIDECAR so `0 why <exported-artifact>` explains it (046 export→why round trip)", async () => {
    // REGRESSION GUARD (real bug): `0 export` runs the engine on the `commit:false` leg, which emits
    // only artifact BYTES (no `.ever/state.json`, no committed header), and the driver otherwise dropped
    // each artifact's `provenance` — so `0 why <fresh export>` reported `found:false` ("run `0 build`")
    // even though the engine computed the full record. The driver now persists a `<artifact>.prov.json`
    // cache sidecar next to the bytes, which `materialize-provenance.ts#fromCacheSidecar` reads.
    await fs.writeFile(path.join(cwd, "instructions.md"), INSTRUCTIONS_TEXT, "utf8");
    const resolved = resolvedWith(singleRegistry(fakeNamedAdapter()));
    const driver = makeExportDriverForTarget("claude-code", { resolved, cwd })!;
    await runExport("claude-code", undefined, { resolved, driver });

    // The sidecar lands next to the emitted bytes in the gitignored build dir (never under `.ever/`).
    const sidecar = path.join(cwd, ".ever-build", `${PROMPT_PATH}.prov.json`);
    const prov = JSON.parse(await fs.readFile(sidecar, "utf8")) as { target?: string; seed?: number };
    expect(prov.target).toBeDefined();

    // `0 why` resolves it via the cache sidecar — BOTH the bare artifact path AND the build-relative
    // path (fromCacheSidecar's two candidates), so the user hits it whichever they pass.
    const viaBare = await explainArtifact(cwd, PROMPT_PATH);
    expect(viaBare.found).toBe(true);
    expect(viaBare.source).toBe("cache-sidecar");
    expect(viaBare.target).toContain("claude-code");
    expect(viaBare.seed).toBe(7);
    expect(viaBare.status).toBe("Trusted");

    const viaBuildRel = await explainArtifact(cwd, path.join(".ever-build", PROMPT_PATH));
    expect(viaBuildRel.found).toBe(true);
    expect(viaBuildRel.source).toBe("cache-sidecar");

    // The second declared artifact is explained too (every produced artifact gets a sidecar).
    const other = await explainArtifact(cwd, INSTRUCTIONS_PATH);
    expect(other.found).toBe(true);
  });

  it("an UNKNOWN named id ⇒ undefined ⇒ the opaque-id path runs unchanged (back-compat)", () => {
    const resolved = resolvedWith(singleRegistry(fakeNamedAdapter()));
    // 'ghost' is not an installed adapter — the driver returns undefined so the caller keeps the
    // existing opaque-id behavior (the verb then reports the dormant seam honestly).
    expect(makeExportDriverForTarget("ghost", { resolved, cwd })).toBeUndefined();
  });

  it("a DORMANT seam (no export plugin installed) ⇒ undefined (additive default)", () => {
    const resolved = resolvedWith(undefined); // no ever.export bound
    expect(makeExportDriverForTarget("claude-code", { resolved, cwd })).toBeUndefined();
  });

  it("a null resolution (skip-boot / not-a-repo) ⇒ undefined", () => {
    expect(makeExportDriverForTarget("claude-code", { resolved: null, cwd })).toBeUndefined();
  });
});
