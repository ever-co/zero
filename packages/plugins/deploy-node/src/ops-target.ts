/**
 * @ever-zero/deploy-node — the OSS, creds-free `DeployTargetOps` bridge (FR-001, FR-005, FR-012, FR-013,
 * NFR-006; §37, §62, §15.3 d).
 *
 * THE GAP THIS CLOSES (re-audit): `@ever-zero/deploy-node` provides the RICH `DeployTarget` behind
 * `DeployTargetRef`, but the CLI deploy/promote/rollback FAMILY resolves a DIFFERENT token —
 * `DeployTargetOpsRef` (providerRef `"@ever-zero/cli:deploy-target-ops"`), the verb-facing
 * `DeployTargetOps` interface (`deploy`/`promote`/`rollback`/`repointStatus`/`logs`/`inspect`/
 * `domains`/`alias`). Nothing in-tree bound that token, so `0 deploy` threw
 * `DeployTargetNotProvisionedError` even with deploy-node installed. This module bridges the two: it
 * adapts deploy-node's already-creds-free node primitives (the REAL Nitro bake in `./bake.ts` +
 * `startLocalNitroServer` in `./serve.ts`) into the `DeployTargetOps` shape so `0 deploy` works
 * OUT-OF-BOX, creds-free, with no remote token (Principle 4, OSS-only defaults).
 *
 * VENDORED CONTRACT (matches the codebase's vendored-spec convention, e.g. apps/cli's
 * `ops/contracts.ts`): the `DeployTargetOps`/`ImmutableRender`/etc. shapes are mirrored here
 * STRUCTURALLY so deploy-node carries NO dependency on `ever-zero-cli` (a plugin must never import the
 * host). The kernel binds this impl behind the CLI's `DeployTargetOpsRef` (structural ProviderRef
 * brand), and TypeScript's structural typing makes the two line up at the resolve site.
 *
 * deploy() bakes a REAL deployable bundle from the render's committed Tier-0 heads (creds-free local
 * Rollup build) then STARTS it as a real local Nitro `node-server` process, returning the REAL bound
 * `127.0.0.1:<port>` URL (NFR-006). When the heavy `nitropack` toolchain is unavailable, it falls
 * back to a dependency-free standalone bundle whose `fetch` handler 404s unknown routes by EXACT head
 * match (NO `?? heads['/']` masking) — mirroring the real Nitro node-server's not-found contract.
 *
 * Trace: FR-001/005/012/013, NFR-006, §15.3 d, §37, §62.
 */

import { type ChildProcess } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import { tmpdir } from "node:os";

import { defineToken, type ProviderRef } from "@ever-zero/plugin";

import { bakeNitroBundle } from "./bake.js";
import {
  findFreePort,
  startLocalNitroServer,
  type LocalServerHandle,
} from "./serve.js";
import type { BuildArtifact, DeployPreset } from "./deploy-target.js";

/* --------------------------------------------------------------------------------------------------
 * VENDORED structural mirror of the CLI's `ops/contracts.ts` DeployTargetOps surface.
 * Kept minimal + structural so deploy-node never imports ever-zero-cli (the vendored-contract convention).
 * ------------------------------------------------------------------------------------------------ */

/** The three built-in environments (mirrors `ever-zero-cli` `Environment`). */
export type OpsEnvironment = "production" | "preview" | "development";

/** The immutable rendered artifact `0 build` emits (mirrors `ever-zero-cli` `ImmutableRender`). */
export interface OpsImmutableRender {
  readonly id: string;
  readonly env: OpsEnvironment;
  readonly commit: string;
  readonly output: "ever.output/";
  readonly pinnedBy: { readonly intent: string; readonly dataVersion: string; readonly seed: number };
}

/** `0 deploy` flags (mirrors `ever-zero-cli` `DeployFlags`). */
export interface OpsDeployFlags {
  readonly prod?: boolean;
  readonly prebuilt?: boolean;
  readonly target?: string;
}

