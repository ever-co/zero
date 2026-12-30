/**
 * @ever-zero/deploy-node — unit + contract tests over the `node` DeployTarget.
 *
 * Covers: tier mapping (§15.3 d / §37), the no-DB-at-deploy invariant (FR-013), the shared
 * guards (NFR-008), secrets-by-name (FR-014), and the stable URL result (NFR-006).
 */

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type IncomingMessage, type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { BuildArtifact, DeployContext, TrafficSummary } from "./deploy-target.js";
import { assertKnownTarget, DeployGuardError, deployGuards } from "./guard.js";
import { createNodeDeployTarget, staticPathFor } from "./target.js";

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://.output/server/index.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    secrets: { resolve: async (name) => `value-of-${name}` },
    grants: { filesystem: [".output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

describe("NodeDeployTarget", () => {
  let cwd: string;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "ever-deploy-node-"));
    return () => rm(cwd, { recursive: true, force: true });
  });

  it('exposes the "node" name and a long-running-process tier mapping', () => {
    const t = createNodeDeployTarget();
    expect(t.name).toBe("node");
    expect(t.tiers.tier0).toEqual({ kind: "node-static-dir" });
    expect(t.tiers.pipeline).toBe("long-running-process");
  });

  it("maps Tier-1 to disk by default and redis when chosen", () => {
    expect(createNodeDeployTarget().tiers.tier1).toEqual({ kind: "disk" });
    expect(createNodeDeployTarget({ cacheDriver: "redis" }).tiers.tier1).toEqual({ kind: "redis" });
  });

  it("ships and returns a stable, crawlable host URL (NFR-006)", async () => {
    const t = createNodeDeployTarget({ cwd, serveUrl: "https://app.example.com" });
    const result = await t.deploy(fakeContext());
    expect(await readFile(join(cwd, ".output", "public", "index.html"), "utf8")).toBe(
      "<!doctype html><title>home</title>",
    );
    expect(result.url).toBe("https://app.example.com");
    expect(result.target).toBe("node");
    expect(result.tierMapping.pipeline).toBe("long-running-process");
  });

  it("refuses an artifact not built from the repo alone (FR-013)", async () => {
    const t = createNodeDeployTarget({ cwd });
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(t.deploy(ctx)).rejects.toThrow(/MUST NOT reach a production DB|repo alone/i);
  });

  it("resolves declared secrets by name only (FR-014)", async () => {
    const seen: string[] = [];
    const t = createNodeDeployTarget({ cwd });
    await t.deploy(fakeContext({ secrets: { resolve: async (n) => (seen.push(n), n) } }));
    // The node target declares no secrets, so the resolver is never asked for a literal value.
    expect(seen).toEqual([]);
  });
});

describe("staticPathFor", () => {
  it("maps routes onto static file paths under the public dir", () => {
    expect(staticPathFor("/")).toBe("index.html");
    expect(staticPathFor("/docs")).toBe("docs/index.html");
    expect(staticPathFor("/docs/")).toBe("docs/index.html");
    expect(staticPathFor("/sitemap.xml")).toBe("sitemap.xml");
  });
});

// --- packageArtifact: the REAL creds-free fs write of the deployable bundle (§15.3 d) ----------

