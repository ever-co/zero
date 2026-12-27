/**
 * `0 dev` now starts a REAL local dev server (audit Tier-2 #7/#9): the verb previously printed only
 * the deterministic dev PLAN and reported `serving: false`. These tests assert REAL effects:
 *   - `startDevServer` binds an EPHEMERAL port and the listener ACTUALLY RESPONDS over HTTP with the
 *     rendered HTML body (a real fetch against the real URL it reports);
 *   - each route is rendered through the resolved AgentProvider (the offline echo agent here) and the
 *     route's content appears in the served HTML body;
 *   - a content change RE-RENDERS and bumps the live-reload epoch the injected client polls;
 *   - the `0 dev` command (`--once`) reports a REAL listening URL + `serving: true`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { startDevServer, planNodeToHtml, escapeHtml, wantsMarkdown } from "../../src/dev-server.js";
import Dev from "../../src/commands/dev.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { DevServer } from "../../src/dev-server.js";

/** Fetch a URL and return { status, body } using the global fetch (Node 18+). */
async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

/** Fetch a URL (optionally with an Accept header) and also return the content-type. */
async function getCt(
  url: string,
  accept?: string,
): Promise<{ status: number; body: string; contentType: string }> {
  const res = await fetch(url, accept ? { headers: { accept } } : undefined);
  return { status: res.status, body: await res.text(), contentType: res.headers.get("content-type") ?? "" };
}

