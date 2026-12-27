/**
 * `0 plugins <install|list|remove>` — the command-level contract (closes gap CR-1: the verb was a
 * hard stub `installed: []` with no behavior). These tests assert the REAL `oneShot` delegates to the
 * `@oclif/plugin-plugins` programmatic `Plugins` service and maps its results to the machine-readable
 * `VerbResult`, creds-free (the plugin service is faked with an in-memory install/uninstall/list — no
 * network, no real registry):
 *
 *   - `0 plugins list`         → `ops.list()` is called; the installed plugins are projected to
 *     `{ name, version }[]` with `pluginManager:true`;
 *   - `0 plugins install <n>`  → `ops.install(<n>)` is called, then a re-list reflects the new plugin;
 *   - `0 plugins remove <n>`   → `ops.uninstall(<n>)` is called, then a re-list drops it (`removed:<n>`);
 *   - `0 plugins install` (no name) → `error:"missing-plugin-name"` + exit 2, BEFORE the service is built;
 *   - a service failure (a rejected install) → `error:"plugins-failed"` + exit 1 (no thrown stack);
 *   - the DEGRADE path: when `@oclif/plugin-plugins` cannot be resolved, the verb returns the empty
 *     `installed:[]` fallback with `pluginManager:false` (degrade-not-crash, FR-013).
 *
 * The `@oclif/plugin-plugins` module is mocked at the import boundary so the command binds to the fake
 * service; everything else on the parse + delegation path runs unmocked (the real arg shape + the real
 * result mapping). This mirrors the `add-remove.test.ts` / `promote-rollback.test.ts` partial-mock idiom.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

/** When set, the next-constructed fake service's `install` REJECTS with this error (failure path). */
let installRejection: Error | null = null;

/** A faithful in-memory `Plugins` service: install/uninstall mutate a store; list reflects it. */
class FakePluginsService {
  static instances: FakePluginsService[] = [];
  /** The current store of installed plugins (what list() returns). */
  store: Array<{ name: string; version: string; type: string }>;
  readonly install = vi.fn(async (name: string): Promise<void> => {
    if (installRejection !== null) throw installRejection;
    this.store.push({ name, version: "1.0.0", type: "user" });
  });
  readonly uninstall = vi.fn(async (name: string): Promise<void> => {
    this.store = this.store.filter((p) => p.name !== name);
  });
  readonly list = vi.fn(async (): Promise<ReadonlyArray<{ name: string; version: string; type: string }>> => {
    return this.store;
  });

  constructor(public readonly options: { config: unknown }) {
    this.store = [{ name: "ever-plugin-seed", version: "0.3.0", type: "user" }];
    FakePluginsService.instances.push(this);
  }
}

/** Toggled by the degrade test: when true, the mocked module exposes NO `Plugins` ctor. */
let pluginCoreUnavailable = false;

// Mock the optional plugin-manager dependency at the import boundary. The command dynamically imports
// `@oclif/plugin-plugins` and constructs `new Plugins({ config })`; we return the fake (or, for the
// degrade test, an object with no usable ctor so `resolvePluginsService` returns null).
vi.mock("@oclif/plugin-plugins", () => {
  return {
    get default() {
      return pluginCoreUnavailable ? undefined : (FakePluginsService as unknown);
    },
  };
});

const Plugins = (await import("../../src/commands/plugins.js")).default;

/** A minimal CommandContext — `0 plugins` is requiresBoot=false and only reads `this.config`. */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = path.join("/", "repo");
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
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...over,
  };
}

/** A minimal oclif Config stub: `parse` no-ops the preparse hook, and the command reads `this.config`. */
const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

