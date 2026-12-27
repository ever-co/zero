/**
 * E-F38 · WHOLE-PRODUCT e2e: the SPAWNED `0 dev` server SERVES an inbound channel through the shipped
 * @ever-zero/runtime provider — `POST /channels/<kind>` runs `receive → authenticate → normalize → gate →
 * bridge.handle → reply` and returns a real 200 (the bridged reply), while a token-guarded kind with
 * no token returns a real 401 (NOT a 404). (038-channels; FR-002/FR-006/FR-009/FR-011; acceptance #2.)
 *
 * Spec 038 root cause (the gap this suite closes): `createDefaultChannelProvider(...).accept(name, req)`
 * is REAL + unit-tested in @ever-zero/runtime, but had NO production caller — the `0 dev` node:http server
 * (apps/cli/src/dev-server.ts) never invoked it, so `POST /channels/<name>` fell through to the 404
 * fallback even though the inbound surface existed and was tested. The fix builds the live provider at
 * boot from the SAME declared `channels:` block `0 channels` surfaces (apps/cli/src/channels-runtime.ts)
 * and mounts it on the dev server, so a declared channel actually RECEIVES a delivery.
 *
 * This drives the EXACT shipped `0` entry as a child process (the way an operator runs it), creds-free
 * + offline, in a fresh temp repo:
 *
 *   1. `0 init`                         — a real data repo (ever.yml + .ever/).
 *   2. author ever.yml `channels:`      — TWO generic `http` kinds: an `anonymous` + `allowAnonymous`
 *                                         public kind at `/channels/http`, and a TOKEN-GUARDED kind
 *                                         (a `shared-secret` strategy naming `CHANNEL_TOKEN`) — but the
 *                                         dev child env does NOT set `CHANNEL_TOKEN`, so that kind's
 *                                         secret NAME does not resolve and it never mounts; a request to
 *                                         it must 401 (the route prefix is declared) rather than 404.
 *   3. author content/index.md          — a deterministic page route (proves channels do not shadow it).
 *   4. `0 dev --port 0 --json`          — boots the live dev server; over the declared channels block the
 *                                         binary builds the live inbound runtime and mounts it.
 *   5. POST /channels/http {text}       — a real 200 whose JSON body reports the bridged turn ran
 *                                         (authenticate → normalize → gate → bridge.handle → reply).
 *   6. POST a token-guarded kind w/o    — a real 401 (auth fails closed) — NEVER a 404 (the previous
 *      token                              behavior, when no provider was wired). The page route still 200s.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the bridge handles each inbound turn through the deterministic OFFLINE agent —
 * no model, no network, no credential (Principle 4/8). Every assertion is on REAL spawned stdout + REAL
 * HTTP responses from the binary's own live `0 dev` server.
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

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js), derived from the manifest. */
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
// The dev child env: creds-free offline floor. `CHANNEL_TOKEN` IS set so the token-guarded kind's secret
// NAME resolves and the kind MOUNTS — then a request with no/wrong token proves the FR-009 fail-closed
// 401 (NOT a 404). The value is a by-NAME secret resolved at boot; it is never written to ever.yml (P9).
const CHANNEL_TOKEN = "s3cret-channel-token";
const CHILD_ENV = {
  ...process.env,
  EVER_AGENT_OFFLINE: "1",
  AI_GATEWAY_API_KEY: "",
  CHANNEL_TOKEN,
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
function lastJson(out: string): { ok: boolean } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean };
}

/** A long-lived `0 dev` server: its child process, the REAL listening URL, and the mounted channels. */
interface DevServerHandle {
  child: ChildProcess;
  previewUrl: string;
  channels?: { prefix: string; kinds: string[] };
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
    let channels: { prefix: string; kinds: string[] } | undefined;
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
            output?: { channels?: { prefix: string; kinds: string[] } };
            channels?: { prefix: string; kinds: string[] };
          };
          // The full result line (with `output.channels`) precedes the `listening` flush; capture either.
          const ch = obj.output?.channels ?? obj.channels;
          if (ch) channels = ch;
          if (obj.event === "listening" && typeof obj.previewUrl === "string") {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ child, previewUrl: obj.previewUrl, ...(channels ? { channels } : {}) });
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

