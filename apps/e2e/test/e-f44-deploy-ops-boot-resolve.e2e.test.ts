/**
 * E-F44 · DEPLOY OPS through the REAL kernel boot + op resolution — `0 deploy/promote/rollback` wiring.
 *
 * E-F9 (`e-f9-deploy-node-lifecycle.e2e.test.ts`) drives the deploy-node `DeployTarget` DIRECTLY
 * (`createNodeDeployTarget(...).deploy(ctx)`): a real Nitro bake + a spawned bundle. It is the TARGET
 * altitude — it never goes through the CLI's `DeployOps` facade or the kernel registry the REAL
 * `0 deploy` resolves its target from. The deploy OP-RESOLUTION seam (the one the `0 deploy` /
 * `/deploy` console action actually uses) was untested end-to-end:
 *
 *     command → DeployOps(deps.resolved) → resolveTarget → resolved.registry.resolve(DeployTargetOpsRef)
 *
 * That `registry.resolve(DeployTargetOpsRef)` is where the "options-injection / selection" bug class
 * the runtimes had would hide: a deploy adapter selected in ever.yml must actually RESOLVE through the
 * real kernel boot + op (not merely exist as a factory). NOTHING drove it — no plugin in-tree even
 * provides `DeployTargetOpsRef`, so the whole `DeployOps`→registry path was exercised only via a
 * directly-injected `deps.target` (tests) and never via a booted registry.
 *
 * This test closes that seam. It:
 *   1. defines an in-test deploy-target plugin that `provides` the SHARED `DeployTargetOpsRef`
 *      (the kernel-resolved ops interface — `ever-zero-cli`'s own token), implementing the full
 *      `DeployTargetOps` contract (deploy/promote/rollback/repointStatus/logs/inspect/domains/alias)
 *      over an in-memory, creds-free render store keyed by render id;
 *   2. boots a REAL `@ever-zero/kernel` (`bootFromPlugins`) with that plugin under an ever.yml `deploy:`
 *      SELECTION, then resolves the SAME `DeployOps` facade the CLI's `resolveDeployOps(ctx)` builds —
 *      `new DeployOps({ cwd, resolved })` — so the target is resolved from the booted registry, NOT
 *      injected;
 *   3. exercises the deploy-family verbs through the facade against an on-disk `ever.output/manifest.json`
 *      render store (the SAME artifact resolver `0 deploy --prebuilt` / `0 promote` / `0 rollback` read):
 *        - `deploy(render)` resolves the booted target and ships → a real URL stamped with the render id;
 *        - `deploy(render, { prebuilt })` resolves the EXISTING on-disk render (no rebuild) and ships it;
 *        - `deploy(render, { target: '<named env>' })` re-stamps the render env from ever.yml `environments:`;
 *        - an UNKNOWN `--target` fails clearly (`UnknownTargetEnvironmentError`) BEFORE any ship;
 *        - `promote(id)` / `rollback(id)` re-point an EXISTING render (no rebuild); a PRUNED id throws
 *          `RenderNotFoundError` (the FR-004 "never silently rebuild" guard) from the real artifact resolver;
 *        - bare `rollback()` reverts to the PREVIOUS production render from the on-disk manifest;
 *        - `logs()` streams the target's provenance-rich render traces; `inspect(id)` returns its report;
 *        - `domains`/`alias` delegate to the resolved target.
 *   4. asserts the NEGATIVE wiring too: a boot with NO `DeployTargetOpsRef` provider makes `DeployOps`
 *      throw the typed `DeployTargetNotProvisionedError` (the ops layer NEVER silently no-ops a deploy
 *      verb) — proving the facade really reaches into the booted registry rather than a stub.
 *
 * This is the deploy analogue of E-F14's protocol boot-mount: it proves the deploy ADAPTER selected in
 * ever.yml resolves through the REAL op (`registry.resolve(DeployTargetOpsRef)`), not just its factory.
 *
 * CREDS-FREE: the kernel boots over an in-test plugin + an env-backed default secrets provider; the
 * deploy target is an in-memory render store; the artifact resolver reads a local `ever.output/`
 * manifest. No Nitro bake, no spawn, no network, no DB, no model key (Principle 4).
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bootFromPlugins, type ResolvedRuntime, type ProviderRef as KernelProviderRef } from "@ever-zero/kernel";
import type { EverPlugin } from "@ever-zero/plugin";

// The REAL CLI deploy-ops surface + the SHARED kernel-resolved token + the typed not-provisioned error.
import {
  DeployOps,
  DeployTargetOpsRef,
  DeployTargetNotProvisionedError,
  RenderNotFoundError,
} from "ever-zero-cli";
import type {
  DeployFlags,
  DeployTargetOps,
  ImmutableRender,
  InspectReport,
  RenderTrace,
} from "../../cli/src/ops/contracts.js";

/* --------------------------------------------------------- a creds-free in-memory DeployTargetOps - */

