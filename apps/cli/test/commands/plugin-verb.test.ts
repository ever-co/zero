/**
 * `0 plugin <list|enable|disable|config>` — the 053 plugin-ADMIN verb over the shared
 * `@ever-zero/plugin-admin` seam (T032; FR-001/FR-005..FR-009/FR-014/FR-020).
 *
 * Drives the REAL command `oneShot` (the established deployments-verb.test.ts pattern) against a
 * REAL temp project on disk (ever.yml + node_modules manifests whose modules THROW on import — the
 * no-exec census, §73.2). Creds-free, no network, no kernel boot (ctx.resolved = null ⇒ the honest
 * staticOnly census; the classify guard keeps code-only declarers selectable).
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";

import Plugin from "../../src/commands/plugin.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** A REAL fixture project: ever.yml + manifest-only plugins (modules throw on import). */
function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), "ever-053-verb-"));
  tempDirs.push(root);
  writeFileSync(
    join(root, "ever.yml"),
    'plugins:\n  - "@ever-zero/git-github"\n  - "@ever-zero/proto-graphql"\ngit: gitlab\n',
    "utf8",
  );
  const write = (name: string, ever: Record<string, unknown>, extraFiles?: Record<string, string>): void => {
    const dir = join(root, "node_modules", "@ever-zero", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: `@ever-zero/${name}`, version: "0.0.0", type: "module", main: "./index.js", ever }),
      "utf8",
    );
    writeFileSync(join(dir, "index.js"), 'throw new Error("executed during census");', "utf8");
    for (const [file, text] of Object.entries(extraFiles ?? {})) {
      writeFileSync(join(dir, file), text, "utf8");
    }
  };
  write("git-github", {}); // the code-only declarer — classify-guard territory (FR-030).
  write("proto-graphql", {});
  write(
    "proto-mcp-apps",
    { contributes: ["ever.protocol"], configSchema: "./ever.schema.json" },
    { "ever.schema.json": '{"type":"object","required":["port"],"properties":{"port":{"type":"integer"}}}' },
  );
  return root;
}

function makeCtx(cwd: string): CommandContext {
  return {
    cwd,
    isEverRepo: true,
    repo: {
      cwd,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: join(cwd, "ever.yml"),
      everDir: join(cwd, ".ever"),
    },
    agent: null,
    agentOffline: true,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    deployTargetType: "node",
    instructionPreamble: null,
    secDisclosures: [],
    compatRecognition: { recognized: false, concepts: [] },
    log: vi.fn(),
  } as CommandContext;
}

const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

function run(argv: string[], ctx: CommandContext): Promise<VerbResult> {
  const inst = new (Plugin as never as { new (a: unknown[], b: unknown): Record<string, unknown> })(
    argv,
    oclifConfig,
  );
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

describe("0 plugin list — the no-exec census (FR-001/FR-003)", () => {
  it("lists every installed plugin with enabled derived from selection, never plugins:", async () => {
    const root = makeProject();
    const result = await run(["list"], makeCtx(root));
    expect(result.ok).toBe(true);
    const json = result.output as { plugins: Array<Record<string, unknown>>; count: number };
    expect(json.count).toBe(3);
    const byName = new Map(json.plugins.map((p) => [p.name, p]));
    // git: gitlab selects NO installed plugin ⇒ git-github is installed-but-disabled…
    expect(byName.get("@ever-zero/git-github")).toMatchObject({ kind: "provider", enabled: false, selectionKey: "git" });
    // …and the extensions gate defaults ALL contributions on (no narrowing in ever.yml).
    expect(byName.get("@ever-zero/proto-graphql")).toMatchObject({ kind: "extension", enabled: true });
    // Secrets appear as NAMES only — the row never carries a value key (NFR-002).
    expect(JSON.stringify(json)).not.toMatch(/"value"\s*:/);
  });
});

describe("0 plugin enable/disable — selection writes (FR-005/FR-006/FR-014)", () => {
  it("enable(provider) single-selects, reporting the replaced winner; disable clears only activation", async () => {
    const root = makeProject();
    const enabled = await run(["enable", "@ever-zero/git-github"], makeCtx(root));
    expect(enabled.ok).toBe(true);
    const enabledJson = enabled.output as { replacedWinner?: string; restart: { reboot: boolean } };
    expect(enabledJson.replacedWinner).toBe("gitlab");
    expect(enabledJson.restart.reboot).toBe(true); // no hot-toggle (§75.3).
    const afterEnable = parseYaml(readFileSync(join(root, "ever.yml"), "utf8")) as Record<string, unknown>;
    expect(afterEnable.git).toBe("github");

    const disabled = await run(["disable", "@ever-zero/git-github"], makeCtx(root));
    expect(disabled.ok).toBe(true);
    const afterDisable = parseYaml(readFileSync(join(root, "ever.yml"), "utf8")) as Record<string, unknown>;
    expect(afterDisable.git).toBeUndefined();
    // deactivate ≠ uninstall: the installed list survives verbatim (FR-014).
    expect(afterDisable.plugins).toEqual(["@ever-zero/git-github", "@ever-zero/proto-graphql"]);
  });

  it("an unknown plugin fails with the typed machine-readable rejection", async () => {
    const root = makeProject();
    const result = await run(["enable", "@ever-zero/not-installed"], makeCtx(root));
    expect(result.ok).toBe(false);
    expect(result.output).toMatchObject({ error: "plugin-admin-rejected", reason: "unknown-plugin" });
  });
});

describe("0 plugin config — validate-before-write (FR-007/FR-008)", () => {
  it("rejects invalid options with typed issues and persists NOTHING", async () => {
    const root = makeProject();
    const before = readFileSync(join(root, "ever.yml"), "utf8");
    const result = await run(
      ["config", "@ever-zero/proto-mcp-apps", "--options", '{"port":"not-a-number"}'],
      makeCtx(root),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toMatchObject({ error: "plugin-admin-rejected", reason: "invalid-options" });
    expect(readFileSync(join(root, "ever.yml"), "utf8")).toBe(before);
  });

  it("writes valid options to the canonical plugins.<name>.options block", async () => {
    const root = makeProject();
    const result = await run(["config", "@ever-zero/proto-mcp-apps", "--options", '{"port":8080}'], makeCtx(root));
    expect(result.ok).toBe(true);
    const doc = parseYaml(readFileSync(join(root, "ever.yml"), "utf8")) as {
      plugins: Record<string, { options?: Record<string, unknown> } | null>;
    };
    expect(doc.plugins["@ever-zero/proto-mcp-apps"]).toEqual({ options: { port: 8080 } });
    // The array installed-list converted to the map form, names preserved.
    expect(Object.keys(doc.plugins)).toEqual([
      "@ever-zero/git-github",
      "@ever-zero/proto-graphql",
      "@ever-zero/proto-mcp-apps",
    ]);
  });
});
