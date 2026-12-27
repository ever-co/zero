/**
 * E-F-UI · WHOLE-FLOW e2e: the optional `0 ui` dashboard plugin (`@ever-zero/plugin-ui`, §019/§67) served
 * through its REAL loopback HTTP server and fetched like a browser would.
 *
 * The `0 ui` dashboard is an OPTIONAL, runtime-installable plugin (`0 add ui`) under
 * `packages/plugins/ui`. It runs over an ever-repo's data (an `ever-workspace` registry OR a single bare
 * data repo) and serves a control surface from the LOCAL process — the browser is only the
 * screen (Constitution Principle 6: no `<iframe>` anywhere). This leg drives the REAL `serve(opts)`
 * entrypoint (the in-process `node:http` binding + a per-session capability token, NOT a fake binding)
 * and asserts, with a real `fetch()`, that the served HTML is the single-project dashboard: it carries
 * the project name, the dashboard panels (the IR node kinds the headless catalog emits —
 * heading / section / detail-list / console-mount, and card / field on the workspace surface), and is
 * INERT (no `<iframe>`, the token-gated console is a `<div data-console>` mount slot, never a frame).
 *
 * Everything is REAL: the `serve()` orchestration, the loopback bind + walk-forward port, the session
 * token enforcement (a bad/absent token → 401), the workspace registry reader + validators, and the
 * dependency-free HTML projection of the closed `DashboardNode` IR. Only the PTY is faked (no real
 * child process is spawned) so the suite is fully creds-free — it never touches the network or GitHub.
 *
 * What it proves:
 *   - SINGLE-PROJECT mode (`0 ui --project <repo>` / `serve({ model })`): `GET /?t=<token>` returns the
 *     single-project dashboard HTML carrying the project name + the live data-repo pointer + the panel
 *     IR kinds (heading / status-badge / detail-list / console-mount), routed at the body `data-tier`,
 *     and is inert (no `<iframe>`; the console is a `data-console` mount slot).
 *   - The session token is load-bearing: a missing/wrong `?t=` is a 401, not a leak of the dashboard.
 *   - WORKSPACE mode (`serve({ workspace })`) over the package's committed `ever-workspace` fixture: the
 *     project-list dashboard renders the team + the registered project NAME read from `projects/*.yml`
 *     and the per-project `card`/`field` panels (the registry-not-vault model derived purely from YAML).
 *   - Closed catalog: every IR kind the views emit is a member of the published `NODE_KINDS` catalog
 *     (the headless contract the inert-HTML / Solid / React lowerings all share).
 */

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// --- The REAL @ever-zero/plugin-ui surface (built dist; the importable seams the kernel + hosted wrapper use) ---
import {
  serve,
  singleProjectFromDataRepo,
  resolveWorkspace,
  NODE_KINDS,
  type ServedDashboard,
  type ServeOptions,
} from "@ever-zero/plugin-ui";
import type { PtyHandle, PtySpawner, PtyStatus } from "@ever-zero/plugin-ui";

// The committed sample registry shipped IN the plugin (a real ever-workspace repo, facts-only YAML).
const HERE = dirname(fileURLToPath(import.meta.url));
const UI_PKG = resolve(HERE, "..", "..", "..", "packages", "plugins", "ui");
const WORKSPACE_FIXTURE = resolve(UI_PKG, "fixtures", "ever-workspace");

/** A fake PTY: no real child process, so the suite is creds-free (the console socket is exercised in the
 *  plugin's own serve-single-project.e2e — here we only need the HTML to carry the mount slot). */
class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 7;
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
  }
  status(): PtyStatus {
    return "live";
  }
  write(): void {}
  onData(): () => void {
    return () => {};
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
}
const fakeSpawner: PtySpawner = { spawn: (o) => new FakePty(o.projectName) };

/**
 * Boot the dashboard with the REAL node:http binding (no fake binding). No explicit port is passed, so
 * `serve()` walks forward from the default 7017 and reports the ACTUAL bound port on `dashboard.port`
 * (an explicit `port: 0` would leave `dashboard.port` reported as 0, not the OS-chosen ephemeral one).
 */
