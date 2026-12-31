/**
 * @ever-zero/e2e — ephemeral sandbox (FR-011/NFR-006) + task-folder corpus loader (FR-016).
 *
 * Exercises REAL behavior:
 *   - `openSandbox` copies the framework-owned fixture tree into a THROWAWAY temp dir, never the
 *     source (NFR-006 isolation) — acceptance scenario 6.
 *   - `dispose()` removes the tree and is idempotent (FR-011).
 *   - `fixtureName` enforces the `fixture://` scheme (a task MUST NOT point at a production repo).
 *   - `loadTask`/`loadCorpus` parse + validate real YAML against `TrajectoryTask` and reject a
 *     malformed budget / non-fixture sandbox at LOAD, never mid-run (FR-010).
 *
 * Only real IO is into the OS temp dir + reading the package's own fixtures/tasks — no network,
 * no model, no git remote.
 */

import { existsSync } from "node:fs";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  FIXTURE_SCHEME,
  fixtureName,
  openSandbox,
  withSandbox,
  type Sandbox,
} from "../src/sandbox.js";
import { loadCorpus, loadTask, tasksRoot } from "../src/tasks.js";
import { openTaskSandbox } from "../src/cli.js";

const ACME = "fixture://acme-careers";

// Track sandboxes opened in a test so we always clean up even on assertion failure.
const opened: Sandbox[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((s) => s.dispose().catch(() => {})));
});

function track(s: Sandbox): Sandbox {
  opened.push(s);
  return s;
}

describe("fixtureName scheme guard (NFR-006)", () => {
  it("parses the name out of a fixture:// ref", () => {
    expect(fixtureName(`${FIXTURE_SCHEME}acme-careers`)).toBe("acme-careers");
  });

  it("rejects a non-fixture scheme — a task MUST NOT point at a production repo", () => {
    expect(() => fixtureName("https://github.com/acme/site")).toThrow(/fixture:\/\//);
    expect(() => fixtureName("/abs/path/repo")).toThrow(/NFR-006/);
  });
});

describe("openSandbox — ephemeral throwaway tree (FR-011, acceptance #6)", () => {
  it("seeds a fresh temp-dir COPY of the fixture, not the source tree (NFR-006)", async () => {
    const sandbox = track(await openSandbox(ACME));

    // The cwd is under the OS temp dir, never the repo's fixtures dir.
    // Compare the parent of the generated sandbox even when TEMP uses forward slashes on Windows.
    expect(resolve(sandbox.cwd, "..", "..")).toBe(resolve(tmpdir()));
    expect(sandbox.fixture).toBe(ACME);

    // The fixture tree was copied in.
    expect(existsSync(join(sandbox.cwd, "ever.yml"))).toBe(true);
    const ever = await readFile(join(sandbox.cwd, "ever.yml"), "utf8");
    expect(ever).toContain("Acme Careers");

    // Mutating the sandbox copy MUST NOT touch the framework-owned source fixture.
    await writeFile(join(sandbox.cwd, "ever.yml"), "tampered: true\n", "utf8");
    const srcEver = await readFile(
      join(tasksRoot(), "..", "fixtures", "acme-careers", "ever.yml"),
      "utf8",
    );
    expect(srcEver).toContain("Acme Careers");
    expect(srcEver).not.toContain("tampered");
  });

  it("dispose() removes the throwaway tree and is idempotent (FR-011)", async () => {
    const sandbox = await openSandbox(ACME);
    expect(existsSync(sandbox.cwd)).toBe(true);
    await sandbox.dispose();
    expect(existsSync(sandbox.cwd)).toBe(false);
    // Second dispose is a no-op, never throws.
    await expect(sandbox.dispose()).resolves.toBeUndefined();
  });

  it("withSandbox disposes after the callback by default", async () => {
    let capturedCwd = "";
    const out = await withSandbox(ACME, async (s) => {
      capturedCwd = s.cwd;
      return "result";
    });
    expect(out).toBe("result");
    expect(existsSync(capturedCwd)).toBe(false);
  });

  it("withSandbox keeps the tree when keep=true (the --keep-sandbox escape hatch)", async () => {
    let capturedCwd = "";
    await withSandbox(
      ACME,
      async (s) => {
        capturedCwd = s.cwd;
      },
      true,
    );
    expect(existsSync(capturedCwd)).toBe(true);
    // Clean it up ourselves since keep=true skipped disposal.
    const { rm } = await import("node:fs/promises");
    await rm(capturedCwd, { recursive: true, force: true });
  });

  it("openSandbox of a non-fixture ref throws before creating a temp dir", async () => {
    await expect(openSandbox("https://evil.example/repo")).rejects.toThrow(/fixture:\/\//);
  });
});

describe("task-folder corpus loader (FR-016)", () => {
  it("loads + validates the framework-owned corpus (the worked-example tasks)", async () => {
    const tasks = await loadCorpus();
    expect(tasks.length).toBeGreaterThanOrEqual(2);

    const byId = new Map(tasks.map((t) => [t.id, t]));
    const contact = byId.get("add-contact-form");
    expect(contact).toBeDefined();
    // §76.1 worked-example ceilings.
    expect(contact!.budget).toEqual({
      toolCalls: 12,
      filesTouched: 4,
      turns: 6,
      wallMs: 90000,
    });
    // Every task must point at a fixture:// sandbox (never a production repo, NFR-006).
    for (const t of tasks) {
      expect(t.sandboxFixture.startsWith(FIXTURE_SCHEME)).toBe(true);
    }
  });

  it("loadCorpus returns a stable (sorted) order so a corpus run is reproducible", async () => {
    const a = (await loadCorpus()).map((t) => t.id);
    const b = (await loadCorpus()).map((t) => t.id);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual(a);
  });

  it("rejects a malformed task at LOAD (a non-fixture sandbox), never mid-run (FR-010)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ever-e2e-badtask-"));
    const file = join(dir, "bad.yaml");
    await writeFile(
      file,
      [
        "id: bad",
        "prompt: do a thing",
        'sandboxFixture: "https://github.com/acme/prod"', // NOT a fixture:// ref
        "budget:",
        "  toolCalls: 12",
        "  filesTouched: 4",
        "  turns: 6",
        "  wallMs: 90000",
      ].join("\n"),
      "utf8",
    );
    await expect(loadTask(file)).rejects.toThrow();
    const { rm } = await import("node:fs/promises");
    await rm(dir, { recursive: true, force: true });
  });

  it("rejects a task whose budget ceiling is non-positive (FR-010)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ever-e2e-badbudget-"));
    const file = join(dir, "bad.yaml");
    await writeFile(
      file,
      [
        "id: bad",
        "prompt: do a thing",
        'sandboxFixture: "fixture://acme-careers"',
        "budget:",
        "  toolCalls: 0", // must be positive
        "  filesTouched: 4",
        "  turns: 6",
        "  wallMs: 90000",
      ].join("\n"),
      "utf8",
    );
    await expect(loadTask(file)).rejects.toThrow();
    const { rm } = await import("node:fs/promises");
    await rm(dir, { recursive: true, force: true });
  });
});

describe("openTaskSandbox — probe a fixture without running the agent", () => {
  it("opens the sandbox the task declares (used by --keep-sandbox / smoke tests)", async () => {
    const taskFile = join(tasksRoot(), "add-contact-form.yaml");
    const sandbox = track(await openTaskSandbox(taskFile));
    expect(sandbox.fixture).toBe(ACME);
    expect(existsSync(join(sandbox.cwd, "ever.yml"))).toBe(true);
  });
});
