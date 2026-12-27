/**
 * `0 ui` — the optional dashboard command (FR-025; §71.5). The REAL `0 ui` verb is contributed at
 * runtime by `ever-plugin-ui` (installed via `0 add ui`); this core command gives a precise "install it
 * first" answer when the plugin is absent, and RESOLVES + INVOKES the kernel-contributed verb when it
 * is present. These tests assert the REAL `oneShot` path — it reads the on-disk `ever.yml` to decide:
 *
 *   - NOT-INSTALLED GATE: with no `ever-plugin-ui` (or `.../ui`) in `ever.yml` `plugins:`, it FAILS with
 *     exit code 2 and the typed `ui-plugin-not-installed` error + a `0 add ui` hint — it never opens
 *     anything (the dashboard is a runtime plugin, not a built-in);
 *   - CONTRIBUTED-VERB PRECEDENCE (P3): once `ever-plugin-ui` IS wired in `plugins:` AND the kernel
 *     resolved its `ui` `CommandContribution` on the `CommandPoint`, the command DISPATCHES to that
 *     contributed verb (pass through args + cwd) and returns its REAL result — proven here by injecting
 *     a fake resolved surface whose registry carries a spied `ui` contribution;
 *   - INSTALLED-FALLBACK SHAPE: installed but NO contributed `ui` verb resolved (package wired but not
 *     discoverable on disk, or the plugin degraded) ⇒ the historical `{ phase: "ui", opened: true }`
 *     dispatch shape (exit 0). The recognized package forms are the exact ones the gate accepts
 *     (`ever-plugin-ui` and any `…/ui` suffix).
 *
 * Creds-free + offline: the not-installed gate is a pure function of `ever.yml` (`requiresBoot = false`),
 * so the absent-plugin answer touches no kernel/model/network; the precedence tests inject the resolved
 * surface directly (no real boot), and the fallback tests run over a real tmp repo with no UI package.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import { CommandPoint, UiSurfacePoint } from "@ever-zero/plugin";
import type { CommandContribution, UiSurfaceContribution } from "@ever-zero/plugin";
import Ui, { parseUiArgs } from "../../src/commands/ui.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/**
 * A minimal fake of the kernel-resolved runtime that exposes ONLY the `registry.contributions(point)`
 * read `0 ui` uses to resolve the contributed verb (the real seam — `CommandPoint` on `ctx.resolved`).
 * `contributions` answers the supplied items for the `CommandPoint` id, the (optional) accumulated
 * `UiSurfacePoint` page contributions for `ever.ui-surface` (048 FR-003/FR-004), and `[]` otherwise.
 */
function makeResolvedWithContributions(
  items: readonly CommandContribution[],
  surfaceItems: readonly UiSurfaceContribution[] = [],
  providerBindings?: Readonly<Record<string, unknown>>,
): CommandContext["resolved"] {
  const registry = {
    contributions(point: { id: string }): readonly unknown[] {
      if (point.id === CommandPoint.id) return items;
      if (point.id === UiSurfacePoint.id) return surfaceItems;
      return [];
    },
    // The provider-resolution read `0 ui` uses to thread page-provider bindings (052 FR-020): an
    // unbound ref THROWS exactly like the kernel registry, so the fail-soft omission is exercised.
    resolve(ref: { id: string }): unknown {
      if (providerBindings && ref.id in providerBindings) return providerBindings[ref.id];
      throw new Error(`no provider bound for "${ref.id}"`);
    },
  };
  return { registry } as unknown as CommandContext["resolved"];
}

/**
 * A real CommandContext bound to `dir`. `0 ui` reads `cwd` (via readEverYml) + `resolved` (the
 * contributed-verb surface). `resolved` defaults to null (the lazy-boot path); a test injects a fake
 * resolved surface to drive the contributed-verb precedence without a real kernel boot.
 */
function makeCtx(dir: string, resolved: CommandContext["resolved"] = null): CommandContext {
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
  };
}

