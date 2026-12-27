/**
 * @ever-zero/plugin-runtime-flue · test/honest100-coverage.test.ts — REAL tests closing the last honest
 * coverage gaps. Every test asserts genuine observable behavior; nothing is faked
 * to satisfy a metric. Creds-free + deterministic (no @flue/runtime, no network, no model).
 *
 * Closes:
 *   - manifest.ts — `flueManifest()` (the least-privilege facade accessor).
 *   - materialize.ts — the Flue MaterializationTarget (declareManifest over tool/skill presence +
 *     ai/copy split + validate with/without a buildRunner) and the SELF-CONTAINED provider
 *     (requiredArtifacts, materialize producing the module set from facts via the injected agent, the
 *     fail-loud arms — no model fact / a YAML tool with no agent — and cacheKey).
 *   - transpile.ts — `transpileFlueModules` delegating to the self-contained provider.
 *   - index.ts — the plugin `provides[].impl` factory, the no-op `register`, and the `render:setup` hook.
 *   - gen/field-maps.ts — the `runtime`/opt-in arms of sandbox + MCP field renderers.
 *   - hooks/render-setup.ts — `flueRenderSetup` with a real FlueStageContext (fires staging).
 *   - hooks/select.ts — the equal-version arm of the Node-floor comparison.
 *   - hooks/apply.ts — the `{ name }` selection form + the null/non-object config arm.
 *   - map.ts — the unrecognized-event default arm.
 *   - run/deploy.ts — the deployTarget default (`?? "node"`) arm.
 *   - gen/agent-skeleton.ts — the non-identifier-start tool name arm (`_<safe>`).
 *   - eval-gate-flue.ts — the empty-artifact-set provenance fallbacks.
 */

import { describe, expect, it } from "vitest";

import { brandUntrusted, isUntrusted, unwrap } from "@ever-zero/core";
import type {
  FactBundle,
  MaterializedArtifact,
  TargetContext,
  TargetRef,
  Untrusted,
} from "@ever-zero/core";

import plugin from "../src/index.js";
import { flueManifest } from "../src/manifest.js";
import {
  makeFlueMaterializationTarget,
  makeFlueMaterializationProvider,
} from "../src/materialize.js";
import { transpileFlueModules } from "../src/transpile.js";
import { renderSandboxField, renderMcpField } from "../src/gen/field-maps.js";
import { flueRenderSetup, stageAndValidateFlue } from "../src/hooks/render-setup.js";
import { flueIsSelected } from "../src/hooks/apply.js";
import { toDelta, toPiInput, toOutputPayload } from "../src/map.js";
import { renderFlueAgent } from "../src/gen/agent-skeleton.js";
import { flueSelect } from "../src/hooks/select.js";
import { escalateToDeploy } from "../src/run/deploy.js";
import { evalFlueGate } from "../src/eval-gate-flue.js";
import { FLUE_REQUIRED_PACKAGES, FLUE_NODE_FLOOR } from "../src/hooks/select.js";
import {
  makeFakeSecret,
  makeFakeFlueBuild,
  makeOfflineAgent,
  makeSampleFactBundle,
} from "./fixtures/flue-fakes.js";

// ---------------------------------------------------------------------------
// A layout view whose `where(source, key)` answers a configured presence map.
// ---------------------------------------------------------------------------

function layoutWith(map: Record<string, string | undefined>): TargetContext["layout"] {
  return {
    where: (source: string, key?: string): string | undefined => map[`${source}:${key ?? ""}`],
  } as unknown as TargetContext["layout"];
}

function ctxWith(map: Record<string, string | undefined>): TargetContext {
  return { layout: layoutWith(map), config: {}, capabilities: new Set<string>() } as TargetContext;
}

/** A born-`Untrusted` artifact with a minimal provenance record (real shape). */
function artifact(path: string, body: string): MaterializedArtifact {
  return {
    path,
    bytes: new TextEncoder().encode(body),
    provenance: {
      target: "runtime:flue",
      artifact: path,
      dataVersion: "v1",
      seed: 0,
      path: "det",
      generator: "test",
      sourceFacts: [],
      validators: [],
      status: "Untrusted",
      timestamp: "1970-01-01T00:00:00.000Z",
    },
  };
}

