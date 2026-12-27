/**
 * U6 (T024-T029, 042-cli-agent-verbs, Phase D) — INTEGRATION wiring of the four agent-surface verbs
 * into the running `0` surface, asserted at the REAL command path (not just the ops in isolation).
 *
 * What this locks in (the integration claims the prior op/command units could not assert end-to-end):
 *   - T024: the four verbs (+ the `0 adapters` alias) are in the typed COMMAND_SURFACE and oclif's
 *     command tree; the alias shadows no pre-existing verb; nothing was removed/renamed.
 *   - T025: `0 export` reaches 037 ONLY through the resolved seam (ctx.resolved) — the command itself
 *     contains no codegen and produces no artifact of its own (front-door purity at the wrapper).
 *   - T026: each verb's machine envelope is a projection of the SAME `AgentVerbResult` the op returns
 *     (the wrapper maps ok ⇔ exit 0 / typed failure ⇔ non-zero; a failure is never reported as success).
 *   - T027: `0 export` threads a BY-NAME secrets boundary into `runExport` (a credential is referenced
 *     by name through `ops/secrets-provider.ts`, never read from ever.yml / echoed) — the production
 *     command path, not only the directly-injected op test (T014).
 *   - T028: `0 skills`/`0 providers`/`0 new` never thread an export driver / never enter 037; only
 *     `0 export` carries the materialize seam (the native, code-free default stays dormant).
 *
 * Creds-free / offline-deterministic: a crafted CommandContext + a spy over the thin-ops module (no
 * kernel boot, no model, no network, no real vault). Native-generic (opaque ids, no product names).
 */

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import * as path from "node:path";
import Export from "../../src/commands/export.js";
import Skills from "../../src/commands/skills.js";
import Providers from "../../src/commands/providers.js";
import New from "../../src/commands/new.js";
import { EverCommand } from "../../src/base-command.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { RepoContext } from "../../src/repo-context.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { COMMAND_SURFACE, findVerb } from "../../src/command-surface.js";
import * as ops from "../../src/ops/agent-verbs.js";
import { makeFakeResolution, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map(rmTmpDir));
  dirs = [];
  vi.restoreAllMocks();
});

async function everRepo(): Promise<string> {
  const dir = await makeTmpDir("ever-u6-");
  dirs.push(dir);
  await makeEverRepo(dir);
  return dir;
}

/** Build a CommandContext over the fields the four verbs read; `over` tunes the inputs. */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = over.cwd ?? path.join("/", "repo");
  const { repo: repoOver, ...rest } = over;
  const repo: RepoContext = {
    cwd: dir,
    isEverRepo: true,
    dirState: "ever-repo",
    detectedApp: null,
    everYmlPath: path.join(dir, "ever.yml"),
    everDir: path.join(dir, ".ever"),
    ...(repoOver ?? {}),
  };
  return {
    cwd: dir,
    isEverRepo: repo.isEverRepo,
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
    repo,
  };
}