/** Instantiate the REAL `Ui` verb and run its `oneShot` against `ctx` (no oclif plumbing). */
function runUi(ctx: CommandContext): Promise<VerbResult> {
  const inst = new (Ui as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

describe("0 ui — the optional-dashboard shim reads ever.yml to gate the dashboard plugin (FR-025)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-ui-");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("does NOT require a kernel boot (read-only shim — a pure function of ever.yml)", () => {
    // The shim must never boot the kernel: it only inspects ever.yml to give the install-it answer.
    const inst = new (Ui as never as { new (a: unknown[], b: unknown): { requiresBoot: boolean } })([], {});
    expect(inst.requiresBoot).toBe(false);
  });

  it("aliases / shape: the verb declares its install hint in summary + description (discoverable)", () => {
    // The shim's whole reason to exist is the precise 'install it first' answer — it is documented.
    expect(Ui.summary.toLowerCase()).toContain("dashboard");
    expect(Ui.description).toContain("0 add ui");
  });

  describe("NOT-INSTALLED gate — ever-plugin-ui absent ⇒ exit 2, never opens anything", () => {
    it("fails with exit code 2 + the typed ui-plugin-not-installed error and a `0 add ui` hint", async () => {
      await makeEverRepo(dir, "plugins: []\n"); // an Ever Zero repo with NO dashboard plugin wired.
      const result = await runUi(makeCtx(dir));

      expect(result.ok).toBe(false);
      expect(result.exitCode).toBe(2);
      const out = result.output as { error: string; hint: string };
      expect(out.error).toBe("ui-plugin-not-installed");
      expect(out.hint).toContain("0 add ui");
      // It NEVER reports the dashboard as opened when the plugin is absent.
      expect((result.output as { opened?: unknown }).opened).toBeUndefined();
      expect(result.commit).toBeUndefined();
    });

    it("does not mistake an unrelated plugin (deploy-vercel) for the dashboard plugin", async () => {
      await makeEverRepo(dir, "plugins:\n  - deploy-vercel\n  - kit-html\n");
      const result = await runUi(makeCtx(dir));
      expect(result.ok).toBe(false);
      expect(result.exitCode).toBe(2);
      expect((result.output as { error: string }).error).toBe("ui-plugin-not-installed");
    });
  });

  describe("INSTALLED-FALLBACK — wired but NO contributed `ui` verb resolved ⇒ { phase: 'ui', opened: true }", () => {
    // When the gate sees the plugin wired but the resolved surface carries NO `ui` contribution (the
    // package is not discoverable on disk, or it degraded at boot), the command preserves the historical
    // dispatch shape. Driven here with an EMPTY-contributions resolved surface so the branch is exact +
    // deterministic (no real boot), proving "surface LACKS the verb ⇒ fallback shape" (strictly additive).
    const emptyResolved = (): CommandContext["resolved"] => makeResolvedWithContributions([]);

    it("succeeds (exit 0) with the fallback shape when `ever-plugin-ui` is in plugins:", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const result = await runUi(makeCtx(dir, emptyResolved()));

      expect(result.ok).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.output).toEqual({ phase: "ui", opened: true });
    });

    it("also recognizes a package form whose name ends in `/ui` (the gate's second accepted form)", async () => {
      // The gate accepts the literal `ever-plugin-ui` OR any package whose name ENDS IN `/ui`.
      // (Scoped names start with `@`, a YAML reserved indicator, so they must be quoted in ever.yml.)
      await makeEverRepo(dir, 'plugins:\n  - "@scope/ui"\n');
      const result = await runUi(makeCtx(dir, emptyResolved()));
      expect(result.ok).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.output).toEqual({ phase: "ui", opened: true });
    });

    it("recognizes the dashboard plugin even among several other wired plugins", async () => {
      await makeEverRepo(dir, "plugins:\n  - kit-html\n  - ever-plugin-ui\n  - deploy-vercel\n");
      const result = await runUi(makeCtx(dir, emptyResolved()));
      expect(result.ok).toBe(true);
      expect((result.output as { phase: string; opened: boolean }).phase).toBe("ui");
      expect((result.output as { opened: boolean }).opened).toBe(true);
    });

    it("recognizes the CANONICAL scoped `@ever-zero/plugin-ui` that `0 add ui` actually writes (regression)", async () => {
      // `0 add ui` resolves the catalog name `@ever-zero/plugin-ui` and wires THAT into ever.yml. The gate
      // previously matched only `ever-plugin-ui` / `…/ui`, so `@ever-zero/plugin-ui` (ends in `-ui`, not `/ui`)
      // was misread as not-installed and `0 ui` failed right after a successful `0 add ui`.
      await makeEverRepo(dir, 'plugins:\n  - "@ever-zero/plugin-ui"\n');
      const result = await runUi(makeCtx(dir, emptyResolved()));
      expect(result.ok).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.output).toEqual({ phase: "ui", opened: true });
    });

    it("also recognizes the short `ui` alias and any-scope `…/plugin-ui`", async () => {
      for (const entry of ["ui", "@acme/plugin-ui"]) {
        await makeEverRepo(dir, `plugins:\n  - "${entry}"\n`);
        const result = await runUi(makeCtx(dir, emptyResolved()));
        expect(result.ok, `entry=${entry}`).toBe(true);
        expect(result.exitCode, `entry=${entry}`).toBe(0);
      }
    });
  });

  describe("CONTRIBUTED-VERB PRECEDENCE (P3) — wired + the `ui` CommandPoint contribution resolved ⇒ invoke it", () => {
    it("RESOLVES + INVOKES the contributed `ui` verb and returns its REAL result (not the fallback)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      // The dashboard verb the kernel contributed on CommandPoint — a spied `run` returning a real result.
      const served = { dashboard: { url: "http://localhost:7017" }, authenticated: false, browserOpened: false };
      const run = vi.fn(async () => served);
      const contribution: CommandContribution = { name: "ui", run };
      const ctx = makeCtx(dir, makeResolvedWithContributions([contribution]));

      const result = await runUi(ctx);

      // PRECEDENCE: the contributed verb was invoked exactly once, and its REAL result is returned —
      // NOT the `{ phase: "ui", opened: true }` fallback shape.
      expect(run).toHaveBeenCalledTimes(1);
      expect(result.ok).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.output).toEqual(served);
      expect(result.output).not.toEqual({ phase: "ui", opened: true });
    });

    it("passes the cwd + parsed args through to the contributed verb's invocation", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      const ctx = makeCtx(dir, makeResolvedWithContributions([{ name: "ui", run }]));

      await runUi(ctx);

      // The contributed verb receives a single invocation object carrying the cwd (its workspace root).
      // The unit harness drives `oneShot` with no argv, so `args` is the empty (cwd-implicit) projection.
      expect(run).toHaveBeenCalledTimes(1);
      const invocation = run.mock.calls[0]![0] as { cwd: string; args: Record<string, unknown> };
      expect(invocation.cwd).toBe(dir);
      expect(invocation.args).toEqual({});
      // With ZERO UiSurfacePoint contributors the field is OMITTED — the invocation stays
      // byte-identical to before the 048 threading (FR-009).
      expect("surfaceContributions" in invocation).toBe(false);
    });

    it("threads kernel-accumulated UiSurfacePoint page contributions into the invocation (048 FR-003/FR-004)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      // A page ANOTHER plugin contributed via reg.get(UiSurfacePoint).add(...) at kernel boot.
      const contribution: UiSurfaceContribution = {
        plugin: "@ever-zero/deploy-node",
        pages: [
          {
            id: "deployments",
            route: "/deployments",
            title: "Deployments",
            nav: { group: "Deploy", label: "Deployments" },
            tier: "cached",
            project: () => ({ route: "/deployments", title: "Deployments", tier: "cached", nodes: [] }),
          },
        ],
      };
      const ctx = makeCtx(
        dir,
        makeResolvedWithContributions([{ name: "ui", run }], [
          contribution,
          // A malformed item on the accumulator is DROPPED before it reaches the verb (fold safety).
          { bogus: true } as unknown as UiSurfaceContribution,
        ]),
      );

      await runUi(ctx);

      expect(run).toHaveBeenCalledTimes(1);
      const invocation = run.mock.calls[0]![0] as {
        surfaceContributions?: readonly UiSurfaceContribution[];
      };
      // The well-formed contribution reaches the contributed verb (→ serve({ surfaceContributions })).
      expect(invocation.surfaceContributions).toEqual([contribution]);
    });

    it("threads the boot-resolved `ever.domains` provider binding into the invocation (052 FR-018/FR-020)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      // The provider a plugin bound behind `ever.domains` at boot (e.g. @ever-zero/plugin-ui's
      // creds-free default, 052 FR-018) — the Domains page's ctx.resolve must reach THIS instance.
      const domainsProvider = { list: async () => [], listSnapshot: () => [] };
      const ctx = makeCtx(
        dir,
        makeResolvedWithContributions([{ name: "ui", run }], [], { "ever.domains": domainsProvider }),
      );

      await runUi(ctx);

      expect(run).toHaveBeenCalledTimes(1);
      const invocation = run.mock.calls[0]![0] as {
        providerBindings?: Readonly<Record<string, unknown>>;
      };
      // The SAME bound instance reaches the contributed verb (→ serve({ providerBindings }) →
      // the page's ctx.resolve(DomainsProviderRef)) — never a permanently-unbound empty state.
      expect(invocation.providerBindings).toEqual({ "ever.domains": domainsProvider });
      expect(invocation.providerBindings!["ever.domains"]).toBe(domainsProvider);
    });

    it("threads the boot-resolved `ever.logs` provider binding into the invocation (050 FR-026/FR-027)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      // The provider @ever-zero/plugin-logs bound behind `ever.logs` at boot (the default-on store) —
      // the Logs page's ctx.resolve(LogsProviderRef) must reach THIS instance, not the unbound
      // "logs not configured" empty state (the P0 gap: /logs always rendered empty without this).
      const logsProvider = { query: async () => [], tail: async function* () {} };
      const ctx = makeCtx(
        dir,
        makeResolvedWithContributions([{ name: "ui", run }], [], { "ever.logs": logsProvider }),
      );

      await runUi(ctx);

      expect(run).toHaveBeenCalledTimes(1);
      const invocation = run.mock.calls[0]![0] as {
        providerBindings?: Readonly<Record<string, unknown>>;
      };
      // The SAME bound instance reaches the contributed verb (→ serve({ providerBindings }) →
      // the Logs page's ctx.resolve(LogsProviderRef)) so a zero-config `0 ui` → /logs is populated.
      expect(invocation.providerBindings).toEqual({ "ever.logs": logsProvider });
      expect(invocation.providerBindings!["ever.logs"]).toBe(logsProvider);
    });

    it("threads the boot-resolved `ever.secrets` provider binding via `resolved.secrets.provider` (051 FR-020)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      // The 051 secrets binding is threaded from `resolved.secrets.provider` (the boot-resolved
      // winner — plugin > opts > env, FR-002), NOT via registry.resolve like the other pages. Stub
      // it directly to exercise that specific branch (ui.ts:310-311) at the CLI layer.
      const secretsProvider = { list: async () => [] };
      const resolved = makeResolvedWithContributions([{ name: "ui", run }]);
      (resolved as unknown as { secrets?: unknown }).secrets = {
        provider: secretsProvider,
        source: "plugin",
      };
      const ctx = makeCtx(dir, resolved);

      await runUi(ctx);

      expect(run).toHaveBeenCalledTimes(1);
      const invocation = run.mock.calls[0]![0] as {
        providerBindings?: Readonly<Record<string, unknown>>;
      };
      // The SAME instance reaches the Ever Zero Secrets page's ctx.resolve(SecretsProviderRef).
      expect(invocation.providerBindings!["ever.secrets"]).toBe(secretsProvider);
    });

    it("OMITS providerBindings when the registry binds no `ever.domains` (fail-soft, FR-020)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      const run = vi.fn(async () => ({ ok: true }));
      // No bindings map ⇒ the fake registry's resolve THROWS for every ref (the kernel's unbound
      // behaviour) ⇒ the field is omitted and the invocation stays byte-identical (additive).
      const ctx = makeCtx(dir, makeResolvedWithContributions([{ name: "ui", run }]));

      await runUi(ctx);

      const invocation = run.mock.calls[0]![0] as Record<string, unknown>;
      expect("providerBindings" in invocation).toBe(false);
    });

    it("ignores a same-named contribution that has no callable `run` (degrades to the fallback)", async () => {
      await makeEverRepo(dir, "plugins:\n  - ever-plugin-ui\n");
      // A malformed `ui` contribution (no `run`) must NOT be dispatched — the command degrades safely.
      const ctx = makeCtx(dir, makeResolvedWithContributions([{ name: "ui" } as CommandContribution]));
      const result = await runUi(ctx);
      expect(result.ok).toBe(true);
      expect(result.output).toEqual({ phase: "ui", opened: true });
    });

    it("does NOT invoke the contributed `ui` verb when the plugin is NOT wired (gate wins first)", async () => {
      // Even if a `ui` contribution were somehow present on the surface, the not-installed gate runs
      // FIRST: an absent ever.yml entry ⇒ exit 2, and the contributed verb is never reached.
      await makeEverRepo(dir, "plugins: []\n");
      const run = vi.fn(async () => ({ ok: true }));
      const ctx = makeCtx(dir, makeResolvedWithContributions([{ name: "ui", run }]));

      const result = await runUi(ctx);

      expect(run).not.toHaveBeenCalled();
      expect(result.ok).toBe(false);
      expect(result.exitCode).toBe(2);
      expect((result.output as { error: string }).error).toBe("ui-plugin-not-installed");
    });
  });

  describe("parseUiArgs — projects residual argv into the contributed verb's args", () => {
    it("lifts the workspace path, --port (both forms), and --no-open; ignores unknown tokens", () => {
      expect(parseUiArgs([])).toEqual({});
      expect(parseUiArgs(["./workspace"])).toEqual({ path: "./workspace" });
      expect(parseUiArgs(["--port", "8080"])).toEqual({ port: 8080 });
      expect(parseUiArgs(["--port=9001"])).toEqual({ port: 9001 });
      expect(parseUiArgs(["./ws", "--port", "7100", "--no-open"])).toEqual({
        path: "./ws",
        port: 7100,
        noOpen: true,
      });
      // Only the FIRST bare positional is the path; an unknown flag is ignored (forward-only).
      expect(parseUiArgs(["./a", "./b", "--unknown"])).toEqual({ path: "./a" });
    });

    it("lifts --project (both forms) for single-project mode (0 ui --project <repo>)", () => {
      expect(parseUiArgs(["--project", "github:acme/jobs"])).toEqual({
        project: "github:acme/jobs",
      });
      expect(parseUiArgs(["--project=acme/jobs"])).toEqual({ project: "acme/jobs" });
      expect(parseUiArgs(["--project", "gitlab:a/b", "--no-open"])).toEqual({
        project: "gitlab:a/b",
        noOpen: true,
      });
    });
  });
});