// The declared `channels:` block: an anonymous public `http` kind (zero-config OSS default) + a
// token-guarded `chat-webhook` kind whose auth is a `shared-secret` strategy naming `CHANNEL_TOKEN`.
// The dev server addresses a kind by its KIND NAME under the prefix (the provider registers one kind
// per name): `/channels/http` and `/channels/chat-webhook`. The guarded kind's token NAME is on the
// STRATEGY (not `needs.secrets`), so the kind builds a constant-time token-compare auth gate and NO
// HMAC verify (the HMAC-signature path is a separate FR-004 concern, exercised elsewhere). A request
// to the guarded kind WITHOUT a token must 401 (auth fails closed), never 404.
const CHANNELS_YML = [
  "",
  "channels:",
  "  prefix: /channels",
  "  kinds:",
  "    - kind: http",
  "      route: /http",
  "      methods: [POST]",
  "      auth:",
  "        - strategy: anonymous",
  "      needs:",
  "        allowAnonymous: true",
  "    - kind: chat-webhook",
  "      route: /guarded",
  "      methods: [POST]",
  "      auth:",
  "        - strategy: shared-secret",
  "          secret: CHANNEL_TOKEN",
  "",
].join("\n");

describe("E-F38 · spawned `0 dev` serves an inbound channel through the shipped provider (FR-006; 401 not 404)", () => {
  let repo: string;
  let dev: DevServerHandle | undefined;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef38-chan-"));

    // 1 · `0 init` — a real data repo.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · Append the declared `channels:` block to the generated ever.yml (DATA, never code — Principle 1).
    const ymlPath = path.join(repo, "ever.yml");
    const yml = await fs.readFile(ymlPath, "utf8");
    await fs.writeFile(ymlPath, yml + CHANNELS_YML, "utf8");

    // 3 · A deterministic page route (proves the channels surface does not shadow a page).
    await fs.mkdir(path.join(repo, "content"), { recursive: true });
    await fs.writeFile(path.join(repo, "content", "index.md"), "# Acme\nWe build robots.\n", "utf8");

    // 4 · Boot the live dev server.
    dev = await startDevServer(repo);
  }, 600_000);

  afterAll(async () => {
    await killDev(dev);
    await rmRepo(repo);
  });

  it("the dev --json result reports the mounted channels surface (prefix + both kinds)", () => {
    // Both kinds mount: the anonymous http kind (zero-config) AND the token-guarded chat-webhook kind
    // (its CHANNEL_TOKEN NAME resolved in the child env). The mounted surface is observable on the wire.
    expect(dev!.channels).toBeDefined();
    expect(dev!.channels!.prefix).toBe("/channels");
    expect(dev!.channels!.kinds).toContain("http");
    expect(dev!.channels!.kinds).toContain("chat-webhook");
  });

  it("POST /channels/http {text} returns a real 200 — the bridged inbound turn ran (FR-006)", async () => {
    const res = await fetch(`${dev!.previewUrl}/channels/http`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    // The full pipeline ran (authenticate → normalize → gate → bridge.handle → reply) → an inline 200.
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; kind: string; status: number };
    expect(json.ok).toBe(true);
    expect(json.kind).toBe("http");
    expect(json.status).toBe(200);
  });

  it("POST to the token-guarded kind WITHOUT a token returns a real 401 — NOT a 404 (auth fails closed)", async () => {
    // The chat-webhook kind MOUNTED (its CHANNEL_TOKEN NAME resolved), so the route EXISTS. A request
    // with no token fails the constant-time token-compare auth gate ⇒ a real 401 (FR-009 fail-closed) —
    // NOT the 404 the dev server used to return before the provider was wired (the bug this closes).
    const noToken = await fetch(`${dev!.previewUrl}/channels/chat-webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    expect(noToken.status).toBe(401);
    const json = (await noToken.json()) as { ok: boolean; kind: string; status: number };
    expect(json.ok).toBe(false);
    expect(json.kind).toBe("chat-webhook");
    expect(json.status).toBe(401);
  });

  it("POST to the token-guarded kind WITH the right bearer token returns a real 202 (out-of-band ack)", async () => {
    // The same mounted kind, presented the correct by-NAME token, authenticates → normalize → gate →
    // bridge.handle → out-of-band ack (202) — proving the gate is the credential, not the route's
    // existence. (The reply is projected out-of-band for a webhook; the inbound request is ACKed.)
    const res = await fetch(`${dev!.previewUrl}/channels/chat-webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${CHANNEL_TOKEN}` },
      body: JSON.stringify({ text: "hello" }),
    });
    expect(res.status).toBe(202);
    const json = (await res.json()) as { ok: boolean; status: number };
    expect(json.ok).toBe(true);
    expect(json.status).toBe(202);
  });

  it("POST /channels/http with an UNKNOWN kind name 404s while the page route still 200s (no shadowing)", async () => {
    // An unknown kind under the prefix is not mounted ⇒ 404 (the route does not exist).
    const unknown = await fetch(`${dev!.previewUrl}/channels/does-not-exist`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x" }),
    });
    expect(unknown.status).toBe(404);

    // REGRESSION GUARD: the page route is unaffected by the channels surface (channels are additive).
    const page = await fetch(`${dev!.previewUrl}/`);
    expect(page.status).toBe(200);
    expect((await page.text()).toLowerCase()).toContain("acme");
  });
});