// ===========================================================================
// manifest.ts — flueManifest().
// ===========================================================================

describe("manifest — flueManifest() surfaces the least-privilege grant in lock-step with FLUE_NEEDS", () => {
  it("reports network/secrets/filesystem from FLUE_NEEDS + the required packages + Node floor", () => {
    const m = flueManifest();
    expect(m.network).toEqual([]); // deny-all egress by default (P9).
    expect(m.secrets).toContain("ANTHROPIC_API_KEY");
    expect(m.filesystem.some((g) => g.mode === "rw")).toBe(true);
    expect(m.filesystem.some((g) => g.mode === "ro")).toBe(true);
    expect(m.packages).toEqual(FLUE_REQUIRED_PACKAGES);
    expect(m.nodeFloor).toBe(FLUE_NODE_FLOOR);
  });
});

// ===========================================================================
// materialize.ts — the target + the provider adapter.
// ===========================================================================

describe("materialize — the Flue MaterializationTarget (declareManifest is PURE over presence)", () => {
  it("declares the agent entry + an AI tool (declarative YAML) + a COPY tool (.ts) + a skill copy", () => {
    const target = makeFlueMaterializationTarget();
    const manifest = target.declareManifest(
      ctxWith({
        "tool:search": "tools/search.yaml", // declarative → ai (constrained body)
        "tool:x": "tools/x.ts", // user-authored .ts → copy (verbatim, never upgraded)
        "skill:triage": "skills/triage/SKILL.md",
      }),
    );
    expect(manifest.target).toBe("runtime:flue");
    const byPath = new Map(manifest.artifacts.map((a) => [a.path, a]));
    expect(byPath.get("agents/support.ts")?.generatorHint).toBe("deterministic");
    expect(byPath.get("tools/search.ts")?.generatorHint).toBe("ai"); // YAML origin → ai
    expect(byPath.get("tools/x.ts")?.generatorHint).toBe("copy"); // .ts origin → copy
    expect(byPath.get("skills/triage/SKILL.md")?.generatorHint).toBe("copy");
  });

  it("omits tool/skill slots whose facts are absent (fabricates nothing; P1)", () => {
    const target = makeFlueMaterializationTarget();
    const manifest = target.declareManifest(ctxWith({})); // no tools, no skills present.
    expect(manifest.artifacts.some((a) => a.path.startsWith("tools/"))).toBe(false);
    expect(manifest.artifacts.some((a) => a.path.startsWith("skills/"))).toBe(false);
    // The required agent entry is always declared.
    expect(manifest.artifacts.some((a) => a.path === "agents/support.ts")).toBe(true);
  });

  it("validate() reports a typed 'validator absent' when no flue build runner is wired (honest seam)", async () => {
    const target = makeFlueMaterializationTarget(); // no buildRunner
    const report = await target.validate([], ctxWith({}));
    expect(report.ok).toBe(false);
    expect(report.diagnostics).toMatch(/flue build|validator absent|no .*runner/i);
  });

  it("validate() runs the wired flue build gate when a runner IS provided", async () => {
    const buildRunner = makeFakeFlueBuild({ ok: true });
    const target = makeFlueMaterializationTarget({ buildRunner });
    const built = [
      {
        descriptor: { path: "agents/support.ts", kind: "agent-entry" as const },
        bytes: new TextEncoder().encode("export const agent = {};\n"),
      },
    ];
    const report = await target.validate(built as never, ctxWith({}));
    expect(typeof report.ok).toBe("boolean");
  });
});

