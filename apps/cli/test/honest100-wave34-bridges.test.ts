/**
 * the remaining real-logic gaps in the local git data-plane bridge, the `0 shadow`
 * surface, the `0 workflow` runner verb, and the `0 login` live success leg. Each test drives REAL
 * behavior over a REAL temp repo / a scripted loopback auth fetch — no network, no real model.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { VerbResult } from "../src/contracts.js";
import { TeachingJournalStore } from "../src/journal.js";

/** Alias kept for readability in the git-bridge section below. */
const Git = LocalGitProvider;

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
});
afterEach(async () => {
  await rmTmpDir(dir);
});

// ── LocalGitProvider.commitProjection — composeContent append/newline branches ─

describe("LocalGitProvider.commitProjection — composeContent append + newline branches", () => {
  it("appends onto a prior file whose tail has NO trailing newline (the '\\n\\n' separator branch)", async () => {
    const git = new Git(dir);
    // First write WITHOUT a trailing newline so the prior tail is bare.
    await fs.writeFile(path.join(dir, ".git-keep"), "x", "utf8"); // ensure dir exists
    const first = await git.commitProjection(
      [{ path: "content/notes.md", text: "first line (no newline)", append: true }],
      "seed",
      { name: "t", email: "t@ever-zero.local" },
    );
    expect(first.commit).toMatch(/^[0-9a-f]{40}$/);
    // Manually strip the trailing newline composeContent added, to force the prior-without-newline arm.
    const p = path.join(dir, "content", "notes.md");
    await fs.writeFile(p, "first line (no newline)", "utf8"); // prior NOT ending in \n
    const second = await git.commitProjection(
      [{ path: "content/notes.md", text: "second section", append: true }],
      "append",
      { name: "t", email: "t@ever-zero.local" },
    );
    expect(second.commit).toMatch(/^[0-9a-f]{40}$/);
    const finalText = await fs.readFile(p, "utf8");
    // The appended section is present, separated from the bare prior tail.
    expect(finalText).toContain("first line (no newline)");
    expect(finalText).toContain("second section");
  });

  it("a non-append (replace) file writes the text verbatim (the !append branch)", async () => {
    const git = new Git(dir);
    const res = await git.commitProjection(
      [{ path: ".ever/skills/x.md", text: "skill body", append: false }],
      "skill",
      { name: "t", email: "t@ever-zero.local" },
    );
    expect(res.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(await fs.readFile(path.join(dir, ".ever", "skills", "x.md"), "utf8")).toBe("skill body\n");
  });
});

// ── 0 shadow — surface verb ───────────────────────────────────────────────────

function makeShadowCtx(d: string, isEverRepo = true): CommandContext {
  return {
    cwd: d,
    isEverRepo,
    repo: { cwd: d, isEverRepo, dirState: isEverRepo ? "ever-repo" : "empty", detectedApp: null, everYmlPath: isEverRepo ? path.join(d, "ever.yml") : null, everDir: isEverRepo ? path.join(d, ".ever") : null },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(d),
    git: new LocalGitProvider(d),
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

describe("0 shadow — front a live origin, optionally learn off the hot path", () => {
  it("not an ever repo → exit 2", async () => {
    const Shadow = (await import("../src/commands/shadow/index.js")).default;
    const inst = new (Shadow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { url: "https://shop.example.com" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir, false));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });

  it("a non-http(s) origin → bad-url (exit 2)", async () => {
    await makeEverRepo(dir);
    const Shadow = (await import("../src/commands/shadow/index.js")).default;
    const inst = new (Shadow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { url: "ftp://files.example.com" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("bad-url");
  });

  it("a malformed URL → bad-url (the URL ctor throw arm, exit 2)", async () => {
    await makeEverRepo(dir);
    const Shadow = (await import("../src/commands/shadow/index.js")).default;
    const inst = new (Shadow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { url: "not a url at all" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir));
    expect(res.ok).toBe(false);
    expect((res.output as { error: string }).error).toBe("bad-url");
  });

  it("no --learn sample → just stands up the owner-only shadow domain", async () => {
    await makeEverRepo(dir);
    const Shadow = (await import("../src/commands/shadow/index.js")).default;
    const inst = new (Shadow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { url: "https://shop.example.com" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; ownerOnly: boolean; shadowDomainUrl: string };
    expect(out.phase).toBe("shadow");
    expect(out.ownerOnly).toBe(true);
    expect(out.shadowDomainUrl).toContain("-shadow.ever.internal");
  });

  it("with a --learn sample → drives the (injected) learner and reports the cutover", async () => {
    await makeEverRepo(dir);
    const Shadow = (await import("../src/commands/shadow/index.js")).default;
    // Subclass overriding the protected `learn` seam (creds-free; no real fetch to the origin).
    class TestShadow extends (Shadow as never as {
      new (a: unknown[], b: unknown): {
        oneShot(c: CommandContext): Promise<VerbResult>;
        parse: () => Promise<unknown>;
        learn(origin: string, routes: readonly string[]): Promise<unknown>;
      };
    }) {
      override learn(_origin: string, routes: readonly string[]) {
        return Promise.resolve({
          learned: routes.map((r) => ({ route: r, status: 200, mutation: false })),
          cutover: [...routes],
          excludedMutations: [],
        });
      }
    }
    const inst = new TestShadow([], {});
    inst.parse = async () => ({ args: { url: "https://shop.example.com" }, flags: { learn: "/products, /cart" } });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { learned: Array<{ route: string }>; cutover: string[] };
    expect(out.cutover).toEqual(["/products", "/cart"]);
    expect(out.learned.map((l) => l.route)).toEqual(["/products", "/cart"]);
  });
});

// ── 0 workflow — run a declarative routine ────────────────────────────────────

function makeWfCtx(d: string, isEverRepo = true): CommandContext {
  return makeShadowCtx(d, isEverRepo);
}

describe("0 workflow — run/inspect a .ever/workflows/<name>.yml routine", () => {
  it("not an ever repo → exit 2", async () => {
    const Workflow = (await import("../src/commands/workflow.js")).default;
    const inst = new (Workflow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { name: "build" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeWfCtx(dir, false));
    expect(res.exitCode).toBe(2);
  });

  it("an unsafe workflow name (path traversal) → bad-workflow-name (exit 2)", async () => {
    await makeEverRepo(dir);
    const Workflow = (await import("../src/commands/workflow.js")).default;
    const inst = new (Workflow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { name: "../escape" }, flags: {} });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeWfCtx(dir));
    expect(res.ok).toBe(false);
    expect((res.output as { error: string }).error).toBe("bad-workflow-name");
  });

  it("a missing workflow file → workflow-not-found (exit 2)", async () => {
    await makeEverRepo(dir);
    const Workflow = (await import("../src/commands/workflow.js")).default;
    const inst = new (Workflow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { name: "nope" }, flags: { "dry-run": false } });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeWfCtx(dir));
    expect(res.ok).toBe(false);
    expect((res.output as { error: string }).error).toBe("workflow-not-found");
  });

  it("--dry-run lists the parsed steps WITHOUT executing them", async () => {
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, ".ever", "workflows"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", "workflows", "nightly.yml"), "# a comment\ncheck\neval\n\n", "utf8");
    const Workflow = (await import("../src/commands/workflow.js")).default;
    const inst = new (Workflow as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ args: { name: "nightly" }, flags: { "dry-run": true } });
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeWfCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { dryRun: boolean; steps: string[] };
    expect(out.dryRun).toBe(true);
    // Comments + blank lines are stripped; the two real steps remain in order.
    expect(out.steps).toEqual(["check", "eval"]);
  });
});

// ── 0 login — the LIVE success leg (onPrompt + the token-ref ok return) ────────

describe("0 login — the LIVE device-flow SUCCESS leg", () => {
  it("runs the device flow, surfaces the verification URL/code, and reports authenticated", async () => {
    const Login = (await import("../src/commands/login.js")).default;
    // A scripted loopback auth host: one device-code grant, then a token poll that succeeds.
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/oauth/device/code")) {
        return new Response(
          JSON.stringify({
            device_code: "dc",
            user_code: "ABCD-1234",
            verification_uri: "https://auth.local/verify",
            verification_uri_complete: "https://auth.local/verify?code=ABCD-1234",
            expires_in: 300,
            interval: 0,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "tok-real", token_type: "Bearer" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    class LiveLogin extends (Login as never as {
      new (a: unknown[], b: unknown): { oneShot(c: CommandContext): Promise<VerbResult>; parse: () => Promise<unknown>; loginDeps: unknown };
    }) {}
    const inst = new LiveLogin([], {});
    inst.parse = async () => ({ flags: { host: "auth.local" } });
    inst.loginDeps = { fetchImpl, sleep: async () => {}, insecure: true };
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeShadowCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { status: string; verificationUrl: string; userCode: string; tokenRef: string; authenticated: boolean };
    expect(out.status).toBe("authenticated");
    // The onPrompt callback captured the verification URL + user code (the prompt-present arm).
    expect(out.verificationUrl).toBe("https://auth.local/verify");
    expect(out.userCode).toBe("ABCD-1234");
    expect(out.authenticated).toBe(true);
    // The token is referenced BY NAME — never the literal value (Principle 9).
    expect(out.tokenRef).not.toBe("tok-real");
  });
});