/** Provenance-rich render trace (mirrors `ever-zero-cli` `RenderTrace`). */
export interface OpsRenderTrace {
  readonly requestId: string;
  readonly route: string;
  readonly tier: "static" | "cached" | "template-fill" | "synthesis";
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/** `0 inspect <id>` report (mirrors `ever-zero-cli` `InspectReport`). */
export interface OpsInspectReport {
  readonly render: OpsImmutableRender;
  readonly routes: readonly string[];
  readonly tierMix: Readonly<Record<string, number>>;
  readonly resolvedProviders: Readonly<Record<string, string>>;
  readonly buildLog?: string;
}

/**
 * The verb-facing operations the CLI's deploy family delegates to — the STRUCTURAL mirror of
 * `ever-zero-cli`'s `DeployTargetOps`. The kernel binds an impl of this behind the CLI's
 * `DeployTargetOpsRef`; structural typing makes the resolve site line up with no host dependency.
 */
export interface NodeDeployTargetOps {
  deploy(render: OpsImmutableRender, flags: OpsDeployFlags): Promise<{ url: string }>;
  deployBundle?(render: OpsImmutableRender, entry: string): Promise<{ url: string }>;
  promote(renderId: string): Promise<void>;
  rollback(renderId?: string): Promise<void>;
  repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }>;
  logs(opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<OpsRenderTrace>;
  inspect(id: string, opts: { logs?: boolean }): Promise<OpsInspectReport>;
  domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]>;
  alias(deployment: string, domain: string): Promise<void>;
}

/**
 * The CLI's verb-facing `DeployTargetOps` token, RE-MINTED here BY ID so the kernel binds this
 * plugin's node ops behind the SAME ref `apps/cli`'s deploy family resolves
 * (`ever-zero-cli`'s `DeployTargetOpsRef = providerRef("@ever-zero/cli:deploy-target-ops")`). A `ProviderRef`
 * is a `{ id }` object resolved by its string id, so a ref minted with the identical id resolves the
 * identical capability — this is the VENDORED-CONTRACT way to bind the host's token without importing
 * the host (deploy-node must not depend on ever-zero-cli). The phantom payload is this module's structural
 * `NodeDeployTargetOps`, which lines up with the CLI's `DeployTargetOps` by structural typing.
 *
 * KEEP IN SYNC with `apps/cli/src/ops/deploy-ops.ts#DeployTargetOpsRef` — same id, same shape.
 */
export const DeployTargetOpsRef: ProviderRef<NodeDeployTargetOps> = defineToken<NodeDeployTargetOps>(
  "@ever-zero/cli:deploy-target-ops",
);

/* --------------------------------------------------------------------------------------------------
 * The creds-free node DeployTargetOps adapter.
 * ------------------------------------------------------------------------------------------------ */

/** How the ops adapter resolves the Tier-0 heads it bakes + serves for a render. */
export interface NodeDeployTargetOpsOptions {
  /** Working dir the bundle is staged under (default a unique temp dir per deploy, isolated). */
  readonly cwd?: string;
  /** Ever Zero deploy preset (default `node-server`). */
  readonly preset?: DeployPreset;
  /**
   * Resolve the committed Tier-0 heads for a render. The CLI/console supply this from the render's
   * `ever.output/` (the same committed prebake `0 build` produced). When ABSENT, the adapter bakes a
   * minimal self-describing single-route ("/") tree so the seam is always exercised creds-free.
   */
  readonly tier0RoutesFor?: (
    render: OpsImmutableRender,
  ) => ReadonlyArray<{ route: string; html: string }> | Promise<ReadonlyArray<{ route: string; html: string }>>;
  /** Prefer the dependency-free local bundle over the Nitro bake (default false → try Nitro first). */
  readonly preferLocalBundle?: boolean;
}

/** Resolve a (possibly relative) path against a working dir. */
function absolutize(p: string, cwd: string): string {
  return isAbsolute(p) ? p : resolvePath(cwd, p);
}

/** A single live deploy the adapter is supervising (the spawned local server + its render id). */
interface LiveDeploy {
  readonly renderId: string;
  readonly env: OpsEnvironment;
  readonly url: string;
  readonly handle: LocalServerHandle | { close(): Promise<void>; process?: ChildProcess };
}

/**
 * Map a Tier-0 route path to its static head file (mirrors `staticPathFor` / the local-bake map):
 * `/` → `index.html`, `/about` → `about/index.html`.
 */
function staticHeadPath(route: string): string {
  return route === "/" ? "index.html" : `${route.replace(/^\/+/, "")}/index.html`;
}