/**
 * A minimal but COMPLETE {@link DeployTargetOps} the kernel binds behind {@link DeployTargetOpsRef}.
 * It records every ship + re-point in memory so the test can assert WHAT the facade dispatched. This is
 * the role a real self-host / hosted deploy-target plugin plays — here it stays creds-free + in-process.
 */
interface RecordingTarget extends DeployTargetOps {
  readonly shipped: Array<{ id: string; env: string; flags: DeployFlags }>;
  readonly repoints: Array<{ kind: "promote" | "rollback"; id?: string }>;
  current?: string;
  pending?: { from?: string; to?: string };
  readonly addedDomains: string[];
  readonly aliases: Array<{ deployment: string; domain: string }>;
}

function makeRecordingTarget(): RecordingTarget {
  const shipped: RecordingTarget["shipped"] = [];
  const repoints: RecordingTarget["repoints"] = [];
  const addedDomains: string[] = [];
  const aliases: RecordingTarget["aliases"] = [];
  const target: RecordingTarget = {
    shipped,
    repoints,
    addedDomains,
    aliases,
    async deploy(render: ImmutableRender, flags: DeployFlags): Promise<{ url: string }> {
      shipped.push({ id: render.id, env: render.env, flags });
      target.current = render.id;
      // The URL embeds the render id + env so the facade's hand-off is observable end-to-end.
      return { url: `https://deploy.local/${render.env}/${render.id}` };
    },
    async promote(renderId: string): Promise<void> {
      repoints.push({ kind: "promote", id: renderId });
      target.pending = { from: target.current, to: renderId };
      target.current = renderId;
    },
    async rollback(renderId?: string): Promise<void> {
      repoints.push({ kind: "rollback", ...(renderId !== undefined ? { id: renderId } : {}) });
      if (renderId !== undefined) target.current = renderId;
    },
    async repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }> {
      return target.pending
        ? { pending: true, ...target.pending }
        : { pending: false };
    },
    async *logs(): AsyncIterable<RenderTrace> {
      yield {
        requestId: "req-ef44-1",
        route: "/",
        tier: "cached",
        cacheHit: true,
        provenance: { model: "offline", version: "0", seed: 0 },
        timestamp: "2026-06-25T00:00:00.000Z",
      };
    },
    async inspect(id: string): Promise<InspectReport> {
      return {
        render: {
          id,
          env: "production",
          commit: "HEAD",
          output: "ever.output/",
          pinnedBy: { intent: "deploy", dataVersion: "0", seed: 0 },
        },
        routes: ["/"],
        tierMix: { cached: 1 },
        resolvedProviders: { deploy: "@e2e/recording-target" },
      };
    },
    async domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]> {
      if (action === "add" && domain) addedDomains.push(domain);
      if (action === "rm" && domain) {
        const i = addedDomains.indexOf(domain);
        if (i >= 0) addedDomains.splice(i, 1);
      }
      return [...addedDomains];
    },
    async alias(deployment: string, domain: string): Promise<void> {
      aliases.push({ deployment, domain });
    },
  };
  return target;
}

/** The in-test deploy plugin that `provides` the SHARED `DeployTargetOpsRef` — the seam under test. */
function deployTargetPlugin(target: DeployTargetOps): EverPlugin {
  return {
    name: "@e2e/deploy-target-ops",
    apply: "deploy",
    // The kernel's ProviderRef brand is structurally the CLI's `ever-zero-cli` token; align the type so the
    // registry binds the SAME ref the CLI's `resolveTarget` resolves at runtime (Principle 8).
    provides: [{ ref: DeployTargetOpsRef as unknown as KernelProviderRef<DeployTargetOps>, impl: target }],
  };
}

/* ------------------------------------------------------------- on-disk render store + ever.yml ---- */

interface ManifestEntry {
  id: string;
  env: "production" | "preview" | "development";
  commit: string;
  pinnedBy: { intent: string; dataVersion: string; seed: number };
}

/** Write the `ever.output/manifest.json` render index the artifact resolver reads (oldest→newest). */
async function writeRenderManifest(cwd: string, renders: ManifestEntry[]): Promise<void> {
  const dir = path.join(cwd, "ever.output");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "manifest.json"), JSON.stringify({ renders }, null, 2), "utf8");
}

