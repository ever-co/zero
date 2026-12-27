/**
 * E-F-CLI-RENDER-TARGETS · WHOLE-PRODUCT e2e (the W7 close-out): the SPAWNED `0` binary DISCOVERS the
 * opt-in render targets an author declared in ever.yml `plugins:` — both ENUMERATING them via `0 targets`
 * AND USING them on the live `0 dev` serve path (004-render-ir + 018-output-modes; FR-009/FR-010/FR-013).
 *
 * The gap this closes: `0 targets` and the `0 dev` server previously only knew the kit-html DEFAULT
 * renderer registry (`site` + `app:islands`). The ever.yml-declared opt-in renderers
 * (`@ever-zero/render-react` → `app:rsc`, `@ever-zero/render-mobile` → `mobile`) registered against kit-html's
 * registry only when a host explicitly wired them — never from the `0` binary reading ever.yml. So
 * `0 add render-react` then `0 targets`/serve did not show or use the new target. This suite proves the
 * fix end-to-end through the EXACT shipped `0` entry, as an operator runs it.
 *
 * It drives the real `0` entry (`ever-zero-cli`'s `bin["0"]`) as a child process, creds-free + offline, in
 * a fresh temp data repo:
 *
 *   SUITE A (React / app:rsc):
 *     1. author ever.yml `plugins: [render-react]` + `output: app:rsc` + a content/index.md page.
 *     2. `0 targets`            → the JSON listing now INCLUDES `app:rsc` with its honest maturity
 *                                 (`experimental`, ready:false) — the declared renderer is enumerated.
 *     3. `0 dev --port 0 --json`→ boots the live server; curl `/` returns React-RENDERED HTML grounded
 *                                 in the committed page content (the React SSR lowering ran on the wire).
 *
 *   SUITE B (mobile):
 *     1. author ever.yml `plugins: [render-mobile]` + `output: mobile` + a content/index.md page.
 *     2. `0 targets`            → the listing now INCLUDES `mobile` (`pragmatic-first`, ready:true).
 *     3. `0 dev --port 0 --json`→ curl `/` returns the mobile shell's web build grounded in the content.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the render path is the deterministic OFFLINE agent → the opt-in renderer's
 * lowering — no model, no network, no credential (Principle 4/8). Every assertion is on REAL spawned
 * stdout + REAL HTTP responses from the binary's own live `0 dev` server.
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
// A require rooted in THIS test file so package resolution walks up from apps/e2e (the same trick the
// sibling spawned-binary suites use). `_resolver.cjs` need not exist — createRequire only seeds resolution.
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

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]`, derived from the manifest. */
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

const CHILD_ENV = {
  ...process.env,
  EVER_AGENT_OFFLINE: "1",
  AI_GATEWAY_API_KEY: "",
  CI: "1",
  FORCE_COLOR: "0",
};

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
function lastJson(out: string): { ok: boolean; output: unknown } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; output: unknown };
}

interface TargetRow {
  target: string;
  maturity: string;
  ready: boolean;
}

/** A long-lived `0 dev` server handle: its child + the REAL listening URL + the reported output mode. */
interface DevServerHandle {
  child: ChildProcess;
  previewUrl: string;
  outputMode?: string;
}

