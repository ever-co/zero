/**
 * the kernel-bridge config parsers' defensive arms + the boot branches the prior
 * suites did not reach. Drives the REAL exported parsers directly and the REAL `makeContext` boot over
 * REAL temp `.ever/` repos (creds-free): an ever.yml carrying a Flue runtime selection + a layout +
 * compliance + secrets block (so the boot's layout/compliance/secrets-merge arms run), and an INVALID
 * runtime.flue block (so boot throws and `makeContext` falls back through its catch to the offline
 * floor). No network, no real model.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";
import {
  extensionsFromConfig,
  parseCompliancePolicy,
  makeContext,
  sandboxSelectionFromConfig,
  exporterTokenFromConfig,
  logsPluginOptionsFromConfig,
  LOGS_PLUGIN_NAME,
} from "../src/kernel-bridge.js";

describe("extensionsFromConfig — defensive arms", () => {
  it("a missing / non-array extensions ⇒ [] (no opt-in)", () => {
    expect(extensionsFromConfig({} as never)).toEqual([]);
    expect(extensionsFromConfig({ extensions: "nope" } as never)).toEqual([]);
  });

  it("drops non-string entries, keeps string tokens", () => {
    expect(extensionsFromConfig({ extensions: ["opengap", 42, null, "eve"] } as never)).toEqual(["opengap", "eve"]);
  });
});

describe("parseCompliancePolicy — defensive arms", () => {
  it("no compliance / a non-object ⇒ undefined (engine resolves the safe default tier)", () => {
    expect(parseCompliancePolicy({} as never)).toBeUndefined();
    expect(parseCompliancePolicy({ compliance: [] } as never)).toBeUndefined();
    expect(parseCompliancePolicy({ compliance: null } as never)).toBeUndefined();
  });

  it("an explicit object passes through verbatim", () => {
    const block = { risk_tier: "high", kill_switch: true };
    expect(parseCompliancePolicy({ compliance: block } as never)).toEqual(block);
  });
});

describe("sandboxSelectionFromConfig — the 054 `sandbox:` backend selection (FR-005/FR-006)", () => {
  it("no `sandbox:` key ⇒ undefined (the kernel binds the LOCKED OSS node:vm floor, FR-002)", () => {
    expect(sandboxSelectionFromConfig({} as never)).toBeUndefined();
  });

  it("the one-line string form `sandbox: agentos` ⇒ the provider id (quickstart steps 1/5/8)", () => {
    expect(sandboxSelectionFromConfig({ sandbox: "agentos" } as never)).toBe("agentos");
    expect(sandboxSelectionFromConfig({ sandbox: "  vercel-sandbox " } as never)).toBe(
      "vercel-sandbox",
    );
  });

  it("the structured block `sandbox: { provider: agentos, ... }` ⇒ the provider id (quickstart step 6)", () => {
    expect(
      sandboxSelectionFromConfig({
        sandbox: { provider: "agentos", config: { cpu: 2 }, tokenName: "AGENTOS_TOKEN" },
      } as never),
    ).toBe("agentos");
  });

  it("a blank string / a block with no `provider` key / a non-object ⇒ undefined (additive no-op)", () => {
    expect(sandboxSelectionFromConfig({ sandbox: "   " } as never)).toBeUndefined();
    expect(sandboxSelectionFromConfig({ sandbox: { config: {} } } as never)).toBeUndefined();
    expect(sandboxSelectionFromConfig({ sandbox: [] } as never)).toBeUndefined();
    expect(sandboxSelectionFromConfig({ sandbox: null } as never)).toBeUndefined();
  });
});

describe("exporterTokenFromConfig / logsPluginOptionsFromConfig — the 050 observability.exporter leg (FR-014)", () => {
  it("no `observability:` block ⇒ undefined token + undefined options (default-on store wins)", () => {
    expect(exporterTokenFromConfig({} as never)).toBeUndefined();
    expect(logsPluginOptionsFromConfig({} as never)).toBeUndefined();
  });

  it("`observability.exporter: none` ⇒ the `none` opt-out token threaded onto @ever-zero/plugin-logs", () => {
    const cfg = { observability: { exporter: "none" } } as never;
    expect(exporterTokenFromConfig(cfg)).toBe("none");
    expect(logsPluginOptionsFromConfig(cfg)).toEqual({
      [LOGS_PLUGIN_NAME]: { exporterToken: "none" },
    });
  });

  it("`observability.exporter: otel:log-store` ⇒ the explicit-store token threaded (FR-014)", () => {
    const cfg = { observability: { exporter: " otel:log-store " } } as never;
    expect(exporterTokenFromConfig(cfg)).toBe("otel:log-store");
    expect(logsPluginOptionsFromConfig(cfg)).toEqual({
      [LOGS_PLUGIN_NAME]: { exporterToken: "otel:log-store" },
    });
  });

  it("a non-object observability block / a non-string exporter ⇒ undefined (additive no-op)", () => {
    expect(exporterTokenFromConfig({ observability: [] } as never)).toBeUndefined();
    expect(exporterTokenFromConfig({ observability: { exporter: 42 } } as never)).toBeUndefined();
    expect(exporterTokenFromConfig({ observability: { exporter: "" } } as never)).toBeUndefined();
  });
});

describe("makeContext — boot over an ever.yml with layout + compliance + secrets + Flue selection", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a valid Flue selection + layout + compliance + secrets boots and resolves a context (offline floor)", async () => {
    // An ever.yml exercising the boot's layout / compliance / secrets-merge arms. The Flue selection
    // canonicalizes into the runtime: layer; the offline floor binds since no real model is configured.
    const yml = [
      "agent: ever-provider-local",
      "runtime: flue",
      "runtime_flue:",
      "  mode: in-process",
      "  sandbox: ever",
      "secrets:",
      "  OPENAI_API_KEY: OPENAI_API_KEY",
      "layout:",
      "  content: content",
      "compliance:",
      "  risk_tier: standard",
      "",
    ].join("\n");
    await makeEverRepo(dir, yml);
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);
    // The boot bound the creds-free offline floor (no model configured) — agent is never null in-repo.
    expect(ctx.agent).not.toBeNull();
    expect(ctx.agentOffline).toBe(true);
  });

  it("an INVALID runtime.flue block makes boot throw → makeContext falls back to the offline floor (catch arm)", async () => {
    // `mode: warp-speed` is rejected by flueSelectionFromEverYml → bootKernel throws → makeContext's
    // catch sets resolved/agent null, then the offline floor binds (the boot-failure recovery path).
    const yml = ["agent: ever-provider-local", "runtime: flue", "runtime_flue:", "  mode: warp-speed", ""].join("\n");
    await makeEverRepo(dir, yml);
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);
    expect(ctx.resolved).toBeNull(); // boot threw → no resolved runtime
    expect(ctx.agent).not.toBeNull(); // offline floor still binds
    expect(ctx.agentOffline).toBe(true);
  });

  it("041 (FR-003/FR-004): a repo AGENTS.md's recognized `## Rules` section folds into the served preamble; its tooling section does not", async () => {
    // A unified AGENTS.md with an agent-routed section (recognized heading `Rules`) and a repo-tooling
    // section (`Build` — not a recognized agent heading). On a REAL boot the agent section MUST enter
    // the served <instructions> preamble; the tooling section MUST stay out (section routing).
    await makeEverRepo(dir, "agent: ever-provider-local\n");
    const agentsMd = [
      "# AGENTS.md",
      "",
      "## Rules",
      "",
      "AGENT_RULE_ALWAYS_CITE_SOURCES",
      "",
      "## Build",
      "",
      "TOOLING_RUN_PNPM_BUILD_FIRST",
      "",
    ].join("\n");
    await fs.writeFile(path.join(dir, "AGENTS.md"), agentsMd, "utf8");

    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);
    // The instruction layer was assembled on the real boot and the AGENTS.md agent section folded in.
    expect(ctx.instructionPreamble).not.toBeNull();
    const text = ctx.instructionPreamble!.text;
    expect(text).toContain("AGENT_RULE_ALWAYS_CITE_SOURCES"); // recognized `## Rules` → agent-routed
    expect(text).not.toContain("TOOLING_RUN_PNPM_BUILD_FIRST"); // `## Build` → repo-tooling, left out
  });

  it("041 additive: a repo with NO AGENTS.md and no instruction files ⇒ no preamble (zero-cost, FR-010)", async () => {
    await makeEverRepo(dir, "agent: ever-provider-local\n");
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);
    expect(ctx.instructionPreamble).toBeNull(); // nothing recognized ⇒ ABSENT (byte-identical to before)
  });

  it("the default `log` writes a line to stdout (the host log seam)", async () => {
    await makeEverRepo(dir, "agent: ever-provider-local\n");
    const ctx = await makeContext({ cwd: dir });
    const writes: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as { write: (s: string) => boolean }).write = (s: string) => {
      writes.push(String(s));
      return true;
    };
    try {
      ctx.log("hello-from-host");
    } finally {
      (process.stdout as { write: typeof orig }).write = orig;
    }
    expect(writes.join("")).toContain("hello-from-host");
  });
});
