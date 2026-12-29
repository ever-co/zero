/**
 * the bare `0` runtime entry (`runBare` + `makeDeploySeam`, src/bare.ts). The
 * pure branch decision (`parseBareArgs`/`decideBareBranch`) is covered elsewhere; this drives the
 * REAL `runBare` over REAL temp dirs in each directory state (empty/has-content/detected-app/
 * ever-repo) so the branch SWITCH and its machine-readable hand-off logs are exercised, and the
 * `/deploy` console seam (`makeDeploySeam`) is driven creds-free so its un-provisioned throw surfaces.
 *
 * The console branch mounts an Ink app; we mock ONLY the launch + surface seams (so no terminal app is
 * spawned) and assert `runBare` reaches them with the resolved context — every line of `runBare`'s own
 * logic still runs against the REAL resolved CommandContext. No network, no real model, no real deploy.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";
import { PromptCancelledError, runScaffolder } from "create-ever-zero";
import * as appPrompt from "../src/detected-app.js";

// Keep the real writer. Supply the answers at the same seam as the standalone binary.
vi.mock("create-ever-zero", async (importOriginal) => {
  const actual = await importOriginal<typeof import("create-ever-zero")>();
  return {
    ...actual,
    runScaffolder: vi.fn((options: Parameters<typeof actual.runScaffolder>[0]) =>
      actual.runScaffolder({
        ...options,
        inputs: { name: "sample", seed: { kind: "blank" }, gitHost: "github", modelServing: "hosted" },
      }),
    ),
  };
});

// Mock the Ink launch + the surface resolver so the console branch never mounts a real terminal app.
// The launch mock returns a CONTROLLER whose `waitUntilExit()` resolves on demand (fix B): `runBare`
// now AWAITS `controller.waitUntilExit?.()`, so the mock must hand back a controller exposing it (an
// already-resolved promise here, so these branch-routing assertions don't block). The
// await-until-exit behavior itself is asserted explicitly further below with a deferred resolver.
let consoleExit: { promise: Promise<void>; resolve: () => void };
function deferExit(): void {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  consoleExit = { promise, resolve };
}
const launchConsole = vi.fn(() => ({ waitUntilExit: () => consoleExit.promise }));
const resolveConsoleSurface = vi.fn(() => ({ tools: [], hooks: [], mcpPrompts: [] }));
vi.mock("../src/console/launch.js", () => ({ launchConsole: (opts: unknown) => launchConsole(opts) }));
vi.mock("../src/console/console-surface.js", () => ({
  resolveConsoleSurface: (opts: unknown) => resolveConsoleSurface(opts),
}));
// Mock the self-update check so these branch tests never hit the network (`npm view`) nor the real
// per-user cache dir. The gate is forced OFF here; the update-check's own behavior is covered by
// test/update-check.test.ts. (These tests set process.stdin.isTTY=true, which would otherwise pass the
// real gate.)
vi.mock("../src/update-check.js", () => ({
  shouldRunUpdateCheck: () => false,
  maybeOfferSelfUpdate: vi.fn(async () => ({
    currentVersion: null,
    latestVersion: null,
    offered: false,
    accepted: false,
    updated: false,
  })),
  JUST_RAN_ENV: "EVER_SELF_UPDATE_JUST_RAN",
}));

import { runBare, forceConsoleIfRequested, agentModelLabel, FORCE_CONSOLE_ENV } from "../src/bare.js";
import type { BareBranch } from "../src/dispatch.js";
import type { RepoContext } from "../src/repo-context.js";

let cwdSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;
let logged: string[];

// The bare-`0` console branch now requires an INTERACTIVE stdin (a TTY) before it mounts the Ink app
// (the non-TTY-crash guard in bare.ts). Under vitest `process.stdin.isTTY` is undefined (non-TTY), so
// simulate a real terminal for these tests — they assert the console MOUNTS, which is the TTY scenario.
// (The non-TTY exit-cleanly path is covered in test/console/non-tty-console.test.ts.)
let prevIsTTY: boolean | undefined;
beforeEach(() => {
  logged = [];
  prevIsTTY = process.stdin.isTTY;
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  // Default: the console "exits" immediately so branch-routing assertions don't block. A test that
  // asserts the AWAIT behavior re-arms a deferred resolver via `deferExit()`.
  consoleExit = { promise: Promise.resolve(), resolve: () => {} };
  logSpy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  Object.defineProperty(process.stdin, "isTTY", { value: prevIsTTY, configurable: true });
  cwdSpy?.mockRestore();
  logSpy.mockRestore();
  launchConsole.mockReset();
  launchConsole.mockReturnValue({ waitUntilExit: () => consoleExit.promise });
  resolveConsoleSurface.mockReset();
  resolveConsoleSurface.mockReturnValue({ tools: [], hooks: [], mcpPrompts: [] });
});

/** Point process.cwd() at `dir` so the REAL makeContext resolves that dir's repo state. */
function chdirTo(dir: string): void {
  cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir);
}

