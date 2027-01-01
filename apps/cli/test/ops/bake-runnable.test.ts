/**
 * The baked bundle is runnable where a host runs it: `node ever.output/server/index.mjs`, as a
 * container's `CMD` (docs/guides/deploying.md) and Ever One's hosting do.
 *
 *   - The dependency-free bake's entry, started directly, listens on `PORT` and serves each Tier-0
 *     head's real HTML (its exported `fetch` is unchanged: imported, it starts nothing).
 *   - A Nitro bake with no `outputDir` ends in `<cwd>/ever.output/`, replacing only the bundle's own
 *     entries there (Nitro empties its output dir, so it bakes elsewhere first): the local log store
 *     and other build output stay.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import { connect, createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { artifactFromPlan, bakeLocalBundle, bakeWithDeployNode } from "../../src/ops/bake-seam.js";
import type { PlannedRoute } from "../../src/ops/plan.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const ROUTES: PlannedRoute[] = [
  { route: "/", source: "content/index.md", dir: "content" },
  { route: "/about", source: "content/about.md", dir: "content" },
];

let repo: string;
const children: ChildProcess[] = [];

beforeEach(async () => {
  repo = await makeTmpDir("ever-bake-run-");
});
afterEach(async () => {
  for (const child of children.splice(0)) child.kill();
  await rmTmpDir(repo);
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** `GET` (or another method) on the running entry, retried until it listens. */
async function request(port: number, pathname: string, init: RequestInit = {}): Promise<Response> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      return await fetch(`http://127.0.0.1:${port}${pathname}`, init);
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