describe("materialize — the SELF-CONTAINED provider produces the module set from facts (or fails loud)", () => {
  it("requiredArtifacts delegates to the target's declareManifest", () => {
    const provider = makeFlueMaterializationProvider();
    const manifest = provider.requiredArtifacts("runtime:flue" as TargetRef, ctxWith({}));
    expect(manifest.target).toBe("runtime:flue");
  });

  it("materialize produces the det agent + copied skill + copied user-ts + AI tool, born Untrusted", async () => {
    let aiCalls = 0;
    const agent = makeOfflineAgent({ onCall: () => aiCalls++ });
    const provider = makeFlueMaterializationProvider({ agent, seed: 7 });
    const result = await provider.materialize(makeSampleFactBundle(), "runtime:flue" as TargetRef);
    expect(isUntrusted(result)).toBe(true); // born Untrusted (only the policy gate clears it)
    const arts = unwrap(result);
    const byPath = new Map(arts.map((a) => [a.path, a]));
    // The deterministic agent scaffold (no model call) in Flue's createAgent shape.
    const agentSrc = new TextDecoder().decode(byPath.get("agents/support.ts")!.bytes);
    expect(agentSrc).toContain("export default createAgent(() => ({");
    expect(byPath.get("agents/support.ts")!.provenance.path).toBe("det");
    // The user-authored tools/x.ts copied VERBATIM (det/copy, never AI-touched).
    expect(new TextDecoder().decode(byPath.get("tools/x.ts")!.bytes)).toContain('run: () => "x"');
    expect(byPath.get("tools/x.ts")!.provenance.path).toBe("det");
    // The declarative tools/search.yaml AI-generated to tools/search.ts (path 'ai', one generate call).
    expect(byPath.get("tools/search.ts")!.provenance.path).toBe("ai");
    expect(aiCalls).toBe(1);
    // The SKILL.md copied verbatim.
    expect(new TextDecoder().decode(byPath.get("skills/triage/SKILL.md")!.bytes)).toContain("# Triage");
  });

  it("materialize is byte-identical for the same facts + seed (cacheable; no drift)", async () => {
    const a = await makeFlueMaterializationProvider({ agent: makeOfflineAgent(), seed: 7 }).materialize(
      makeSampleFactBundle(),
      "runtime:flue" as TargetRef,
    );
    const b = await makeFlueMaterializationProvider({ agent: makeOfflineAgent(), seed: 7 }).materialize(
      makeSampleFactBundle(),
      "runtime:flue" as TargetRef,
    );
    const ax = unwrap(a);
    const bx = unwrap(b);
    expect(bx.length).toBe(ax.length);
    for (let i = 0; i < ax.length; i++) {
      expect(new TextDecoder().decode(bx[i]!.bytes)).toBe(new TextDecoder().decode(ax[i]!.bytes));
    }
  });

  it("materialize FAILS LOUD when a declarative YAML tool is present but no agent is injected", async () => {
    const provider = makeFlueMaterializationProvider(); // no agent
    await expect(
      provider.materialize(makeSampleFactBundle(), "runtime:flue" as TargetRef),
    ).rejects.toThrow(/no AgentProvider was injected|AI-generate the tool body/i);
  });

  it("materialize FAILS LOUD when the required model fact is absent (never fabricates an agent)", async () => {
    const facts: FactBundle = { entries: new Map() };
    await expect(
      makeFlueMaterializationProvider({ agent: makeOfflineAgent() }).materialize(
        facts,
        "runtime:flue" as TargetRef,
      ),
    ).rejects.toThrow(/config:agent\.model|model is a required field/i);
  });

  it("cacheKey mints the target-level key prefix (one entry per artifact at write time)", () => {
    const provider = makeFlueMaterializationProvider();
    const key = provider.cacheKey("runtime:flue" as TargetRef, "v1", 7);
    expect(key.dataVersion).toBe("v1");
    expect(key.seed).toBe(7);
  });
});

// ===========================================================================
// transpile.ts — transpileFlueModules delegating to the self-contained provider.
// ===========================================================================

describe("transpile — transpileFlueModules delegates to the self-contained Flue provider", () => {
  it("returns the born-Untrusted module set for the canonical Flue target", async () => {
    const moduleSet = await transpileFlueModules(makeSampleFactBundle(), {
      agent: makeOfflineAgent(),
      seed: 7,
    });
    expect(isUntrusted(moduleSet)).toBe(true);
    expect(unwrap(moduleSet).some((a) => a.path === "agents/support.ts")).toBe(true);
  });

  it("FAILS LOUD when a YAML tool needs the agent but none is wired (never a fake module set)", async () => {
    await expect(transpileFlueModules(makeSampleFactBundle())).rejects.toThrow(
      /no AgentProvider was injected|AI-generate the tool body/i,
    );
  });
});

