/**
 * PROGRESSIVE INSTANT HOME — the 030 killer-demo turn, WIRED into the live `0 dev` serve path
 * (§41/§60, FR-001/FR-002/NFR-007). Before this wiring the instant-home policy + background-tail
 * orchestration existed and were unit-tested in @ever-zero/runtime, but NOTHING in the shipped CLI invoked
 * `runInstantHomeTurn`/`enqueueTail` — the killer-demo turn was dead. `startDevServer({ instantHome })`
 * is now the shipped caller. These tests drive the REAL seam end-to-end over a bound node:http listener:
 *
 *   - HOME resolves + is served the MOMENT it is live (FR-001) — a real HTTP fetch returns its body;
 *   - the REST of the site map is ENQUEUED to a creds-free durable tail, NOT awaited on the critical
 *     path (FR-002): the instant HTTP state of a tail route is the crawlable SKELETON (a 200 placeholder,
 *     never a 404), and the enqueued tail carries the non-home steps;
 *   - once the tail drains (`whenTailIdle`, off the critical path), each tail route FLIPS to its live
 *     rendered body — proving the tail actually built through the same render seam;
 *   - `0 dev --once` (the shipped verb) reports a real URL + serving:true with instant-home on.
 *
 * All creds-free (the offline echo agent) — the always-run suite stays green with no model key.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { startDevServer, declaredSiteMapFromRoutes, skeletonRoute } from "../../src/dev-server.js";
import Dev from "../../src/commands/dev.js";
import type { DevServer } from "../../src/dev-server.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { AgentProvider, Output, Delta, Prompt, GenOpts } from "@ever-zero/core";
import { makeOutput, final } from "@ever-zero/core";

/** Fetch a URL and return { status, body } using the global fetch (Node 18+). */
async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

const passthroughSchema = {
  "~standard": { version: 1 as const, vendor: "ever-cli-test", validate: (value: unknown) => ({ value }) },
};

/**
 * A GATED offline agent so the tail render is deterministically observable-in-progress: HOME (the
 * critical-path route "/") renders immediately, but every NON-home render BLOCKS on `gate` until the
 * test releases it. This makes the "home returned before the tail completed" assertion (FR-002) race-
 * free over HTTP — while the gate is closed, a tail route can ONLY be serving the skeleton. `release()`
 * lets the held tail renders finish so `whenTailIdle()` drains. Grounded body is reflected like the echo.
 */
function makeGatedAgent(): { agent: AgentProvider; release: () => void } {
  let open = false;
  const waiters: Array<() => void> = [];
  const gate = (): Promise<void> =>
    open ? Promise.resolve() : new Promise<void>((r) => waiters.push(r));

  const text = (p: Prompt): string => {
    const intent = (p as { intent?: Record<string, unknown> }).intent ?? {};
    return ["route", "source", "body"].map((k) => intent[k]).filter((v): v is string => typeof v === "string").join(" — ");
  };
  const planFor = (p: Prompt): Output =>
    makeOutput({ plan: { type: "Text", props: { text: text(p) } } as never, schema: passthroughSchema });

  const agent: AgentProvider = {
    async generate(p: Prompt, _o?: GenOpts): Promise<Output> {
      const route = (p as { intent?: { route?: unknown } }).intent?.route;
      if (route !== "/") await gate(); // non-home renders wait until released (the tail).
      return planFor(p);
    },
    async *stream(p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield final(planFor(p));
    },
  } as AgentProvider;

  return {
    agent,
    release: () => {
      open = true;
      for (const w of waiters.splice(0)) w();
    },
  };
}

describe("declaredSiteMapFromRoutes — the DeclaredSiteMap the instant-home turn consumes (FR-016)", () => {
  it("selects the index route as HOME deterministically and keeps the rest as the tail", () => {
    const map = declaredSiteMapFromRoutes([
      { route: "/about", source: "about.md", dir: "content" },
      { route: "/", source: "index.md", dir: "content" },
      { route: "/pricing", source: "pricing.md", dir: "content" },
    ]);
    // index-first (FR-016): "/" is HOME even though it was not declared first.
    expect(map.home.path).toBe("/");
    // the declared routes are all present; the tail is everything but home.
    expect(map.routes.map((r) => r.path).sort()).toEqual(["/", "/about", "/pricing"]);
  });

  it("synthesizes a single '/' home for an empty repo (the turn always has a home)", () => {
    const map = declaredSiteMapFromRoutes([]);
    expect(map.home.path).toBe("/");
    expect(map.routes).toHaveLength(1);
  });
});

