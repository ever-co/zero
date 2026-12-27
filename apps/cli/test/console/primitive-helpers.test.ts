/**
 * Additive coverage for the small new helpers across the console primitives: dispatch
 * (resolveBackground, assertScopedTools, rejection normalization), the agent registry
 * (has/directory), the hook decision algebra (DECISION_RANK, moreRestrictive, aggregateDecisions),
 * the hook event key inverse (parseHookKey/HOOK_KEY_PREFIX), the MCP slash inverse (parseMcpSlash),
 * the profile secret guards (looksLikeSecretValue/assertSecretsByName), and the checkpoint
 * store (has/list). None changes existing behavior.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  dispatchAgent,
  resolveBackground,
  assertScopedTools,
} from "../../src/console/agents/dispatch.js";
import { SubAgentRegistry } from "../../src/console/agents/registry.js";
import {
  DECISION_RANK,
  moreRestrictive,
  aggregateDecisions,
} from "../../src/console/hooks/decision.js";
import { hookKey, parseHookKey, HOOK_KEY_PREFIX } from "../../src/console/hooks/events.js";
import { mcpSlash, parseMcpSlash } from "../../src/console/commands/mcp-prompts.js";
import {
  looksLikeSecretValue,
  assertSecretsByName,
} from "../../src/console/profiles/resolve.js";
import { CheckpointStore } from "../../src/console/session/rewind.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { SubAgentDef } from "../../src/console/contracts-v2.js";
import type { LoopBudget } from "../../src/contracts.js";

const budget: LoopBudget = { evalBar: 0.8, toolCallCeiling: 10 };
const def = (o: Partial<SubAgentDef> = {}): SubAgentDef => ({
  name: "sweeper",
  description: "d",
  tools: ["eval", "why"],
  context: "separate",
  background: false,
  ...o,
});

describe("dispatch helpers (additive)", () => {
  it("resolveBackground: option overrides def, def overrides default-false", () => {
    expect(resolveBackground(def({ background: false }))).toBe(false);
    expect(resolveBackground(def({ background: true }))).toBe(true);
    expect(resolveBackground(def({ background: false }), true)).toBe(true);
    expect(resolveBackground(def({ background: true }), false)).toBe(false);
  });

  it("assertScopedTools passes a fully in-scope batch and throws on the first out-of-scope tool", () => {
    expect(() => assertScopedTools(def(), ["eval", "why"])).not.toThrow();
    expect(() => assertScopedTools(def(), ["eval", "deploy"])).toThrow(/deploy/);
  });

  it("a rejecting runner is normalized into a stopped result through done (no unhandled rejection)", async () => {
    const run = vi.fn(async () => {
      throw new Error("worker blew up");
    });
    const d = dispatchAgent(def(), { budget, run });
    const result = await d.done;
    expect(result.stopped).toBe(true);
    expect(result.reason).toMatch(/worker blew up/);
  });
});

describe("agent registry helpers (additive)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.mkdir(path.join(dir, ".ever", "agents"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "agents", "x.md"),
      "---\nname: x\ndescription: d\ntools: [why]\n---\n",
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("directory points at <repo>/.ever/agents", () => {
    const reg = new SubAgentRegistry(dir);
    expect(reg.directory).toBe(path.join(dir, ".ever", "agents"));
  });

  it("has reports file existence without validating", async () => {
    const reg = new SubAgentRegistry(dir);
    expect(await reg.has("x")).toBe(true);
    expect(await reg.has("missing")).toBe(false);
  });
});

describe("hook decision algebra (additive)", () => {
  it("DECISION_RANK orders deny > ask > defer > allow", () => {
    expect(DECISION_RANK.deny).toBeGreaterThan(DECISION_RANK.ask);
    expect(DECISION_RANK.ask).toBeGreaterThan(DECISION_RANK.defer);
    expect(DECISION_RANK.defer).toBeGreaterThan(DECISION_RANK.allow);
  });

  it("moreRestrictive picks the higher-ranked decision", () => {
    expect(moreRestrictive("allow", "ask")).toBe("ask");
    expect(moreRestrictive("deny", "ask")).toBe("deny");
    expect(moreRestrictive("defer", "allow")).toBe("defer");
  });

  it("aggregateDecisions folds to the most-restrictive (defaults to allow)", () => {
    expect(aggregateDecisions([])).toBe("allow");
    expect(aggregateDecisions(["allow", "defer", "ask"])).toBe("ask");
    expect(aggregateDecisions(["allow", "deny", "ask"])).toBe("deny");
  });
});

describe("hook event key inverse (additive)", () => {
  it("parseHookKey is the inverse of hookKey", () => {
    expect(HOOK_KEY_PREFIX).toBe("console:");
    expect(parseHookKey(hookKey("PreToolUse"))).toBe("PreToolUse");
    expect(parseHookKey("console:PostToolUse")).toBe("PostToolUse");
  });

  it("parseHookKey returns undefined for a non-console or unknown key", () => {
    expect(parseHookKey("lifecycle:Build")).toBeUndefined();
    expect(parseHookKey("console:Nope")).toBeUndefined();
  });
});

describe("MCP slash inverse (additive)", () => {
  it("parseMcpSlash inverts mcpSlash for slash + name forms", () => {
    expect(parseMcpSlash(mcpSlash("ever", "expose_graphql"))).toEqual({
      server: "ever",
      prompt: "expose_graphql",
    });
    expect(parseMcpSlash("mcp__ever__expose_graphql")).toEqual({
      server: "ever",
      prompt: "expose_graphql",
    });
  });

  it("splits on the first __ so a prompt may contain __", () => {
    expect(parseMcpSlash("/mcp__srv__a__b")).toEqual({ server: "srv", prompt: "a__b" });
  });

  it("returns undefined for a non-MCP slash", () => {
    expect(parseMcpSlash("/plan")).toBeUndefined();
    expect(parseMcpSlash("mcp__only")).toBeUndefined();
  });
});

describe("profile secret guards (additive)", () => {
  it("looksLikeSecretValue flags a long token-shaped value, not a @name reference", () => {
    expect(looksLikeSecretValue("z".repeat(60))).toBe(true);
    expect(looksLikeSecretValue("@db-url-staging")).toBe(false);
    expect(looksLikeSecretValue("a short value with spaces")).toBe(false);
  });

  it("assertSecretsByName throws on an inlined secret, naming the path", () => {
    expect(() => assertSecretsByName({ env: { TOKEN: "z".repeat(60) } })).toThrow(/secret/i);
    expect(() => assertSecretsByName({ env: { TOKEN: "@token" } })).not.toThrow();
  });
});

describe("checkpoint store helpers (additive)", () => {
  function makeStore() {
    return new CheckpointStore(
      { currentDataRepoRef: async () => "d@1", restoreDataRepo: async () => {} },
      { currentConversationRef: async () => "c@1", restoreConversation: async () => {} },
    );
  }

  it("has + list reflect captured checkpoints", async () => {
    const store = makeStore();
    expect(store.has("cp1")).toBe(false);
    await store.capture("cp1");
    await store.capture("cp2");
    expect(store.has("cp1")).toBe(true);
    expect(store.list().map((c) => c.id)).toEqual(["cp1", "cp2"]);
  });
});
