/**
 * `0 deployments` (alias `0 list`) — the command-level contract (049 T008; FR-011/FR-013/FR-023,
 * NFR-002/NFR-005).
 *
 *   - rows are printed NEWEST-FIRST exactly as the provider returned them, with BOTH axes distinct
 *     (`status` + an honest `url`/`pending (<reason>)` — FR-021, NFR-006);
 *   - `--env`/`--limit`/`--project` are forwarded into the provider's `DeploymentListFilter`;
 *   - an EMPTY history ⇒ exit 0 + a "no deployments yet" note (a usable first-run state, FR-004);
 *   - NO provider resolvable ⇒ exit 0 + `configured: false` + a clear "not configured" note —
 *     never an opaque crash (FR-007, NFR-005);
 *   - a provider WITHOUT `list` ⇒ the "listing not supported by the configured target" report
 *     (FR-013);
 *   - outside an Ever Zero repo ⇒ `not-an-ever-repo` + exit 2, BEFORE any provider resolution;
 *   - `0 list` is a thin oclif ALIAS of the same class, and the verb catalog carries `deployments`
 *     with NO name collision (the alias shadows no existing verb).
 *
 * Creds-free by construction: `resolveDeploymentsProvider` is partial-mocked (the promote-rollback
 * idiom) — no kernel boot, no store IO, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { Deployment } from "../../src/ops/contracts.js";

/** The fake provider the partial-mocked `resolveDeploymentsProvider` hands back. */
interface FakeProvider {
  list: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
}

let fakeProvider: FakeProvider;

vi.mock("../../src/kernel-bridge.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/kernel-bridge.js")>();
  return {
    ...actual,
    resolveDeploymentsProvider: vi.fn(() => fakeProvider),
  };
});

// Import AFTER the mock so the command binds to the mocked resolver.
const Deployments = (await import("../../src/commands/deployments.js")).default;
const { resolveDeploymentsProvider } = await import("../../src/kernel-bridge.js");
const { COMMAND_SURFACE, findVerb } = await import("../../src/command-surface.js");

function makeRow(id: string, over: Partial<Deployment> = {}): Deployment {
  return {
    id,
    env: "production",
    target: "node",
    render: {
      id: `rndr_${id}`,
      env: "production",
      commit: `commit_${id}`,
      output: "ever.output/",
      pinnedBy: { intent: "deploy", dataVersion: "v1", seed: 7 },
    },
    status: "ready",
    url: `https://fake.zero.ever.co/${id}`,
    provisioning: { status: "provisioned", url: `https://fake.zero.ever.co/${id}` },
    createdAt: "2026-07-01T00:00:00.000Z",
    readyAt: "2026-07-01T00:00:05.000Z",
    source: "cli",
    ...over,
  };
}

function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = path.join("/", "repo");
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
    },
    agent: null,
    agentOffline: false,
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    deployTargetType: "node",
    instructionPreamble: null,
    secDisclosures: [],
    compatRecognition: { recognized: false, concepts: [] },
    log: vi.fn(),
    ...over,
  } as CommandContext;
}

const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

function run(argv: string[], ctx: CommandContext): Promise<VerbResult> {
  const inst = new (Deployments as never as { new (a: unknown[], b: unknown): Record<string, unknown> })(
    argv,
    oclifConfig,
  );
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

beforeEach(() => {
  fakeProvider = {
    list: vi.fn(async (): Promise<readonly Deployment[]> => []),
    get: vi.fn(async () => makeRow("dpl_1")),
  };
  vi.mocked(resolveDeploymentsProvider).mockImplementation(() => fakeProvider as never);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("0 deployments — newest-first enumeration (FR-011/FR-023)", () => {
  it("prints the provider's rows newest-first with BOTH axes distinct (status + honest url)", async () => {
    fakeProvider.list.mockResolvedValueOnce([
      makeRow("dpl_new"),
      makeRow("dpl_pendingurl", {
        url: undefined,
        provisioning: { status: "pending", reason: "publish-not-run" },
      }),
      makeRow("dpl_old", { status: "error", url: undefined, provisioning: undefined, readyAt: undefined }),
    ]);
    const result = await run([], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as { deployments: Record<string, unknown>[]; count: number };
    expect(out.count).toBe(3);
    expect(out.deployments.map((r) => r.id)).toEqual(["dpl_new", "dpl_pendingurl", "dpl_old"]);
    // TWO AXES (FR-021): status 'ready' + an honest url-pending state are SEPARATE fields.
    expect(out.deployments[1]!.status).toBe("ready");
    expect(out.deployments[1]!.url).toBe("pending (publish-not-run)");
    // A known url is printed verbatim; never fabricated for the error row.
    expect(out.deployments[0]!.url).toBe("https://fake.zero.ever.co/dpl_new");
    expect(out.deployments[2]!.url).toBe("pending");
  });

  it("forwards --env/--limit/--project into the provider's filter", async () => {
    await run(["--env", "production", "--limit", "5", "--project", "acme"], makeCtx());
    expect(fakeProvider.list).toHaveBeenCalledWith({ env: "production", limit: 5, project: "acme" });
  });

  it("EMPTY history ⇒ exit 0 + 'no deployments yet' (a usable first-run state, FR-004)", async () => {
    const result = await run([], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.deployments).toEqual([]);
    expect(String(out.note)).toMatch(/no deployments yet/i);
  });

  it("NO provider resolvable ⇒ exit 0 + configured:false + a clear note (FR-007, NFR-005)", async () => {
    vi.mocked(resolveDeploymentsProvider).mockImplementation(() => {
      throw new Error("nothing bound");
    });
    const result = await run([], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.configured).toBe(false);
    expect(String(out.note)).toMatch(/not configured/i);
  });

  it("a provider WITHOUT list ⇒ 'listing not supported by the configured target' (FR-013)", async () => {
    vi.mocked(resolveDeploymentsProvider).mockImplementation(() => ({}) as never);
    const result = await run([], makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as Record<string, unknown>;
    expect(out.configured).toBe(false);
    expect(String(out.note)).toMatch(/not supported by the configured target/i);
  });

  it("a THROWING provider list ⇒ 'deployments-failed' + exit 1 (a clear failure, never a stack-dump crash)", async () => {
    fakeProvider.list.mockRejectedValueOnce(new Error("store exploded"));
    const result = await run([], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    const out = result.output as Record<string, unknown>;
    expect(out.error).toBe("deployments-failed");
    expect(String(out.message)).toMatch(/store exploded/);
  });

  it("outside an Ever Zero repo ⇒ not-an-ever-repo + exit 2, BEFORE any provider resolution", async () => {
    const result = await run([], makeCtx({ isEverRepo: false, resolved: null }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
    expect(resolveDeploymentsProvider).not.toHaveBeenCalled();
  });
});

describe("0 list — the thin alias + the verb catalog (FR-011, no collision)", () => {
  it("the command declares the oclif alias 'list'", () => {
    expect((Deployments as unknown as { aliases: string[] }).aliases).toContain("list");
  });

  it("the verb catalog carries 'deployments' (read-only) and NO existing verb is named 'list' or shadowed", () => {
    const verb = findVerb("deployments");
    expect(verb).toBeDefined();
    expect(verb!.sideEffect).toBe("read-only");
    // The alias collides with nothing: no catalog verb is literally named 'list' …
    expect(findVerb("list")).toBeUndefined();
    // … and 'deployments' appears exactly once (no duplicate registration).
    expect(COMMAND_SURFACE.filter((v) => v.name === "deployments")).toHaveLength(1);
  });
});
