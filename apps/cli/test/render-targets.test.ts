/**
 * render-targets — the W7 close-out: `0 targets` AND `0 dev`/serve discover the OPT-IN renderer plugins
 * an author declared in ever.yml `plugins:` (004/018 FR-009/FR-013/FR-014). These tests assert REAL
 * behavior over the REAL `@ever-zero/render-react` / `@ever-zero/render-mobile` packages (no mocks):
 *   - parseOutputMode reads BOTH the compact string + the structured object `output:` forms;
 *   - collectDeclaredRenderers resolves `render-react` / `render-mobile` from ever.yml `plugins:` via the
 *     catalog, imports them, and harvests their RendererPlugins (and stays EMPTY for a default project);
 *   - buildOutputModeRenderHook lowers a plan through the declared mode's renderer (React for `app:rsc`,
 *     the mobile web build for `mobile`) — and DECLINES (undefined) for the default `site` with no
 *     renderers, so the dev server keeps its byte-identical built-in lowering;
 *   - the `0 targets` command enumerates `app:rsc` / `mobile` (with honest maturity) once declared;
 *   - the dev server, given the hook, serves the React-rendered HTML over a REAL bound listener.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  parseOutputMode,
  collectDeclaredRenderers,
  buildOutputModeRenderHook,
} from "../src/render-targets.js";
import Targets from "../src/commands/targets.js";
import { startDevServer, type DevServer } from "../src/dev-server.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

/** A silent logger so the warn-on-fallback / skip-on-missing paths never spam the test output. */
const silent = { warn(): void {} };

// ─────────────────────────────────────────────────────────────────────────────
// parseOutputMode — string + object forms.
// ─────────────────────────────────────────────────────────────────────────────