describe("runBare — scaffold branch (empty dir)", () => {
  let dir: string;
  let outputTTY: boolean | undefined;
  let exitCode: typeof process.exitCode;

  beforeEach(async () => {
    dir = await makeTmpDir();
    chdirTo(dir);
    outputTTY = process.stdout.isTTY;
    exitCode = process.exitCode;
    Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
    vi.stubEnv("CI", undefined);
    vi.mocked(runScaffolder).mockClear();
  });

  afterEach(async () => {
    Object.defineProperty(process.stdout, "isTTY", { value: outputTTY, configurable: true });
    process.exitCode = exitCode;
    vi.unstubAllEnvs();
    await rmTmpDir(dir);
  });

  it("uses the shared prompts and creates a project in the current folder", async () => {
    await runBare([]);
    expect(runScaffolder).toHaveBeenCalledWith({ targetDir: dir, log: expect.any(Function) });
    expect((await fs.readdir(dir)).sort()).toEqual([".ever", ".git", "ever.yml"]);
    expect(logged.at(-1)).toContain("created ./");
    expect(launchConsole).not.toHaveBeenCalled();
  });

  it("propagates setup errors other than a cancelled prompt", async () => {
    vi.mocked(runScaffolder).mockRejectedValueOnce(new Error("setup failed"));
    await expect(runBare([])).rejects.toThrow("setup failed");
    expect(process.exitCode).toBe(exitCode);
  });

  it("leaves an empty folder untouched when setup is cancelled", async () => {
    vi.mocked(runScaffolder).mockRejectedValueOnce(new PromptCancelledError());
    await runBare([]);
    expect(process.exitCode).toBe(130);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it.each(["stdin", "stdout", "CI"] as const)("keeps the %s hand-off read-only", async (mode) => {
    if (mode === "CI") vi.stubEnv("CI", "true");
    else Object.defineProperty(process[mode], "isTTY", { value: false, configurable: true });
    await runBare([]);
    const out = JSON.parse(logged.at(-1)!);
    expect(out.branch).toBe("scaffold");
    expect(out.hint).toContain("0 init");
    expect(out.hint).not.toContain("@latest");
    expect(runScaffolder).not.toHaveBeenCalled();
    expect(await fs.readdir(dir)).toEqual([]);
  });
});

describe("runBare — autodiscover branch (dir with content, no ever.yml)", () => {
  it("emits a machine-readable autodiscover hand-off", async () => {
    const dir = await makeTmpDir();
    try {
      await fs.writeFile(path.join(dir, "README.md"), "# hi\n", "utf8");
      chdirTo(dir);
      await runBare([]);
      const out = JSON.parse(logged.at(-1)!);
      expect(out.branch).toBe("autodiscover");
      expect(out.hint).toMatch(/0 init/);
      expect(out.hint).not.toContain("@latest");
    } finally {
      await rmTmpDir(dir);
    }
  });
});

describe("runBare — offer-init branch (detected app)", () => {
  it("reports all three choices in CI without changing the app", async () => {
    const dir = await makeTmpDir();
    vi.stubEnv("CI", "1");
    try {
      await fs.writeFile(path.join(dir, "next.config.js"), "module.exports = {}\n", "utf8");
      chdirTo(dir);
      await runBare([]);
      const out = JSON.parse(logged.at(-1)!);
      expect(out.branch).toBe("offer-init");
      expect(out.detectedApp).toBe("next");
      expect(out.hint).toMatch(/0 migrate/);
      expect(out.hint).toContain("0 shadow");
      expect(out.choices).toEqual(["init-in-place", "source-migration", "observe-traffic"]);
      expect(await fs.readdir(dir)).toEqual(["next.config.js"]);
    } finally {
      vi.unstubAllEnvs();
      await rmTmpDir(dir);
    }
  });
});

describe("runBare — interactive existing app choices", () => {
  let dir: string;
  let outputTTY: boolean | undefined;
  let exitCode: typeof process.exitCode;

  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "astro.config.mjs"), "throw new Error('never load host code')");
    await fs.writeFile(path.join(dir, "README.md"), "# Existing docs");
    chdirTo(dir);
    outputTTY = process.stdout.isTTY;
    exitCode = process.exitCode;
    Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
    vi.stubEnv("CI", undefined);
  });

  afterEach(async () => {
    vi.mocked(appPrompt.promptAppChoice).mockRestore();
    Object.defineProperty(process.stdout, "isTTY", { value: outputTTY, configurable: true });
    process.exitCode = exitCode;
    vi.unstubAllEnvs();
    await rmTmpDir(dir);
  });

  it("uses the in-place writer only for an explicit init and preserves the app", async () => {
    const ask = vi.spyOn(appPrompt, "promptAppChoice").mockResolvedValue("init-in-place");
    await runBare([]);
    expect(ask).toHaveBeenCalledWith("Astro");
    expect(await fs.readFile(path.join(dir, "README.md"), "utf8")).toBe("# Existing docs");
    expect(await fs.readFile(path.join(dir, "astro.config.mjs"), "utf8")).toContain("never load host code");
    expect((await fs.readdir(dir)).sort()).toEqual([".ever", ".git", "README.md", "astro.config.mjs", "ever.yml"]);
    expect(logged.join("\n")).toContain("renders alongside");
    expect(launchConsole).not.toHaveBeenCalled();
  });

  it.each([
    ["source-migration", "0 migrate --help"],
    ["observe-traffic", "0 shadow --help"],
    ["cancel", "No files changed"],
    ["invalid", "No files changed"],
  ] as const)("handles %s without writing or starting a service", async (choice, message) => {
    vi.spyOn(appPrompt, "promptAppChoice").mockResolvedValue(choice);
    await runBare([]);
    expect(logged.join("\n")).toContain(message);
    expect((await fs.readdir(dir)).sort()).toEqual(["README.md", "astro.config.mjs"]);
    expect(launchConsole).not.toHaveBeenCalled();
    if (choice === "cancel") expect(process.exitCode).toBe(130);
    if (choice === "invalid") expect(process.exitCode).toBe(2);
  });

  it.each(["stdin", "stdout"] as const)("does not prompt with redirected %s", async (stream) => {
    const ask = vi.spyOn(appPrompt, "promptAppChoice").mockResolvedValue("init-in-place");
    Object.defineProperty(process[stream], "isTTY", { value: false, configurable: true });
    await runBare([]);
    expect(ask).not.toHaveBeenCalled();
    expect(JSON.parse(logged.at(-1)!).choices).toHaveLength(3);
    expect((await fs.readdir(dir)).sort()).toEqual(["README.md", "astro.config.mjs"]);
  });
});