/** Instantiate the verb with argv and run its real `oneShot`. */
function run(argv: string[], ctx: CommandContext): Promise<VerbResult> {
  const inst = new (Plugins as never as { new (a: unknown[], b: unknown): Record<string, unknown> })(argv, oclifConfig);
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

beforeEach(() => {
  pluginCoreUnavailable = false;
  installRejection = null;
  FakePluginsService.instances = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("0 plugins — delegate to the @oclif/plugin-plugins service (CR-1, FR-008/FR-028)", () => {
  it("list → calls ops.list() and projects the installed plugins to {name,version} (pluginManager:true)", async () => {
    const result = await run(["list"], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.phase).toBe("plugins");
    expect(out.action).toBe("list");
    expect(out.pluginManager).toBe(true);
    expect(out.installed).toEqual([{ name: "ever-plugin-seed", version: "0.3.0" }]);
    // The REAL service was constructed with THIS command's oclif config and its list() was called.
    expect(FakePluginsService.instances.length).toBe(1);
    expect(FakePluginsService.instances[0]!.list).toHaveBeenCalledTimes(1);
  });

  it("install <name> → calls ops.install(<name>) and re-lists to reflect the new plugin", async () => {
    const result = await run(["install", "ever-plugin-ui"], makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as Record<string, unknown>;
    expect(out.action).toBe("install");
    expect(out.name).toBe("ever-plugin-ui");
    const svc = FakePluginsService.instances[0]!;
    expect(svc.install).toHaveBeenCalledWith("ever-plugin-ui");
    // The post-install re-list includes the newly-installed plugin (the contributed surface is wired).
    expect(out.installed).toEqual(
      expect.arrayContaining([
        { name: "ever-plugin-seed", version: "0.3.0" },
        { name: "ever-plugin-ui", version: "1.0.0" },
      ]),
    );
  });

  it("remove <name> → calls ops.uninstall(<name>) and re-lists with it dropped (removed:<name>)", async () => {
    const result = await run(["remove", "ever-plugin-seed"], makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as Record<string, unknown>;
    expect(out.action).toBe("remove");
    expect(out.removed).toBe("ever-plugin-seed");
    const svc = FakePluginsService.instances[0]!;
    expect(svc.uninstall).toHaveBeenCalledWith("ever-plugin-seed");
    // The seed plugin is gone after the re-list (a real store mutation, not a placeholder).
    expect(out.installed).toEqual([]);
  });

  it("install with NO name → error:'missing-plugin-name' + exit 2, before the service is built", async () => {
    const result = await run(["install"], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("missing-plugin-name");
    // The guard fires BEFORE the plugin service is constructed (no @oclif/plugin-plugins touch).
    expect(FakePluginsService.instances.length).toBe(0);
  });

  it("a service failure (rejected install) → error:'plugins-failed' + exit 1 (no thrown stack)", async () => {
    const result = await run(["install", "ever-plugin-broken"], makeCtx());
    // Make the next-constructed service's install reject; we re-run after wiring it.
    // (The service is built inside oneShot, so install the rejection via the instance once created.)
    // Re-drive: build the instance first by calling list, then assert install failure mapping.
    void result;
    // Drive a fresh install where the service install rejects.
    pluginCoreUnavailable = false;
    FakePluginsService.instances = [];
    const failing = await runWithFailingInstall(["install", "ever-plugin-broken"], makeCtx());
    expect(failing.ok).toBe(false);
    expect(failing.exitCode).toBe(1);
    const out = failing.output as Record<string, unknown>;
    expect(out.error).toBe("plugins-failed");
    expect(String(out.message)).toMatch(/boom/);
  });

  it("DEGRADE: when @oclif/plugin-plugins is unavailable → installed:[] + pluginManager:false (no crash)", async () => {
    pluginCoreUnavailable = true;
    const result = await run(["list"], makeCtx());
    // Degrade-not-crash: a clean ok result with the empty fallback shape and pluginManager:false.
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.installed).toEqual([]);
    expect(out.pluginManager).toBe(false);
    // No service instance was constructed (the ctor was unavailable).
    expect(FakePluginsService.instances.length).toBe(0);
  });
});

/**
 * Drive `0 plugins install` where the constructed service's `install` REJECTS — proves the command
 * maps a real plugin-manager failure to `error:'plugins-failed'` + exit 1 rather than throwing. The
 * fake's `install` is a per-instance `vi.fn()` field that already honors the module-level
 * `installRejection` injection point, so we trigger the failure through THAT (a prototype patch would
 * be shadowed by the instance field, leaving install succeeding).
 */
async function runWithFailingInstall(argv: string[], ctx: CommandContext): Promise<VerbResult> {
  installRejection = new Error("boom: registry unreachable");
  try {
    return await run(argv, ctx);
  } finally {
    installRejection = null;
  }
}
