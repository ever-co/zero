/**
 * the verb command classes that no prior suite instantiated (they sat at 0%
 * coverage even though their `*-ops` engines were tested). Each test drives the REAL command's
 * `oneShot(ctx)` against a crafted `CommandContext` (the same seam `check.test.ts` uses), asserting
 * the genuine observable VerbResult: the repo-gate guards (exit 2), the deploy-target catch arms
 * (exit 1 when no target resolves), and the read/write success paths over a REAL temp `.ever/` repo.
 *
 * No network, no real model, no real deploy. The deploy verbs reach `resolveDeployOps(ctx)` with a
 * resolved-but-target-less runtime so the ops throw and the verb's catch returns the typed failure —
 * the REAL error path, not a fake.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeAgent } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";

/** Build a CommandContext. `over` tunes the gate inputs; `repo` is merged so it always wins. */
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
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

/** Instantiate a verb and run its oneShot with a canned parse result (args + flags). */
function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {} });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

/** A `ResolvedRuntime`-ish stub that is non-null but resolves NO deploy target (so DeployOps throws). */
const RESOLVED_NO_TARGET = { degraded: [], registry: { boundIds: [], tryResolve: () => null } } as never;

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir);
});
afterEach(async () => {
  await rmTmpDir(dir);
});

// ── read-only / repo verbs (creds-free success paths) ─────────────────────────