async function serveDashboard(opts: Omit<ServeOptions, "port" | "spawner">): Promise<ServedDashboard> {
  return serve({ ...opts, spawner: fakeSpawner });
}

interface Fetched {
  status: number;
  body: string;
  contentType: string | null;
}

/**
 * True iff `err` is a TRANSPORT-level connection reset on the loopback fetch — NOT an HTTP status.
 * The default `node:http` server does not advertise keep-alive, so undici's pooled connection can be
 * closed by the server between the dispatch write and the next reuse; the OS may also reset a socket
 * accepted just before the bind settled. Both surface as `fetch failed` wrapping an undici
 * `SocketError: other side closed` / `ECONNRESET` / `UND_ERR_SOCKET` cause. These are RETRYABLE and
 * say nothing about the assertion under test (a real 401/200 is returned, never thrown).
 */
function isRetryableNetworkError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as { code?: unknown; message?: unknown; cause?: unknown };
    const code = typeof e.code === "string" ? e.code : "";
    const msg = typeof e.message === "string" ? e.message : "";
    if (
      code === "ECONNRESET" ||
      code === "UND_ERR_SOCKET" ||
      code === "ECONNREFUSED" || // server not yet accepting in the tiny window before listen settles
      /other side closed/i.test(msg) ||
      /socket hang up/i.test(msg) ||
      /ECONNRESET|ECONNREFUSED/i.test(msg) ||
      (/fetch failed/i.test(msg) && e.cause != null)
    ) {
      return true;
    }
    cur = e.cause;
  }
  return false;
}

/**
 * Loopback fetch that RETRIES on a transient connection reset ("other side closed" / ECONNRESET) with
 * a short backoff. It does NOT retry on a real HTTP response — a 200 or 401 is returned immediately,
 * so every assertion below sees the true status. This hardens ONLY the transport flake the suite hit
 * intermittently; the assertions (and what they prove) are unchanged.
 */
async function get(url: string, attempts = 6): Promise<Fetched> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      return {
        status: res.status,
        body: await res.text(),
        contentType: res.headers.get("content-type"),
      };
    } catch (err) {
      lastErr = err;
      if (!isRetryableNetworkError(err) || i === attempts - 1) throw err;
      await delay(25 * (i + 1)); // 25ms, 50ms, 75ms … bounded linear backoff
    }
  }
  throw lastErr;
}

/**
 * Poll `GET <origin>/` until the loopback server is actually ACCEPTING connections (any HTTP response
 * — even the 401 for a missing token — means the socket is live). `serve()` resolves once `listen()`
 * has bound, but the first connect can still race the accept loop on a busy CI box; this makes the
 * very first request of each test deterministic instead of occasionally hitting ECONNREFUSED/reset.
 */
async function waitUntilServing(origin: string, attempts = 40): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await fetch(`${origin}/`);
      return; // any HTTP status (200/401) proves the listener is accepting
    } catch (err) {
      if (!isRetryableNetworkError(err) || i === attempts - 1) throw err;
      await delay(25);
    }
  }
}

/** The token minted for this served instance (the browser must present it on every request). */
function tokenOf(dashboard: ServedDashboard): string {
  return new URL(dashboard.url).searchParams.get("t")!;
}
function originOf(dashboard: ServedDashboard): string {
  return `http://127.0.0.1:${dashboard.port}`;
}

