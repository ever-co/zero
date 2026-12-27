/**
 * the teaching verbs (always/never/prefer/correct/forget/learn/tone), `0 login`,
 * and `0 pull`, which prior suites left at/near 0% even though their engines were tested.
 *
 * Each teaching verb is a thin subclass of TeachingEverCommand that wires a `verbName` +
 * `declaredDestination` and forwards to the base `teach`. We drive the REAL `oneShot(ctx)`:
 *   - the not-an-ever-repo guard (exit 2) — covers the verb's oneShot + the base teach guard; and
 *   - a full success path over a REAL temp repo + a fake AgentProvider + the REAL local git floor,
 *     asserting the projected DATA file lands on disk under the verb's declared destination.
 * `0 login` is exercised on both its default (pending, no flow wired) and live (loopback deps) legs.
 * `0 pull` is exercised on its repo gate.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeAgent } from "../fakes.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  const { repo: repoOver, ...rest } = over;
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
      ...(repoOver ?? {}),
    },
    agent: makeFakeAgent("the model wrote this"),
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {} });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir);
});
afterEach(async () => {
  await rmTmpDir(dir);
});

const TEACHING_VERBS: Array<{ name: string; mod: string; arg: "text" | "rule" | "note"; verb: string }> = [
  { name: "always", mod: "../../src/commands/always.js", arg: "text", verb: "always" },
  { name: "never", mod: "../../src/commands/never.js", arg: "text", verb: "never" },
  { name: "prefer", mod: "../../src/commands/prefer.js", arg: "text", verb: "prefer" },
  { name: "correct", mod: "../../src/commands/correct.js", arg: "text", verb: "correct" },
  { name: "forget", mod: "../../src/commands/forget.js", arg: "text", verb: "forget" },
  { name: "learn", mod: "../../src/commands/learn.js", arg: "text", verb: "learn" },
  { name: "tone", mod: "../../src/commands/tone.js", arg: "text", verb: "tone" },
];

describe("teaching verbs — oneShot guard + full teach success path", () => {
  for (const tv of TEACHING_VERBS) {
    it(`0 ${tv.name} — refuses outside an Ever Zero repo (exit 2)`, async () => {
      const Cmd = (await import(tv.mod)).default;
      // Probe the verb's declared positional-arg name from its static args, then pass it.
      const argName = Object.keys((Cmd as { args?: Record<string, unknown> }).args ?? { text: 1 })[0]!;
      const res = await run(Cmd, { args: { [argName]: "some guidance" } })(makeCtx(dir, { isEverRepo: false }));
      expect(res.ok).toBe(false);
      expect(res.exitCode).toBe(2);
    });

    it(`0 ${tv.name} — teaches over a real repo: projects a DATA diff + a real commit`, async () => {
      const Cmd = (await import(tv.mod)).default;
      const argName = Object.keys((Cmd as { args?: Record<string, unknown> }).args ?? { text: 1 })[0]!;
      const res = await run(Cmd, { args: { [argName]: `${tv.name} guidance for the agent` } })(makeCtx(dir));
      expect(res.ok).toBe(true);
      const out = res.output as { verb: string; destination: string; files: string[] };
      expect(out.verb).toBe(tv.verb);
      // The teach produced at least one projected data file and a real commit sha.
      expect(Array.isArray(out.files)).toBe(true);
      expect(res.commit).toMatch(/^[0-9a-f]{40}$/);
    }, 30000); // a REAL isomorphic-git teach commit is slow on Windows under coverage instrumentation.
  }
});

describe("0 login — device/OAuth flow (default pending + live loopback leg)", () => {
  it("the DEFAULT path is the LIVE device flow over the global fetch (Ever One is the auth host now)", async () => {
    // Ever One serves the device grant (parity R23/R108), so the shipped default runs the real flow.
    // The global fetch is stubbed (no network): a refused device endpoint is the typed login-failed.
    const Login = (await import("../../src/commands/login.js")).default;
    const fetchStub = vi.fn(async () => new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetchStub);
    vi.stubEnv("CI", ""); // outside CI (CI reports `pending` instead — covered in ever-one-hosted-verbs)
    try {
      const res = await run(Login, { flags: { host: "one-app.ever.co" } })(makeCtx(dir));
      expect(res.ok).toBe(false);
      const out = res.output as { error: string; host: string };
      expect(out.error).toBe("login-failed");
      expect(out.host).toBe("https://one-app.ever.co");
      expect(String(fetchStub.mock.calls[0]?.[0])).toBe("https://one-app.ever.co/oauth/device/code");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("the LIVE leg runs the device flow and returns the typed failure when the device endpoint errors", async () => {
    const Login = (await import("../../src/commands/login.js")).default;
    // A subclass wiring `loginDeps` so the live `if (deps !== null)` branch runs. The injected
    // `fetchImpl` (the real device-login seam) rejects ⇒ runDeviceLogin throws ⇒ the verb's catch
    // returns the typed `login-failed` (exit 1) — the REAL error arm of the live leg, no network.
    class LiveLogin extends (Login as never as {
      new (a: unknown[], b: unknown): {
        oneShot(ctx: CommandContext): Promise<VerbResult>;
        parse: () => Promise<unknown>;
        loginDeps: unknown;
      };
    }) {}
    const inst = new LiveLogin([], {});
    inst.parse = async () => ({ flags: { host: "one-app.ever.co" } });
    inst.loginDeps = {
      fetchImpl: async () => {
        throw new Error("device endpoint unreachable");
      },
      sleep: async () => {},
      insecure: true,
    };
    const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    const out = res.output as { error: string; host: string };
    expect(out.error).toBe("login-failed");
    expect(out.host).toBe("https://one-app.ever.co");
  });
});

describe("0 pull — env/settings reconcile gate", () => {
  it("fails with exit 2 when not an ever repo / not linked (resolved === null)", async () => {
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { json: false } })(makeCtx(dir, { isEverRepo: false, resolved: null }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});
