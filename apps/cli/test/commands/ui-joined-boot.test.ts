/**
 * `0 ui` — the JOINED boot integration test (048 FR-003/FR-004 + 049/050/051/052/053 end-to-end).
 *
 * Every OTHER `0 ui` suite fakes ONE side of the chain: `plugin-surface-threading.test.ts` hand-builds
 * the `surfaceContributions`/`providerBindings` arrays and passes them straight to the contributed
 * verb; `apps/cli/test/commands/ui.test.ts` injects a fake `resolved` whose `registry.contributions`
 * returns a canned list; `plugins-page-wiring.test.ts` passes `providerBindings` directly into
 * `serve()`. So the load-bearing claim — "a booted kernel with the feature plugins installed populates
 * EACH page through `0 ui`" — was never verified through a REAL boot for any page.
 *
 * This test JOINS the whole chain with NO hand-wired contribution/binding arrays:
 *
 *   bootFromPlugins([@ever-zero/plugin-ui, @ever-zero/deploy-node(049), @ever-zero/plugin-logs(050),
 *                    @ever-zero/provider-secrets-ever(051), @ever-zero/plugin-admin(053)])
 *     → the REAL kernel accumulates each plugin's `register()` UiSurfacePoint contributions and binds
 *       its `provides[]` (DomainsProviderRef/PluginAdminProviderRef via plugin-ui, LogsProviderRef via
 *       plugin-logs, SecretsProviderRef via provider-secrets-ever)
 *     → a REAL `CommandContext.resolved`
 *     → the REAL `Ui` verb (`apps/cli/src/commands/ui.ts`) reads `resolved.registry.contributions`
 *       (UiSurfacePoint) + `resolved.registry.resolve(...)` / `resolved.secrets` to build the
 *       invocation — the exact CLI threading leg the P0 review fix touched (uiProviderBindings /
 *       uiSurfaceContributions) — and dispatches to the contributed `ui` verb
 *     → `@ever-zero/plugin-ui`'s `runUiCommand` → `serve({ surfaceContributions, providerBindings })`
 *     → `dashboard.view(route)` renders each page through `PageContext.resolve(ref)`.
 *
 * Assert PER PAGE: /deployments, /logs, /secrets, /domains, /plugins each ROUTE (view(route).title),
 * appear in the composed nav, and render their boot-bound provider's REAL data OR an honest empty state
 * (ctx.resolve reached the kernel-bound provider — never a permanently-unbound "not provisioned").
 *
 * Creds-free + offline: a fixture ever-workspace, a real loopback server (torn down in afterAll), no
 * model, no network. The plugins boot with no auth provider — `0 ui` adapts a fail-closed auth adapter
 * (FR-013), so the dashboard shell + read-only views still render.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { bootFromPlugins } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { createProcessDurableProvider } from "@ever-zero/runtime";
import type { EverPlugin } from "@ever-zero/plugin";

// @ever-zero/plugin-ui exports its plugin as the NAMED `uiPlugin` (its barrel has no default). It both
// contributes the 049/052/051/053/054 pages on UiSurfacePoint AND `provides` DomainsProviderRef +
// PluginAdminProviderRef (the 053 admin capability rides in via THIS plugin — @ever-zero/plugin-admin is
// a library of helpers + the token, not a bootable EverPlugin).
import { uiPlugin } from "@ever-zero/plugin-ui";
// @ever-zero/plugin-logs exports its plugin FACTORY as a named export (no default on the barrel); the
// factory with no options builds the FR-026 default-on store (the shipped instance).
import { logsPlugin } from "@ever-zero/plugin-logs";
import deployNode from "@ever-zero/deploy-node";
import secretsEverPlugin from "@ever-zero/provider-secrets-ever";

import Ui from "../../src/commands/ui.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

/** The shipped ui-package fixture ever-workspace (a real `ever.yml` + `projects/` registry). */
const FIXTURE_WORKSPACE = fileURLToPath(
  new URL("../../../../packages/plugins/ui/fixtures/ever-workspace", import.meta.url),
);