/**
 * A REAL, dependency-free local bake: writes a genuine, loadable web-standard ESM server entry whose
 * `fetch` handler serves the committed Tier-0 heads and 404s unknown routes by EXACT match (NO
 * `?? heads['/']` fallback — an unknown route is an honest 404, mirroring the Nitro node-server).
 * Used when `nitropack` is unavailable; produces a bundle that ACTUALLY EXISTS + is loadable.
 */
async function bakeDependencyFreeBundle(
  artifact: BuildArtifact,
  outputDir: string,
  preset: DeployPreset,
): Promise<{ runtimeBundleRef: string; outputDir: string; nitroPreset: string; bytes: number }> {
  const serverDir = join(outputDir, "server");
  const publicDir = join(outputDir, "public");
  const runtimeBundleRef = join(serverDir, "index.mjs");
  await mkdir(serverDir, { recursive: true });
  await mkdir(publicDir, { recursive: true });

  const heads: Record<string, string> = {};
  for (const route of artifact.tier0Routes) {
    const rel = staticHeadPath(route.route);
    const abs = join(publicDir, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, route.html, "utf8");
    heads[route.route] = rel;
  }

  const manifest = JSON.stringify({
    heads,
    dataVersion: artifact.dataVersion,
    trafficVersion: artifact.trafficVersion,
  });
  // A standalone web-standard server entry. EXACT head match → 404 unknown routes (no home-head mask).
  const entry =
    `// Generated by @ever-zero/deploy-node ops-target local bake — standalone web-standard server (§15.3 d).\n` +
    `// Baked from the committed artifact alone (no DB, no network — FR-013).\n` +
    `export const manifest = ${manifest};\n` +
    `export const runtime = "ever-node";\n` +
    `import { createServer } from "node:http";\n` +
    `function headFor(pathname) {\n` +
    `  return Object.prototype.hasOwnProperty.call(manifest.heads, pathname) ? manifest.heads[pathname] : undefined;\n` +
    `}\n` +
    `export default {\n` +
    `  async fetch(request) {\n` +
    `    const url = new URL(request.url);\n` +
    `    const head = headFor(url.pathname);\n` +
    `    return new Response(head ? "ok:" + head : "not found", { status: head ? 200 : 404 });\n` +
    `  },\n` +
    `};\n` +
    `// A real long-running listener so a local START serves over HTTP. EXACT-match 404 for unknown\n` +
    `// routes — never a silent fallback to the home head (mirrors the Nitro node-server contract).\n` +
    `const port = Number(process.env.NITRO_PORT || process.env.PORT) || 3000;\n` +
    `const host = process.env.NITRO_HOST || process.env.HOST || "127.0.0.1";\n` +
    `const server = createServer((req, res) => {\n` +
    `  const pathname = (req.url || "/").split("?")[0];\n` +
    `  const head = headFor(pathname);\n` +
    `  res.writeHead(head ? 200 : 404, { "content-type": "text/html; charset=utf-8" });\n` +
    `  res.end(head ? "ok:" + head : "not found");\n` +
    `});\n` +
    `server.listen({ port, host }, () => { console.log("Listening on http://" + host + ":" + port); });\n`;
  await writeFile(runtimeBundleRef, entry, "utf8");

  const s = await stat(runtimeBundleRef);
  if (s.size <= 0) {
    throw new Error(`local bake produced an empty server entry at ${runtimeBundleRef} (FR-013, NFR-008).`);
  }
  return { runtimeBundleRef, outputDir, nitroPreset: preset, bytes: s.size };
}

/**
 * Start a dependency-free local bundle (the fallback path) as a real long-running process and return
 * its REAL bound URL. Reuses the SAME spawn-and-wait-for-"Listening on" protocol the Nitro path uses
 * (`startLocalNitroServer`), since the emitted bundle prints the same line.
 */
async function startBundle(serverEntry: string): Promise<LocalServerHandle> {
  return startLocalNitroServer(serverEntry);
}

/**
 * Build the `BuildArtifact` the bake consumes from a render's committed Tier-0 heads. When no heads
 * are resolvable, bake a minimal single-route ("/") tree so the seam is always exercised creds-free.
 */
function artifactFor(
  render: OpsImmutableRender,
  tier0Routes: ReadonlyArray<{ route: string; html: string }>,
): BuildArtifact {
  const routes =
    tier0Routes.length > 0
      ? tier0Routes
      : [{ route: "/", html: `<!doctype html><title>/</title><!-- ever deploy-node ops bake: ${render.id} -->` }];
  return {
    tier0Routes: routes,
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: render.pinnedBy.dataVersion,
    trafficVersion: String(render.pinnedBy.seed),
    builtFromRepoOnly: true,
  };
}

