/**
 * @ever-zero/plugin-ui — REAL tests for the serve() ServedDashboard API exercised DIRECTLY (a fake binding,
 * no real socket — so no flaky in-process fetch). Covers the IR `view()` malformed-percent fallback,
 * the accessPort `refreshAccess` kicked off by `openProject`, and the single-project createProject
 * disabled-throw. Creds-free: a fixture workspace on disk + injected fake binding/spawner.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { serve } from "../src/server/serve.js";
import type { ServedDashboard, ServerBinding } from "../src/server/serve.js";
import type { ResolvedWorkspace } from "../src/workspace/resolve-workspace.js";
import type { PtyHandle, PtySpawner, PtyStatus } from "../src/console/pty.js";
import { singleProjectFromDataRepo } from "../src/model/single-project.js";

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL("../fixtures", import.meta.url)),
  "ever-workspace",
);
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});

const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 1;
  #s: PtyStatus = "live";
  constructor(n: string) {
    this.projectName = n;
  }
  status(): PtyStatus {
    return this.#s;
  }
  write(): void {}
  onData(): () => void {
    return () => {};
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
  kill(): void {}
}
const fakeSpawner = (): PtySpawner => ({ spawn: (o) => new FakePty(o.projectName) });

let dash: ServedDashboard | undefined;
afterEach(async () => {
  await dash?.stop();
  dash = undefined;
});

describe("serve() ServedDashboard — direct API (fake binding)", () => {
  it("view() falls back to the raw segment for a route with a malformed percent-encoding", async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner(), binding: fakeBinding });
    // A lone '%' is not a valid percent-escape -> decodeURIComponent throws -> view() uses the raw name.
    const v = dash.view("/projects/%E0%A4%A");
    expect(v).toBeDefined();
    expect(Array.isArray(v.nodes)).toBe(true);
  });

  it("openProject warms the accessPort cache (refreshAccess) for a known project", async () => {
    const probe = vi.fn(async () => "ok" as const);
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: fakeSpawner(),
      binding: fakeBinding,
      accessPort: { probe },
    });
    await dash.openProject("acme-careers");
    // refreshAccess is fire-and-forget; allow its microtask to settle, then assert the probe ran.
    await new Promise((r) => setTimeout(r, 5));
    expect(probe).toHaveBeenCalled();
  });

  it("single-project mode disables createProject (no workspace registry to write to)", async () => {
    const model = singleProjectFromDataRepo({
      name: "solo",
      dataRepo: { host: "github", owner: "a", repo: "b" },
    });
    dash = await serve({ model, spawner: fakeSpawner(), binding: fakeBinding });
    await expect(
      dash.createProject({ name: "x", dataRepo: { owner: "a", repo: "b" } }),
    ).rejects.toThrow(/unavailable in single-project mode/);
    // In single-project mode every route resolves to the one project's view.
    expect(dash.view("/anything").nodes.length).toBeGreaterThan(0);
  });
});