/** Spawn `0 dev --port 0 --json` and resolve once the binary flushes its `listening` URL line. */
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
    let outputMode: string | undefined;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`\`0 dev\` never reported a listening URL in ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      for (const raw of stdout.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const obj = JSON.parse(line) as {
            event?: string;
            previewUrl?: string;
            outputMode?: string;
            output?: { outputMode?: string };
          };
          const om = obj.output?.outputMode ?? obj.outputMode;
          if (om) outputMode = om;
          if (obj.event === "listening" && typeof obj.previewUrl === "string") {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ child, previewUrl: obj.previewUrl, ...(outputMode ? { outputMode } : {}) });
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

/** Kill a long-lived `0 dev` child + WAIT for it to exit (Windows holds the dir handle until reaped). */
async function killDev(dev: DevServerHandle | undefined): Promise<void> {
  if (dev?.child && dev.child.exitCode === null) {
    await new Promise<void>((resolve) => {
      dev.child.once("close", () => resolve());
      dev.child.kill("SIGKILL");
      setTimeout(resolve, 3_000);
    });
  }
}

/** Best-effort temp-dir cleanup with a short retry (a just-reaped child can briefly lock the dir). */
async function rmRepo(repo: string | undefined): Promise<void> {
  if (!repo) return;
  for (let i = 0; i < 5; i++) {
    try {
      await fs.rm(repo, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** Author a fresh data repo (ever.yml + .ever/ + content/index.md) with the given ever.yml body. */
async function makeRepo(prefix: string, everYml: string, body: string): Promise<string> {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  await fs.mkdir(path.join(repo, ".ever", "journal"), { recursive: true });
  await fs.mkdir(path.join(repo, "content"), { recursive: true });
  await fs.writeFile(path.join(repo, "ever.yml"), everYml, "utf8");
  await fs.writeFile(path.join(repo, "content", "index.md"), body, "utf8");
  return repo;
}

const PAGE_BODY = "# Home\nwelcome home marker text\n";

describe("E-F-CLI-RENDER-TARGETS · spawned `0` discovers opt-in render plugins from ever.yml (W7 close-out)", () => {
  beforeAll(() => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // SUITE A — React (app:rsc).
  // ───────────────────────────────────────────────────────────────────────────
  describe("React renderer (output: app:rsc + plugins:[render-react])", () => {
    let repo: string;
    let dev: DevServerHandle | undefined;

    beforeAll(async () => {
      repo = await makeRepo("ever-e2e-rt-react-", "plugins:\n  - render-react\noutput: app:rsc\n", PAGE_BODY);
    }, 60_000);
    afterAll(async () => {
      await killDev(dev);
      await rmRepo(repo);
    });

    it("`0 targets` enumerates the declared app:rsc target with honest (experimental) maturity", async () => {
      const res = await runZero(["targets"], repo);
      expect(res.code, res.stderr).toBe(0);
      const out = lastJson(res.stdout).output as { targets: TargetRow[] };
      const keys = out.targets.map((t) => t.target);
      // The OPT-IN React target is now visible to the operator (it was not before this fix).
      expect(keys).toContain("app:rsc");
      // …and still lists the kit defaults (additive — nothing was removed).
      expect(keys).toContain("site");
      expect(keys).toContain("app:islands");
      const rsc = out.targets.find((t) => t.target === "app:rsc")!;
      expect(rsc.maturity).toBe("experimental");
      expect(rsc.ready).toBe(false); // honest status (§61): experimental is not "ready to depend on".
    }, 90_000);

    it(
      "`0 dev` serves the React lowering grounded in the committed page (live HTTP over the spawned binary)",
      async () => {
        dev = await startDevServer(repo);
        // The binary reported it is serving the app:rsc opt-in mode (observability on --json).
        expect(dev.outputMode).toBe("app:rsc");
        const res = await fetch(dev.previewUrl + "/");
        const html = await res.text();
        expect(res.status).toBe(200);
        expect(html).toContain("<!doctype html>");
        // The React SSR lowering rendered the route's REAL committed body into the served HTML — proving
        // the declared renderer (not the inert built-in) ran on the wire.
        expect(html).toContain("welcome home marker text");
      },
      150_000,
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // SUITE B — mobile.
  // ───────────────────────────────────────────────────────────────────────────
  describe("mobile renderer (output: mobile + plugins:[render-mobile])", () => {
    let repo: string;
    let dev: DevServerHandle | undefined;

    beforeAll(async () => {
      repo = await makeRepo("ever-e2e-rt-mobile-", "plugins:\n  - render-mobile\noutput: mobile\n", PAGE_BODY);
    }, 60_000);
    afterAll(async () => {
      await killDev(dev);
      await rmRepo(repo);
    });

    it("`0 targets` enumerates the declared mobile target (pragmatic-first, ready)", async () => {
      const res = await runZero(["targets"], repo);
      expect(res.code, res.stderr).toBe(0);
      const out = lastJson(res.stdout).output as { targets: TargetRow[] };
      const mobile = out.targets.find((t) => t.target === "mobile");
      expect(mobile).toBeDefined();
      expect(mobile!.maturity).toBe("pragmatic-first");
      expect(mobile!.ready).toBe(true);
    }, 90_000);

    it(
      "`0 dev` serves the mobile shell's web build grounded in the committed page (live HTTP)",
      async () => {
        dev = await startDevServer(repo);
        expect(dev.outputMode).toBe("mobile");
        const res = await fetch(dev.previewUrl + "/");
        const html = await res.text();
        expect(res.status).toBe(200);
        expect(html).toContain("<!doctype html>");
        // The mobile renderer delegates HTML to the kit-html web build, so the committed body content
        // is grounded into the served page (the mobile target served, not the inert built-in).
        expect(html).toContain("welcome home marker text");
      },
      150_000,
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // DEFAULT — no opt-in renderer declared ⇒ byte-identical default behavior.
  // ───────────────────────────────────────────────────────────────────────────
  describe("default project (no renderer plugins) — unchanged", () => {
    let repo: string;
    afterAll(async () => {
      await rmRepo(repo);
    });

    it("`0 targets` lists ONLY the kit defaults (no app:rsc / mobile) — OSS default preserved", async () => {
      repo = await makeRepo("ever-e2e-rt-default-", "plugins: []\n", PAGE_BODY);
      const res = await runZero(["targets"], repo);
      expect(res.code, res.stderr).toBe(0);
      const out = lastJson(res.stdout).output as { targets: TargetRow[] };
      const keys = out.targets.map((t) => t.target);
      expect(keys).toContain("site");
      expect(keys).toContain("app:islands");
      expect(keys).not.toContain("app:rsc");
      expect(keys).not.toContain("mobile");
    }, 90_000);
  });
});