describe("NodeDeployTarget — real local packaging (creds-free fs write)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-deploy-node-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes the prebaked Tier-0 head + runtime entry + manifest to disk", async () => {
    const t = createNodeDeployTarget({ cwd: dir, outputDir: ".output" });
    const artifact = fakeArtifact({
      tier0Routes: [
        { route: "/", html: "<!doctype html><title>home</title>" },
        { route: "/docs", html: "<!doctype html><title>docs</title>" },
      ],
      runtimeBundleRef: "nitro://.output/server/index.mjs",
      dataVersion: "data@v1",
      trafficVersion: "traffic@v1",
    });
    await t.deploy(fakeContext({ artifact }));

    // Tier-0 HTML heads landed in the static public dir, byte-for-byte from the committed artifact.
    const home = await readFile(join(dir, ".output", "public", "index.html"), "utf8");
    expect(home).toBe("<!doctype html><title>home</title>");
    const docs = await readFile(join(dir, ".output", "public", "docs", "index.html"), "utf8");
    expect(docs).toBe("<!doctype html><title>docs</title>");

    // The long-running server entry re-exports the already-built runtime bundle.
    const entry = await readFile(join(dir, ".output", "server", "index.mjs"), "utf8");
    expect(entry).toContain("nitro://.output/server/index.mjs");
    expect(entry).toMatch(/export \{ default \}/);

    // The deploy manifest carries committed-only provenance (no DB read — FR-013).
    const manifest = JSON.parse(
      await readFile(join(dir, ".output", "ever-deploy.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(manifest.target).toBe("node");
    expect(manifest.dataVersion).toBe("data@v1");
    expect(manifest.trafficVersion).toBe("traffic@v1");
    expect(manifest.builtFromRepoOnly).toBe(true);
    expect(manifest.tier0RouteCount).toBe(2);
    expect(manifest.unstorageDriver).toBe("fs");
  });

  it("records the redis driver in the manifest + entry when the deploy chooses redis", async () => {
    const t = createNodeDeployTarget({ cwd: dir });
    await t.deploy(fakeContext({ cache: { driver: "redis" } }));
    const manifest = JSON.parse(
      await readFile(join(dir, ".output", "ever-deploy.json"), "utf8"),
    ) as { unstorageDriver: string };
    expect(manifest.unstorageDriver).toBe("redis");
    const entry = await readFile(join(dir, ".output", "server", "index.mjs"), "utf8");
    expect(entry).toContain("redis");
  });

  it("refuses to stage two Tier-0 heads that collide on the same static path (NFR-002)", async () => {
    const t = createNodeDeployTarget({ cwd: dir });
    const artifact = fakeArtifact({
      tier0Routes: [
        { route: "/docs", html: "<a/>" },
        { route: "/docs/", html: "<b/>" },
      ],
    });
    await expect(t.deploy(fakeContext({ artifact }))).rejects.toThrow(/collide|NFR-002/i);
  });
});

// --- ship() local start: a REAL process actually serving the baked bundle (gap #6, NFR-006) -----

describe("NodeDeployTarget — real local start (creds-free spawn + serve)", () => {
  // A real local start first BAKES (Rollup) then SPAWNS the node-server bundle; give it headroom.
  const START_TIMEOUT_MS = 120_000;
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-deploy-node-start-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it(
    "deploy({ bake, start }) spawns the baked bundle and returns a REAL listening URL that serves it",
    async () => {
      const target = createNodeDeployTarget({
        cwd: dir,
        outputDir: ".output",
        serveUrl: "http://localhost:9999", // a deliberately wrong constant — the REAL url must differ
        bake: { scaffoldDir: join(dir, "start-scaffold"), logLevel: 0 },
        start: { host: "127.0.0.1", readyTimeoutMs: 60_000 },
      });

      try {
        const result = await target.deploy(
          fakeContext({
            artifact: fakeArtifact({
              tier0Routes: [{ route: "/", html: "<!doctype html><title>started</title>" }],
            }),
          }),
        );

        // The returned URL is the REAL bound address of the running process — NOT the constant.
        expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(result.url).not.toBe("http://localhost:9999");

        // A real handle is exposed: a live child process with a pid and the same bound url/port.
        const handle = target.runningServer;
        expect(handle).toBeDefined();
        expect(handle?.url).toBe(result.url);
        expect(handle?.pid).toBeGreaterThan(0);
        expect(handle?.process.exitCode).toBeNull(); // still running

        // THE LOAD-BEARING ASSERTION: the process actually SERVES the baked bundle over HTTP.
        const res = await fetch(`${result.url}/`);
        expect(res.status).toBe(200);
        const body = await res.text();
        // The committed Tier-0 head is served verbatim from the baked static dir (FR-010, §15.3 d).
        expect(body).toBe("<!doctype html><title>started</title>");
      } finally {
        await target.stop();
      }

      // After stop(), the process is gone and the handle is cleared (idempotent).
      expect(target.runningServer).toBeUndefined();
      await target.stop(); // second stop is a no-op
    },
    START_TIMEOUT_MS,
  );

  it(
    "without `start`, deploy returns the configured serveUrl deterministically (no process started)",
    async () => {
      const target = createNodeDeployTarget({
        cwd: dir,
        outputDir: ".output",
        serveUrl: "https://app.example.com",
        bake: { scaffoldDir: join(dir, "nostart-scaffold"), logLevel: 0 },
      });
      const result = await target.deploy(fakeContext());
      expect(result.url).toBe("https://app.example.com");
      // No local process was started — the staged bundle is the deliverable.
      expect(target.runningServer).toBeUndefined();
    },
    START_TIMEOUT_MS,
  );

  it("refuses to start when no real baked bundle exists on disk (loud, not silent)", async () => {
    // `start` without `bake`, and the artifact's runtimeBundleRef points at a non-existent ref.
    const target = createNodeDeployTarget({ cwd: dir, outputDir: ".output", start: true });
    await expect(
      target.deploy(
        fakeContext({
          artifact: fakeArtifact({ runtimeBundleRef: "nitro://unbaked/placeholder.mjs" }),
        }),
      ),
    ).rejects.toThrow(/no real baked server bundle|Cannot start the node target/i);
    expect(target.runningServer).toBeUndefined();
  });
});

// --- ship() remote path: env-gated operator deploy hook (EVER_NODE_DEPLOY_HOOK) ------------------

describe("NodeDeployTarget — env-gated remote deploy hook (creds-gated remote launch)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-deploy-node-hook-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    delete process.env.EVER_NODE_DEPLOY_HOOK;
  });

  it("invokes EVER_NODE_DEPLOY_HOOK and honors the url it prints (no local spawn)", async () => {
    // A trivial creds-free hook: echo a url= line the way a real operator hook would after launch.
    process.env.EVER_NODE_DEPLOY_HOOK = "node -e \"console.log('url=https://hooked.example.com')\"";
    const target = createNodeDeployTarget({
      cwd: dir,
      outputDir: ".output",
      serveUrl: "http://localhost:3000",
      // `start` is on too, to prove the env-gated REMOTE path takes precedence over local start.
      start: true,
    });
    const result = await target.deploy(fakeContext());
    expect(result.url).toBe("https://hooked.example.com");
    // The remote path was taken, so no local process was spawned.
    expect(target.runningServer).toBeUndefined();
  });
});