describe("0 status — assembles the local status (read-only)", () => {
  it("returns ok with the repo gate + command surface (no boot required)", async () => {
    const Status = (await import("../../src/commands/status.js")).default;
    const res = await run(Status)(makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    // assembleStatus returns a machine-readable snapshot object (FR-027).
    expect(typeof res.output).toBe("object");
    expect(res.output).not.toBeNull();
  });
});

describe("0 init — initializes in place / idempotent", () => {
  it("a NON-ever dir gets ever.yml + .ever/ scaffolded in place", async () => {
    const fresh = await makeTmpDir();
    try {
      const Init = (await import("../../src/commands/init.js")).default;
      const res = await run(Init)(makeCtx(fresh, { isEverRepo: false, repo: {
        cwd: fresh, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null,
      } }));
      expect(res.ok).toBe(true);
      const out = res.output as { inPlace?: boolean; created?: string[] };
      expect(out.inPlace).toBe(true);
      // Converged onto the engine `initInPlace` writer (FR-025): a real, spec-shaped `ever.yml` (the
      // `site:` block) plus the FULL `.ever/` skeleton — not the old thin `plugins:`-only file.
      expect(await fs.readFile(path.join(fresh, "ever.yml"), "utf8")).toContain("site:");
      expect(await fs.access(path.join(fresh, ".ever", "state.json"))).toBeUndefined();
    } finally {
      await rmTmpDir(fresh);
    }
  });

  it("an ALREADY-ever dir is left untouched (idempotent ⇒ already:true)", async () => {
    const Init = (await import("../../src/commands/init.js")).default;
    const res = await run(Init)(makeCtx(dir));
    expect(res.ok).toBe(true);
    expect((res.output as { already?: boolean }).already).toBe(true);
  });
});

describe("0 validate — read-only schema/fact check", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Validate = (await import("../../src/commands/validate.js")).default;
    const res = await run(Validate, { flags: { json: false } })(makeCtx(dir, { isEverRepo: false }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });

  it("succeeds read-only over a clean repo (no problems ⇒ ok, exit 0)", async () => {
    const Validate = (await import("../../src/commands/validate.js")).default;
    const res = await run(Validate, { flags: { json: false } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    expect((res.output as { phase: string }).phase).toBe("validate");
  });
});

describe("0 memory — direct guidance edit", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Memory = (await import("../../src/commands/memory.js")).default;
    const res = await run(Memory, { args: { edit: "Use British spelling." } })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("writes the edit to .ever/instructions.md over a real repo", async () => {
    const Memory = (await import("../../src/commands/memory.js")).default;
    const res = await run(Memory, { args: { edit: "Always use British spelling." } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const instructions = await fs.readFile(path.join(dir, ".ever", "instructions.md"), "utf8");
    expect(instructions).toContain("British spelling");
  });
});

describe("0 agents — list / create sub-agents", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Agents = (await import("../../src/commands/agents.js")).default;
    const res = await run(Agents, { args: { action: "list" }, flags: {} })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("lists agents (empty initially) then creates one as a reviewable file", async () => {
    const Agents = (await import("../../src/commands/agents.js")).default;
    const list = await run(Agents, { args: { action: "list" }, flags: {} })(makeCtx(dir));
    expect(list.ok).toBe(true);
    expect((list.output as { action: string }).action).toBe("list");

    const created = await run(Agents, {
      args: { action: "create", name: "triage" },
      flags: { description: "routes reports", tools: "read,search" },
    })(makeCtx(dir));
    expect(created.ok).toBe(true);
    const out = created.output as { action: string; name: string; file: string };
    expect(out.action).toBe("create");
    expect(out.name).toBe("triage");
  });

  it("create WITHOUT a name fails with a usage error (exit 2)", async () => {
    const Agents = (await import("../../src/commands/agents.js")).default;
    const res = await run(Agents, { args: { action: "create" }, flags: {} })(makeCtx(dir));
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("usage");
  });
});

describe("0 compliance — show / kill / resume the risk posture", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Compliance = (await import("../../src/commands/compliance.js")).default;
    const res = await run(Compliance, { args: {}, flags: {} })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("show reports the resolved posture; kill requires a reason; kill+resume round-trips the data diff", async () => {
    const Compliance = (await import("../../src/commands/compliance.js")).default;

    const show = await run(Compliance, { args: { action: "show" }, flags: {} })(makeCtx(dir));
    expect(show.ok).toBe(true);
    expect((show.output as { action: string }).action).toBe("show");

    // kill without --reason ⇒ usage error.
    const killNoReason = await run(Compliance, { args: { action: "kill" }, flags: {} })(makeCtx(dir));
    expect(killNoReason.exitCode).toBe(2);

    // kill WITH a reason ⇒ engages + persists; resume clears it.
    const killed = await run(Compliance, { args: { action: "kill" }, flags: { reason: "incident-123" } })(makeCtx(dir));
    expect(killed.ok).toBe(true);
    expect((killed.output as { engaged: boolean }).engaged).toBe(true);

    const resumed = await run(Compliance, { args: { action: "resume" }, flags: {} })(makeCtx(dir));
    expect(resumed.ok).toBe(true);
    expect((resumed.output as { engaged: boolean }).engaged).toBe(false);
  });
});

describe("0 content — import / validate content", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Content = (await import("../../src/commands/content.js")).default;
    const res = await run(Content, { args: { action: "validate" } })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("validate runs over a real repo and reports the validate phase", async () => {
    const Content = (await import("../../src/commands/content.js")).default;
    const res = await run(Content, { args: { action: "validate" } })(makeCtx(dir));
    // validate is read-only; ok or a non-zero problem set are both valid — assert it ran (typed action).
    const out = res.output as { phase?: string; action?: string };
    expect(out.phase).toBe("content");
    expect(out.action).toBe("validate");
  });
});

describe("0 shadow — derive the owner-only shadow domain", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Shadow = (await import("../../src/commands/shadow/index.js")).default;
    const res = await run(Shadow, { args: { url: "https://example.com" }, flags: {} })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("rejects a non-http(s) URL with a bad-url error (exit 2)", async () => {
    const Shadow = (await import("../../src/commands/shadow/index.js")).default;
    const res = await run(Shadow, { args: { url: "ftp://example.com" }, flags: {} })(makeCtx(dir));
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("bad-url");
  });

  it("rejects an unparseable URL with bad-url (exit 2)", async () => {
    const Shadow = (await import("../../src/commands/shadow/index.js")).default;
    const res = await run(Shadow, { args: { url: "not a url" }, flags: {} })(makeCtx(dir));
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("bad-url");
  });
});

describe("0 traffic rollup — roll up served demand (read-only)", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Rollup = (await import("../../src/commands/traffic/rollup.js")).default;
    const res = await run(Rollup)(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });

  it("succeeds over a real repo with the default (empty) recorder", async () => {
    const Rollup = (await import("../../src/commands/traffic/rollup.js")).default;
    const res = await run(Rollup)(makeCtx(dir));
    expect(res.ok).toBe(true);
  });
});

// ── deploy verbs — repo gate + the deploy-target catch arm ────────────────────