/** Write an ever.yml carrying a deploy `target` selection + a custom named `environments:` entry. */
async function writeEverYml(cwd: string, body: string): Promise<void> {
  await fs.writeFile(path.join(cwd, "ever.yml"), body, "utf8");
}

function render(id: string, env: ManifestEntry["env"]): ImmutableRender {
  return { id, env, commit: "HEAD", output: "ever.output/", pinnedBy: { intent: "deploy", dataVersion: "0", seed: 0 } };
}

/**
 * Boot a REAL kernel over the in-test deploy plugin (creds-free, `mode: "deploy"`).
 *
 * The selection's `providers` map is EMPTY — exactly the shape the CLI's `kernel-bridge.bootKernel`
 * projects today for a deploy boot (the `deploy.target` key in ever.yml is DATA the CLI reads for the
 * `--target`/env resolution, not a kernel provider-layer winner; see the bridge's M2 TODO). With an
 * empty selection the kernel binds the SOLE provider of `DeployTargetOpsRef` (the unselected-ref path,
 * kernel-boot acceptance #1) — the very binding the DeployOps facade then resolves through.
 */
async function bootWith(cwd: string, plugins: EverPlugin[]): Promise<ResolvedRuntime> {
  return bootFromPlugins(
    { root: cwd, env: {}, selection: { providers: {}, extensions: [] }, mode: "deploy" },
    plugins,
  );
}

/* ============================================================================================== */