describe("E-F-UI · the `0 ui` dashboard served + fetched over the REAL loopback server (creds-free)", () => {
  let dashboard: ServedDashboard | undefined;

  // Deterministic teardown: ALWAYS close the served loopback server after each test (even if the
  // body threw), so a leaked listener can never reset the NEXT test's first connect ("other side
  // closed"). stop() destroys upgraded sockets + closes the http server; tolerate a double-stop.
  async function stopDashboard(): Promise<void> {
    const d = dashboard;
    dashboard = undefined;
    await d?.stop().catch(() => {});
  }
  afterEach(stopDashboard);
  afterAll(stopDashboard); // safety net if a test reassigned `dashboard` without an afterEach run

  it("SINGLE-PROJECT: GET / renders the single-project dashboard (name + panels + console-mount), inert, token-gated", async () => {
    // A single bare data repo (no workspace registry on disk) — the `0 ui --project github:acme/jobs` shape.
    const model = singleProjectFromDataRepo({
      name: "jobs",
      dataRepo: { host: "github", owner: "acme", repo: "jobs-site" },
      renderer: "solid",
      deployTarget: "node",
    });
    dashboard = await serveDashboard({ model });

    const token = tokenOf(dashboard);
    const origin = originOf(dashboard);

    // The served URL is loopback-only + token-bearing (NFR-008): never the wildcard host.
    expect(dashboard.url).toContain("127.0.0.1");
    expect(dashboard.url).not.toContain("0.0.0.0");
    expect(token.length).toBeGreaterThan(0);

    // Make the first connect deterministic — wait until the listener is actually accepting.
    await waitUntilServing(origin);

    // --- The single-project page over a REAL fetch().
    const page = await get(`${origin}/?t=${token}`);
    expect(page.status).toBe(200);
    expect(page.contentType).toContain("text/html");

    // (a) It carries the PROJECT NAME + the live data-repo pointer (the headline of the single-project view).
    expect(page.body).toContain("jobs");
    expect(page.body).toContain("acme/jobs-site");
    // The data repo is a real browsable GitHub link (the "Open data repo" button-link, external + isolated).
    expect(page.body).toMatch(/href="https:\/\/github\.com\/acme\/jobs-site"[^>]*target="_blank"/);

    // (b) The DASHBOARD PANELS — the IR node kinds the headless catalog lowers to inert HTML.
    //   - heading (the project name, an <h1>)
    expect(page.body).toMatch(/<h1>[^<]*jobs[^<]*<\/h1>/i);
    //   - status-badge (the lifecycle pill — `active` by default)
    expect(page.body).toContain('class="status-badge status-active"');
    //   - section + detail-list (the "Data repository" / "Configuration" cards)
    expect(page.body).toContain('class="section"');
    expect(page.body).toContain('<h2>Data repository</h2>');
    expect(page.body).toContain('<h2>Configuration</h2>');
    expect(page.body).toContain('class="detail-list"');
    expect(page.body).toContain("Renderer");
    expect(page.body).toContain("solid");
    expect(page.body).toContain("node"); // the deploy target surfaced in the Configuration panel
    //   - console-mount: a DOM terminal mount slot wired to the token-gated ws:// URL — NEVER an iframe.
    expect(page.body).toContain("data-console");
    expect(page.body).toMatch(/data-socket="ws:\/\/127\.0\.0\.1:\d+\/console\/jobs/);

    // (c) INERT (Constitution Principle 6 / FR-003): there is NO iframe anywhere — the console is a
    // `<div data-console>` mount slot, not an embedded frame.
    expect(page.body).not.toContain("<iframe");
    // The project data IS embedded — but ONLY inside the inert `application/json` hydration block
    // (`<script id="__ever_view" type="application/json">`), never inside an EXECUTABLE script. The
    // module script (the client bundle) carries only a `src` URL, no inline model data. And the JSON
    // block is escaped so a model value can never break out of the script context (`<` → `<`).
    expect(page.body).toContain('<script id="__ever_view" type="application/json">');
    expect(page.body).not.toMatch(/<script type="module"[^>]*>[^<]*acme/i); // no model data in the executable script
    const jsonBlock = /<script id="__ever_view" type="application\/json">([\s\S]*?)<\/script>/.exec(
      page.body,
    )?.[1];
    expect(jsonBlock).toBeDefined();
    expect(jsonBlock!).not.toContain("</script"); // escaped — the data can never terminate the script context
    expect(jsonBlock!).not.toMatch(/<[a-z!/]/i); // no raw `<` lead-in survives the escape (it is `<`)

    // The body is routed (the inert-HTML shell tags the served route + render tier deterministically).
    expect(page.body).toContain('<body data-route="/"');
    expect(page.body).toMatch(/data-tier="/);
  }, 30_000);

  it("SINGLE-PROJECT: the session token is load-bearing — a missing or wrong ?t= is a 401, not a leak", async () => {
    const model = singleProjectFromDataRepo({
      name: "jobs",
      dataRepo: { host: "github", owner: "acme", repo: "jobs-site" },
    });
    dashboard = await serveDashboard({ model });
    const origin = originOf(dashboard);

    await waitUntilServing(origin);

    const noToken = await get(`${origin}/`);
    expect(noToken.status).toBe(401);
    expect(noToken.body).not.toContain("acme/jobs-site"); // the dashboard is never served unauthenticated

    const wrongToken = await get(`${origin}/?t=not-the-token`);
    expect(wrongToken.status).toBe(401);
    expect(wrongToken.body).not.toContain("acme/jobs-site");
  }, 30_000);

  it("WORKSPACE: serve() over the committed ever-workspace fixture renders the project list (team + project name + card/field panels) from YAML, inert", async () => {
    // Resolve the package's REAL sample registry (ever.yml + team.yml + projects/*.yml) — facts-only YAML.
    // `resolveWorkspace` throws a typed WorkspaceResolutionError on a non-workspace; the fixture IS one.
    const workspace = resolveWorkspace(WORKSPACE_FIXTURE);
    expect(workspace.configPath).toContain("ever.yml");

    dashboard = await serveDashboard({ workspace });
    const token = tokenOf(dashboard);
    const origin = originOf(dashboard);

    await waitUntilServing(origin);

    const page = await get(`${origin}/?t=${token}`);
    expect(page.status).toBe(200);
    expect(page.contentType).toContain("text/html");

    // The team name (from ever.yml `team: acme`) heads the project-list dashboard.
    expect(page.body).toMatch(/<h1>acme[^<]*projects<\/h1>/i);
    // The registered project NAME (from projects/acme-careers.yml) + its per-project card panel.
    expect(page.body).toContain("acme-careers");
    expect(page.body).toContain('class="card"'); // the per-project card panel
    expect(page.body).toContain('<h3>acme-careers</h3>'); // card title = the project name
    expect(page.body).toContain('class="field"'); // the field rows inside the card
    expect(page.body).toContain("data repo");
    expect(page.body).toContain("acme/acme-careers"); // the project's own data-repo pointer (project ↔ repo)
    // An "open console" link into the project view (a stable internal route, never inline script).
    expect(page.body).toContain('href="/projects/acme-careers"');
    // The "New project" affordance is present in WORKSPACE mode (it is absent in single-project mode).
    expect(page.body).toContain("New project");

    // Still inert — the registry-derived dashboard never emits a frame.
    expect(page.body).not.toContain("<iframe");
  });

  it("CLOSED CATALOG: every IR kind the served views emit is a member of the published NODE_KINDS catalog", async () => {
    // The single-project view exercises status-badge / button-link / grid / section / detail-list /
    // console-mount; the workspace view exercises heading / action / list / card / field / link. The
    // catalog is the headless contract shared by the inert-HTML / Solid / React lowerings — assert the
    // kinds the SERVED views rely on are all published members (so a renderer can lower every one).
    const required = [
      "heading",
      "status-badge",
      "button-link",
      "grid",
      "section",
      "detail-list",
      "console-mount",
      "action",
      "list",
      "card",
      "field",
      "link",
      "text",
    ];
    for (const kind of required) {
      expect(NODE_KINDS).toContain(kind);
    }
    // The catalog deliberately has NO iframe kind (Principle 6): there is no way to emit one.
    expect(NODE_KINDS).not.toContain("iframe");
  });
});
