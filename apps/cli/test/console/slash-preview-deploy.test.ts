/**
 * `/preview` starts the REAL local dev server and surfaces its URL; `/deploy` reaches the resolved
 * DeployTarget seam and reports the deployed URL — both updating the footer (§006/FR-012/-014, CR-1/CR-2).
 *
 * Before CR-1/CR-2, `/preview` and `/deploy` were operate slashes that drove an AGENT TURN (they never
 * reached the dev-server / deploy seams), and the running console never surfaced the preview URL on a
 * turn re-render. These tests prove the real wiring, creds-free:
 *   - `/preview` lazily binds a REAL `node:http` dev server (the SAME `startDevServer` seam `0 dev`
 *     drives), the footer's previewUrl flips from the placeholder to the live URL, and a real
 *     `fetch(url)` returns 200 with the rendered body (a true living preview);
 *   - a second `/preview` reuses the running server (no new port) — the double-start guard;
 *   - `/deploy` reaches the injected deploy seam (mirrors how `e-f9` drives the real DeployTarget),
 *     reports the deployed URL + env, and the footer's deployedUrl is set.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush } from "./ink-tty.js";
import type { RenderOptions } from "ink";

const handles: ConsoleHandle[] = [];

function mount(over: Partial<Parameters<typeof launchConsole>[0]>): ConsoleHandle {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot: "/repo", agent: makeOfflineEchoAgent(), render, ...over });
  handles.push(handle);
  return handle;
}

/** Poll render ticks until `pred()` holds (bounded) — async footer/transcript settle. */
async function waitFor(pred: () => boolean, tries = 80): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await flush(1);
  }
}

async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

afterEach(() => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
});

describe("/preview — REAL local dev server + footer URL (CR-1/CR-2)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("/preview binds a real server, flips the footer URL, and the URL ACTUALLY serves 200", async () => {
    const handle = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    // Before /preview the footer shows the placeholder (no live preview yet).
    expect(handle.footer().previewUrl).toBeNull();

    const result = await handle.submitLine("/preview");
    // The seam returned a REAL local URL and echoed it to the transcript.
    expect(result.text).toMatch(/serving at http:\/\/127\.0\.0\.1:\d+/);

    // CR-2: the footer's previewUrl flipped from the placeholder to the live URL on this turn.
    await waitFor(() => handle.footer().previewUrl !== null);
    const url = handle.footer().previewUrl!;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    // CR-1: the URL ACTUALLY serves the rendered home route (a true living preview, not a string).
    const { status, body } = await get(url + "/");
    expect(status).toBe(200);
    expect(body).toContain("<!doctype html>");
    expect(body).toContain("index.md"); // the offline echo reflected the route's source.
  });

  it("explains the preview's latest page without inventing a teaching for a plain Git edit", async () => {
    const { commit } = await new LocalGitProvider(dir).commitProjection(
      [{ path: "content/news.md", text: "# Local news", append: false }], "news",
      { name: "Tester", email: "tester@example.test" },
    );
    const handle = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    await handle.submitLine("/preview");
    const url = handle.footer().previewUrl!;
    expect((await get(url + "/news")).status).toBe(200);
    const explanation = await handle.submitLine("/why");
    expect(explanation.text).toContain("why /news — facts: news.md");
    expect(explanation.text).toContain(`commit ${commit}`);
    expect(explanation.text).not.toContain("journal #");
  });

  it("a second /preview reuses the running server (no new port — double-start guard)", async () => {
    const handle = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    const first = await handle.submitLine("/preview");
    const second = await handle.submitLine("/preview");
    const urlOf = (s: string): string => s.match(/serving at (http:\/\/\S+)/)![1]!;
    expect(urlOf(second.text)).toBe(urlOf(first.text));
  });
});

describe("/deploy — reaches the resolved DeployTarget seam + footer deployedUrl (CR-1)", () => {
  it("/deploy drives the injected deploy seam and reports the deployed URL + env", async () => {
    const deploy = vi.fn(async (_args: string) => ({ url: "https://acme.sites.example", env: "preview" }));
    const handle = mount({ deploy });
    await flush();

    const result = await handle.submitLine("/deploy");
    expect(deploy).toHaveBeenCalledOnce();
    expect(result.text).toMatch(/preview deployed at https:\/\/acme\.sites\.example/);

    // The footer's deployedUrl reflects the resolved target's URL.
    await waitFor(() => handle.footer().deployedUrl !== null);
    expect(handle.footer().deployedUrl).toBe("https://acme.sites.example");
  });

  it("/deploy --prod passes the prod flag through to the seam", async () => {
    let seenArgs = "";
    const deploy = vi.fn(async (args: string) => {
      seenArgs = args;
      return { url: "https://acme.sites.example", env: "production" };
    });
    const handle = mount({ deploy });
    await flush();
    const result = await handle.submitLine("/deploy --prod");
    expect(seenArgs).toContain("--prod");
    expect(result.text).toMatch(/production deployed at/);
  });

  it("without a deploy seam wired, /deploy falls back to an agent turn (no regression)", async () => {
    // No `deploy` option → the operate slash drives the resolved agent (the historical behavior).
    const handle = mount({});
    await flush();
    const result = await handle.submitLine("/deploy");
    // It drove a real agent turn (the offline echo) rather than reaching a deploy seam — finalReached,
    // and NOT the deploy-seam note.
    expect(result.text).not.toMatch(/deployed at/);
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(true);
  });
});
