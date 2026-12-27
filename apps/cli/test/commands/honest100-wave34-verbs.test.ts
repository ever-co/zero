/**
 * the remaining UNCOVERED arms of the verb command classes. Each test drives the
 * REAL command's `oneShot(ctx)` (the same seam check.test.ts / honest100-commands.test.ts use) over a
 * REAL temp `.ever/` repo and asserts the genuine observable VerbResult: the success paths reached only
 * with an agent / a resolved runtime, the catch arms (typed failure when no deploy target resolves),
 * and the usage/guard exits. The agent is the REAL creds-free OFFLINE FLOOR (makeOfflineAgent) where a
 * verb needs a model; no network, no real deploy.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeResolution } from "../fakes.js";
import { makeOfflineAgent } from "../../src/offline-agent.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";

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
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

/** Instantiate a verb + run its oneShot with a canned parse (args/flags/argv). */
function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown; argv?: unknown[] } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {}, argv: parsed.argv ?? [] });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

/** A resolved-but-target-less runtime: DeployOps resolves, but no DeployTarget → its calls throw. */
const RESOLVED = () => makeFakeResolution();

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "agent: ever-provider-local\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

// ── teaching verbs (success via the OFFLINE FLOOR) ────────────────────────────

describe("0 fact — submits the intent to the agent (teach success path)", () => {
  it("commits the fact as a real diff via the offline floor", async () => {
    const res = await run((await import("../../src/commands/fact.js")).default, { args: { text: "Prices are USD" } })(
      makeCtx(dir, { agent: makeOfflineAgent() }),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { verb: string }).verb).toBe("fact");
    expect(res.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("0 connect — guards an inline secret, else teaches the connection intent", () => {
  it("rejects an inline secret blob (exit 2)", async () => {
    const Connect = (await import("../../src/commands/connect.js")).default;
    const res = await run(Connect, { args: { dsn: "postgres://user:supersecretlongpasswordvalue1234567890@host/db" } })(
      makeCtx(dir, { agent: makeOfflineAgent() }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("secret-value-inline");
  });

  it("teaches a by-name DSN reference (success)", async () => {
    const Connect = (await import("../../src/commands/connect.js")).default;
    const res = await run(Connect, { args: { dsn: "$DATABASE_URL" } })(makeCtx(dir, { agent: makeOfflineAgent() }));
    expect(res.ok).toBe(true);
    expect((res.output as { verb: string }).verb).toBe("connect");
  });
});

// ── content import (success commit path) ──────────────────────────────────────

describe("0 content import — bulk-imports records into content/ (real commit)", () => {
  it("imports a JSON file and commits ONE reviewable data diff", async () => {
    const src = path.join(dir, "data.json");
    await fs.writeFile(src, JSON.stringify([{ title: "A", price: 1 }, { title: "B", price: 2 }]), "utf8");
    const Content = (await import("../../src/commands/content.js")).default;
    const res = await run(Content, { args: { action: "import", target: src } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; action: string; count: number; files: string[] };
    expect(out.phase).toBe("content");
    expect(out.action).toBe("import");
    expect(out.count).toBeGreaterThan(0);
  });

  it("import with NO target → missing-source failure (exit 2)", async () => {
    const Content = (await import("../../src/commands/content.js")).default;
    const res = await run(Content, { args: { action: "import" } })(makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("missing-source");
  });
});

// ── deploy-family verbs (resolved-but-unprovisioned catch arms + usage guards) ─

describe("0 domains — usage guard + the creds-free default (052 FR-018)", () => {
  it("add WITHOUT a domain → usage failure (exit 2)", async () => {
    const Domains = (await import("../../src/commands/domains.js")).default;
    const res = await run(Domains, { args: { action: "add" } })(makeCtx(dir, { resolved: RESOLVED() }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("usage");
  });

  it("ls with NO provider resolved and NO selection → the creds-free LOCAL default answers honestly", async () => {
    // 052 FR-018: the verbs are BACKED by the creds-free default DomainsProvider (an in-memory/
    // local-file store) — with no `domains.provider:` selection they never hit the typed
    // not-provisioned path (that path is reserved for an explicitly-selected-but-missing LIVE
    // provider — covered in test/ops/domains-backed.test.ts).
    const Domains = (await import("../../src/commands/domains.js")).default;
    const res = await run(Domains, { args: { action: "ls" } })(makeCtx(dir, { resolved: RESOLVED() }));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; action: string; domains: readonly unknown[] };
    expect(out.phase).toBe("domains");
    expect(out.action).toBe("ls");
    expect(Array.isArray(out.domains)).toBe(true); // the honest (possibly empty) tracked pool
  });
});

describe("0 logs — un-provisioned catch — non-node target", () => {
  it("with NO NON-NODE target resolved → logs-failed catch (exit 1)", async () => {
    // NON-NODE target type (vercel — opt-in): no LogsProvider bound AND no creds-free node fallback, so
    // the legacy DeployTargetOps.logs() path throws ⇒ logs-failed. (The OSS `node` default now drains
    // the local deploy's traces creds-free via the node fallback — see honest100-wave34-near.test.ts.)
    const Logs = (await import("../../src/commands/logs.js")).default;
    const res = await run(Logs, { args: {}, flags: { follow: false, json: false } })(
      makeCtx(dir, { resolved: RESOLVED(), deployTargetType: "vercel" }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect((res.output as { error: string }).error).toBe("logs-failed");
  });
});

describe("0 link — writes the local binding (real ever.yml diff)", () => {
  it("binds project + target and reports changed", async () => {
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await run(Link, { flags: { project: "proj-1", target: "deploy-node" } })(
      makeCtx(dir, { resolved: RESOLVED() }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; link: { project?: string }; changed: boolean; pendingHostedResolution: boolean };
    expect(out.phase).toBe("link");
    expect(out.link.project).toBe("proj-1");
    expect(out.changed).toBe(true);
    expect(out.pendingHostedResolution).toBe(false);
  });

  it("no flags + no prior binding → pendingHostedResolution true (the live half is creds-gated)", async () => {
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await run(Link, { flags: {} })(makeCtx(dir, { resolved: RESOLVED() }));
    expect(res.ok).toBe(true);
    expect((res.output as { pendingHostedResolution: boolean }).pendingHostedResolution).toBe(true);
  });
});

describe("0 pull — reconciles settings (real local half) + --resolve writes the env file", () => {
  it("pulls the binding + env refs into a reviewable plan (no target wired = unchanged)", async () => {
    // `0 pull` now refuses an UNLINKED repo (the not-linked guard) — a real settings pull needs a
    // hosted binding, so this leg exercises a LINKED repo (a `link:` block naming the hosted project).
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      "agent: ever-provider-local\nlink:\n  project: prj_x\n  target: production\n",
      "utf8",
    );
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { resolve: false } })(makeCtx(dir, { resolved: RESOLVED() }));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; resolved: boolean; unifiesEnvPull: boolean; envFile: string | null };
    expect(out.phase).toBe("pull");
    expect(out.resolved).toBe(false);
    expect(out.unifiesEnvPull).toBe(true);
    expect(out.envFile).toBeNull();
  });

  it("--resolve ALSO writes the runtime env file (unifies `0 env pull`)", async () => {
    // A LINKED repo (the not-linked guard requires a hosted binding before a pull resolves env).
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      "agent: ever-provider-local\nlink:\n  project: prj_x\n  target: production\n",
      "utf8",
    );
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { resolve: true, env: "development" } })(makeCtx(dir, { resolved: RESOLVED() }));
    expect(res.ok).toBe(true);
    const out = res.output as { resolved: boolean; envFile: string | null };
    expect(out.resolved).toBe(true);
    expect(out.envFile).toBe(".env");
    await expect(fs.access(path.join(dir, ".env"))).resolves.toBeUndefined();
  });
});

// ── config --set (nested set path) ────────────────────────────────────────────

describe("0 config --set — writes a reviewable ever.yml diff (usage guard)", () => {
  it("--set with no `=` → usage failure (exit 2)", async () => {
    const Config = (await import("../../src/commands/config.js")).default;
    const res = await run(Config, { flags: { set: "agentnoseparator" } })(makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });

  it("--set with an empty key → usage failure (exit 2)", async () => {
    const Config = (await import("../../src/commands/config.js")).default;
    const res = await run(Config, { flags: { set: "=value" } })(makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});

// ── eval (--migration corpus selection) ───────────────────────────────────────

describe("0 eval --migration — selects the migration parity corpus", () => {
  it("an empty migration corpus scores a vacuous pass (creds-free)", async () => {
    const Eval = (await import("../../src/commands/eval.js")).default;
    const res = await run(Eval, { flags: { migration: true } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { migration: boolean; corpus: string };
    expect(out.migration).toBe(true);
    expect(out.corpus).toBe("migration");
  });
});

// ── replay (--since + side-effecting skip) ────────────────────────────────────

describe("0 replay — re-runs the journal through the agent (since + skip arms)", () => {
  it("replays the (non-side-effecting) journalled intents in order; reports scores", async () => {
    // Seed two journal entries: a replayable fact + a side-effecting connect (which must be SKIPPED).
    const journal = new TeachingJournalStore(dir);
    await journal.append({ verb: "fact", intent: "f1", at: new Date().toISOString(), commit: "a".repeat(40), author: "t", sideEffecting: false });
    await journal.append({ verb: "connect", intent: "c1", at: new Date().toISOString(), commit: "b".repeat(40), author: "t", sideEffecting: true });
    const Replay = (await import("../../src/commands/replay.js")).default;
    const res = await run(Replay, { flags: { model: "gpt-x", kit: "shadcn" } })(
      makeCtx(dir, { agent: makeOfflineAgent(), resolved: RESOLVED(), journal }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { skippedSideEffecting: number[]; appliedOrdinals: number[]; target: { model?: string } };
    expect(out.skippedSideEffecting.length).toBeGreaterThan(0); // the connect entry was skipped
    expect(out.target.model).toBe("gpt-x");
  });

  it("--since <ordinal> re-applies only entries after that ordinal", async () => {
    const journal = new TeachingJournalStore(dir);
    await journal.append({ verb: "fact", intent: "f1", at: new Date().toISOString(), commit: "a".repeat(40), author: "t", sideEffecting: false });
    await journal.append({ verb: "fact", intent: "f2", at: new Date().toISOString(), commit: "c".repeat(40), author: "t", sideEffecting: false });
    const Replay = (await import("../../src/commands/replay.js")).default;
    const res = await run(Replay, { flags: { since: "0" } })(
      makeCtx(dir, { agent: makeOfflineAgent(), resolved: RESOLVED(), journal }),
    );
    expect(res.ok).toBe(true);
    // Journal ordinals are 0-based: entries are index 0 and 1; `--since 0` keeps only index > 0 → [1].
    expect((res.output as { appliedOrdinals: number[] }).appliedOrdinals).toEqual([1]);
  });
});

// ── migrate (no-agent guard + the offline-run success) ────────────────────────

describe("0 migrate — needs an app + an agent", () => {
  it("no agent resolved → no-agent failure (exit 2)", async () => {
    const Migrate = (await import("../../src/commands/migrate.js")).default;
    const res = await run(Migrate, { args: {}, flags: {} })(
      makeCtx(dir, { agent: null, resolved: RESOLVED(), repo: {
        cwd: dir, isEverRepo: true, dirState: "ever-repo", detectedApp: null, everYmlPath: path.join(dir, "ever.yml"), everDir: path.join(dir, ".ever"),
      } }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("no-agent");
  });

  it("no app detected at all (not an ever repo, not resolved) → no-app-detected (exit 2)", async () => {
    const Migrate = (await import("../../src/commands/migrate.js")).default;
    const res = await run(Migrate, { args: {}, flags: {} })(
      makeCtx(dir, { agent: null, resolved: null, isEverRepo: false, repo: {
        cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null,
      } }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("no-app-detected");
  });

  it("with the offline agent + a detected Next app → runs the REAL migration (success commit)", async () => {
    const Migrate = (await import("../../src/commands/migrate.js")).default;
    // The `import`/`retain` flags flow through the flatMap/trim arms; a detected app + offline agent
    // drives the creds-free MigrationOrchestrator to write FACT files + commit ONE data diff.
    const res = await run(Migrate, {
      args: { section: "products" },
      flags: { import: ["cms-a, cms-b"], retain: ["legacy"] },
    })(
      makeCtx(dir, { agent: makeOfflineAgent(), resolved: RESOLVED(), repo: {
        cwd: dir, isEverRepo: true, dirState: "detected-app", detectedApp: "next", everYmlPath: path.join(dir, "ever.yml"), everDir: path.join(dir, ".ever"),
      } }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; detectedApp: string; section: string; decisions: { import: string[]; retain: string[] }; summary: unknown };
    expect(out.phase).toBe("migrate");
    expect(out.detectedApp).toBe("next");
    expect(out.section).toBe("products");
    // The comma-joined flags were split + trimmed into the decision lists.
    expect(out.decisions.import).toEqual(["cms-a", "cms-b"]);
    expect(out.decisions.retain).toEqual(["legacy"]);
    expect(out.summary).toBeTruthy();
  });
});
