/**
 * E-F37 · WHOLE-PRODUCT e2e: the agentic `0` CONSOLE opens and walks the quickstart (006-cli-console).
 *
 * Every other suite drives the `0` CONSOLE by importing its modules inside `ever-zero-cli`'s OWN test tree
 * (the real-Ink-mount `launch-interactive.test.ts`, the live `L7-console.live.test.ts`). NOTHING in
 * `apps/e2e` ever opened the console — `grep -rl "launchConsole|runBare" apps/e2e` was empty — so the
 * "whole-flow console open" cell of the matrix (FR-001/-003/-004/-006/-009/-011/-013, AC-1) had no e2e
 * at all (P2 plan CR-5). This closes that gap with ONE consolidated, creds-free console flow that mounts
 * the PRODUCTION launcher against the PRODUCTION offline floor over a REAL on-disk git data repo and
 * walks the on-ramp a first operator runs:
 *
 *   1. OPENS — `launchConsole` mounts the REAL Ink app (over a fake TTY, no terminal) with the
 *      PRODUCTION console surface (`resolveConsoleSurface` → the gated read + guidance-edit toolset) and
 *      the PRODUCTION deterministic OFFLINE AgentProvider floor (`makeOfflineAgent`, no model/network).
 *      The seed line is rendered into the live transcript (the console is live and self-describing).
 *   2. ONE PLAIN-LANGUAGE SENTENCE → a streamed turn appends a user+agent transcript PAIR (FR-003), and
 *      the per-turn usage ticks the footer cost above zero (NFR-007) — a real turn, not a canned shape.
 *   3. A GUIDANCE EDIT lands ONLY under `.ever/` (Principle 1 / NFR-001): the production `edit-guidance`
 *      tool writes durable guidance through the ONE permission gate, and a REAL `git status` over the
 *      working tree shows the SOLE change is `.ever/instructions.md` — NO code file is touched, and a
 *      read-only mode REFUSES the same write (the gate is airtight, never a bypass — NFR-004).
 *   4. `/why` and `/diff` return REAL reads (FR-011, read-only): `/diff` honestly reports the session's
 *      reviewable edits; `/why <url>` resolves provenance from the on-disk trace — NO agent turn, no stub.
 *   5. The FOOTER surfaces model · mode · cost (FR-013): the routed-model label, the active permission
 *      mode, and the ticked per-turn token usage are all present on the rendered footer line.
 *
 * CREDS-FREE BY DESIGN: the offline floor synthesizes the turn deterministically (no model, no network,
 * no credential — Principle 4/8), the toolset touches only the data repo via `node:fs`, and the git repo
 * is a local `git.init` working tree (pure-fs isomorphic-git, no remote/push). Every assertion is on the
 * REAL transcript, the REAL footer, REAL files on disk, and a REAL `git statusMatrix`.
 *
 * Import notes (mirror E-F3 / E-F10):
 *   - The console launcher + production surface live in `ever-zero-cli`. We import the specific SOURCE
 *     modules by relative path (`../../cli/src/...`) rather than the package barrel — the barrel is
 *     vendor-light by contract, and `apps/e2e` now declares the same `ink`/`react` ranges `ever-zero-cli`
 *     does (deduped by pnpm to ONE physical copy, verified), so the Ink mount resolves identically here.
 *   - `apps/e2e` does not name `isomorphic-git`, but `@ever-zero/git-generic` does; the one `git.*` call this
 *     test needs (init/add/commit/statusMatrix, to build + inspect the working tree the console edits)
 *     is taken from the SAME `isomorphic-git` instance the framework's data-plane drives, loaded through
 *     a `require` rooted at the git-generic source dir — never a second copy (identical to E-F10).
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { RenderOptions } from "ink";

// --- The PRODUCTION console launcher + the PRODUCTION gated surface (vendor-aligned CLI source) ---
import { launchConsole, type ConsoleHandle } from "../../cli/src/console/launch.js";
import { resolveConsoleSurface, GUIDANCE_PATH } from "../../cli/src/console/console-surface.js";
// --- The PRODUCTION deterministic OFFLINE AgentProvider floor (the creds-free CI default) ---
import { makeOfflineAgent } from "../../cli/src/offline-agent.js";
// --- The fake-TTY pair: mount the REAL Ink app WITHOUT a terminal (the same harness `ever-zero-cli` uses) ---
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdout } from "../../cli/test/console/ink-tty.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Repo root, derived from this file's location (apps/e2e/test → repo root is three levels up). */
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

/**
 * The `isomorphic-git` instance the framework's data-plane itself uses. `apps/e2e` does not depend on
 * the library, but `@ever-zero/git-generic` does — so we resolve it through a `require` rooted at the
 * git-generic SOURCE dir (its own dependency edge) and dynamic-import that exact resolved module, so
 * `git.init`/`statusMatrix` here speak to one object store, never a mismatched second copy (cf. E-F10).
 */
