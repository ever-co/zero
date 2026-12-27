/**
 * @ever-zero/plugin-runtime-flue · test/setup.test.ts — Phase-A setup verification (U1; T002–T006).
 *
 * NOT a feature test. This verifies the SCAFFOLD is sound so Phase B can build on it: the package
 * resolves, the vendored contracts/config expose their typed surface + defaults, every typed stub is
 * import-resolvable and throws `not implemented` (so Phase B suites can be authored RED against the
 * real names), the sample-repo fixture is present, and the load-bearing CREDS-FREE substrate (the
 * offline `AgentProvider` + the scripted fakes) works deterministically.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as flue from "../src/index.js";
import {
  FLUE_TARGET,
  FLUE_TOKENS,
  DEFAULT_FLUE_RUN_MODE,
  DEFAULT_FLUE_SANDBOX,
  DEFAULT_FLUE_COMMIT_GENERATED,
  DEFAULT_FLUE_OUTPUT_DIR,
  flueConfigGuards,
  parseFlueConfig,
  makeFlueRuntime,
  makeFlueMaterializationTarget,
} from "../src/index.js";
import {
  SAMPLE_REPO_DIR,
  makeOfflineAgent,
  makeFakePolicyGate,
  makeFakeCache,
  makeFakeLayout,
  makeObservabilitySpy,
  makeFakeSecret,
  makeFakeFlueBuild,
  PASSTHROUGH_SCHEMA,
} from "./fixtures/flue-fakes.js";
import type { StandardSchema, Output } from "@ever-zero/core";
import { isOutputPayload } from "@ever-zero/core";

describe("U1 scaffold — public surface", () => {
  it("exposes the vendored Flue target id + selection tokens", () => {
    expect(FLUE_TARGET).toBe("runtime:flue");
    expect(FLUE_TOKENS).toContain("@ever-zero/plugin-runtime-flue");
    expect(FLUE_TOKENS).toContain("flue");
    expect(flue.PLUGIN_NAME).toBe("@ever-zero/plugin-runtime-flue");
  });

  it("exposes the vendored ever.yml defaults + enum guards", () => {
    expect(DEFAULT_FLUE_RUN_MODE).toBe("in-process");
    expect(DEFAULT_FLUE_SANDBOX).toBe("ever");
    expect(DEFAULT_FLUE_COMMIT_GENERATED).toBe(false);
    expect(DEFAULT_FLUE_OUTPUT_DIR).toBe("ever.output/flue");
    expect(flueConfigGuards.isRunMode("in-process")).toBe(true);
    expect(flueConfigGuards.isRunMode("nope")).toBe(false);
    expect(flueConfigGuards.isSandboxHost("runtime")).toBe(true);
    expect(flueConfigGuards.isDeployTarget("cloudflare")).toBe(true);
  });

  it("exposes the implemented Phase-C surface (parse/runtime/target + the definePlugin object)", () => {
    // parseFlueConfig + makeFlueMaterializationTarget are implemented in Phase C (no longer stubs).
    expect(parseFlueConfig({})).toMatchObject({ mode: "in-process", sandbox: "ever" });
    expect(makeFlueMaterializationTarget().id).toBe("runtime:flue");
    // makeFlueRuntime needs an injected agent; it fails loud (never fabricates one) when absent.
    expect(() => makeFlueRuntime({})).toThrow(/agent/i);
    // The default export is now the real `definePlugin(...)` object (Phase C T019), not a stub fn.
    expect(typeof flue.default).toBe("object");
    expect((flue.default as { name?: string }).name).toBe("@ever-zero/plugin-runtime-flue");
  });
});

describe("U1 scaffold — sample-repo fixture (T005)", () => {
  it("has the code-free fact inputs the transpile/copy/codegen suites consume", () => {
    expect(existsSync(SAMPLE_REPO_DIR)).toBe(true);
    expect(existsSync(join(SAMPLE_REPO_DIR, ".ever/instructions.md"))).toBe(true);
    expect(existsSync(join(SAMPLE_REPO_DIR, "skills/triage/SKILL.md"))).toBe(true);
    expect(existsSync(join(SAMPLE_REPO_DIR, "tools/search.yaml"))).toBe(true);
    expect(existsSync(join(SAMPLE_REPO_DIR, "tools/x.ts"))).toBe(true);
    // The declarative tool fact carries a JSON-Schema spec with NO body (the AI-codegen input).
    const yaml = readFileSync(join(SAMPLE_REPO_DIR, "tools/search.yaml"), "utf8");
    expect(yaml).toMatch(/name:\s*search/);
    expect(yaml).toMatch(/output:/);
  });
});

describe("U1 scaffold — creds-free substrate (T006)", () => {
  it("offline AgentProvider.generate returns a schema-valid born-Untrusted Output (no model)", async () => {
    let calls = 0;
    const agent = makeOfflineAgent({ onCall: () => calls++ });
    const out = await agent.generate("make a search tool", {
      seed: 7,
      providerOptions: { target: "runtime:flue", outputSchema: PASSTHROUGH_SCHEMA },
    });
    expect(calls).toBe(1);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("offline AgentProvider is deterministic (same input → same plan)", async () => {
    const agent = makeOfflineAgent();
    const opts = {
      seed: 1,
      providerOptions: { target: "runtime:flue", outputSchema: PASSTHROUGH_SCHEMA },
    };
    const a = (await agent.generate("hi", opts)) as Output & { plan: unknown };
    const b = (await agent.generate("hi", opts)) as Output & { plan: unknown };
    expect(a.plan).toEqual(b.plan);
  });

  it("offline AgentProvider honors a typed-tool outputSchema (issue-driven fill)", async () => {
    // A schema requiring `{ module: string }`; the offline fill must satisfy it deterministically.
    const schema: StandardSchema<unknown> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (v: unknown) => {
          if (v !== null && typeof v === "object" && typeof (v as { module?: unknown }).module === "string") {
            return { value: v };
          }
          return { issues: [{ message: "expected string at module", path: ["module"] }] };
        },
      },
    };
    const agent = makeOfflineAgent();
    const out = (await agent.generate("gen", {
      seed: 3,
      providerOptions: { target: "runtime:flue", outputSchema: schema },
    })) as Output & { plan: { module?: unknown } };
    expect(typeof out.plan.module).toBe("string");
  });

  it("offline AgentProvider.stream terminates in exactly one final", async () => {
    const agent = makeOfflineAgent();
    const kinds: string[] = [];
    for await (const d of agent.stream("hi", {
      providerOptions: { target: "runtime:flue", outputSchema: PASSTHROUGH_SCHEMA },
    })) {
      kinds.push(d.kind);
    }
    expect(kinds.filter((k) => k === "final")).toHaveLength(1);
    expect(kinds[kinds.length - 1]).toBe("final");
  });

  it("scripted PolicyGate: allow by default, deny on script", async () => {
    const ctx = { routeId: "r", clientId: "c" };
    const profile = {
      name: "balanced" as const,
      floor: { noIframeEver: true as const, inertHtmlDefault: true as const, sriPinningRequired: true as const },
    };
    const code = { source: "export const x = 1;", origin: "tier-3" as const };
    const branded = code as unknown as Parameters<ReturnType<typeof makeFakePolicyGate>["gate"]>[0];
    const allow = await makeFakePolicyGate().gate(branded, profile, ctx);
    expect(allow.ok).toBe(true);
    const reject = await makeFakePolicyGate({ deny: true, reason: "banned-pattern" }).gate(branded, profile, ctx);
    expect(reject.ok).toBe(false);
  });

  it("recording CacheProvider logs get/set", () => {
    const cache = makeFakeCache([["k", 1]]);
    expect(cache.get?.("k")).toBe(1);
    cache.set?.("k2", 2);
    expect(cache.store.get("k2")).toBe(2);
    expect(cache.calls).toEqual([
      { op: "get", key: "k" },
      { op: "set", key: "k2" },
    ]);
  });

  it("fake ProjectLayout resolves sample-repo origins, undefined when absent", () => {
    const layout = makeFakeLayout();
    expect(layout.root).toBe(SAMPLE_REPO_DIR);
    expect(layout.view.where("skill", "triage")).toBe("skills/triage/SKILL.md");
    expect(layout.view.where("tool", "search")).toBe("tools/search.yaml");
    expect(layout.view.where("skill", "missing")).toBeUndefined();
  });

  it("observability spy records emitted spans", () => {
    const obs = makeObservabilitySpy();
    obs.emit("flue.transpile", { artifacts: 3 });
    obs.emit("flue.gate");
    expect(obs.events).toEqual([
      { name: "flue.transpile", attrs: { artifacts: 3 } },
      { name: "flue.gate" },
    ]);
  });

  it("by-name secret: resolves a set name, treats blank/unknown as absent", () => {
    const secret = makeFakeSecret({ ANTHROPIC_API_KEY: "sk-test", BLANK: "  " });
    expect(secret("ANTHROPIC_API_KEY")).toBe("sk-test");
    expect(secret("BLANK")).toBeUndefined();
    expect(secret("NOPE")).toBeUndefined();
  });

  it("scriptable fake `flue build` runner: pass/fail/absent", async () => {
    const pass = makeFakeFlueBuild();
    await expect(pass.build("/staged")).resolves.toEqual({ ok: true, diagnostics: "" });
    expect(pass.calls).toEqual(["/staged"]);

    const fail = makeFakeFlueBuild({ ok: false, diagnostics: "TS2304" });
    await expect(fail.build("/x")).resolves.toEqual({ ok: false, diagnostics: "TS2304" });

    const absent = makeFakeFlueBuild({ absent: true });
    await expect(absent.build("/x")).rejects.toThrow(/flue/i);
  });
});