describe("planNodeToHtml — deterministic PlanNode → HTML lowering", () => {
  it("lowers a Page/Text plan to real HTML with the text content", () => {
    const html = planNodeToHtml({
      type: "Page",
      props: { title: "Hello" },
      children: [{ type: "Text", props: { text: "world body" } }],
    });
    expect(html).toContain("<section>");
    expect(html).toContain("world body");
  });

  it("escapes HTML in text content (no injection)", () => {
    expect(escapeHtml('<script>"x"')).toBe("&lt;script&gt;&quot;x&quot;");
    const html = planNodeToHtml({ type: "Text", props: { text: "<b>raw</b>" } });
    expect(html).not.toContain("<b>raw</b>");
    expect(html).toContain("&lt;b&gt;raw&lt;/b&gt;");
  });

  // Every node-type switch arm + the title/label text-prop fallbacks + the unknown
  // fallback, so the whole lowering map renders SOMETHING deterministically (the dev server is a preview).
  it("lowers a Heading/Title node to <h1> using the title prop fallback", () => {
    expect(planNodeToHtml({ type: "Heading", props: { title: "Big" } })).toBe("<h1>Big</h1>");
    expect(planNodeToHtml({ type: "Title", props: { title: "T" } })).toBe("<h1>T</h1>");
  });

  it("lowers a Link node to an <a href>, defaulting href to # and using the label fallback for text", () => {
    expect(planNodeToHtml({ type: "Link", props: { href: "https://x.test", label: "go" } })).toBe(
      '<a href="https://x.test">go</a>',
    );
    // No href → "#", and with no text/title/label the visible text falls back to the href.
    expect(planNodeToHtml({ type: "Link", props: {} })).toBe('<a href="#">#</a>');
  });

  it("lowers a List node to <ul><li>… wrapping each child", () => {
    const html = planNodeToHtml({
      type: "List",
      props: {},
      children: [
        { type: "Text", props: { text: "one" } },
        { type: "Text", props: { text: "two" } },
      ],
    });
    expect(html).toBe("<ul><li><p>one</p></li><li><p>two</p></li></ul>");
  });

  it("lowers Paragraph to <p>, Section/Container to <section>, and an UNKNOWN type to the <div data-node> fallback", () => {
    expect(planNodeToHtml({ type: "Paragraph", props: { text: "p" } })).toBe("<p>p</p>");
    expect(planNodeToHtml({ type: "Section", props: { text: "s" } })).toBe("<section>s</section>");
    expect(planNodeToHtml({ type: "Container", props: {} })).toBe("<section></section>");
    expect(planNodeToHtml({ type: "Mystery", props: { text: "m" } })).toBe('<div data-node="Mystery">m</div>');
  });

  // The offline plan carries a page's grounded content as ONE Markdown Text node; the preview must
  // render it to FORMATTED, inert HTML (not a raw `#`/`-`/`**` dump). Regression for the local e2e gap.
  it("renders a Markdown Text node to formatted HTML (headings, lists, bold, links)", () => {
    const html = planNodeToHtml({
      type: "Text",
      props: {
        text: "# Acme\n\nWelcome to **Acme**.\n\n## Products\n- Sweepy\n- Chef-O\n\nSee [docs](https://x.test).",
      },
    });
    expect(html).toContain("<h1>Acme</h1>");
    expect(html).toContain("<h2>Products</h2>");
    expect(html).toContain("<ul><li>Sweepy</li><li>Chef-O</li></ul>");
    expect(html).toContain("<strong>Acme</strong>");
    expect(html).toContain('<a href="https://x.test">docs</a>');
    // NOT a raw dump.
    expect(html).not.toContain("# Acme");
    expect(html).not.toContain("- Sweepy");
  });

  it("keeps Markdown rendering INERT: raw HTML is escaped and javascript: links are dropped", () => {
    const html = planNodeToHtml({
      type: "Text",
      props: { text: "<script>alert(1)</script>\n\n[x](javascript:alert(1))" },
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('<a href="#">x</a>'); // javascript: sanitized to #
    expect(html).not.toContain("javascript:");
  });

  it("plain single-line text stays a simple <p> (backward compatible)", () => {
    expect(planNodeToHtml({ type: "Text", props: { text: "just words" } })).toBe("<p>just words</p>");
  });
});

describe("startDevServer — a REAL bound node:http listener that responds", () => {
  let dir: string;
  let server: DevServer | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
    await fs.writeFile(path.join(dir, "content", "about.md"), "# About\nour story", "utf8");
  });
  afterEach(async () => {
    if (server) await server.close();
    server = null;
    await rmTmpDir(dir);
  });

  it("binds an ephemeral port and ACTUALLY serves the rendered home route", async () => {
    server = await startDevServer({ cwd: dir, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });
    // a REAL ephemeral port was bound (not the requested 0).
    expect(server.port).toBeGreaterThan(0);
    expect(server.url).toBe(`http://127.0.0.1:${server.port}`);

    const { status, body } = await get(server.url + "/");
    expect(status).toBe(200);
    expect(body).toContain("<!doctype html>");
    // the home route's source content was rendered into the served HTML (offline echo reflects it).
    expect(body).toContain("index.md");
  });

  it("GROUNDS the render in the route's REAL body content, not just the structural shell (BUG 2)", async () => {
    // BUG 2 was: the planner reports `source` relative to the content root (e.g. `index.md`), but the
    // dev server read `<cwd>/index.md` instead of `<cwd>/content/index.md`, so the body was always
    // empty and the served page was a shell echoing only the route/filename. The offline echo agent
    // reflects the prompt's `body` field, so the served HTML now CONTAINS the markdown body text.
    server = await startDevServer({ cwd: dir, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });

    const home = await get(server.url + "/");
    expect(home.status).toBe(200);
    // The REAL body of content/index.md ("welcome home") is now read + grounded into the render.
    expect(home.body).toContain("welcome home");

    const about = await get(server.url + "/about");
    expect(about.status).toBe(200);
    // The REAL body of content/about.md ("our story") — proving each route reads ITS OWN source file.
    expect(about.body).toContain("our story");
  });

  it("serves a second route (/about) rendered from its own source", async () => {
    server = await startDevServer({ cwd: dir, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });
    const { status, body } = await get(server.url + "/about");
    expect(status).toBe(200);
    expect(body).toContain("about.md");
  });

  it("returns 404 for an unknown route (still a valid HTML page)", async () => {
    server = await startDevServer({ cwd: dir, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });
    const { status, body } = await get(server.url + "/does-not-exist");
    expect(status).toBe(404);
    expect(body).toContain("404");
  });

  // MARKDOWN CONTENT NEGOTIATION (FR-012 — the audience that needs NO protocol plugin). A `.md` URL
  // suffix OR `Accept: text/markdown` serves the route's OWN grounded Markdown (its committed source
  // body) as `text/markdown`; the default (no Accept) path still serves HTML byte-for-byte.
  it("serves the route's Markdown for a `.md` suffix and `Accept: text/markdown`, HTML by default", async () => {
    // surfaces:null isolates this to the built-in per-route Markdown leg (no bundled agent surfaces).
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: 0,
      liveReload: false,
      surfaces: null,
    });

    // (1) `.md` URL suffix → 200 text/markdown carrying the route's real source content.
    const mdSuffix = await getCt(server.url + "/about.md");
    expect(mdSuffix.status).toBe(200);
    expect(mdSuffix.contentType).toContain("text/markdown");
    expect(mdSuffix.body).toContain("our story"); // the committed content/about.md body, verbatim.
    expect(mdSuffix.body).not.toContain("<!doctype html>"); // NOT the HTML projection.

    // (2) `Accept: text/markdown` on the base route → the SAME Markdown body + content-type.
    const mdAccept = await getCt(server.url + "/about", "text/markdown");
    expect(mdAccept.status).toBe(200);
    expect(mdAccept.contentType).toContain("text/markdown");
    expect(mdAccept.body).toBe(mdSuffix.body); // byte-identical to the `.md` suffix projection.

    // (3) The default human path (no Accept) is UNCHANGED — still text/html.
    const htmlDefault = await getCt(server.url + "/about");
    expect(htmlDefault.status).toBe(200);
    expect(htmlDefault.contentType).toContain("text/html");
    expect(htmlDefault.body).toContain("<!doctype html>");

    // (4) A `.md` suffix on an UNKNOWN route is a genuine 404 (no base route to project).
    const unknownMd = await getCt(server.url + "/nope.md");
    expect(unknownMd.status).toBe(404);

    // (5) The home route also negotiates Markdown (`/.md` → the `/` route, or Accept on `/`).
    const homeMd = await getCt(server.url + "/", "text/markdown");
    expect(homeMd.status).toBe(200);
    expect(homeMd.contentType).toContain("text/markdown");
    expect(homeMd.body).toContain("welcome home");
  });

  it("wantsMarkdown — Accept table: markdown/plain switch to md, html stays html, missing stays html", () => {
    expect(wantsMarkdown("text/markdown")).toBe(true);
    expect(wantsMarkdown("text/x-markdown")).toBe(true);
    expect(wantsMarkdown("text/plain")).toBe(true);
    expect(wantsMarkdown("text/html,application/xhtml+xml")).toBe(false); // a browser stays on HTML.
    expect(wantsMarkdown("*/*")).toBe(false);
    expect(wantsMarkdown(null)).toBe(false);
  });

  it("re-renders and bumps the reload epoch (live-reload signal)", async () => {
    server = await startDevServer({ cwd: dir, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });
    const before = server.reloadEpoch();
    // write new content + drive a re-render (the watch path is exercised separately; rerender() is the
    // same code path the debounced watcher calls).
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "# Pricing\nper seat", "utf8");
    const after = await server.rerender();
    expect(after).toBe(before + 1);
    // the new route is now served (re-render actually re-scanned the repo).
    const { status, body } = await get(server.url + "/pricing");
    expect(status).toBe(200);
    expect(body).toContain("pricing.md");
    // and the re-render also GROUNDED the new page in its real body (BUG 2 fix holds on re-render).
    expect(body).toContain("per seat");
    // the live-reload poll endpoint reports the new epoch.
    const poll = await get(server.url + "/__ever/reload");
    expect(poll.body).toBe(String(after));
  });

  it("serves a placeholder index when the repo has no content (never a hard crash)", async () => {
    const empty = await makeTmpDir();
    await makeEverRepo(empty);
    const s = await startDevServer({ cwd: empty, agent: makeOfflineEchoAgent(), port: 0, liveReload: false });
    try {
      const { status, body } = await get(s.url + "/");
      expect(status).toBe(200);
      expect(body).toContain("ever dev");
    } finally {
      await s.close();
      await rmTmpDir(empty);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Command-level: `0 dev --once` reports a REAL URL + serving:true, then closes.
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
    // a non-null resolved runtime stub so the dev gate (`ctx.resolved === null`) passes.
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Drive a command's oneShot with canned parse flags. */
function run(
  Cmd: { new (a: never[], b: never): { oneShot(ctx: CommandContext): Promise<unknown> } },
  parsed: { flags: Record<string, unknown> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("0 dev --once — reports a REAL listening URL + serving:true (Tier-2 #7/#9)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("binds an ephemeral port, reports a real URL, and flips serving:true", async () => {
    const result = await run(Dev as never, { flags: { port: 0, once: true, json: false } }, makeCtx(dir));
    expect(result.ok).toBe(true);
    const out = result.output as { serving: boolean; previewUrl: string; port: number; servedRoutes: string[] };
    expect(out.serving).toBe(true);
    expect(out.port).toBeGreaterThan(0);
    expect(out.previewUrl).toBe(`http://127.0.0.1:${out.port}`);
    expect(out.servedRoutes).toContain("/");
  });

  it("degrades to serving:false with reason no-agent when no model is resolved", async () => {
    const ctx = makeCtx(dir);
    ctx.agent = null;
    const result = await run(Dev as never, { flags: { port: 3000, once: true, json: false } }, ctx);
    expect(result.ok).toBe(true);
    const out = result.output as { serving: boolean; reason?: string };
    expect(out.serving).toBe(false);
    expect(out.reason).toBe("no-agent");
  });
});