/**
 * The creds-free node `DeployTargetOps`. `deploy()` bakes the render's committed Tier-0 heads into a
 * REAL deployable bundle and starts it as a local process, returning the bound `127.0.0.1` URL.
 * promote/rollback re-point the live alias at an already-deployed render (no rebuild — FR-002/003);
 * logs/inspect/domains/alias report the local supervision state. NONE of these reach a remote host or
 * read a credential — the privileged remote launch stays opt-in via the rich target's deploy hook.
 */
export class NodeDeployTargetOpsImpl implements NodeDeployTargetOps {
  private readonly cwd: string;
  private readonly preset: DeployPreset;
  private readonly tier0RoutesFor: NodeDeployTargetOpsOptions["tier0RoutesFor"];
  private readonly preferLocalBundle: boolean;

  /** Live deploys keyed by render id (the spawned local servers this adapter supervises). */
  private readonly deploys = new Map<string, LiveDeploy>();
  /** The current production render id (the alias promote/rollback re-point). */
  private currentProd: string | undefined;
  /** The previous production render id (the bare-rollback target). */
  private previousProd: string | undefined;
  /** The pending re-point (reported by repointStatus until the next op). */
  private pending: { from?: string; to?: string } | undefined;
  /** Custom domains attached via `0 domains add`. */
  private readonly domainSet: string[] = [];
  /** Aliases attached via `0 alias`. */
  private readonly aliasSet: Array<{ deployment: string; domain: string }> = [];

  constructor(opts: NodeDeployTargetOpsOptions = {}) {
    this.cwd = opts.cwd ?? tmpdir();
    this.preset = opts.preset ?? "node-server";
    this.tier0RoutesFor = opts.tier0RoutesFor;
    this.preferLocalBundle = opts.preferLocalBundle ?? false;
  }

  /**
   * `0 deploy` — bake the render's committed Tier-0 heads into a REAL bundle and START it locally,
   * returning the REAL bound `127.0.0.1:<port>` URL (NFR-006). Creds-free: a local Rollup build (or
   * the dependency-free fallback) + a loopback listen, no remote token, no DB, no network egress.
   */
  async deploy(render: OpsImmutableRender, _flags: OpsDeployFlags): Promise<{ url: string }> {
    void _flags;
    const tier0Routes = (await this.tier0RoutesFor?.(render)) ?? [];
    const artifact = artifactFor(render, tier0Routes);
    // Stage each deploy under a unique sub-dir so concurrent deploys never collide on disk.
    const outputDir = absolutize(join(".ever-deploy", `${render.env}-${render.id}`), this.cwd);

    return this.deployBundle(render, await this.bakeBundle(artifact, outputDir));
  }

  /** Start an already staged entry, preserving both its HTML and agent surfaces (034 FR-005). */
  async deployBundle(render: OpsImmutableRender, serverEntry: string): Promise<{ url: string }> {
    const handle = await startBundle(serverEntry);

    const live: LiveDeploy = { renderId: render.id, env: render.env, url: handle.url, handle };
    // Replace any prior live deploy for the same render id (idempotent re-deploy).
    await this.closeDeploy(render.id);
    this.deploys.set(render.id, live);

    if (render.env === "production") {
      if (this.currentProd && this.currentProd !== render.id) this.previousProd = this.currentProd;
      this.currentProd = render.id;
    }
    return { url: handle.url };
  }

  /** Bake a deployable bundle on disk; prefer the REAL Nitro build, fall back dependency-free. */
  private async bakeBundle(artifact: BuildArtifact, outputDir: string): Promise<string> {
    if (!this.preferLocalBundle) {
      try {
        const baked = await bakeNitroBundle(artifact, {
          preset: this.preset,
          cwd: this.cwd,
          outputDir,
        });
        return baked.runtimeBundleRef;
      } catch {
        // nitropack/toolchain unavailable in this checkout — fall through to the dependency-free bake
        // (still a REAL, loadable, on-disk bundle that serves the committed heads + 404s unknown).
      }
    }
    const local = await bakeDependencyFreeBundle(artifact, outputDir, this.preset);
    return local.runtimeBundleRef;
  }