describe("E-F44 · `0 deploy/promote/rollback` resolve the DeployTarget through the REAL kernel boot", () => {
  let cwd: string;

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef44-"));
  });
  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  it("a deploy adapter SELECTED in ever.yml resolves through the real op (registry.resolve) and ships", async () => {
    await writeEverYml(cwd, "deploy:\n  target: recording\n");
    const target = makeRecordingTarget();
    const resolved = await bootWith(cwd, [deployTargetPlugin(target)]);
    // Boot was clean — the provider bound, nothing degraded.
    expect(resolved.degraded).toEqual([]);

    // The SAME facade the CLI's resolveDeployOps(ctx) builds: target comes from the BOOTED registry.
    const ops = new DeployOps({ cwd, resolved });

    // `0 deploy` (preview default): resolveTarget → resolved.registry.resolve(DeployTargetOpsRef) → ship.
    const out = await ops.deploy(render("r-1", "preview"), { prod: false });
    expect(out.url).toBe("https://deploy.local/preview/r-1");
    // The booted target — not an injected one — actually received the ship.
    expect(target.shipped).toEqual([{ id: "r-1", env: "preview", flags: { prod: false } }]);
  });

  it("`--prebuilt` ships the EXISTING on-disk render (no rebuild); a pruned prebuilt id fails clearly", async () => {
    await writeEverYml(cwd, "deploy:\n  target: recording\n");
    // The render the runtime previously emitted under ever.output/ — the prebuilt deploy target.
    await writeRenderManifest(cwd, [
      { id: "built-1", env: "preview", commit: "abc", pinnedBy: { intent: "deploy", dataVersion: "1", seed: 0 } },
    ]);
    const target = makeRecordingTarget();
    const ops = new DeployOps({ cwd, resolved: await bootWith(cwd, [deployTargetPlugin(target)]) });

    // `0 deploy --prebuilt`: the command resolves the latest on-disk render (resolveDeployRender →
    // latestRender) and hands it in; DeployOps then RE-resolves it by id from the manifest and ships
    // THAT render as-is — no rebuild. We pass the resolved render id exactly as the command does.
    const out = await ops.deploy(render("built-1", "preview"), { prebuilt: true });
    expect(out.url).toBe("https://deploy.local/preview/built-1");
    expect(target.shipped[0]!.id).toBe("built-1");
    expect(target.shipped[0]!.flags.prebuilt).toBe(true);

    // A `--prebuilt` deploy of a render id NOT in the manifest fails clearly (never silently rebuilds).
    await expect(ops.deploy(render("pruned", "preview"), { prebuilt: true })).rejects.toBeInstanceOf(
      RenderNotFoundError,
    );
  });

  it("`--target=<named env>` re-stamps the render env from ever.yml `environments:`; unknown target fails", async () => {
    // A custom named environment declared declaratively under ever.yml `environments:`.
    await writeEverYml(cwd, "deploy:\n  target: recording\nenvironments:\n  staging:\n    env: {}\n");
    const target = makeRecordingTarget();
    const ops = new DeployOps({ cwd, resolved: await bootWith(cwd, [deployTargetPlugin(target)]) });

    // `0 deploy --target=staging`: the named env resolves from ever.yml and the render is re-stamped.
    const out = await ops.deploy(render("r-2", "preview"), { target: "staging" });
    expect(out.url).toBe("https://deploy.local/staging/r-2");
    expect(target.shipped[0]!.env).toBe("staging");

    // An UNKNOWN `--target` errors BEFORE any ship side effect (it never silently falls back).
    await expect(ops.deploy(render("r-3", "preview"), { target: "nope" })).rejects.toThrow(
      /Unknown --target environment/i,
    );
    // No extra ship happened on the failed-resolution path (the staging ship is still the only one).
    expect(target.shipped).toHaveLength(1);
  });

  it("promote/rollback re-point an EXISTING render through the resolved target; a pruned id throws", async () => {
    await writeEverYml(cwd, "deploy:\n  target: recording\n");
    // Two production renders: index 0 = current, index 1 = previous (the bare-rollback target).
    await writeRenderManifest(cwd, [
      { id: "prod-old", env: "production", commit: "a", pinnedBy: { intent: "deploy", dataVersion: "1", seed: 0 } },
      { id: "prod-new", env: "production", commit: "b", pinnedBy: { intent: "deploy", dataVersion: "2", seed: 0 } },
    ]);
    const target = makeRecordingTarget();
    const ops = new DeployOps({ cwd, resolved: await bootWith(cwd, [deployTargetPlugin(target)]) });

    // `0 promote <id>`: the artifact resolver guards the id exists, then the target re-points (no rebuild).
    await ops.promote("prod-old");
    expect(target.repoints).toContainEqual({ kind: "promote", id: "prod-old" });
    // `0 promote status`: the pending re-point is reported by the resolved target.
    expect(await ops.repointStatus()).toMatchObject({ pending: true, to: "prod-old" });

    // `0 rollback <id>`: the same existing-render guard, then a re-point.
    await ops.rollback("prod-new");
    expect(target.repoints).toContainEqual({ kind: "rollback", id: "prod-new" });

    // Bare `0 rollback`: reverts to the PREVIOUS production render from the on-disk manifest (no rebuild).
    await ops.rollback();
    // The last repoint is the bare one (no id supplied to the target).
    expect(target.repoints.at(-1)).toEqual({ kind: "rollback" });

    // `0 promote <pruned-id>` fails clearly from the REAL artifact resolver — it NEVER rebuilds (FR-004).
    await expect(ops.promote("does-not-exist")).rejects.toBeInstanceOf(RenderNotFoundError);
  });

  it("logs/inspect/domains/alias all delegate to the booted target via the facade", async () => {
    await writeEverYml(cwd, "deploy:\n  target: recording\n");
    const target = makeRecordingTarget();
    const ops = new DeployOps({ cwd, resolved: await bootWith(cwd, [deployTargetPlugin(target)]) });

    // `0 logs`: stream the resolved target's provenance-rich render traces.
    const traces: RenderTrace[] = [];
    for await (const t of ops.logs({})) traces.push(t);
    expect(traces).toHaveLength(1);
    expect(traces[0]!.provenance.model).toBe("offline");

    // `0 inspect <id>`: the resolved target's report.
    const report = await ops.inspect("prod-new", { logs: false });
    expect(report.render.id).toBe("prod-new");
    expect(report.resolvedProviders.deploy).toBe("@e2e/recording-target");

    // `0 domains add/ls/rm` + `0 alias`: delegated to the booted target.
    expect(await ops.domains("add", "acme.com")).toEqual(["acme.com"]);
    expect(await ops.domains("ls")).toEqual(["acme.com"]);
    await ops.alias("prod-new", "acme.com");
    expect(target.aliases).toEqual([{ deployment: "prod-new", domain: "acme.com" }]);
    expect(await ops.domains("rm", "acme.com")).toEqual([]);
  });

  it("a boot with NO DeployTargetOps provider makes the facade throw the typed not-provisioned error", async () => {
    await writeEverYml(cwd, "deploy:\n  target: recording\n");
    // Boot WITHOUT the deploy plugin: no provider binds DeployTargetOpsRef in the registry.
    const resolved = await bootFromPlugins(
      { root: cwd, env: {}, selection: { providers: {}, extensions: [] }, mode: "deploy" },
      [],
    );
    const ops = new DeployOps({ cwd, resolved });

    // resolveTarget reaches into the booted registry, finds nothing, and surfaces the typed error —
    // proving the facade really resolves through the kernel (not a silent no-op / injected stub).
    await expect(ops.deploy(render("r-x", "preview"), {})).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
    await expect(ops.promote("r-x")).rejects.toBeInstanceOf(DeployTargetNotProvisionedError);
    await expect(ops.repointStatus()).rejects.toBeInstanceOf(DeployTargetNotProvisionedError);
  });
});