describe("skeletonRoute — a crawlable 200 placeholder for a not-yet-built tail route (FR-003)", () => {
  it("is inert HTML that names the route and is NOT a 404", () => {
    const s = skeletonRoute("/about", { liveReload: false });
    expect(s.html).toContain("<!doctype html>");
    expect(s.html).toContain("data-ever-skeleton");
    expect(s.html).toContain("/about");
    expect(s.html).not.toContain("<script>alert");
  });
});

describe("startDevServer({ instantHome:true }) — HOME live now, the tail enqueued not awaited (030)", () => {
  let dir: string;
  let server: DevServer | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
    await fs.writeFile(path.join(dir, "content", "about.md"), "# About\nour story", "utf8");
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "# Pricing\nper seat", "utf8");
  });
  afterEach(async () => {
    if (server) await server.close();
    server = null;
    await rmTmpDir(dir);
  });

  it("serves HOME the moment the turn returns, with the tail ENQUEUED (not completed) — FR-001/FR-002", async () => {
    // GATED agent: HOME renders now, the tail renders BLOCK until released — so the "home returned
    // before the tail completed" assertion is race-free (a tail route can ONLY be a skeleton while held).
    const { agent, release } = makeGatedAgent();
    server = await startDevServer({
      cwd: dir,
      agent,
      port: 0,
      liveReload: false,
      surfaces: null,
      instantHome: true,
    });

    // (1) The critical-path render returned WHILE the tail is still gated: the URL is LIVE and HOME
    //     serves its real grounded body — proving HOME did not wait on the (still-blocked) tail (FR-001).
    const home = await get(server.url + "/");
    expect(home.status).toBe(200);
    expect(home.body).toContain("index.md"); // HOME rendered from content/index.md (grounded).

    // (2) The turn ENQUEUED a tail (the non-home routes) rather than rendering the whole site up-front.
    expect(server.instantHomeTail).not.toBeNull();
    const tailPaths = server.instantHomeTail!.steps.map((s) => s.route).sort();
    expect(tailPaths).toEqual(["/about", "/pricing"]);
    // The tail rides the bootstrap declared-site-map signal (§8.1, FR-007).
    expect(server.instantHomeTail!.signal.kind).toBe("declared-site-map");

    // (3) THE KEY ASSERTION (FR-002 "home returns before the tail completes"): the tail render is still
    //     held, so a tail route's HTTP state is the crawlable SKELETON (a 200 placeholder), NOT its
    //     finished body and NOT a 404. The critical path returned first — deterministically.
    const aboutHeld = await get(server.url + "/about");
    expect(aboutHeld.status).toBe(200);
    expect(aboutHeld.body).toContain("data-ever-skeleton");
    expect(aboutHeld.body).not.toContain("about.md"); // the real render has NOT filled in yet.

    // (4) Release the gate + drain: the tail now FLIPS the held routes to their live rendered bodies —
    //     built through the SAME render seam the foreground path uses (FR-010, same machinery).
    release();
    await server.whenTailIdle();
    const aboutLive = await get(server.url + "/about");
    expect(aboutLive.body).not.toContain("data-ever-skeleton");
    expect(aboutLive.body).toContain("about.md"); // content/about.md — the tail actually built it.
  });

  it("fills EVERY tail route in AFTER the URL is live once the tail drains (whenTailIdle, off critical path)", async () => {
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
      instantHome: true,
    });

    // Drain the background tail to quiescence — this is NEVER on the request path (the URL was already
    // live above); it is the deterministic await point the test uses to observe the tail COMPLETE.
    await server.whenTailIdle();

    // Each tail route now serves its live rendered body — grounded in its own source file (FR-010).
    const about = await get(server.url + "/about");
    expect(about.status).toBe(200);
    expect(about.body).not.toContain("data-ever-skeleton");
    expect(about.body).toContain("our story"); // content/about.md body — the tail actually built it.

    const pricing = await get(server.url + "/pricing");
    expect(pricing.status).toBe(200);
    expect(pricing.body).toContain("per seat"); // content/pricing.md body — the tail actually built it.
  });

  it.each([true, false])("serves the selected home at the preview origin without an index (instantHome=%s)", async (instantHome) => {
    const solo = await makeTmpDir();
    await makeEverRepo(solo);
    const content = path.join(solo, "content");
    await fs.mkdir(content, { recursive: true });
    await fs.writeFile(path.join(content, "hours.md"), "# Hours\nopen at noon", "utf8");
    const s = await startDevServer({
      cwd: solo,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
      instantHome,
    });
    try {
      const article = await get(s.url + "/hours");
      expect(article.status).toBe(200);
      expect(article.body).toContain("open at noon");
      expect(await get(s.url + "/?preview=1")).toEqual(article);
      expect(s.routes.map((r) => r.route)).toEqual(["/hours"]);
      const md = await fetch(s.url, { headers: { Accept: "text/markdown" } });
      expect(md.headers.get("content-type")).toContain("text/markdown");
      expect(await md.text()).toContain("open at noon");
      expect((await get(s.url + "/missing")).status).toBe(404);

      await fs.writeFile(path.join(content, "hours.md"), "# Hours\nopen at ten", "utf8");
      await s.rerender();
      expect((await get(s.url)).body).toContain("open at ten");
      await fs.writeFile(path.join(content, "index.md"), "# Home\nlibrary news", "utf8");
      await s.rerender();
      expect((await get(s.url)).body).toContain("library news");
      expect((await get(s.url + "/hours")).body).toContain("open at ten");
    } finally {
      await s.close();
      await rmTmpDir(solo);
    }
  });

  it("keeps the first page at the origin after the other pages finish rendering", async () => {
    const docs = await makeTmpDir();
    await makeEverRepo(docs);
    const content = path.join(docs, "content");
    await fs.mkdir(content, { recursive: true });
    await fs.writeFile(path.join(content, "about.md"), "# About\nour library", "utf8");
    await fs.writeFile(path.join(content, "hours.md"), "# Hours\nopen at noon", "utf8");
    const s = await startDevServer({
      cwd: docs,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
      instantHome: true,
    });
    try {
      const first = await get(s.url + "/about");
      expect(first.body).toContain("our library");
      expect(await get(s.url)).toEqual(first);
      await s.whenTailIdle();
      expect((await get(s.url + "/hours")).body).toContain("open at noon");
      expect(await get(s.url)).toEqual(first);
      expect(s.routes).toHaveLength(2);
    } finally {
      await s.close();
      await rmTmpDir(docs);
    }
  });

  it("a single-route repo has an EMPTY tail (home is the only render — spec edge case)", async () => {
    const solo = await makeTmpDir();
    await makeEverRepo(solo);
    await fs.mkdir(path.join(solo, "content"), { recursive: true });
    await fs.writeFile(path.join(solo, "content", "index.md"), "# Only\njust home", "utf8");
    const s = await startDevServer({
      cwd: solo,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
      instantHome: true,
    });
    try {
      const home = await get(s.url + "/");
      expect(home.status).toBe(200);
      expect(home.body).toContain("just home");
      // single-route ⇒ no durable tail (isSingleRoute short-circuit in runInstantHomeTurn).
      expect(s.instantHomeTail!.steps).toHaveLength(0);
      await s.whenTailIdle(); // a no-op drain — must not hang.
    } finally {
      await s.close();
      await rmTmpDir(solo);
    }
  });

  it("DEFAULT (instantHome off) still renders the whole site up-front — byte-identical, no tail", async () => {
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
    });
    // No instant-home turn ⇒ no tail; every route is already fully rendered (the historical behavior).
    expect(server.instantHomeTail).toBeNull();
    const about = await get(server.url + "/about");
    expect(about.status).toBe(200);
    expect(about.body).toContain("our story"); // already built up-front (not a skeleton).
    expect(about.body).not.toContain("data-ever-skeleton");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Command-level: `0 dev --once` drives the instant-home seam (default on).