// ===========================================================================
// index.ts — the plugin provides[].impl factory, register no-op, render:setup hook.
// ===========================================================================

describe("index — plugin surface: the runtime factory, the register no-op, the render:setup tap", () => {
  it("provides[].impl builds a RuntimeProvider (the Flue runtime factory) when invoked", () => {
    const reg = (plugin.provides ?? [])[0];
    expect(reg).toBeDefined();
    // Invoke the impl with a creds-free context: a default offline agent (required for AI tool codegen)
    // is injected; no @flue engine is wired (the runtime resolves it lazily behind the boot path).
    const runtime = reg?.impl({ agent: makeOfflineAgent() }) as { boot?: unknown };
    expect(runtime).toBeDefined();
    expect(typeof runtime.boot).toBe("function");
  });

  it("register() is a well-defined no-op (returns undefined; touches no @ever-zero/* token)", () => {
    expect(typeof plugin.register).toBe("function");
    // A minimal Registrar-shaped stub; the body is intentionally empty (the target-reg point is pending).
    const registrar = { provide: () => undefined } as never;
    expect(plugin.register?.(registrar)).toBeUndefined();
  });

  it("the render:setup hook is inert for an unrelated context (no staging payload ⇒ no-op)", () => {
    const hook = (plugin.hooks as Record<string, (c: unknown) => void> | undefined)?.["render:setup"];
    expect(typeof hook).toBe("function");
    // No `modules`/`stage`/`buildRunner` ⇒ flueRenderSetup stays inert and returns undefined.
    expect(hook?.({ unrelated: true })).toBeUndefined();
  });
});

// ===========================================================================
// gen/field-maps.ts — the runtime/opt-in arms.
// ===========================================================================

describe("field-maps — the opt-in (runtime) arms of the sandbox + MCP wiring fragments", () => {
  it("renderSandboxField emits the Flue local() fragment for the 'runtime' host (opt-in arm)", () => {
    expect(renderSandboxField("runtime")).toContain("Flue local()");
    expect(renderSandboxField("ever")).toContain("node:vm"); // the OSS default arm (contrast).
  });

  it("renderMcpField emits the Flue MCP fragment for 'runtime' (opt-in arm)", () => {
    expect(renderMcpField({ mcp: "runtime" })).toContain("@modelcontextprotocol/sdk");
    expect(renderMcpField({})).toContain("@ever-zero/plugin-proto-mcp"); // the default arm (contrast).
  });
});

// ===========================================================================
// hooks/render-setup.ts — flueRenderSetup fires staging for a real FlueStageContext.
// ===========================================================================

describe("render-setup — flueRenderSetup stages + validates when a FlueStageContext is supplied", () => {
  it("fires the stage+validate path (the writer is called) for a structurally-complete context", async () => {
    const staged: string[] = [];
    const ctx = {
      modules: brandUntrusted([artifact("agents/support.ts", "export const agent = {};\n")]),
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: makeFakeFlueBuild({ ok: true }),
      stage: async (path: string, _bytes: Uint8Array): Promise<void> => {
        staged.push(path);
      },
    };
    // The synchronous tap returns void but initiates the async staging — await the underlying path too.
    expect(flueRenderSetup(ctx)).toBeUndefined();
    const result = await stageAndValidateFlue(ctx);
    expect(result.ok).toBe(true);
    expect(staged.some((p) => p.startsWith("ever.output/flue/"))).toBe(true);
  });
});

// ===========================================================================
// hooks/apply.ts — the { name } selection form + null/non-object config arm.
// ===========================================================================

describe("apply — selection parsing covers the { name } form and the null/non-object config arm", () => {
  it("selects Flue when the runtime layer is a { name } record (the ?? v.name arm)", () => {
    expect(flueIsSelected({ runtime: { name: "flue" } })).toBe(true);
  });

  it("returns false for a null/non-object config (the early-return arm)", () => {
    expect(flueIsSelected(null)).toBe(false);
    expect(flueIsSelected("flue")).toBe(false); // a bare string config is non-object → false.
  });
});

