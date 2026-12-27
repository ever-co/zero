/**
 * `0 ui` offers to install the dashboard plugin instead of dead-ending on "run `0 add ui`" (the
 * CLI ships without the UI; the first `0 ui` asks, installs on yes, and tells you how to add it
 * later on no). The prompt is TTY-gated so automation stays deterministic (FR-002).
 *
 * Covered here:
 *   - `decideUiInstall` — the pure decision (–yes / –no-install / interactive prompt / non-interactive),
 *   - `installPluginPackage` — the shared wire-ever.yml + install helper (package manager MOCKED so no
 *     real network / no private-registry 404).
 * The not-installed gate's deterministic exit-2 (non-TTY, no flag) is still covered by ui.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decideUiInstall } from "../../src/commands/ui.js";

// Mock the package-manager edge so `installPluginPackage` never shells out to a real npm/pnpm/yarn.
vi.mock("../../src/package-manager.js", () => ({
  detectPackageManager: vi.fn(async () => "npm" as const),
  runPackageManager: vi.fn(async () => ({
    pm: "npm" as const,
    action: "install" as const,
    package: "@ever-zero/plugin-ui",
    status: "installed" as const,
    exitCode: 0,
  })),
}));

import { installPluginPackage, ensureLocalInstallRoot } from "../../src/install-plugin.js";
import { readEverYml } from "../../src/ever-yml.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { promises as fs } from "node:fs";
import * as path from "node:path";

describe("decideUiInstall — the TTY-gated install decision (pure)", () => {
  const never = async () => false;
  const always = async () => true;

  it("`--yes` installs without prompting (even non-interactive)", async () => {
    expect(await decideUiInstall({ argv: ["--yes"], isInteractive: false, confirm: never })).toBe("install");
    expect(await decideUiInstall({ argv: ["-y"], isInteractive: false, confirm: never })).toBe("install");
  });

  it("`--no-install` blocks (the deterministic not-installed answer)", async () => {
    expect(await decideUiInstall({ argv: ["--no-install"], isInteractive: true, confirm: always })).toBe("blocked");
  });

  it("interactive: prompt → install on yes, decline on no", async () => {
    expect(await decideUiInstall({ argv: [], isInteractive: true, confirm: always })).toBe("install");
    expect(await decideUiInstall({ argv: [], isInteractive: true, confirm: never })).toBe("decline");
  });

  it("NON-interactive (piped / CI / agent) NEVER prompts — it blocks (FR-002 determinism)", async () => {
    let prompted = false;
    const spy = async () => {
      prompted = true;
      return true;
    };
    expect(await decideUiInstall({ argv: [], isInteractive: false, confirm: spy })).toBe("blocked");
    expect(prompted).toBe(false);
  });
});

describe("installPluginPackage — wire ever.yml + install (PM mocked)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir, "plugins: []\n");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("resolves `ui` → @ever-zero/plugin-ui, wires it into ever.yml, and reports the install outcome", async () => {
    const outcome = await installPluginPackage(dir, "ui");
    expect(outcome.package).toBe("@ever-zero/plugin-ui");
    expect(outcome.ok).toBe(true);
    expect(outcome.plugins).toContain("@ever-zero/plugin-ui");
    // The reviewable data diff actually landed on disk (so a re-run / `0 remove` sees it).
    const doc = await readEverYml(dir);
    expect((doc.plugins ?? []).some((p) => p === "@ever-zero/plugin-ui")).toBe(true);
  });

  it("a FAILED package-manager run is reported (ok=false), never a silent success", async () => {
    const pm = await import("../../src/package-manager.js");
    vi.mocked(pm.runPackageManager).mockResolvedValueOnce({
      pm: "npm",
      action: "install",
      package: "@ever-zero/plugin-ui",
      status: "failed",
      exitCode: 1,
      stderr: "npm error 404",
    } as never);
    const outcome = await installPluginPackage(dir, "ui");
    expect(outcome.ok).toBe(false);
    expect(outcome.install.status).toBe("failed");
    // The ever.yml diff STILL landed (so a retry/`0 remove` can act on it).
    expect(outcome.plugins).toContain("@ever-zero/plugin-ui");
  });

  it("creates a LOCAL package.json so the install roots HERE (not an ancestor) → reports manifestCreated", async () => {
    // The temp ever repo has no package.json; installing must root the install at THIS dir so the
    // kernel (which scans only `cwd/node_modules`) can discover the plugin.
    const outcome = await installPluginPackage(dir, "ui");
    expect(outcome.manifestCreated).toBe(true);
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as {
      name: string;
      private: boolean;
    };
    expect(pkg.private).toBe(true);
    expect(pkg.name.length).toBeGreaterThan(0);
  });
});

describe("ensureLocalInstallRoot — pin the npm install root to the project", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("creates a minimal private package.json when none exists (returns true)", async () => {
    const created = await ensureLocalInstallRoot(dir);
    expect(created).toBe(true);
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    expect(pkg.private).toBe(true);
    expect(typeof pkg.name).toBe("string");
    // npm-legal: lowercase, no leading dot/underscore.
    expect(pkg.name as string).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
  });

  it("leaves an EXISTING package.json untouched (returns false, idempotent)", async () => {
    const original = `${JSON.stringify({ name: "user-owned", private: true, scripts: { build: "tsc" } }, null, 2)}\n`;
    await fs.writeFile(path.join(dir, "package.json"), original, "utf8");
    const created = await ensureLocalInstallRoot(dir);
    expect(created).toBe(false);
    // byte-for-byte unchanged — we never rewrite a manifest the user owns.
    expect(await fs.readFile(path.join(dir, "package.json"), "utf8")).toBe(original);
  });
});