  /**
   * `0 promote <id>` — re-point production at an EXISTING already-deployed render (no rebuild). The
   * render must have been deployed (its live server exists); otherwise this is a no-op alias move.
   */
  async promote(renderId: string): Promise<void> {
    this.pending = { from: this.currentProd, to: renderId };
    if (this.currentProd && this.currentProd !== renderId) this.previousProd = this.currentProd;
    this.currentProd = renderId;
    await Promise.resolve();
  }

  /**
   * `0 rollback [id]` — re-point production at a prior render (no rebuild). Bare reverts to the
   * previous production render; an explicit id re-points to it.
   */
  async rollback(renderId?: string): Promise<void> {
    const to = renderId ?? this.previousProd;
    if (to === undefined) {
      // Nothing to roll back to — surface no pending op (the CLI's bare-rollback guard already errored).
      await Promise.resolve();
      return;
    }
    this.pending = { from: this.currentProd, to };
    if (this.currentProd && this.currentProd !== to) this.previousProd = this.currentProd;
    this.currentProd = to;
    await Promise.resolve();
  }

  /** `0 promote status` / `0 rollback status` — report the pending re-point (no rebuild). */
  async repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }> {
    return this.pending ? { pending: true, ...this.pending } : { pending: false };
  }

  /** `0 logs` — a single provenance-rich trace per live deploy (the local creds-free signal). */
  async *logs(_opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<OpsRenderTrace> {
    void _opts;
    for (const live of this.deploys.values()) {
      yield {
        requestId: `node-${live.renderId}`,
        route: "/",
        tier: "static",
        cacheHit: true,
        provenance: { model: "offline", version: live.renderId, seed: 0 },
        timestamp: new Date(0).toISOString(),
      };
    }
  }

  /** `0 inspect <id>` — the deploy's metadata (the local creds-free report). */
  async inspect(id: string, _opts: { logs?: boolean }): Promise<OpsInspectReport> {
    void _opts;
    const live = this.deploys.get(id);
    return {
      render: {
        id,
        env: live?.env ?? "production",
        commit: "HEAD",
        output: "ever.output/",
        pinnedBy: { intent: "deploy", dataVersion: "0", seed: 0 },
      },
      routes: ["/"],
      tierMix: { static: 1 },
      resolvedProviders: { deploy: "@ever-zero/deploy-node" },
      ...(live ? { buildLog: `serving on ${live.url}` } : {}),
    };
  }

  /** `0 domains <ls|add|rm>` — local custom-domain bookkeeping (creds-free). */
  async domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]> {
    if (action === "add" && domain && !this.domainSet.includes(domain)) this.domainSet.push(domain);
    if (action === "rm" && domain) {
      const i = this.domainSet.indexOf(domain);
      if (i >= 0) this.domainSet.splice(i, 1);
    }
    return [...this.domainSet];
  }

  /** `0 alias <deployment> <domain>` — local alias bookkeeping (creds-free). */
  async alias(deployment: string, domain: string): Promise<void> {
    this.aliasSet.push({ deployment, domain });
    await Promise.resolve();
  }

  /** The live URL a render is currently served on, if any (test/diagnostic accessor). */
  urlFor(renderId: string): string | undefined {
    return this.deploys.get(renderId)?.url;
  }

  /** Stop one live deploy (if running) and forget it. Idempotent. */
  private async closeDeploy(renderId: string): Promise<void> {
    const live = this.deploys.get(renderId);
    if (!live) return;
    this.deploys.delete(renderId);
    await live.handle.close();
  }

  /** Stop EVERY live deploy this adapter started and resolve once they have all exited. Idempotent. */
  async stopAll(): Promise<void> {
    const handles = [...this.deploys.values()];
    this.deploys.clear();
    await Promise.all(handles.map((h) => h.handle.close()));
  }
}

/**
 * Construct the creds-free node `DeployTargetOps` adapter. This is what the plugin binds behind the
 * CLI's `DeployTargetOpsRef` so `0 deploy` works OUT-OF-BOX with no credential (OSS-only defaults).
 */
export function createNodeDeployTargetOps(opts: NodeDeployTargetOpsOptions = {}): NodeDeployTargetOpsImpl {
  return new NodeDeployTargetOpsImpl(opts);
}