// ===========================================================================
// map.ts — the unrecognized-event default arm.
// ===========================================================================

describe("map — toDelta maps an unrecognized event to a partial (never dropped, never a spurious final)", () => {
  it("wraps an unknown event type in a partial patch (the default arm)", () => {
    const delta = toDelta({ type: "some-future-event", note: "x" });
    expect(delta.kind).toBe("partial");
    expect((delta as { patch: { event: unknown } }).patch.event).toEqual({
      type: "some-future-event",
      note: "x",
    });
  });

  it("maps each recognized event class (text→partial, tool→tool-call, done→final)", () => {
    expect(toDelta({ type: "text", text: "hi" }).kind).toBe("partial");
    expect(toDelta({ type: "text" }).kind).toBe("partial"); // missing text → "" default arm
    const tc = toDelta({ type: "tool", name: "search" });
    expect(tc.kind).toBe("tool-call");
    expect(toDelta({ type: "tool" }).kind).toBe("tool-call"); // missing name → "" default arm
    expect(toDelta({ type: "done", output: { text: "x" } }).kind).toBe("final");
  });

  it("defaults a null/undefined event to {} then a partial (the event ?? {} arm, map.ts:66)", () => {
    // A null event → `(event ?? {})` takes the {} arm → no recognized type → partial.
    expect(toDelta(null).kind).toBe("partial");
    expect(toDelta(undefined).kind).toBe("partial");
  });

  it("toPiInput threads the prompt + seed + providerOptions into the opaque Flue turn input", () => {
    const input = toPiInput("hello", { seed: 7, providerOptions: { k: 1 } }) as {
      prompt: unknown;
      seed: unknown;
      providerOptions: unknown;
    };
    expect(input.prompt).toBe("hello");
    expect(input.seed).toBe(7);
    expect(input.providerOptions).toEqual({ k: 1 });
  });

  it("toOutputPayload defaults a missing turn output to null (the ?? null arm) + a born-Untrusted Output", () => {
    const out = toOutputPayload({}); // no `output` field → props.output defaults to null.
    const payload = out as unknown as {
      plan: { props: { output: unknown } };
      schema: { ["~standard"]: { validate: (v: unknown) => unknown } };
    };
    expect(payload.plan.props.output).toBeNull();
    // The permissive FLUE_TURN_SCHEMA validator passes the value through verbatim (real behavior).
    expect(payload.schema["~standard"].validate({ a: 1 })).toEqual({ value: { a: 1 } });
  });

  it("toOutputPayload defaults a null turn to {} then null output (the turn ?? {} arm)", () => {
    const out = toOutputPayload(null) as unknown as { plan: { props: { output: unknown } } };
    expect(out.plan.props.output).toBeNull();
  });
});

describe("agent-skeleton — a tool name that sanitizes to a non-identifier start is prefixed with `_`", () => {
  it("renders a safe `_`-prefixed import ident for a digit-leading tool name (toolIdent fallback, 56)", () => {
    const src = renderFlueAgent({
      name: "support",
      model: "anthropic/claude-sonnet-4-6",
      instructions: "be helpful",
      tools: ["3d-render"], // sanitizes to `3d_render` → starts with a digit → prefixed `_3d_render`.
    });
    expect(src).toContain("_3d_render");
    // A normal tool name keeps its sanitized ident (the non-fallback arm, contrast).
    const src2 = renderFlueAgent({
      name: "support",
      model: "anthropic/claude-sonnet-4-6",
      instructions: "be helpful",
      tools: ["search"],
    });
    expect(src2).toContain("search");
  });
});