let git: typeof import("isomorphic-git");
beforeAll(async () => {
  const ggSrc = path.join(REPO_ROOT, "packages", "plugins", "git-generic", "src", "_resolver.cjs");
  const ggRequire = createRequire(pathToFileURL(ggSrc).href);
  const mod = (await import(pathToFileURL(ggRequire.resolve("isomorphic-git")).href)) as unknown as {
    default?: typeof import("isomorphic-git");
  } & typeof import("isomorphic-git");
  git = typeof mod.init === "function" ? mod : (mod.default as typeof import("isomorphic-git"));
  if (typeof git.init !== "function") throw new Error("could not load isomorphic-git's init() from the git-generic edge");
});

/** A fake-TTY render-option pair so the mount NEVER touches the real terminal (CI raw-mode safe). */
function fakeRender(stdout?: FakeStdout): RenderOptions {
  return {
    stdin: makeFakeStdin() as unknown as NodeJS.ReadStream,
    stdout: (stdout ?? makeFakeStdout()) as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    // debug: write the FULL frame on each render so the frame-text assertions see real output under
    // CI's `isInCi` (Ink otherwise emits only <Static> and drops the dynamic frame). See `ever-zero-cli`'s
    // launch-interactive harness for the same rationale.
    debug: true,
  };
}

/** Strip ANSI so a rendered frame can be asserted on its plain text. */
// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*[A-Za-z]|\][^]*?/g;
function allText(stdout: FakeStdout): string {
  return stdout.frames.map((f) => f.replace(ANSI, "")).join("\n");
}

/** Poll render ticks until `pred()` holds (bounded) — Ink commits frames asynchronously. */
async function waitFor(pred: () => boolean, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await flush(1);
  }
}

const handles: ConsoleHandle[] = [];
let repo: string;
let stdout: FakeStdout;

/** Mount the PRODUCTION console: the resolved gated surface + the OFFLINE floor over the temp repo. */
function openConsole(repoRoot: string): ConsoleHandle {
  const surface = resolveConsoleSurface({ repoRoot });
  stdout = makeFakeStdout();
  const handle = launchConsole({
    repoRoot,
    agent: makeOfflineAgent(),
    tools: surface.tools,
    hooks: surface.hooks,
    mcpPrompts: surface.mcpPrompts,
    // Reflect a routed-model label in the footer (Principle 8 — the console renders whatever the
    // Gateway routed; the offline floor is "resolving" by default, so we name it for the FR-013 assert).
    model: "ever-offline-floor",
    render: fakeRender(stdout),
  });
  handles.push(handle);
  return handle;
}

beforeEach(async () => {
  repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef37-"));
  // A REAL git data repo (the creds-free local floor): ever.yml + a seed content page, committed so the
  // working tree is CLEAN before the console runs — the NFR-001 status assertion then sees ONLY what the
  // console's guidance edit changed.
  await fs.mkdir(path.join(repo, ".ever", "journal"), { recursive: true });
  await fs.writeFile(path.join(repo, "ever.yml"), "plugins: []\n", "utf8");
  await fs.mkdir(path.join(repo, "content"), { recursive: true });
  await fs.writeFile(path.join(repo, "content", "index.md"), "# Home\nwelcome home\n", "utf8");
  await git.init({ fs, dir: repo, defaultBranch: "main" });
  await git.add({ fs, dir: repo, filepath: "." });
  await git.commit({
    fs,
    dir: repo,
    message: "seed",
    author: { name: "Ever Zero E2E", email: "e2e@zero.ever.co" },
  });
});

afterEach(async () => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
  await fs.rm(repo, { recursive: true, force: true });
});

/**
 * The set of repo-relative paths the working tree DIFFERS from HEAD on (added/modified/deleted), via a
 * REAL `git.statusMatrix`. A clean tree returns `[]`. Used to assert the NFR-001 invariant: a guidance
 * edit changes ONLY `.ever/…`, never a code file.
 */
async function changedPaths(dir: string): Promise<string[]> {
  const matrix = await git.statusMatrix({ fs, dir });
  // statusMatrix rows are [filepath, HEAD, WORKDIR, STAGE]; unchanged-and-tracked is [1,1,1].
  return matrix
    .filter(([, head, workdir, stage]) => !(head === 1 && workdir === 1 && stage === 1))
    .map(([filepath]) => filepath as string);
}