// ─────────────────────────────────────────────────────────────────────────────

function makeCtx(dir: string): CommandContext {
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
    agent: makeOfflineEchoAgent(),
    agentOffline: false,
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function run(
  Cmd: { new (a: never[], b: never): { oneShot(ctx: CommandContext): Promise<unknown> } },
  parsed: { flags: Record<string, unknown> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("0 dev --once — the shipped verb runs the instant-home turn (default on)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
    await fs.writeFile(path.join(dir, "content", "about.md"), "# About\nour story", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("binds a real URL + serving:true with instant-home on, and drains the tail before exit", async () => {
    const result = await run(
      Dev as never,
      { flags: { port: 0, once: true, json: false, "port-fallback": true, "instant-home": true } },
      makeCtx(dir),
    );
    expect(result.ok).toBe(true);
    const out = result.output as { serving: boolean; previewUrl: string; port: number; servedRoutes: string[] };
    expect(out.serving).toBe(true);
    expect(out.port).toBeGreaterThan(0);
    expect(out.previewUrl).toBe(`http://127.0.0.1:${out.port}`);
    // HOME is served on the critical path; --once drained the tail before closing, so /about is also served.
    expect(out.servedRoutes).toContain("/");
    expect(out.servedRoutes).toContain("/about");
  });
});