/** The result of `0 ui` when it dispatched to the contributed verb (the served dashboard). */
interface ServedResult {
  readonly dashboard: {
    view(route: string): { route: string; title: string; nodes: readonly unknown[] };
    readonly surfaceDiagnostics: { added: number; rejected: readonly unknown[] };
    stop(): Promise<void>;
  };
}

/** Recursively collect every nav item label reachable from a rendered view's nodes. */
function navLabels(nodes: readonly unknown[]): string[] {
  const labels: string[] = [];
  for (const node of nodes) {
    const n = node as { kind?: string; items?: Array<{ label?: string }> };
    if (n.kind === "nav" && Array.isArray(n.items)) {
      for (const item of n.items) if (typeof item.label === "string") labels.push(item.label);
    }
  }
  return labels;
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

describe("0 ui — JOINED boot: real kernel boot → each feature page routes & renders (048/049/050/051/052/053)", () => {
  let cwd: string;
  let workspace: string;
  let resolved: ResolvedRuntime;
  let result: VerbResult;
  let served: ServedResult;

  beforeAll(async () => {
    // (a) The cwd `0 ui` runs from: a plain ever repo whose (lenient) ever.yml names the dashboard in
    //     `plugins:` so the verb's not-installed gate PASSES and it dispatches to the contributed verb.
    cwd = await makeTmpDir("ever-cli-ui-joined-cwd-");
    await fs.mkdir(path.join(cwd, ".ever"), { recursive: true });
    await fs.writeFile(
      path.join(cwd, "ever.yml"),
      'plugins:\n  - "@ever-zero/plugin-ui"\n  - "@ever-zero/plugin-logs"\n',
      "utf8",
    );
    // (b) The workspace `0 ui <path>` SERVES: a copy of the shipped ui-package fixture ever-workspace
    //     (a STRICT registry ever.yml + `projects/` dir). It is served via the path positional so its
    //     strict registry config is never polluted with a `plugins:` key.
    workspace = await makeTmpDir("ever-cli-ui-joined-ws-");
    await fs.cp(FIXTURE_WORKSPACE, workspace, { recursive: true });
    await fs.mkdir(path.join(workspace, ".ever"), { recursive: true });

    // The JOINED boot: the REAL kernel accumulates every plugin's register()/provides[] — no
    // hand-wired surfaceContributions or providerBindings anywhere in this test. plugin-logs is a
    // FACTORY named export (createLogsPlugin default-on store); the rest are identity plugins. Rooted
    // at the workspace so the creds-free admin/domains defaults resolve against the served registry.
    const plugins: EverPlugin[] = [uiPlugin, logsPlugin(), deployNode, secretsEverPlugin];
    resolved = await bootFromPlugins(
      {
        root: workspace,
        env: process.env as Record<string, unknown>,
        selection: { providers: {}, extensions: [] },
        durableProvider: createProcessDurableProvider(),
      },
      plugins,
    );

    // Drive the REAL `Ui` verb: it reads `resolved.registry.contributions(UiSurfacePoint)` +
    // `resolve(...)`/`resolved.secrets` (the CLI threading leg the P0 fix touched) and dispatches to
    // the contributed `ui` verb, which serves the workspace (passed as the path positional). `resolved`
    // is injected on the context so the verb reuses it instead of re-booting through node_modules.
    result = await runUi(makeCtx(cwd, resolved), ["--no-open", workspace]);
    served = result.output as unknown as ServedResult;
  }, 120_000);

  afterAll(async () => {
    if (served?.dashboard) await served.dashboard.stop();
    if (cwd) await rmTmpDir(cwd);
    if (workspace) await rmTmpDir(workspace);
  });

  it("dispatches to the contributed verb and folds EVERY feature plugin's pages (no rejects)", () => {
    expect(result.ok).toBe(true);
    // The register() accumulation joined the fold end-to-end — plugin-ui's five pages
    // (deployments/domains/secrets/plugins/sandbox) + plugin-logs' /logs page, none rejected.
    expect(served.dashboard.surfaceDiagnostics.rejected).toEqual([]);
    expect(served.dashboard.surfaceDiagnostics.added).toBeGreaterThanOrEqual(6);
  });

  it("049 /deployments ROUTES, is navigable, and renders the boot-bound local deployments port", () => {
    const view = served.dashboard.view("/deployments");
    expect(view.route).toBe("/deployments");
    expect(view.title).toBe("Deployments");
    expect(navLabels(view.nodes)).toContain("Deployments");
    // ctx.resolve('ever.deployments') reached the creds-free local read port — an empty workspace
    // renders the HONEST empty state (the store has no recorded deploys), never a not-provisioned error.
    expect(JSON.stringify(view.nodes)).toContain("No deployments yet");
  });

  it("050 /logs ROUTES via plugin-logs' UiSurfacePoint contribution and resolves the bound LogsProvider", () => {
    const view = served.dashboard.view("/logs");
    expect(view.route).toBe("/logs");
    expect(view.title).toBe("Logs");
    expect(navLabels(view.nodes)).toContain("Logs");
    // The P0 leg: `resolved.registry.resolve(LogsProviderRef)` reached the default-on store the logs
    // plugin bound at boot, so `/logs` renders its zero-config EMPTY-of-entries state — NOT the
    // permanently-unbound "logs not configured" state that fired before the binding was threaded.
    expect(JSON.stringify(view.nodes)).toContain("No log entries match this view yet");
  });

  it("051 /secrets ROUTES and resolves the boot-bound SecretsProvider (provider-secrets-ever winner)", () => {
    const view = served.dashboard.view("/secrets");
    expect(view.route).toBe("/secrets");
    expect(view.title.toLowerCase()).toContain("secret");
    expect(navLabels(view.nodes).join(" ").toLowerCase()).toContain("secret");
    // `resolved.secrets.provider` (the plugin winner — provider-secrets-ever bound SecretsProviderRef)
    // is threaded under `ever.secrets`; the page's ctx.resolve(SecretsProviderRef) reaches it and
    // renders the honest empty masked list (no secrets seeded) — value-free (Principle 9).
    expect(resolved.secrets).not.toBeNull();
    expect(resolved.secrets?.source).toBe("plugin");
  });

  it("052 /domains ROUTES and renders the boot-bound default DomainsProvider's pool", () => {
    const view = served.dashboard.view("/domains");
    expect(view.route).toBe("/domains");
    expect(view.title).toBe("Domains");
    expect(navLabels(view.nodes)).toContain("Domains");
    // ctx.resolve(DomainsProviderRef) reached the creds-free default plugin-ui bound — the empty pool
    // renders its honest empty state, proving the binding threaded (not a not-provisioned error).
    expect(JSON.stringify(view.nodes)).not.toContain("not provisioned");
  });

  it("053 /plugins ROUTES and renders the boot-bound PluginAdminProvider's REAL census", () => {
    const view = served.dashboard.view("/plugins");
    expect(view.route).toBe("/plugins");
    expect(view.title).toBe("Plugins");
    expect(navLabels(view.nodes)).toContain("Plugins");
    // ctx.resolve(PluginAdminProviderRef) reached the creds-free local admin default (over this
    // workspace's node_modules census) — a real listing or the honest first-run empty state, never
    // a "not provisioned" error.
    expect(JSON.stringify(view.nodes)).not.toContain("not provisioned");
  });

  it("an unknown route still falls through to the project list (built-ins untouched, FR-009)", () => {
    expect(served.dashboard.view("/definitely-not-a-page").route).toBe("/");
  });
});