// --- ship() remote hook: drive a REAL hook against a FAKE local listener the test controls -------
//
// re-audit #14: the existing test above only proves a hook can ECHO a url= line. These prove the
// GENUINE operator contract end-to-end, creds-free, with no constants faked over:
//   - the hook is a real spawned script (written to disk by the test) — `runDeployHook` actually
//     execs it via `child_process.spawn`;
//   - that script does a REAL HTTP POST to a stand-in "operator" endpoint the test runs in-process
//     (a `node:http` server bound to loopback) — so we assert the real network exec happened, not a
//     simulated one;
//   - the staged-bundle env (`EVER_DEPLOY_*`) the target hands the hook arrives intact and points at
//     the bundle ACTUALLY written to disk by `packageArtifact` — the operator can find what to ship;
//   - the live URL the fake operator returns (echoed back as the hook's `url=` line) is what
//     `deploy()` resolves to (NFR-006);
//   - the `serveUrl` fallback and the non-zero-exit rejection paths are real too.
describe("NodeDeployTarget — remote hook drives a REAL POST to a controlled local listener", () => {
  const HOOK_TIMEOUT_MS = 30_000;
  let dir: string;
  let hookPath: string;
  /** The in-process stand-in operator endpoint the hook POSTs to (a real loopback HTTP server). */
  let operator: Server;
  let operatorUrl: string;
  /** Every POST body the fake operator received, parsed — the test asserts on these. */
  let received: Array<Record<string, unknown>>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-deploy-node-hook-post-"));
    received = [];

    // A REAL local HTTP listener standing in for the remote operator. It records the JSON body the
    // hook POSTs (the staged-bundle layout) and replies with the live URL it "launched" the bundle
    // at — exactly what a real operator hook would learn from its supervisor and print back.
    operator = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (c) => (body += c.toString()));
      req.on("end", () => {
        try {
          received.push(JSON.parse(body || "{}") as Record<string, unknown>);
        } catch {
          received.push({ _unparsable: body });
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ url: "https://launched.operator.example.com" }));
      });
    });
    await new Promise<void>((ready) => operator.listen(0, "127.0.0.1", ready));
    const addr = operator.address() as AddressInfo;
    operatorUrl = `http://127.0.0.1:${addr.port}/deploy`;

    // The fake operator hook: a REAL script the target spawns. It reads the staged-bundle layout
    // the target puts in its env, POSTs it to the operator endpoint above using only Node's built-in
    // fetch (creds-free; loopback only), and prints the operator's `url=` line on stdout the way the
    // production contract expects. It also persists the env it saw so the test can assert propagation
    // independently of the POST body.
    hookPath = join(dir, "operator-hook.mjs");
    await writeFile(
      hookPath,
      [
        "import { writeFileSync } from 'node:fs';",
        "const env = {",
        "  outputDir: process.env.EVER_DEPLOY_OUTPUT_DIR,",
        "  publicDir: process.env.EVER_DEPLOY_PUBLIC_DIR,",
        "  serverDir: process.env.EVER_DEPLOY_SERVER_DIR,",
        "  serverEntry: process.env.EVER_DEPLOY_SERVER_ENTRY,",
        "  serveUrl: process.env.EVER_DEPLOY_SERVE_URL,",
        "};",
        "writeFileSync(process.env.HOOK_ENV_DUMP, JSON.stringify(env), 'utf8');",
        "const res = await fetch(process.env.OPERATOR_URL, {",
        "  method: 'POST',",
        "  headers: { 'content-type': 'application/json' },",
        "  body: JSON.stringify(env),",
        "});",
        "const { url } = await res.json();",
        "if (process.env.HOOK_SUPPRESS_URL !== '1') console.log(`url=${url}`);",
        "",
      ].join("\n"),
      "utf8",
    );
  });

  afterEach(async () => {
    await new Promise<void>((done) => operator.close(() => done()));
    await rm(dir, { recursive: true, force: true });
    delete process.env.EVER_NODE_DEPLOY_HOOK;
    delete process.env.OPERATOR_URL;
    delete process.env.HOOK_ENV_DUMP;
    delete process.env.HOOK_SUPPRESS_URL;
  });

  it(
    "execs the real hook, which POSTs the staged bundle to the listener and returns its launched url",
    async () => {
      const envDump = join(dir, "hook-env.json");
      // The target spawns the hook (shell: true), so the hook process inherits these — the operator
      // endpoint + where to dump the env it saw. No creds anywhere; loopback only.
      process.env.OPERATOR_URL = operatorUrl;
      process.env.HOOK_ENV_DUMP = envDump;
      process.env.EVER_NODE_DEPLOY_HOOK = `node ${JSON.stringify(hookPath)}`;

      const target = createNodeDeployTarget({
        cwd: dir,
        outputDir: ".output",
        serveUrl: "http://localhost:3000",
        // `start` on too: the env-gated REMOTE hook must win over the local-start path.
        start: true,
      });

      const result = await target.deploy(
        fakeContext({
          artifact: fakeArtifact({
            tier0Routes: [{ route: "/", html: "<!doctype html><title>hooked</title>" }],
          }),
        }),
      );

      // (a) deploy() resolved to the LIVE url the fake operator returned over the real POST round-trip.
      expect(result.url).toBe("https://launched.operator.example.com");
      expect(result.target).toBe("node");
      // The remote path was taken — no local child process was spawned.
      expect(target.runningServer).toBeUndefined();

      // (b) THE LOAD-BEARING ASSERTION: a REAL POST reached the listener exactly once, carrying the
      //     staged-bundle layout the target handed the hook.
      expect(received).toHaveLength(1);
      const posted = received[0] as Record<string, string>;
      const outputRoot = join(dir, ".output");
      expect(posted.outputDir).toBe(outputRoot);
      expect(posted.publicDir).toBe(join(outputRoot, "public"));
      expect(posted.serverDir).toBe(join(outputRoot, "server"));
      expect(posted.serverEntry).toBe(join(outputRoot, "server", "index.mjs"));
      expect(posted.serveUrl).toBe("http://localhost:3000");

      // (c) The env the hook ACTUALLY saw (dumped independently of the POST) matches what it POSTed,
      //     and the dirs it names are the ones packageArtifact really wrote to disk — so the operator
      //     can find the bundle. We read from the target-known absolute paths the equality just proved.
      const seen = JSON.parse(await readFile(envDump, "utf8")) as Record<string, string>;
      expect(seen).toEqual(posted);
      const stagedHead = await readFile(join(outputRoot, "public", "index.html"), "utf8");
      expect(stagedHead).toBe("<!doctype html><title>hooked</title>");
      const stagedEntry = await readFile(join(outputRoot, "server", "index.mjs"), "utf8");
      expect(stagedEntry).toMatch(/export \{ default \}/);
    },
    HOOK_TIMEOUT_MS,
  );

  it(
    "falls back to the configured serveUrl when the real hook performs its work but prints no url=",
    async () => {
      process.env.OPERATOR_URL = operatorUrl;
      process.env.HOOK_ENV_DUMP = join(dir, "hook-env.json");
      // Same real hook + real POST, but it stays silent on stdout (no url= line emitted).
      process.env.HOOK_SUPPRESS_URL = "1";
      process.env.EVER_NODE_DEPLOY_HOOK = `node ${JSON.stringify(hookPath)}`;

      const target = createNodeDeployTarget({
        cwd: dir,
        outputDir: ".output",
        serveUrl: "https://stable.example.com",
      });
      const result = await target.deploy(fakeContext());

      // The hook still ran and really POSTed (side effect observed), but with no url= line the target
      // returns the stable configured serveUrl deterministically (NFR-006).
      expect(received).toHaveLength(1);
      expect(result.url).toBe("https://stable.example.com");
      expect(target.runningServer).toBeUndefined();
    },
    HOOK_TIMEOUT_MS,
  );

  it(
    "rejects loudly (and never resolves a url) when the real hook exits non-zero",
    async () => {
      // A real spawned hook that fails: writes diagnostics to stderr then exits 3. The target must
      // surface the failure rather than silently fall back, so a broken operator launch is loud.
      const failing = join(dir, "failing-hook.mjs");
      await writeFile(
        failing,
        "console.error('operator launch failed: host unreachable');\nprocess.exit(3);\n",
        "utf8",
      );
      process.env.EVER_NODE_DEPLOY_HOOK = `node ${JSON.stringify(failing)}`;

      const target = createNodeDeployTarget({ cwd: dir, outputDir: ".output" });
      await expect(target.deploy(fakeContext())).rejects.toThrow(
        /EVER_NODE_DEPLOY_HOOK exited with code 3[\s\S]*operator launch failed/,
      );
      // No POST reached the operator (the failing hook never contacts it), and nothing was started.
      expect(received).toHaveLength(0);
      expect(target.runningServer).toBeUndefined();
    },
    HOOK_TIMEOUT_MS,
  );
});

describe("guards", () => {
  it("rejects the bun preset on the vercel target (NFR-008)", () => {
    expect(() => deployGuards.assertPresetAllowed("vercel", "bun")).toThrow(DeployGuardError);
  });

  it("allows the bun preset on the node target (FR-007)", () => {
    expect(() => deployGuards.assertPresetAllowed("node", "bun")).not.toThrow();
  });

  it("requires a WASM fallback for a NAPI dep on an edge target (NFR-008)", () => {
    expect(() => deployGuards.assertNativeBinaryServable("cloudflare", "better-sqlite3")).toThrow(
      DeployGuardError,
    );
    // node is a long-running process — NAPI deps are always servable.
    expect(() => deployGuards.assertNativeBinaryServable("node", "better-sqlite3")).not.toThrow();
  });

  it("names the first-party targets on an unknown/missing token (FR-002)", () => {
    expect(() => assertKnownTarget(undefined)).toThrow(/node, vercel, cloudflare/);
    expect(() => assertKnownTarget("railway")).toThrow(/node, vercel, cloudflare/);
    expect(() => assertKnownTarget("node")).not.toThrow();
  });
});
