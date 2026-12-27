/**
 * E-F-bimodal · WHOLE-PRODUCT e2e: the SPAWNED `0 dev` server is BI-MODAL — "one source, every
 * audience" (Constitution P7) works straight from the shipped binary, with NO opt-in plugin install
 * (specs 009 FR-001/FR-002/FR-006/FR-008; P5 grounded; P11 stable URLs).
 *
 * THE BUG THIS LOCKS DOWN: before this fix the creds-free dev server keyed only on path + hardcoded
 * `text/html`, so `Accept: text/markdown` / `application/json` both returned HTML and `/api`,
 * `/llms.txt`, `/mcp` were plain 404s — the proto-rest/llms-txt/proto-mcp surfaces were never in the
 * binary and `0 add` cannot install them offline. The fix bundles those FIRST-PARTY OSS surfaces into
 * `ever-zero-cli` and wires content negotiation into the dev server (and the local bake).
 *
 * Sibling suites prove ADJACENT slices but NOT this one: E-F53 (`e-f53-bimodal-one-source-every-
 * audience`) drives the four audiences but CONSTRUCTS the surfaces IN-PROCESS — it never proves the
 * SHIPPED `0` binary serves them. E-F44 (`e-f44-spawned-build-serve-grounded`) drives the spawned
 * binary's baked bundle but only asserts the HTML Tier-0 heads + the unknown→404 contract.
 *
 * This suite is that missing leg. It drives the EXACT shipped `0` entry as a child process: it spawns a
 * LONG-LIVED `0 dev` server (the real end-user dev loop) over a fresh temp data repo and `curl`s its
 * REAL listening URL FOUR WAYS:
 *
 *   1. `0 init`                         — a REAL data repo in place.
 *   2. `0 fact "<text>"`                — teaches a fact through the deterministic OFFLINE floor.
 *   3. author a routed `jobs/` collection (marker + ONE grounded record) — the ONE source every
 *      audience reads, FACTS only (no code — P1).
 *   4. `0 dev --port 0`                 — bind an ephemeral port; the binary flushes a `listening` JSON
 *      line carrying the REAL preview URL, then stays alive.
 *   5. fetch the SAME route 4 ways against the live server:
 *        (a) GET /jobs/<id>  Accept: text/html        → text/html (the human render).
 *        (b) GET /jobs/<id>  Accept: application/json  → application/json with the SAME grounded fact.
 *        (c) GET /llms-full.txt                        → text/* markdown with the SAME grounded fact.
 *        (d) GET /mcp                                  → MCP discovery JSON (the agent-action surface).
 *
 * ASSERTIONS (the promise, never faked): the SAME grounded fact (its title) surfaces in the JSON +
 * Markdown projections; the four responses carry DIFFERENT content types (NOT byte-identical); and the
 * three surface paths (`/api`-family, `/llms.txt`, `/mcp`) no longer 404. Every assertion runs on a
 * REAL HTTP `Response` from the spawned `0 dev` server.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * gateway key — no model, no network, no credential (Principle 4). The server is killed in `afterAll`.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

/** Resolve the repo's own `tsx` CLI entry from node_modules (so workspace `.ts` exports load). */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js), from the manifest. */
function resolveZeroBin(): string {
  const main = require.resolve("ever-zero-cli");
  let dir = path.dirname(main);
  let root: string | null = null;
  for (;;) {
    const pj = path.join(dir, "package.json");
    if (existsSync(pj)) {
      try {
        if ((JSON.parse(readFileSync(pj, "utf8")) as { name?: string }).name === "ever-zero-cli") {
          root = dir;
          break;
        }
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (root === null) throw new Error("could not locate the ever-zero-cli package root from its main entry");
  const pj = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    bin?: string | Record<string, string>;
  };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("ever-zero-cli package.json has no bin['0']");
  return path.join(root, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();

const CHILD_ENV = { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" };

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn a one-shot `0` verb in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 90_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`\`0 ${args.join(" ")}\` timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Parse the LAST JSON line a verb prints as its machine-readable result envelope. */
function lastJson(out: string): { ok: boolean; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; commit?: string };
}

/** A long-lived `0 dev` server: its child process + the REAL listening URL it flushed. */
interface DevServerHandle {
  child: ChildProcess;
  previewUrl: string;
}

/** Spawn `0 dev --port 0` and resolve once the binary flushes its `listening` JSON line (the REAL URL). */
function startDevServer(cwd: string, timeoutMs = 120_000): Promise<DevServerHandle> {
  return new Promise<DevServerHandle>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, "dev", "--port", "0", "--json"], {
      cwd,
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`\`0 dev\` never reported a listening URL in ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      // The binary flushes a `{ ..., "event":"listening", "previewUrl":"http://127.0.0.1:<port>" }` line.
      for (const raw of stdout.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const obj = JSON.parse(line) as { event?: string; previewUrl?: string; serving?: boolean };
          if (obj.event === "listening" && typeof obj.previewUrl === "string") {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ child, previewUrl: obj.previewUrl });
            return;
          }
        } catch {
          /* partial line — keep buffering */
        }
      }
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`\`0 dev\` exited (code ${code}) before listening\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

const JOB_TITLE = "Staff Robotics Engineer";
const JOB_ID = "staff-eng";
const JOB_ROUTE = `/jobs/${JOB_ID}`;

describe("E-F-bimodal · spawned `0 dev` serves ONE source in EVERY audience (P7, default binary)", () => {
  let repo: string;
  let dev: DevServerHandle;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-bimodal-"));

    // 1 · `0 init`.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · `0 fact` — teach through the offline floor (a real commit + content file).
    const fact = await runZero(["fact", "Acme operates fulfillment centers in 23 countries."], repo);
    expect(fact.code, fact.stderr).toBe(0);
    expect(lastJson(fact.stdout).commit).toMatch(/^[0-9a-f]{40}$/);

    // 3 · Author a ROUTED `jobs/` collection — the ONE on-disk source every audience reads (FACTS, P1).
    await fs.mkdir(path.join(repo, "jobs"), { recursive: true });
    await fs.writeFile(
      path.join(repo, "jobs", ".ever.yml"),
      ["use: collection", "route: /jobs/:id"].join("\n"),
      "utf8",
    );
    await fs.writeFile(
      path.join(repo, "jobs", `${JOB_ID}.md`),
      ["---", `title: ${JOB_TITLE}`, "team: robotics", "---", "", "Lead the core runtime."].join("\n"),
      "utf8",
    );

    // 4 · `0 dev --port 0` — bind an ephemeral port + flush the REAL listening URL, then stay alive.
    dev = await startDevServer(repo);
  }, 600_000);

  afterAll(async () => {
    // Kill the long-lived `0 dev` server and WAIT for it to exit before removing the temp repo — on
    // Windows the child holds a handle on the dir until it is fully reaped (else `rm` hits EBUSY).
    if (dev?.child && dev.child.exitCode === null) {
      await new Promise<void>((resolve) => {
        dev.child.once("close", () => resolve());
        dev.child.kill("SIGKILL");
        setTimeout(resolve, 3_000); // safety net: never hang the suite on a stuck reap
      });
    }
    // Best-effort cleanup with a short retry — a just-reaped child can still briefly lock the dir.
    if (repo) {
      for (let i = 0; i < 5; i++) {
        try {
          await fs.rm(repo, { recursive: true, force: true });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
  });

  /** Fetch a path on the live `0 dev` server with a given Accept header. */
  async function getFromServer(
    p: string,
    accept: string,
  ): Promise<{ status: number; contentType: string | null; body: string }> {
    const res = await fetch(`${dev.previewUrl}${p}`, { headers: { accept } });
    return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
  }

  it("ONE source, FOUR audiences: html / json / markdown / mcp — SAME grounded fact, DIFFERENT content types, no 404", async () => {
    // (a) HUMAN: GET /jobs/<id> Accept: text/html → the human-rendered HTML.
    const human = await getFromServer(JOB_ROUTE, "text/html");
    expect(human.status).toBe(200);
    expect(human.contentType).toContain("text/html");

    // (b) AGENT-JSON: GET /jobs/<id> Accept: application/json → JSON with the SAME grounded fact.
    const json = await getFromServer(JOB_ROUTE, "application/json");
    expect(json.status).toBe(200);
    expect(json.contentType).toContain("application/json");
    const rows = JSON.parse(json.body) as Array<Record<string, unknown>>;
    expect(rows.some((r) => r.title === JOB_TITLE)).toBe(true);

    // (c) AGENT-MARKDOWN: GET /llms-full.txt → Markdown with the SAME grounded fact (the path no longer 404s).
    const md = await getFromServer("/llms-full.txt", "text/markdown");
    expect(md.status).toBe(200);
    expect(md.contentType ?? "").toMatch(/text\//);
    expect(md.body).toContain(JOB_TITLE);

    // (d) MCP: GET /mcp → MCP discovery JSON (the agent-action surface; the path no longer 404s).
    const mcp = await getFromServer("/mcp", "application/json");
    expect(mcp.status).toBe(200);
    expect(mcp.contentType).toContain("application/json");
    expect((JSON.parse(mcp.body) as { protocol?: string }).protocol).toBe("mcp");

    // --- THE PROMISE: the SAME grounded fact in JSON + Markdown (one source, every audience). ---
    expect(json.body).toContain(JOB_TITLE);
    expect(md.body).toContain(JOB_TITLE);

    // --- DIFFERENT content types + bodies (NOT byte-identical HTML for every audience). ---
    expect(human.contentType).not.toBe(json.contentType); // text/html ≠ application/json
    expect(human.body).not.toBe(json.body);
    expect(human.body).not.toBe(md.body);
    expect(json.body).not.toBe(md.body);
  });

  it("the bundled surface paths no longer 404 (/api/openapi.json + /api/<collection> + /llms.txt)", async () => {
    // The OpenAPI doc is served directly (it was a plain 404 before the fix).
    const openapi = await getFromServer("/api/openapi.json", "application/json");
    expect(openapi.status).toBe(200);
    const spec = JSON.parse(openapi.body) as { openapi?: string; paths?: Record<string, unknown> };
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.paths?.["/api/jobs"]).toBeDefined();

    // The collection list endpoint serves the grounded record as JSON.
    const list = await getFromServer("/api/jobs", "application/json");
    expect(list.status).toBe(200);
    expect(list.contentType).toContain("application/json");
    expect(list.body).toContain(JOB_TITLE);

    // The concise llms index is served at its stable crawlable path (P11).
    const llms = await getFromServer("/llms.txt", "text/markdown");
    expect(llms.status).toBe(200);
  });

  it("the default Accept (text/html) still serves HTML — the human path is unchanged", async () => {
    // A browser sending the canonical Accept gets HTML, NOT an agent surface (byte-shape preserved).
    const browser = await getFromServer(
      JOB_ROUTE,
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    );
    expect(browser.status).toBe(200);
    expect(browser.contentType).toContain("text/html");
    expect(browser.body).toContain("<html");
  });
});

// ===========================================================================
// PLAIN `0 fact` — the residual bi-modal gap: a teaching command writes a PLAIN, no-front-matter
// `content/<slug>.md` (NO routed collection, NO front-matter). Before this fix the spawned `0 dev`
// returned an EMPTY surface map for such a repo, so `/api`, `/llms.txt`, `/mcp` were 404 and the page
// route ignored Accept. This suite drives the EXACT shipped `0` binary over a repo seeded with ONLY a
// plain fact and proves the SAME fact reaches EVERY audience at DIFFERENT content types, no 404.
// ===========================================================================

const FACT_TEXT = "Acme ships to 23 countries.";
const FACT_NEEDLE = "23 countries";

describe("E-F-bimodal · spawned `0 dev` serves a PLAIN `0 fact` to every audience (P7, default binary)", () => {
  let repo: string;
  let dev: DevServerHandle;
  let factRoute: string;

  beforeAll(async () => {
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-bimodal-plain-"));

    // 1 · `0 init` — a real data repo.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · `0 fact "<text>"` — teaches a PLAIN fact (writes `content/<slug>.md`, no front-matter).
    const fact = await runZero(["fact", FACT_TEXT], repo);
    expect(fact.code, fact.stderr).toBe(0);
    expect(lastJson(fact.stdout).commit).toMatch(/^[0-9a-f]{40}$/);

    // Discover the slug the binary chose for the fact (its `content/<slug>.md` → route `/<slug>`).
    const contentDir = path.join(repo, "content");
    const files = (await fs.readdir(contentDir)).filter((f) => /\.mdx?$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const slug = files[0]!.replace(/\.mdx?$/, "");
    factRoute = `/${slug}`;

    // 3 · `0 dev --port 0` — bind an ephemeral port + flush the REAL listening URL, then stay alive.
    dev = await startDevServer(repo);
  }, 600_000);

  afterAll(async () => {
    if (dev?.child && dev.child.exitCode === null) {
      await new Promise<void>((resolve) => {
        dev.child.once("close", () => resolve());
        dev.child.kill("SIGKILL");
        setTimeout(resolve, 3_000);
      });
    }
    if (repo) {
      for (let i = 0; i < 5; i++) {
        try {
          await fs.rm(repo, { recursive: true, force: true });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
  });

  async function getFromServer(
    p: string,
    accept: string,
  ): Promise<{ status: number; contentType: string | null; body: string }> {
    const res = await fetch(`${dev.previewUrl}${p}`, { headers: { accept } });
    return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
  }

  /**
   * POST a single-shot JSON-RPC message to the live `/mcp` endpoint and return the parsed result. The
   * server runs the SDK transport STATELESS with `enableJsonResponse: true`, so one self-contained
   * POST resolves without a prior `initialize`. Accept must list BOTH json + event-stream (the SDK's
   * Streamable-HTTP transport requires it) — we then parse whichever body shape it returns.
   */
  async function postMcp(method: string, params?: Record<string, unknown>): Promise<{
    status: number;
    result: Record<string, unknown> | undefined;
    error: Record<string, unknown> | undefined;
    raw: string;
  }> {
    const res = await fetch(`${dev.previewUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? {} }),
    });
    const raw = await res.text();
    // The stateless transport replies with a plain JSON-RPC object (enableJsonResponse). Parse it; if
    // the SDK ever frames it as a single SSE `data:` line, peel that off first so the test is robust.
    let payload: { result?: Record<string, unknown>; error?: Record<string, unknown> } = {};
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      const dataLine = raw.split(/\r?\n/).find((l) => l.startsWith("data:"));
      if (dataLine) payload = JSON.parse(dataLine.slice("data:".length).trim()) as typeof payload;
    }
    return { status: res.status, result: payload.result, error: payload.error, raw };
  }

  it("the SAME plain fact in HTML / JSON / Markdown / MCP — different content types, no 404", async () => {
    // (a) HUMAN: GET /<slug> Accept: text/html → text/html (the human render, unchanged).
    const human = await getFromServer(factRoute, "text/html");
    expect(human.status).toBe(200);
    expect(human.contentType).toContain("text/html");

    // (b) AGENT-JSON: GET /<slug> Accept: application/json → JSON carrying the SAME grounded fact.
    const json = await getFromServer(factRoute, "application/json");
    expect(json.status).toBe(200);
    expect(json.contentType).toContain("application/json");
    expect(json.body).toContain(FACT_NEEDLE);

    // (c) AGENT-MARKDOWN: GET /llms.txt → Markdown (the path no longer 404s for a plain-fact repo).
    const llms = await getFromServer("/llms.txt", "text/markdown");
    expect(llms.status).toBe(200);
    expect(llms.contentType ?? "").toMatch(/text\//);
    // The full index inlines the grounded fact verbatim (the concise index lists the page).
    const full = await getFromServer("/llms-full.txt", "text/markdown");
    expect(full.status).toBe(200);
    expect(full.body).toContain(FACT_NEEDLE);

    // (d) MCP: GET /mcp → MCP discovery JSON (the path no longer 404s for a plain-fact repo).
    const mcp = await getFromServer("/mcp", "application/json");
    expect(mcp.status).toBe(200);
    expect(mcp.contentType).toContain("application/json");
    expect((JSON.parse(mcp.body) as { protocol?: string }).protocol).toBe("mcp");

    // --- DIFFERENT content types + bodies (NOT byte-identical HTML for every audience). ---
    expect(human.contentType).not.toBe(json.contentType);
    expect(human.body).not.toBe(json.body);
  });

  it("the bundled surface paths no longer 404 for a plain-fact repo (/api/pages + /api/openapi.json)", async () => {
    const openapi = await getFromServer("/api/openapi.json", "application/json");
    expect(openapi.status).toBe(200);
    const spec = JSON.parse(openapi.body) as { openapi?: string; paths?: Record<string, unknown> };
    expect(spec.openapi).toMatch(/^3\./);
    // The synthesized content-page collection is exposed as `/api/pages`.
    expect(spec.paths?.["/api/pages"]).toBeDefined();

    // The page list serves the plain fact's text as JSON.
    const list = await getFromServer("/api/pages", "application/json");
    expect(list.status).toBe(200);
    expect(list.contentType).toContain("application/json");
    expect(list.body).toContain(FACT_NEEDLE);
  });

  // ===========================================================================
  // THE LAST BI-MODAL GAP (this fix): an MCP CLIENT must retrieve a PLAIN `0 fact` — not just the
  // discovery banner. Before the content-root-aware MCP data repo, the MCP server resolved the `pages`
  // collection at `<cwd>/pages/` (which a plain `0 fact` never creates — it writes `content/<slug>.md`),
  // so it read ZERO records + ZERO provenance and proto-mcp's provenance guard correctly REFUSED with
  // "refusing to project ungrounded agent-json output". REST/llms/HTML already delivered the fact,
  // proving the data was reachable — only MCP was mis-wired. These tests do REAL JSON-RPC data calls.
  // ===========================================================================

  it("MCP tools/list advertises get_pages + list_pages (the synthesized content collection)", async () => {
    const { status, result, error } = await postMcp("tools/list");
    expect(status).toBe(200);
    expect(error, JSON.stringify(error)).toBeUndefined();
    const tools = (result?.tools ?? []) as Array<{ name?: string }>;
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_pages");
    expect(names).toContain("list_pages");
  });

  it("MCP tools/call get_pages delivers the GROUNDED plain fact (NOT the ungrounded refusal)", async () => {
    // Find the record id the binary assigned the plain fact (REST already exposes it; reuse `/api/pages`).
    const list = await getFromServer("/api/pages", "application/json");
    const rows = JSON.parse(list.body) as Array<Record<string, unknown>>;
    expect(rows.length).toBeGreaterThan(0);
    const id = String(rows[0]!.id ?? rows[0]!._id ?? "");
    expect(id.length).toBeGreaterThan(0);

    const { status, result, error } = await postMcp("tools/call", { name: "get_pages", arguments: { id } });
    expect(status).toBe(200);
    expect(error, JSON.stringify(error)).toBeUndefined();
    // The tool must NOT be an error result (the provenance refusal surfaces as `isError: true`).
    expect(result?.isError ?? false).toBe(false);
    const content = (result?.content ?? []) as Array<{ type?: string; text?: string }>;
    const text = content.map((c) => c.text ?? "").join("\n");
    // The grounded fact text reaches the MCP client — proving real records + provenance flow.
    expect(text).toContain(FACT_NEEDLE);
    // And it is NOT the ungrounded refusal that the mis-wired data repo produced.
    expect(text.toLowerCase()).not.toContain("refusing to project ungrounded");
  });

  it("MCP resources/read ever://pages returns the grounded record (NOT the refusal)", async () => {
    // Discover the `pages` resource uri the server advertises, then read it.
    const listed = await postMcp("resources/list");
    expect(listed.error, JSON.stringify(listed.error)).toBeUndefined();
    const resources = (listed.result?.resources ?? []) as Array<{ uri?: string; name?: string }>;
    const pagesResource = resources.find(
      (r) => r.name === "pages" || (typeof r.uri === "string" && r.uri.includes("pages")),
    );
    expect(pagesResource?.uri, JSON.stringify(resources)).toBeTruthy();

    const { status, result, error } = await postMcp("resources/read", { uri: pagesResource!.uri });
    expect(status).toBe(200);
    expect(error, JSON.stringify(error)).toBeUndefined();
    const contents = (result?.contents ?? []) as Array<{ text?: string }>;
    const text = contents.map((c) => c.text ?? "").join("\n");
    // The grounded fact text reaches the MCP client through the resource read.
    expect(text).toContain(FACT_NEEDLE);
    expect(text.toLowerCase()).not.toContain("refusing to project ungrounded");
  });

  it("the SAME plain fact is delivered across HTML + JSON + llms-full + MCP (one source, every audience)", async () => {
    const html = await getFromServer(factRoute, "text/html");
    const json = await getFromServer(factRoute, "application/json");
    const full = await getFromServer("/llms-full.txt", "text/markdown");

    const list = await getFromServer("/api/pages", "application/json");
    const rows = JSON.parse(list.body) as Array<Record<string, unknown>>;
    const id = String(rows[0]!.id ?? rows[0]!._id ?? "");
    const call = await postMcp("tools/call", { name: "get_pages", arguments: { id } });
    const mcpText = ((call.result?.content ?? []) as Array<{ text?: string }>)
      .map((c) => c.text ?? "")
      .join("\n");

    // The needle (the fact's distinguishing content) appears in EVERY audience — the same one source.
    expect(html.body).toContain(FACT_NEEDLE);
    expect(json.body).toContain(FACT_NEEDLE);
    expect(full.body).toContain(FACT_NEEDLE);
    expect(mcpText).toContain(FACT_NEEDLE);
  });
});
