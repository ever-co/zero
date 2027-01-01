/**
 * E-F2 · WHOLE-PRODUCT e2e: SCAFFOLD → INIT → BUILD → SERVE, joined.
 *
 * The full on-ramp-to-served-bytes journey a real operator runs across separate processes — which NO
 * test exercises end-to-end today:
 *
 *   1. SCAFFOLD — `create-ever-zero`'s `scaffold()` writes a NEW data repo (`ever.yml` + `.ever/` skeleton +
 *      seed) and commits it through the isomorphic-git data-plane (a real, reversible onboarding commit).
 *   2. INIT — `0 init`'s in-place path (`initInPlace`) adds `.ever/` + a root `ever.yml` to a directory
 *      that already holds content, never editing a pre-existing file (the non-destructive on-ramp).
 *   3. BUILD — `0 build` (`runBuild`) reads the data repo + ever.yml into the deterministic build PLAN,
 *      then runs the LIVE bake seam: the REAL `@ever-zero/deploy-node` Nitro pipeline (createNitro → prepare
 *      → copyPublicAssets → build) — a genuine Rollup build that BAKES a deployable, runtime-agnostic
 *      server bundle to disk. The multi-second bake is expected.
 *   4. SERVE — the baked `node-server` entry is BOOTED as a real child process on a chosen ephemeral
 *      port. Both HTML responses must match the generated files and contain the authored content.
 *
 * CREDS-FREE: baking is purely local (a Rollup build over a scaffolded Nitro source tree + the committed
 * Tier-0 heads) — no production DB, no network (FR-013, Principle 4). The bake is wired through the SAME
 * `runBuild(...)` seam `0 build` uses, with a baker that invokes the EXACT `bakeNitroBundle` the default
 * `bakeViaDeployNode` seam calls — resolved from the `@ever-zero/deploy-node` source (the package is the
 * kernel-discovered optional adapter, not a static dependency of the `0` binary).
 *
 * Import note: the `0 build` body + the bake seam live in `ever-zero-cli`, and the scaffold/init writers in
 * `create-ever-zero` — whose package barrels re-export TTY/interactive vendors (Ink/oclif, @clack/prompts)
 * NOT in this package's dependency tree. We therefore import the specific, vendor-light SOURCE modules
 * by relative path (each depends only on node + @ever-zero/core/@ever-zero/runtime/yaml/isomorphic-git, resolvable
 * from those packages) — exactly the modules `0 build` / `create-ever-zero` / `0 init` drive.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

// --- `0 build` body + the bake seam contract (vendor-light CLI source; see import note) ---
import { runBuild } from "../../cli/src/ops/build-op.js";
import type { BakeArtifact, BakeFn, BakeOutcome } from "../../cli/src/ops/bake-seam.js";

// --- create-ever-zero scaffold + `0 init` in-place writers (vendor-light create-ever-zero source) ---
import { scaffold, initInPlace } from "../../create-ever-zero/src/onramp/scaffold.js";

// --- The REAL Nitro bake the default `bakeViaDeployNode` seam invokes (deploy-node source) ---
import { bakeNitroBundle } from "../../../packages/plugins/deploy-node/src/bake.js";

/**
 * A baker that runs the REAL `@ever-zero/deploy-node` Nitro/Rollup bake. This is the EXACT function the
 * default `bakeViaDeployNode` seam dynamic-imports + calls; we wire it explicitly because the optional
 * adapter package is kernel-discovered at runtime, not a static dependency of this app. The bake itself
 * is 100% real — createNitro → prepare → copyPublicAssets → build → a deployable bundle on disk.
 */
function realNitroBaker(): BakeFn {
  return async (artifact: BakeArtifact, opts): Promise<BakeOutcome> => {
    const bundle = await bakeNitroBundle(artifact as never, {
      ...(opts?.preset ? { preset: opts.preset } : {}),
      ...(opts?.outputDir ? { outputDir: opts.outputDir } : {}),
      ...(opts?.cwd ? { cwd: opts.cwd } : {}),
      logLevel: 0,
    });
    return {
      baked: true,
      bundle: {
        runtimeBundleRef: bundle.runtimeBundleRef,
        outputDir: bundle.outputDir,
        nitroPreset: bundle.nitroPreset,
        bytes: bundle.bytes,
      },
    };
  };
}

/**
 * Recursively remove a directory, tolerating the Windows ENOTEMPTY/EBUSY/EPERM race where a just-closed
 * isomorphic-git/spawned-child handle is still being released by the OS when cleanup runs under
 * full-suite parallel load. The directory tree itself is correct — this is purely a teardown timing
 * artifact — so we retry a few times with a short backoff before giving up.
 */
async function rmDirWithRetry(target: string, attempts = 10, everyMs = 100): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await fs.rm(target, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (i === attempts - 1 || (code !== "ENOTEMPTY" && code !== "EBUSY" && code !== "EPERM")) throw err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
}

/** Pick a free ephemeral TCP port by binding `:0` and reading the assigned port back. */
async function freePort(): Promise<number> {
  const net = await import("node:net");
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** Poll a URL until it answers (bounded), returning the first successful response body. */
async function fetchWhenUp(url: string, attempts = 80, everyMs = 100): Promise<{ status: number; body: string }> {
  let lastErr: unknown;
  const signal = AbortSignal.timeout(15_000);
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { signal, redirect: "manual" });
      return { status: res.status, body: await res.text() };
    } catch (err) {
      if (signal.aborted) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
  throw new Error(`server never came up at ${url}: ${(lastErr as Error)?.message ?? "unknown"}`);
}