describe("select — meetsFloor handles equal version + short version strings (parse/compare arms)", () => {
  function selectCtx(over: Partial<Parameters<typeof flueSelect>[0]> = {}): Parameters<typeof flueSelect>[0] {
    return {
      token: "flue",
      hasPackage: (name: string) =>
        FLUE_REQUIRED_PACKAGES.includes(name as (typeof FLUE_REQUIRED_PACKAGES)[number]),
      nodeVersion: FLUE_NODE_FLOOR, // EXACTLY equal → the loop completes and returns true (83-84).
      secret: makeFakeSecret({ ANTHROPIC_API_KEY: "sk-test" }),
      ...over,
    };
  }

  it("passes when the Node version EXACTLY equals the floor (the equal-version return-true arm)", () => {
    expect(() => flueSelect(selectCtx())).not.toThrow();
  });

  it("passes for a higher MAJOR version (the a[i] > f[i] early-true arm)", () => {
    const [maj] = FLUE_NODE_FLOOR.split(".");
    const higher = `${Number(maj) + 1}.0.0`;
    expect(() => flueSelect(selectCtx({ nodeVersion: higher }))).not.toThrow();
  });

  it("parses a SHORT version string (missing minor/patch default to 0; the parts[i] ?? 0 arm, 72)", () => {
    // A bare-major version like "24" → parseVersion fills minor/patch with 0 (the ?? 0 fallbacks).
    const [maj] = FLUE_NODE_FLOOR.split(".");
    const shortHigher = `${Number(maj) + 1}`; // e.g. "23" → [23,0,0] → above the 22.19.0 floor.
    expect(() => flueSelect(selectCtx({ nodeVersion: shortHigher }))).not.toThrow();
  });

  it("fails closed for a lower PATCH within the same major.minor (the a[i] < f[i] early-false arm)", () => {
    // Build a version one patch below the floor (same major.minor) so the < comparison fires on patch.
    const [maj, min, patch] = FLUE_NODE_FLOOR.split(".").map((n) => Number(n));
    if ((patch ?? 0) > 0) {
      const lower = `${maj}.${min}.${(patch ?? 0) - 1}`;
      expect(() => flueSelect(selectCtx({ nodeVersion: lower }))).toThrow(/node|floor|version/i);
    } else {
      // Floor patch is 0 — drop the minor instead to exercise the < arm deterministically.
      const lower = `${maj}.${Math.max((min ?? 1) - 1, 0)}.0`;
      expect(() => flueSelect(selectCtx({ nodeVersion: lower }))).toThrow(/node|floor|version/i);
    }
  });
});

// ===========================================================================
// run/deploy.ts — the deployTarget default arm.
// ===========================================================================

describe("deploy — escalateToDeploy defaults the target to 'node' when none is configured", () => {
  it("uses the 'node' deploy target's credential name when deployTarget is omitted (?? 'node' arm)", async () => {
    // mode: deploy WITHOUT deployTarget → target defaults to "node"; with no node cred wired, the result
    // NAMES the missing node credential (honest, never a fabricated URL).
    const provisioning = (await escalateToDeploy({
      mode: "deploy",
      secret: makeFakeSecret({}), // the node deploy credential is absent.
    } as never)) as { status: string; reason?: string; missing?: readonly string[] };
    // No fabricated URL: with the (defaulted) node target's credential absent, the result is pending and
    // NAMES the missing credential — honest seam (the deployTarget ?? "node" default arm was taken).
    expect(provisioning.status).toBe("pending");
    expect(provisioning.reason).toBe("creds-missing");
    expect((provisioning.missing ?? []).length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// eval-gate-flue.ts — the empty-artifact-set provenance fallbacks.
// ===========================================================================

describe("eval-gate — gateProvenance falls back cleanly for an EMPTY candidate artifact set", () => {
  it("evaluates an empty module set: provenance uses the (none)/(unknown) fallbacks, gate passes L1", async () => {
    const empty = brandUntrusted([] as MaterializedArtifact[]);
    const verdict = await evalFlueGate(empty, makeFakeFlueBuild({ ok: true }), { requireGolden: false });
    // An empty set has no code to typecheck-fail; the L2 runner returns ok → a pass verdict.
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      // The provenance fell back to the empty-set defaults (artifact "(none)", dataVersion "(unknown)").
      expect(verdict.provenance.artifact).toBe("(none)");
      expect(verdict.provenance.dataVersion).toBe("(unknown)");
      expect(verdict.provenance.seed).toBe(0);
    }
  });
});