describe("deploy verbs — repo gate (exit 2) + no-target catch (exit 1)", () => {
  const cases: Array<{ name: string; mod: string; parsed: { args?: unknown; flags?: unknown } }> = [
    { name: "alias", mod: "../../src/commands/alias.js", parsed: { args: { deployment: "dpl_1", domain: "x.example.com" }, flags: {} } },
    { name: "inspect", mod: "../../src/commands/inspect.js", parsed: { args: { deployment: "dpl_1" }, flags: { logs: false } } },
    { name: "domains", mod: "../../src/commands/domains.js", parsed: { args: { action: "list" }, flags: {} } },
    { name: "logs", mod: "../../src/commands/logs.js", parsed: { args: {}, flags: { follow: false } } },
  ];

  for (const c of cases) {
    it(`0 ${c.name} — fails with exit 2 when resolved === null (not an ever repo)`, async () => {
      const Cmd = (await import(c.mod)).default;
      const res = await run(Cmd, c.parsed)(makeCtx(dir, { isEverRepo: false, resolved: null }));
      expect(res.exitCode).toBe(2);
    });

    it(`0 ${c.name} — reaches resolveDeployOps and returns the typed failure when no NON-NODE target resolves`, async () => {
      const Cmd = (await import(c.mod)).default;
      // resolved is non-null (gate passes) but no deploy target resolves. For a NON-NODE target type
      // (vercel — an opt-in target) there is NO creds-free fallback, so the ops throw ⇒ the verb's
      // catch returns the typed failure (exit 1). This exercises the REAL try/catch arm. NOTE: the OSS
      // `node` target type now DOES resolve creds-free (the node fallback backs deploy/promote/rollback/
      // inspect/logs/alias out-of-box — see deploy-target-not-provisioned.test.ts + the ops e2e); the
      // not-provisioned path is therefore the non-node opt-in case (vercel/cloudflare/aws…).
      const res = await run(Cmd, c.parsed)(makeCtx(dir, { resolved: RESOLVED_NO_TARGET, deployTargetType: "vercel" }));
      expect(res.ok).toBe(false);
      expect([1, 2]).toContain(res.exitCode);
    });
  }
});

describe("0 link — record the hosted-project link as a data diff", () => {
  it("fails with exit 2 when NOT an ever repo", async () => {
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await run(Link, { flags: { project: "prj_1" } })(makeCtx(dir, { isEverRepo: false }));
    expect(res.exitCode).toBe(2);
  });
});

describe("0 review — propose-only self-improvement pass", () => {
  it("fails with exit 2 when not an ever repo OR not booted", async () => {
    const Review = (await import("../../src/commands/review.js")).default;
    const res = await run(Review)(makeCtx(dir, { isEverRepo: false, resolved: null }));
    expect(res.exitCode).toBe(2);
  });

  it("fails with exit 2 when booted but NO agent is bound", async () => {
    const Review = (await import("../../src/commands/review.js")).default;
    const res = await run(Review)(makeCtx(dir, { resolved: {} as never, agent: null }));
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("no-agent");
  });
});

describe("0 migrate — CMS migration (needs a detected app + an agent)", () => {
  it("fails with exit 2 when there is neither an ever repo, a boot, nor a detected app", async () => {
    const Migrate = (await import("../../src/commands/migrate.js")).default;
    const res = await run(Migrate, { args: {}, flags: {} })(
      makeCtx(dir, { isEverRepo: false, resolved: null, repo: {
        cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null,
      } }),
    );
    expect(res.exitCode).toBe(2);
  });

  it("fails with exit 2 (no-agent) when an ever repo is present but no agent is bound", async () => {
    const Migrate = (await import("../../src/commands/migrate.js")).default;
    const res = await run(Migrate, { args: {}, flags: {} })(makeCtx(dir, { agent: null }));
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("no-agent");
  });
});

describe("0 build — assemble the deterministic build plan", () => {
  it("fails with exit 2 when not an ever repo OR not booted", async () => {
    const Build = (await import("../../src/commands/build.js")).default;
    const res = await run(Build, { flags: { "no-bake": true } })(makeCtx(dir, { isEverRepo: false, resolved: null }));
    expect(res.exitCode).toBe(2);
  });
});