describe("E-F37 · the agentic `0` console opens and walks the quickstart (offline floor, real git)", () => {
  it(
    "opens with the seed line, a plain sentence drives a real turn, a guidance edit stays in .ever/, and /why·/diff read",
    async () => {
      // 1 · OPENS — the PRODUCTION launcher mounts the REAL Ink app with the PRODUCTION gated surface.
      const handle = openConsole(repo);
      await flush();

      // The console is live and self-describing: the seed system line is in the transcript AND rendered.
      expect(handle.transcript().some((l) => l.role === "system" && /Type a sentence/.test(l.content))).toBe(true);
      await waitFor(() => /Type a sentence/.test(allText(stdout)));
      expect(allText(stdout)).toMatch(/Type a sentence/);

      // The production gated toolset is actually mounted (the read + guidance-edit built-ins).
      expect(handle.tools.has("read-content")).toBe(true);
      expect(handle.tools.has("edit-guidance")).toBe(true);

      // 2 · ONE PLAIN-LANGUAGE SENTENCE → a streamed turn appends a user+agent PAIR (FR-003) and the
      // per-turn usage ticks the footer cost above zero (NFR-007). The OFFLINE floor renders it
      // deterministically — a REAL turn through the resolved AgentProvider, no model/network.
      expect(handle.footer().tokens).toBe(0);
      const turn = await handle.submitLine("make the homepage warmer");
      expect(turn.degraded).not.toBe(true); // a real agent ran (NOT the no-agent degrade path)
      expect(turn.finalReached).toBe(true);

      const roles = handle.transcript().map((l) => l.role);
      expect(roles).toContain("user");
      expect(roles).toContain("agent");
      expect(handle.transcript().find((l) => l.role === "user")?.content).toBe("make the homepage warmer");
      // NFR-007: the completed turn ticked the footer's token usage above zero (a real per-turn cost).
      expect(handle.footer().tokens).toBeGreaterThan(0);

      // 3 · A GUIDANCE EDIT lands ONLY under `.ever/` (Principle 1 / NFR-001). The OFFLINE floor streams
      // a plan but issues no tool call (tool-calling is the 007 adapter's job), so we drive the SAME
      // production `edit-guidance` tool the agent would, THROUGH the one permission gate — exactly the
      // gated path FR-016/NFR-004 require — and assert the on-disk + git-status invariant.
      const editTool = handle.tools.get("edit-guidance")!;
      const accept = { sessionId: handle.session.id, mode: "accept-edits" as const, repoRoot: repo };
      const applied = await handle.tools.guard(editTool, accept)({ text: "prefer a warmer, friendlier tone" });
      expect(applied.ok).toBe(true);
      expect(applied.ok && applied.edit?.path).toBe(GUIDANCE_PATH);

      // The guidance line was actually written to the durable FACT path…
      const guidance = await fs.readFile(path.join(repo, ".ever", "instructions.md"), "utf8");
      expect(guidance).toContain("prefer a warmer, friendlier tone");

      // …and a REAL `git status` proves the SOLE working-tree change is under `.ever/` — NO code file
      // (content/*, ever.yml, src/*) was touched. This is the NFR-001 "data, never code" invariant.
      const changed = await changedPaths(repo);
      expect(changed).toContain(".ever/instructions.md");
      expect(changed.every((p) => p.startsWith(".ever/"))).toBe(true);
      expect(changed.some((p) => /\.(ts|tsx|js|jsx)$/.test(p) || p.startsWith("content/") || p === "ever.yml")).toBe(false);

      // The gate is airtight: the SAME write under a blocking (read-only) mode is REFUSED before it runs
      // (never a bypass — NFR-004). A fresh repo would gain no guidance file from a refused write.
      const fresh = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef37-ro-"));
      try {
        const roHandle = openConsole(fresh);
        await flush();
        const roTool = roHandle.tools.get("edit-guidance")!;
        const readOnly = { sessionId: roHandle.session.id, mode: "read-only" as const, repoRoot: fresh };
        const refused = await roHandle.tools.guard(roTool, readOnly)({ text: "should not land" });
        expect(refused.ok).toBe(false);
        await expect(fs.readFile(path.join(fresh, ".ever", "instructions.md"), "utf8")).rejects.toThrow();
      } finally {
        await fs.rm(fresh, { recursive: true, force: true });
      }

      // 4 · `/diff` returns a REAL read (read-only, no agent turn): with no approved prompt-mode write
      // recorded in THIS session's edit log, it honestly reports there is nothing pending — not a stub.
      const agentLinesBefore = handle.transcript().filter((l) => l.role === "agent").length;
      const diff = await handle.submitLine("/diff");
      expect(diff.text).toMatch(/no pending edits/i);
      expect(diff.text).not.toMatch(/TODO|pending wiring/i);
      // An inspect slash drove NO additional agent turn (it is read-only).
      expect(handle.transcript().filter((l) => l.role === "agent").length).toBe(agentLinesBefore);

      // `/why <url>` resolves provenance from the on-disk trace (read-only). With no render trace yet for
      // this route it reports an HONEST "not found" — a REAL read of the trace dir, never an invention.
      const why = await handle.submitLine("/why /");
      expect(why.text.length).toBeGreaterThan(0);
      expect(why.text).not.toMatch(/TODO|pending wiring/i);
      expect(handle.transcript().filter((l) => l.role === "agent").length).toBe(agentLinesBefore);

      // 5 · The FOOTER surfaces model · mode · cost (FR-013): the routed-model label, the active
      // permission mode, and the ticked per-turn token usage are all present on the rendered footer line.
      const footer = handle.footer();
      expect(footer.model).toBe("ever-offline-floor");
      expect(footer.mode).toBe("prompt"); // the default permission mode the console opens in
      expect(footer.tokens).toBeGreaterThan(0);
      const text = allText(stdout);
      expect(text).toContain("ever-offline-floor"); // the model label re-rendered to the footer frame
      expect(text).toMatch(/prompt/); // the mode re-rendered to the footer frame
    },
    60_000,
  );
});