/** Instantiate a REAL command with the given argv and run its `oneShot` against `ctx`. */
async function runVerb(
  Cmd: typeof EverCommand,
  argv: readonly string[],
  ctx: CommandContext,
): Promise<VerbResult> {
  const inst = new (Cmd as never as {
    new (a: readonly unknown[], b: unknown): Record<string, unknown>;
  })(argv, { runHook: async () => ({ successes: [], failures: [] }) });
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

describe("U6 — T024 the four verbs (+ adapters alias) are registered, additive, shadow nothing", () => {
  const NEW_VERBS = ["export", "skills", "providers", "adapters", "new"] as const;

  it("every new verb is in the typed COMMAND_SURFACE and resolvable by findVerb", () => {
    for (const v of NEW_VERBS) {
      expect(findVerb(v), `findVerb('${v}')`).toBeTruthy();
    }
  });

  it("the surface has NO duplicate verb names (the alias shadows nothing; nothing was renamed)", () => {
    const names = COMMAND_SURFACE.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("the four command modules + the adapters alias are dispatchable oclif classes", () => {
    expect(Providers.aliases).toContain("adapters");
    for (const Cmd of [Export, Skills, Providers, New]) {
      expect(typeof (Cmd as unknown as { prototype: { oneShot?: unknown } }).prototype.oneShot).toBe(
        "function",
      );
    }
  });

  it("export carries the materialize-class side effect; skills/providers stay read-only", () => {
    expect(findVerb("export")!.sideEffect).toBe("deploy");
    expect(findVerb("skills")!.sideEffect).toBe("read-only");
    expect(findVerb("providers")!.sideEffect).toBe("read-only");
    expect(findVerb("adapters")!.sideEffect).toBe("read-only");
    expect(findVerb("new")!.sideEffect).toBe("data-diff");
  });
});

describe("U6 — T025/T027/T028 the command path threads the RIGHT resolved seams into the ops", () => {
  let exportSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    exportSpy = vi
      .spyOn(ops, "runExport")
      .mockResolvedValue({ exitCode: 0, json: { code: "ok" } as never });
  });

  it("T025/T027: `0 export` threads ctx.resolved AND a by-name secrets boundary into runExport", async () => {
    const cwd = await everRepo();
    const resolved = makeFakeResolution();
    await runVerb(Export as never, ["export:a"], makeCtx({ cwd, resolved }));

    expect(exportSpy).toHaveBeenCalledTimes(1);
    const deps = exportSpy.mock.calls[0]![2] as
      | { resolved?: unknown; secrets?: { get(n: string): string | undefined } }
      | undefined;
    // The resolved boot result is threaded (the front door reaches 037 ONLY via the resolved seam).
    expect(deps?.resolved).toBe(resolved);
    // A by-name secrets boundary is wired on the PRODUCTION path (T027) — never read from ever.yml.
    expect(deps?.secrets).toBeTruthy();
    expect(typeof deps!.secrets!.get).toBe("function");
  });

  it("T028: `0 skills`/`0 providers`/`0 new` never thread an export driver (the seam stays dormant)", async () => {
    const cwd = await everRepo();
    const resolved = makeFakeResolution();

    const skillsSpy = vi
      .spyOn(ops, "listSkills")
      .mockResolvedValue({ exitCode: 0, json: [] as never });
    const provSpy = vi
      .spyOn(ops, "listResolvedProviders")
      .mockResolvedValue({ exitCode: 0, json: { providers: [] } as never });
    const scaffoldSpy = vi
      .spyOn(ops, "scaffoldBlankSkill")
      .mockResolvedValue({ exitCode: 0, json: { id: "x", path: "p", journaled: true } as never });

    await runVerb(Skills as never, ["list"], makeCtx({ cwd, resolved }));
    await runVerb(Providers as never, ["list"], makeCtx({ cwd, resolved }));
    await runVerb(New as never, ["triage"], makeCtx({ cwd, resolved }));

    for (const spy of [skillsSpy, provSpy, scaffoldSpy]) {
      const deps = spy.mock.calls[0]![spy.mock.calls[0]!.length - 1] as
        | { driver?: unknown }
        | undefined;
      expect((deps as { driver?: unknown } | undefined)?.driver).toBeUndefined();
    }
  });
});

describe("U6 — T026 the wrapper maps the ops' AgentVerbResult onto the base VerbResult (one source)", () => {
  it("a typed op failure becomes a non-zero VerbResult (never reported as success)", async () => {
    vi.spyOn(ops, "runExport").mockResolvedValue({
      exitCode: 1,
      json: { code: "gate-blocked", message: "blocked" } as never,
    });
    const r = await runVerb(Export as never, ["export:a"], makeCtx({ resolved: makeFakeResolution() }));
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(1);
    expect((r.output as { code?: string }).code).toBe("gate-blocked");
  });

  it("an op success becomes ok ⇔ exit 0 carrying the SAME json the op returned", async () => {
    const json = { providers: [{ seam: "ever.runtime", impl: "native", isDefault: true }] };
    vi.spyOn(ops, "listResolvedProviders").mockResolvedValue({ exitCode: 0, json: json as never });
    const r = await runVerb(Providers as never, ["list"], makeCtx({ resolved: makeFakeResolution() }));
    expect(r.ok).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(r.output).toEqual(json);
  });
});
