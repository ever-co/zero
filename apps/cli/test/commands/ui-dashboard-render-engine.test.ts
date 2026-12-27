/**
 * `0 ui` — the KERNEL-RESOLVED dashboard render engine (019 FR-017/FR-018) end-to-end.
 *
 * The dashboard's request-time render engine is now a genuinely KERNEL-RESOLVED, swappable provider
 * behind the DEDICATED `DashboardRenderEngineRef` (`ever.dashboard-render`) token — DISTINCT from
 * kit-html's `RenderEngineRef` (`ever.render`), which lowers a different (app `UIPlan`) catalog. This
 * test JOINS the real chain with NO hand-wired engine argument anywhere:
 *
 *   bootFromPlugins([@ever-zero/plugin-ui, spyEnginePlugin(provides DashboardRenderEngineRef)])
 *     → the REAL kernel binds the spy engine behind `ever.dashboard-render`
 *     → a REAL `CommandContext.resolved`
 *     → the REAL `Ui` verb (`apps/cli/src/commands/ui.ts`) resolves `DashboardRenderEngineRef` via the
 *       guarded `resolved.registry.resolve(...)` (the exact `uiDashboardRenderEngine` leg this feature
 *       added) and threads it into the invocation
 *     → `@ever-zero/plugin-ui`'s `runUiCommand` selects it (precedence: host-explicit > kernel-resolved >
 *       native `createDashboardEngine`) as the served `renderEngine`
 *     → a REAL `dashboard.dispatch('/?t=<token>')` renders THROUGH the spy engine.
 *
 * Assert: the served HTML carries the spy engine's marker (the render went THROUGH the resolved
 * provider), AND — with NO plugin providing the token — the native `createDashboardEngine` still
 * renders a valid dashboard (the honest fallback floor). Both cases fail-before / pass-after: the
 * token `DashboardRenderEngineRef` did not exist before this feature, so the CLI could not resolve or
 * thread it and the served bytes were always the native default.
 *
 * Creds-free + offline: a fixture ever-workspace, a real loopback server (torn down per case), no
 * model, no network. Boots with no auth provider — `0 ui` adapts a fail-closed adapter (FR-013).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { bootFromPlugins } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { createProcessDurableProvider } from "@ever-zero/runtime";
import { DashboardRenderEngineRef, definePlugin } from "@ever-zero/plugin";
import type { EverPlugin } from "@ever-zero/plugin";
import { uiPlugin } from "@ever-zero/plugin-ui";

import Ui from "../../src/commands/ui.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

/** The shipped ui-package fixture ever-workspace (a real `ever.yml` + `projects/` registry). */
const FIXTURE_WORKSPACE = fileURLToPath(
  new URL("../../../../packages/plugins/ui/fixtures/ever-workspace", import.meta.url),
);

/** The `0 ui` result: the served dashboard. Its `url` is a REAL loopback URL carrying the token. */
interface ServedResult {
  readonly dashboard: {
    /** The loopback URL (127.0.0.1:<port>/?t=<token>) — a real HTTP GET against it renders a view. */
    readonly url: string;
    stop(): Promise<void>;
  };
}

/**
 * A MARKED spy dashboard engine — a `RenderEngine`-shaped provider that records the IR it received
 * and returns a distinct marked HTML body, so a real GET served THROUGH it is unmistakable. The
 * `render(ir, opts)` signature is the same loose `@ever-zero/core` seam `DashboardRenderEngineRef` selects.
 */
function spyDashboardEngine(): {
  readonly calls: unknown[][];
  readonly engine: { render(ir: readonly unknown[], opts: unknown): string };
} {
  const calls: unknown[][] = [];
  return {
    calls,
    engine: {
      render(ir: readonly unknown[]): string {
        calls.push([...ir]);
        return `<!doctype html><html><body data-engine="spy-dashboard" data-call="${calls.length}"></body></html>`;
      },
    },
  };
}

/** A EverPlugin that `provides` the spy engine behind `DashboardRenderEngineRef` (the swap seam). */
function spyEnginePlugin(engine: { render(ir: readonly unknown[], opts: unknown): unknown }): EverPlugin {
  return definePlugin({
    name: "@ever-test/spy-dashboard-engine",
    provides: [{ ref: DashboardRenderEngineRef, impl: () => engine }],
  });
}