describe("runBare — console branch (ever repo)", () => {
  it("resolves the surface + launches the console with the repo root + deploy seam (no log hand-off)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-local\n");
      chdirTo(dir);
      await runBare([]);
      expect(resolveConsoleSurface).toHaveBeenCalledWith({ repoRoot: dir });
      expect(launchConsole).toHaveBeenCalledTimes(1);
      const opts = launchConsole.mock.calls[0]![0] as { repoRoot: string; deploy: (a: string) => Promise<unknown> };
      expect(opts.repoRoot).toBe(dir);
      expect(typeof opts.deploy).toBe("function");
      // Q1 regression: this creds-free repo resolves to the OFFLINE FLOOR (agentOffline=true), so NO
      // model label is passed — the footer keeps the prior `resolving…` placeholder (unchanged behavior).
      expect((opts as { model?: string }).model).toBeUndefined();
      // No JSON hand-off line on the console branch (it returns after launch).
      expect(logged).toHaveLength(0);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("AWAITS the console's waitUntilExit — runBare does NOT resolve until the console exits (fix B)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-local\n");
      chdirTo(dir);
      // Re-arm a DEFERRED exit so the console is "still open" until we resolve it. This is the heart of
      // fix B: a spawned `0` on the no-TTY hosted floor must stay alive until the session ends, so
      // `runBare` must not resolve while the Ink console is still running.
      deferExit();

      let resolved = false;
      const run = runBare([]).then(() => {
        resolved = true;
      });
      // Wait until the console has MOUNTED (kernel boot can take longer than a fixed delay under full
      // suite load, so poll for the launch rather than a brittle timeout).
      for (let i = 0; i < 200 && launchConsole.mock.calls.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(launchConsole).toHaveBeenCalledTimes(1);
      // The console is mounted and the deferred exit is still pending: if `runBare` did NOT await
      // waitUntilExit it would have resolved by now (the ~4s "session ended immediately" bug). Give the
      // microtask + macrotask queues a few turns to prove it stays pending.
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
      expect(resolved).toBe(false);

      // Now the console "exits" (the user quits / Ink unmounts) → runBare finally resolves.
      consoleExit.resolve();
      await run;
      expect(resolved).toBe(true);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("threads a --profile overlay into the console (profileName present)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-hosted\n");
      await fs.mkdir(path.join(dir, ".ever", "profiles"), { recursive: true });
      await fs.writeFile(
        path.join(dir, ".ever", "profiles", "staging.yml"),
        "agent: ever-provider-local\n",
        "utf8",
      );
      chdirTo(dir);
      await runBare(["--profile", "staging"]);
      const opts = launchConsole.mock.calls[0]![0] as { profileName?: string };
      expect(opts.profileName).toBe("staging");
    } finally {
      await rmTmpDir(dir);
    }
  });

  describe("the /deploy console seam (makeDeploySeam, CR-1)", () => {
    it("creds-free with NO target provisioned → the seam throws the typed un-provisioned error", async () => {
      const dir = await makeTmpDir();
      try {
        await makeEverRepo(dir, "agent: ever-provider-local\n");
        chdirTo(dir);
        await runBare([]);
        const deploy = (launchConsole.mock.calls[0]![0] as { deploy: (a: string) => Promise<unknown> }).deploy;
        // No deploy target is resolved in this creds-free repo → DeployOps.deploy throws (honest, not a crash-out).
        await expect(deploy("--prod")).rejects.toMatchObject({ code: "deploy-target-not-provisioned" });
      } finally {
        await rmTmpDir(dir);
      }
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// forceConsoleIfRequested — the additive hosted-console robustness aid (root cause A).
// Default local UX is unchanged: with the env signal ABSENT every decision is returned VERBATIM.
// ─────────────────────────────────────────────────────────────────────────────

describe("forceConsoleIfRequested (additive hosted aid, gated by EVER_FORCE_CONSOLE)", () => {
  /** A minimal RepoContext for an `ever.yml`-bearing dir whose `.ever/` presence we can toggle. */
  function repoFixture(over: Partial<RepoContext> = {}): RepoContext {
    return {
      cwd: "/data",
      isEverRepo: false,
      dirState: "detected-app",
      detectedApp: null,
      everYmlPath: "/data/ever.yml",
      everDir: null,
      ...over,
    };
  }
  const autodiscover = (repo: RepoContext): BareBranch => ({ kind: "autodiscover", repo });

  it("with the signal ABSENT, returns the decision VERBATIM (local default unchanged)", () => {
    const repo = repoFixture();
    const decided = autodiscover(repo);
    expect(forceConsoleIfRequested(decided, repo, {})).toBe(decided);
  });

  it("with a NON-'1' value (e.g. 'true' / '0' / ''), it is a no-op (only the exact opt-in flips)", () => {
    const repo = repoFixture();
    const decided = autodiscover(repo);
    for (const v of ["true", "0", "", "yes"]) {
      expect(forceConsoleIfRequested(decided, repo, { [FORCE_CONSOLE_ENV]: v })).toBe(decided);
    }
  });

  it("with EVER_FORCE_CONSOLE=1 AND an ever.yml present, PROMOTES a non-console branch to console", () => {
    const repo = repoFixture({ dirState: "detected-app", detectedApp: "next" });
    const out = forceConsoleIfRequested({ kind: "offer-init", repo }, repo, { [FORCE_CONSOLE_ENV]: "1" });
    expect(out.kind).toBe("console");
    expect(out.repo).toBe(repo);
  });

  it("with EVER_FORCE_CONSOLE=1 but NO ever.yml, it does NOT force a console (nothing to render against)", () => {
    const repo = repoFixture({ everYmlPath: null, dirState: "has-content" });
    const decided = autodiscover(repo);
    expect(forceConsoleIfRequested(decided, repo, { [FORCE_CONSOLE_ENV]: "1" })).toBe(decided);
  });

  it("an already-console decision is returned unchanged even under the signal", () => {
    const repo = repoFixture({ isEverRepo: true, dirState: "ever-repo", everDir: "/data/.ever" });
    const decided: BareBranch = { kind: "console", repo };
    expect(forceConsoleIfRequested(decided, repo, { [FORCE_CONSOLE_ENV]: "1" })).toBe(decided);
  });
});

describe("runBare — hosted aid end-to-end: an ever.yml WITHOUT .ever/ opens the console under the signal", () => {
  afterEach(() => {
    delete process.env[FORCE_CONSOLE_ENV];
  });

  it("EVER_FORCE_CONSOLE=1: a materialized data-repo (ever.yml, no .ever/) reaches launchConsole", async () => {
    const dir = await makeTmpDir();
    try {
      // A MATERIALIZED hosted data-repo: ever.yml present, but NO .ever/ dir (root cause A). Without the
      // aid this dir is `detected-app`/`has-content` and the console never opens.
      await fs.writeFile(path.join(dir, "ever.yml"), "agent: ever-provider-local\n", "utf8");
      process.env[FORCE_CONSOLE_ENV] = "1";
      chdirTo(dir);
      await runBare([]);
      // The aid promoted the branch → the console mounted (and produced NO JSON hand-off line).
      expect(launchConsole).toHaveBeenCalledTimes(1);
      const opts = launchConsole.mock.calls[0]![0] as { repoRoot: string };
      expect(opts.repoRoot).toBe(dir);
      expect(logged).toHaveLength(0);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("WITHOUT the signal: the SAME dir falls through to the autodiscover hand-off (local default intact)", async () => {
    const dir = await makeTmpDir();
    try {
      await fs.writeFile(path.join(dir, "ever.yml"), "agent: ever-provider-local\n", "utf8");
      chdirTo(dir);
      await runBare([]);
      // Default behavior preserved: an ever.yml-only dir with no .ever/ is NOT an ever-repo → the console
      // does NOT open; the autodiscover hand-off is emitted exactly as before.
      expect(launchConsole).not.toHaveBeenCalled();
      const out = JSON.parse(logged.at(-1)!);
      expect(out.branch).toBe("autodiscover");
    } finally {
      await rmTmpDir(dir);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// agentModelLabel — Q1: the footer's `model` segment no longer reads `resolving…` forever on the
// bare/hosted console path. Pure, display-only, defensive; gated on a REAL (non-offline) provider.
// ─────────────────────────────────────────────────────────────────────────────
describe("agentModelLabel (Q1 — footer model label from the resolved ever.yml agent block)", () => {
  it("formats the hosted `{ vendor, name }` model field as `vendor/name`", () => {
    const config = { agent: { provider: "provider-ai-openrouter", model: { vendor: "anthropic", name: "claude-3.5-sonnet" } } };
    expect(agentModelLabel(config, false)).toBe("anthropic/claude-3.5-sonnet");
  });

  it("formats a core ModelRef `{ provider, model }` field as `provider/model`", () => {
    expect(agentModelLabel({ agent: { model: { provider: "openai", model: "gpt-4o-mini" } } }, false)).toBe(
      "openai/gpt-4o-mini",
    );
  });

  it("returns a bare gateway-style string model verbatim (trimmed)", () => {
    expect(agentModelLabel({ agent: { model: "  anthropic/claude-3.5-sonnet  " } }, false)).toBe(
      "anthropic/claude-3.5-sonnet",
    );
  });

  it("returns null when the agent is the OFFLINE FLOOR (no real model resolved) — keeps the placeholder", () => {
    // Even with a fully-specified model block, an offline floor makes no model claim.
    expect(agentModelLabel({ agent: { model: { vendor: "anthropic", name: "claude-3.5-sonnet" } } }, true)).toBeNull();
  });

  it("returns null for a missing / non-object / model-less agent block (defensive — never throws)", () => {
    expect(agentModelLabel({}, false)).toBeNull();
    expect(agentModelLabel({ agent: null }, false)).toBeNull();
    expect(agentModelLabel({ agent: "ever-provider-local" }, false)).toBeNull();
    expect(agentModelLabel({ agent: { provider: "x" } }, false)).toBeNull(); // no model field
    expect(agentModelLabel({ agent: { model: {} } }, false)).toBeNull(); // empty model object
    expect(agentModelLabel({ agent: { model: "   " } }, false)).toBeNull(); // whitespace-only string
    expect(agentModelLabel(null, false)).toBeNull();
    expect(agentModelLabel(undefined, false)).toBeNull();
  });

  it("falls back to just the model name when only the right-hand field is present", () => {
    expect(agentModelLabel({ agent: { model: { name: "claude-3.5-sonnet" } } }, false)).toBe("claude-3.5-sonnet");
    expect(agentModelLabel({ agent: { model: { model: "gpt-4o-mini" } } }, false)).toBe("gpt-4o-mini");
  });
});