describe("the dependency-free bake, started directly", () => {
  it("listens on PORT and serves the heads' real HTML; surfaces and unknown routes go to fetch", { timeout: 30_000 }, async () => {
    const artifact = artifactFromPlan({
      routes: ROUTES,
      htmlFor: (r) => `<!doctype html><title>${r.route}</title><h1>page ${r.route}</h1>`,
      surfaces: {
        "/llms.txt": { body: "# llms\n", contentType: "text/plain; charset=utf-8", ignoreSearch: true },
        "/api/pages": { body: '["about","home"]', contentType: "application/json" },
        "/api/pages?id=about": { body: '["about"]', contentType: "application/json" },
      },
      routeAudiences: { "/about": { json: "/api/pages?id=about", markdown: "/llms.txt" } },
    });
    const outcome = await bakeLocalBundle(artifact, { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    const port = await freePort();
    const child = spawn(process.execPath, [outcome.bundle.runtimeBundleRef], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
      stdio: "ignore",
    });
    children.push(child);

    const home = await request(port, "/");
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");
    expect(await home.text()).toBe("<!doctype html><title>/</title><h1>page /</h1>");
    const about = await request(port, "/about");
    expect(await about.text()).toContain("<h1>page /about</h1>");
    const head = await request(port, "/about", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");

    const surface = await request(port, "/llms.txt");
    expect(surface.status).toBe(200);
    expect(await surface.text()).toBe("# llms\n");
    expect(await (await request(port, "/llms.txt?source=guide")).text()).toBe("# llms\n");
    expect(await (await request(port, "/api/pages?id=about")).text()).toBe('["about"]');
    expect((await request(port, "/api/pages?id=other")).status).toBe(404);
    expect(about.headers.get("vary")).toMatch(/accept/i);
    const json = await request(port, "/about?source=guide", { headers: { accept: "text/html;q=0, application/json" } });
    expect(json.headers.get("vary")).toMatch(/accept/i);
    expect(await json.text()).toBe('["about"]');
    const declined = await request(port, "/about", { headers: { accept: "application/json;q=0.00" } });
    expect(await declined.text()).toContain("<h1>page /about</h1>");
    const missing = await request(port, "/nope");
    expect(missing.status).toBe(404);
  });

  it("started through a link (symlink or junction) it still listens, and says where", { timeout: 30_000 }, async () => {
    const outcome = await bakeLocalBundle(
      artifactFromPlan({ routes: ROUTES, htmlFor: (r) => `<h1>${r.route}</h1>` }),
      { cwd: repo },
    );
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    // Node resolves the entry's links: argv[1] keeps the link path, import.meta.url the real one.
    const link = path.join(repo, "linked");
    await fs.symlink(path.join(repo, "ever.output"), link, process.platform === "win32" ? "junction" : "dir");
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(link, "server", "index.mjs")], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
      stdio: ["ignore", "pipe", "ignore"],
    });
    children.push(child);
    let out = "";
    child.stdout!.on("data", (c: Buffer) => (out += c.toString("utf8")));
    const home = await request(port, "/");
    expect(await home.text()).toBe("<h1>/</h1>");
    expect(out).toContain(`Listening on http://127.0.0.1:${port}`);
  });

  it("a non-GET on a page is 405; a malformed Host is 400", { timeout: 30_000 }, async () => {
    const outcome = await bakeLocalBundle(artifactFromPlan({ routes: ROUTES }), { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    const port = await freePort();
    const child = spawn(process.execPath, [outcome.bundle.runtimeBundleRef], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
      stdio: "ignore",
    });
    children.push(child);
    const post = await request(port, "/about", { method: "POST", body: "x" });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    // A Host header no URL can be made from: a plain 400, not a 500.
    const raw = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () => socket.write("GET / HTTP/1.1\r\nHost: [bad\r\nConnection: close\r\n\r\n"));
      let data = "";
      socket.on("data", (c: Buffer) => (data += c.toString("utf8")));
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
    });
    expect(raw.split("\r\n")[0]).toContain("400");
  });

  it("clears a previous Nitro bundle's server files and nitro.json before writing its own", async () => {
    const everOutput = path.join(repo, "ever.output");
    await fs.mkdir(path.join(everOutput, "server", "chunks"), { recursive: true });
    await fs.writeFile(path.join(everOutput, "server", "chunks", "old.mjs"), "old");
    await fs.writeFile(path.join(everOutput, "nitro.json"), "{}");
    await fs.writeFile(path.join(everOutput, "logs.jsonl"), "kept\n");
    const outcome = await bakeLocalBundle(artifactFromPlan({ routes: ROUTES }), { cwd: repo });
    expect(outcome.baked).toBe(true);
    await expect(fs.stat(path.join(everOutput, "server", "chunks"))).rejects.toThrow();
    await expect(fs.stat(path.join(everOutput, "nitro.json"))).rejects.toThrow();
    expect(await fs.readFile(path.join(everOutput, "logs.jsonl"), "utf8")).toBe("kept\n");
  });

  it("imported, it starts nothing: the module exports its fetch and the process exits", { timeout: 60_000 }, async () => {
    const outcome = await bakeLocalBundle(artifactFromPlan({ routes: ROUTES }), { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    const url = pathToFileURL(outcome.bundle.runtimeBundleRef).href;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); console.log(typeof m.default.fetch);`],
      { env: { ...process.env, PORT: String(await freePort()) }, stdio: ["ignore", "pipe", "inherit"] },
    );
    children.push(child);
    let out = "";
    child.stdout!.on("data", (c: Buffer) => (out += c.toString("utf8")));
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the importing process did not exit (something listened)")), 10_000);
      child.on("exit", (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    expect(out.trim()).toBe("function");
  });
});

describe("a Nitro bake with no outputDir ends in ever.output/", () => {
  /** A stand-in for @ever-zero/deploy-node: writes a bundle into a temp dir, as Nitro does. */
  function fakeDeployNode(outRoot: string) {
    return async () => ({
      async bakeNitroBundle(_artifact: unknown, opts: { outputDir?: string } = {}) {
        const outputDir = opts.outputDir ?? outRoot;
        await fs.mkdir(path.join(outputDir, "server"), { recursive: true });
        await fs.mkdir(path.join(outputDir, "public"), { recursive: true });
        await fs.writeFile(path.join(outputDir, "server", "index.mjs"), "export default {};\n");
        await fs.writeFile(path.join(outputDir, "public", "index.html"), "<h1>nitro</h1>");
        await fs.writeFile(path.join(outputDir, "nitro.json"), "{}");
        return {
          runtimeBundleRef: path.join(outputDir, "server", "index.mjs"),
          outputDir,
          nitroPreset: "node-server",
          bytes: 18,
        };
      },
    });
  }

  it("moves the bundle in, replacing only its own entries; the log store stays", async () => {
    const out = path.join(repo, ".nitro-tmp-out");
    const everOutput = path.join(repo, "ever.output");
    await fs.mkdir(path.join(everOutput, "server"), { recursive: true });
    await fs.writeFile(path.join(everOutput, "server", "stale.mjs"), "old");
    await fs.writeFile(path.join(everOutput, "logs.jsonl"), '{"kept":true}\n');

    const outcome = await bakeWithDeployNode(artifactFromPlan({ routes: ROUTES }), { cwd: repo }, fakeDeployNode(out));
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    expect(outcome.bundle.outputDir).toBe(everOutput);
    expect(outcome.bundle.runtimeBundleRef).toBe(path.join(everOutput, "server", "index.mjs"));
    expect(await fs.readFile(path.join(everOutput, "server", "index.mjs"), "utf8")).toBe("export default {};\n");
    expect(await fs.readFile(path.join(everOutput, "public", "index.html"), "utf8")).toBe("<h1>nitro</h1>");
    await expect(fs.stat(path.join(everOutput, "nitro.json"))).resolves.toBeTruthy();
    // The bundle's own folder is replaced whole; what else ever.output holds is left alone.
    await expect(fs.stat(path.join(everOutput, "server", "stale.mjs"))).rejects.toThrow();
    expect(await fs.readFile(path.join(everOutput, "logs.jsonl"), "utf8")).toBe('{"kept":true}\n');
    // The temp bake dir is gone.
    await expect(fs.stat(out)).rejects.toThrow();
  });

  it("an explicit outputDir is used as it is", async () => {
    const explicit = path.join(repo, "out");
    const outcome = await bakeWithDeployNode(
      artifactFromPlan({ routes: ROUTES }),
      { cwd: repo, outputDir: explicit },
      fakeDeployNode(path.join(repo, "unused")),
    );
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;
    expect(outcome.bundle.outputDir).toBe(explicit);
    await expect(fs.stat(path.join(repo, "ever.output"))).rejects.toThrow();
  });

  it("an adapter that cannot load gates honestly, as before", async () => {
    const outcome = await bakeWithDeployNode(artifactFromPlan({ routes: ROUTES }), { cwd: repo }, async () => {
      throw new Error("Cannot find module '@ever-zero/deploy-node'");
    });
    expect(outcome.baked).toBe(false);
    if (outcome.baked) return;
    expect(outcome.reason).toContain("bake unavailable");
  });
});