/** A real CommandContext bound to `dir` carrying the REAL kernel-booted `resolved`. */
function makeCtx(dir: string, resolved: ResolvedRuntime): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  } as unknown as CommandContext;
}

/** Instantiate the REAL `Ui` verb and run its `oneShot` (no oclif plumbing) over `argv`. */
function runUi(ctx: CommandContext, argv: readonly string[]): Promise<VerbResult> {
  const inst = new (Ui as never as {
    new (a: unknown[], b: unknown): Record<string, unknown>;
  })([...argv], {});
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

/** Boot a real kernel over `plugins`, rooted at a fresh copy of the fixture workspace. */
async function bootWith(plugins: EverPlugin[]): Promise<{ workspace: string; resolved: ResolvedRuntime }> {
  const workspace = await makeTmpDir("ever-cli-ui-render-engine-ws-");
  await fs.cp(FIXTURE_WORKSPACE, workspace, { recursive: true });
  await fs.mkdir(path.join(workspace, ".ever"), { recursive: true });
  const resolved = await bootFromPlugins(
    {
      root: workspace,
      env: process.env as Record<string, unknown>,
      selection: { providers: {}, extensions: [] },
      durableProvider: createProcessDurableProvider(),
    },
    plugins,
  );
  return { workspace, resolved };
}

/** The cwd `0 ui` runs from: a plain ever repo naming the dashboard so the not-installed gate passes. */
async function makeCwd(): Promise<string> {
  const cwd = await makeTmpDir("ever-cli-ui-render-engine-cwd-");
  await fs.mkdir(path.join(cwd, ".ever"), { recursive: true });
  await fs.writeFile(path.join(cwd, "ever.yml"), 'plugins:\n  - "@ever-zero/plugin-ui"\n', "utf8");
  return cwd;
}

/** GET the served dashboard URL over the REAL loopback binding (the token gate rides in the url). */
async function getServed(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

describe("0 ui — kernel-resolved dashboard render engine (019 FR-017/FR-018)", () => {
  const cleanups: string[] = [];
  let served: ServedResult | undefined;

  afterEach(async () => {
    if (served?.dashboard) await served.dashboard.stop();
    served = undefined;
    for (const dir of cleanups.splice(0)) await rmTmpDir(dir);
  });

  it("a plugin that provides DashboardRenderEngineRef swaps the served render — the GET goes THROUGH the spy engine", async () => {
    const spy = spyDashboardEngine();
    const cwd = await makeCwd();
    cleanups.push(cwd);
    const { workspace, resolved } = await bootWith([uiPlugin, spyEnginePlugin(spy.engine)]);
    cleanups.push(workspace);

    // The REAL Ui verb resolves DashboardRenderEngineRef off `resolved.registry` and threads it down.
    const result = await runUi(makeCtx(cwd, resolved), ["--no-open", workspace]);
    expect(result.ok).toBe(true);
    served = result.output as unknown as ServedResult;

    // A real GET (token-gated via the url) is served THROUGH the resolved spy engine — marker in body.
    const res = await getServed(served.dashboard.url);
    expect(res.status).toBe(200);
    expect(res.body).toContain('data-engine="spy-dashboard"');
    // The engine RECEIVED the dashboard's DashboardNode IR — proving the render routed through it.
    expect(spy.calls.length).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("with NO plugin providing the token, the native createDashboardEngine renders the dashboard (the honest floor)", async () => {
    const cwd = await makeCwd();
    cleanups.push(cwd);
    const { workspace, resolved } = await bootWith([uiPlugin]);
    cleanups.push(workspace);

    // No DashboardRenderEngineRef provider bound → `uiDashboardRenderEngine` resolves nothing → the
    // ui-command falls back to the native `createDashboardEngine` (never a hard-fail on the unbound ref).
    const result = await runUi(makeCtx(cwd, resolved), ["--no-open", workspace]);
    expect(result.ok).toBe(true);
    served = result.output as unknown as ServedResult;

    const res = await getServed(served.dashboard.url);
    expect(res.status).toBe(200);
    // The native engine produced the served bytes — a genuine inert-HTML dashboard, NOT the spy marker.
    expect(res.body).not.toContain('data-engine="spy-dashboard"');
    expect(res.body).toContain("<!doctype html>");
    expect(res.body).toContain('data-route="/"');
    // And it is a real dashboard projection of the fixture registry (the project-list content).
    expect(res.body.toLowerCase()).toContain("projects");
  }, 120_000);
});