describe("E-F2 · scaffold → init → build → serve (real Nitro bake + booted server entry)", () => {
  let base: string;
  const children: ChildProcess[] = [];
  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef2-"));
  });
  afterEach(async () => {
    for (const c of children.splice(0)) {
      try {
        c.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
    await rmDirWithRetry(base);
  });

  it(
    "SCAFFOLD (create-ever-zero) → INIT (0 init) produce a real, committed data repo with no app code",
    async () => {
    // 1 · create-ever-zero scaffold: a NEW data repo committed through isomorphic-git (FR-001..007).
    const repo = path.join(base, "acme");
    const scaffolded = await scaffold(
      { name: "acme", seed: { kind: "blank" }, gitHost: "generic", modelServing: "hosted" },
      { targetDir: repo },
    );
    expect(scaffolded.committed).toBe(true);
    // It wrote ever.yml + the `.ever/` skeleton — DATA, never an app/ tree (FR-004).
    const names = scaffolded.createdPaths.map((p) => p.split(/[\\/]/).pop());
    expect(names).toContain("ever.yml");
    expect(scaffolded.createdPaths.some((p) => p.replace(/\\/g, "/").includes("/.ever/"))).toBe(true);
    await expect(fs.access(path.join(repo, ".git"))).resolves.toBeUndefined(); // a real git repo

    // 2 · `0 init` in-place on a SEPARATE dir that already has content — additive, non-destructive.
    const site = path.join(base, "site");
    await fs.mkdir(path.join(site, "content"), { recursive: true });
    await fs.writeFile(path.join(site, "content", "index.md"), "# Acme\nWe build autonomous robots.", "utf8");
    const inited = await initInPlace(site, { siteName: "acme-site" });
    expect(inited.committed).toBe(true);
    // The pre-existing content file is UNTOUCHED; init only ADDED ever.yml + .ever/.
    expect(await fs.readFile(path.join(site, "content", "index.md"), "utf8")).toContain("autonomous robots");
    const yml = await fs.readFile(inited.configPath, "utf8");
    expect(yml).toContain("name: acme-site");
    },
    // Two real isomorphic-git commits (scaffold + in-place init). Cheap in isolation (~625ms) but the
    // default 5s test timeout is occasionally starved under the fully-parallel suite run (CPU/IO
    // contention with the multi-second bakes + live seams), so give it the same generous budget its
    // sibling BUILD/SERVE subtest already carries. Additive only — no assertion is weakened.
    180_000,
  );

  it(
    "BUILD bakes a REAL Nitro bundle to disk, then SERVE boots it and fetches the served HTML bytes",
    async () => {
      // Build a data repo with real content so the route scan + Tier-0 head are non-trivial.
      const site = path.join(base, "site");
      await fs.mkdir(path.join(site, "content"), { recursive: true });
      await fs.writeFile(
        path.join(site, "content", "index.md"),
        "# Acme Robotics\nWe build and ship autonomous robotics platforms.",
        "utf8",
      );
      await fs.writeFile(
        path.join(site, "content", "about.md"),
        "# About\nFounded to put robots to work.",
        "utf8",
      );
      // `0 init` in place so the repo carries ever.yml + .ever/ (the build reads ever.yml).
      await initInPlace(site, { siteName: "acme-robotics" });

      const outputDir = path.join(base, "ever.output");

      // 3 · `0 build` — the deterministic plan + the LIVE Nitro bake (a multi-second real Rollup build).
      const result = await runBuild(site, "production", {
        outputDir,
        bakers: [realNitroBaker()],
      });

      // The build read the content scan into routes (index.md → "/", about.md → "/about").
      const routePaths = result.routes.map((r) => r.route);
      expect(routePaths).toContain("/");
      expect(routePaths).toContain("/about");

      // A REAL deployable bundle was baked to disk: a non-empty server entry that EXISTS.
      expect(result.baked).toBe(true);
      expect(result.bundle).toBeDefined();
      const entry = result.bundle!.runtimeBundleRef;
      const st = await fs.stat(entry);
      expect(st.size).toBeGreaterThan(0);
      expect(result.bundle!.nitroPreset).toBe("node-server");

      // 4 · SERVE — boot the baked node-server entry as a REAL child process on a chosen port, then
      // fetch a REAL HTTP response and assert the served HTML bytes (the booted bundle serves the head).
      const port = await freePort();
      const child = spawn(process.execPath, [entry], {
        env: { ...process.env, PORT: String(port), NITRO_PORT: String(port), HOST: "127.0.0.1" },
        stdio: "ignore",
      });
      children.push(child);

      // Replacing an asset after the bake hides rendering mistakes and can invalidate its size.
      for (const [route, file, heading, sentence] of [
        ["/", "index.html", "Acme Robotics", "We build and ship autonomous robotics platforms."],
        ["/about", "about/index.html", "About", "Founded to put robots to work."],
      ] as const) {
        const html = await fs.readFile(path.join(result.bundle!.outputDir, "public", file), "utf8");
        const res = await fetchWhenUp(`http://127.0.0.1:${port}${route}`);
        expect(res.status).toBe(200);
        expect(res.body).toBe(html);
        expect(res.body).toContain("<!doctype html>");
        expect(res.body).toContain(`<h1>${heading}</h1>`);
        expect(res.body).toContain(sentence);
      }
    },
    180_000,
  );
});