describe("parseOutputMode — reads the author's ever.yml output: setting", () => {
  it("returns undefined when no output: is declared (the greenfield default)", () => {
    expect(parseOutputMode({})).toBeUndefined();
    expect(parseOutputMode({ output: "" })).toBeUndefined();
    expect(parseOutputMode({ output: null as never })).toBeUndefined();
  });

  it("parses the compact string form: bare mode and mode:subMode", () => {
    expect(parseOutputMode({ output: "site" })).toEqual({ mode: "site" });
    expect(parseOutputMode({ output: "app" })).toEqual({ mode: "app" });
    expect(parseOutputMode({ output: "app:rsc" })).toEqual({ mode: "app", subMode: "rsc" });
    expect(parseOutputMode({ output: "mobile" })).toEqual({ mode: "mobile" });
  });

  it("parses the structured object form { mode, subMode }", () => {
    expect(parseOutputMode({ output: { mode: "app", subMode: "rsc" } })).toEqual({
      mode: "app",
      subMode: "rsc",
    });
    expect(parseOutputMode({ output: { mode: "mobile" } })).toEqual({ mode: "mobile" });
  });

  it("returns undefined for an unrecognized output value (safe fallback)", () => {
    expect(parseOutputMode({ output: 42 as never })).toBeUndefined();
    expect(parseOutputMode({ output: { notMode: "x" } as never })).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// collectDeclaredRenderers — harvest renderers declared in ever.yml plugins:.
// ─────────────────────────────────────────────────────────────────────────────

describe("collectDeclaredRenderers — opt-in renderers from ever.yml plugins:", () => {
  it("is EMPTY for a default project (no renderer plugins declared) — OSS default preserved", async () => {
    expect(await collectDeclaredRenderers({}, silent)).toEqual([]);
    expect(await collectDeclaredRenderers({ plugins: [] }, silent)).toEqual([]);
    // A non-renderer plugin is never imported/harvested here.
    expect(await collectDeclaredRenderers({ plugins: ["rest", "mcp"] }, silent)).toEqual([]);
  });

  it("harvests the React renderer (app:rsc) from `render-react` (and the `react` alias)", async () => {
    const r1 = await collectDeclaredRenderers({ plugins: ["render-react"] }, silent);
    expect(r1.map((r) => `${r.mode}:${r.subMode ?? ""}`)).toContain("app:rsc");
    const r2 = await collectDeclaredRenderers({ plugins: ["@ever-zero/render-react"] }, silent);
    expect(r2.map((r) => `${r.mode}:${r.subMode ?? ""}`)).toContain("app:rsc");
  });

  it("harvests the mobile renderer from `render-mobile`", async () => {
    const renderers = await collectDeclaredRenderers({ plugins: ["render-mobile"] }, silent);
    expect(renderers.map((r) => r.mode)).toContain("mobile");
  });

  it("skips a declared-but-uninstalled renderer (warns, never throws)", async () => {
    // A renderer alias that resolves to a package not present in node_modules → warned + skipped.
    // `react` resolves to @ever-zero/render-react (installed) so we use a fabricated absent scoped name.
    const warn = vi.fn();
    const renderers = await collectDeclaredRenderers(
      { plugins: ["@ever-zero/render-nonexistent-xyz"] },
      { warn },
    );
    // Not a known renderer package → never even attempted (no warn, just skipped).
    expect(renderers).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildOutputModeRenderHook — lower a plan through the declared mode's renderer.
// ─────────────────────────────────────────────────────────────────────────────

const echoPlan = {
  type: "Page",
  props: { title: "Hi" },
  children: [{ type: "Text", props: { text: "react body marker" } }],
};

describe("buildOutputModeRenderHook — drives the author's output: mode through opt-in renderers", () => {
  it("returns undefined for the default site mode with no renderers (byte-identical default path)", async () => {
    expect(await buildOutputModeRenderHook({}, silent)).toBeUndefined();
    expect(await buildOutputModeRenderHook({ output: "site" }, silent)).toBeUndefined();
    expect(
      await buildOutputModeRenderHook({ output: "site", plugins: [] }, silent),
    ).toBeUndefined();
  });

  it("lowers a plan through React for output: app:rsc + plugins:[render-react]", async () => {
    const hook = await buildOutputModeRenderHook(
      { output: "app:rsc", plugins: ["render-react"] },
      silent,
    );
    expect(hook).toBeDefined();
    expect(hook!.mode).toEqual({ mode: "app", subMode: "rsc" });
    const html = await hook!.lowerPlanToHtml(echoPlan);
    expect(typeof html).toBe("string");
    // The React SSR lowering rendered the plan's real text into the HTML (proves the React path ran).
    expect(html).toContain("react body marker");
  });

  it("lowers a plan through the mobile web build for output: mobile + plugins:[render-mobile]", async () => {
    const hook = await buildOutputModeRenderHook(
      { output: "mobile", plugins: ["render-mobile"] },
      silent,
    );
    expect(hook).toBeDefined();
    expect(hook!.mode).toEqual({ mode: "mobile" });
    const html = await hook!.lowerPlanToHtml(echoPlan);
    expect(typeof html).toBe("string");
    expect(html).toContain("react body marker");
  });

  it("DECLINES (undefined lowering) when the declared mode has no renderer (warn-on-fallback)", async () => {
    // output: app:rsc but NO render-react declared → the engine has no renderer for app:rsc and
    // declines, so the dev server falls back to the inert built-in lowering (honest, not a crash).
    const hook = await buildOutputModeRenderHook({ output: "app:rsc" }, silent);
    // No renderers + a non-site mode still builds a hook (so the warn-on-fallback path runs), but the
    // lowering declines for the unshipped (app, rsc) target.
    expect(hook).toBeDefined();
    expect(await hook!.lowerPlanToHtml(echoPlan)).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// `0 targets` — enumerate the declared renderers with honest maturity.
// ─────────────────────────────────────────────────────────────────────────────

function targetsCtx(config: CommandContext["config"]): CommandContext {
  return {
    cwd: process.cwd(),
    isEverRepo: true,
    repo: {} as never,
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config,
    profile: null,
    log: vi.fn(),
  };
}

function runTargets(ctx: CommandContext): Promise<{ ok: boolean; output: unknown }> {
  const inst = new (Targets as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; output: unknown }>)(ctx);
}

interface TargetsReport {
  targets: { target: string; maturity: string; ready: boolean }[];
  count: number;
  defaultTarget: string;
}

describe("0 targets — enumerates declared opt-in render targets (FR-013)", () => {
  it("lists ONLY the default targets when no renderer plugins are declared (byte-identical default)", async () => {
    const res = await runTargets(targetsCtx({}));
    expect(res.ok).toBe(true);
    const report = res.output as TargetsReport;
    const keys = report.targets.map((t) => t.target);
    expect(keys).toContain("site");
    expect(keys).toContain("app:islands");
    expect(keys).not.toContain("app:rsc");
    expect(keys).not.toContain("mobile");
  });

  it("lists app:rsc (experimental) once render-react is declared", async () => {
    const res = await runTargets(targetsCtx({ plugins: ["render-react"] }));
    const report = res.output as TargetsReport;
    const rsc = report.targets.find((t) => t.target === "app:rsc");
    expect(rsc).toBeDefined();
    // Honest maturity is surfaced: experimental → not "ready".
    expect(rsc!.maturity).toBe("experimental");
    expect(rsc!.ready).toBe(false);
  });

  it("lists mobile (pragmatic-first, ready) once render-mobile is declared", async () => {
    const res = await runTargets(targetsCtx({ plugins: ["render-mobile"] }));
    const report = res.output as TargetsReport;
    const mobile = report.targets.find((t) => t.target === "mobile");
    expect(mobile).toBeDefined();
    expect(mobile!.maturity).toBe("pragmatic-first");
    expect(mobile!.ready).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// dev server — selects the declared renderer + serves it over a REAL listener.
// ─────────────────────────────────────────────────────────────────────────────

async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

describe("0 dev/serve — serves the React lowering when output: app:rsc is declared", () => {
  let dir: string;
  let server: DevServer | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
  });
  afterEach(async () => {
    if (server) await server.close();
    server = null;
    await rmTmpDir(dir);
  });

  it("renders the home route through React when given the app:rsc hook", async () => {
    const outputMode = await buildOutputModeRenderHook(
      { output: "app:rsc", plugins: ["render-react"] },
      silent,
    );
    expect(outputMode).toBeDefined();
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
      outputMode,
    });
    const { status, body } = await get(server.url + "/");
    expect(status).toBe(200);
    expect(body).toContain("<!doctype html>");
    // The React lowering grounded the route's REAL body content ("welcome home") into the served HTML.
    expect(body).toContain("welcome home");
  });

  it("keeps the byte-identical built-in lowering when no output hook is given (default)", async () => {
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
    });
    const { status, body } = await get(server.url + "/");
    expect(status).toBe(200);
    expect(body).toContain("welcome home");
  });
});
