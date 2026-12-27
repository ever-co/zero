/**
 * @ever-zero/plugin-runtime-flue · test/error-branches.test.ts — the ERROR + degradation branches of the
 * config parser, the runtime engine/agent injection guards, the deploy escalation, and the layered
 * eval-gate that the happy-path suites do not reach. Every branch is driven by an INJECTED creds-free
 * fake (a malformed config block, a structurally-invalid engine, creds-present-but-no-deploy-URL, an
 * empty/invalid artifact, a scripted absent `flue` CLI) — no real Flue toolchain, no network, no model.
 * Each asserts the typed wrap (FlueConfigError), the fail-closed throw (FR-022), the honest pending
 * (P11), or the blocking reject (FR-009/FR-010).
 */

import { describe, expect, it } from "vitest";

import {
  parseFlueConfig,
  FlueConfigError,
  DEFAULT_FLUE_RUN_MODE,
} from "../src/config.js";
import { makeFlueRuntime } from "../src/provider.js";
import { escalateToDeploy, type FlueDeployContext } from "../src/run/deploy.js";
import { evalFlueGate, runFlueBuildGate } from "../src/eval-gate-flue.js";
import { makeFakeFlueBuild, brandUntrusted } from "./fixtures/flue-fakes.js";
import { isEvalReject } from "@ever-zero/core";
import type {
  AgentProvider,
  Output,
  Delta,
  Prompt,
  MaterializedArtifact,
  Provenance,
  BuiltArtifact,
} from "@ever-zero/core";

const STUB_AGENT: AgentProvider = {
  generate(_p: Prompt): Promise<Output> {
    return Promise.reject(new Error("stub agent: unused"));
  },
  stream(_p: Prompt): AsyncIterable<Delta> {
    return {
      // eslint-disable-next-line @typescript-eslint/require-await
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        throw new Error("stub agent: unused");
      },
    };
  },
};

// ---------------------------------------------------------------------------
// config — typed validation errors (FlueConfigError; the schema enums + allOf rules).
// ---------------------------------------------------------------------------

describe("parseFlueConfig — typed validation errors (FlueConfigError; FR-001..FR-007)", () => {
  it("rejects an unknown mode", () => {
    expect(() => parseFlueConfig({ mode: "turbo" })).toThrow(FlueConfigError);
    expect(() => parseFlueConfig({ mode: "turbo" })).toThrow(/runtime\.flue\.mode/);
  });

  it("rejects an unknown sandbox host", () => {
    expect(() => parseFlueConfig({ sandbox: "wasm" })).toThrow(/runtime\.flue\.sandbox/);
  });

  it("rejects an unknown mcp backend, and defaults mcp to `ever` (FR-020)", () => {
    expect(() => parseFlueConfig({ mcp: "grpc" })).toThrow(/runtime\.flue\.mcp/);
    expect(parseFlueConfig({}).mcp).toBe("ever");
    expect(parseFlueConfig({ mcp: "runtime" }).mcp).toBe("runtime");
  });

  it("rejects an unknown deployTarget (in deploy mode)", () => {
    expect(() => parseFlueConfig({ mode: "deploy", deployTarget: "heroku" })).toThrow(
      /runtime\.flue\.deployTarget/,
    );
  });

  it("requires a deployTarget when mode is 'deploy' (the allOf rule)", () => {
    expect(() => parseFlueConfig({ mode: "deploy" })).toThrow(/is required when mode is 'deploy'/);
  });

  it("rejects a deployTarget when mode is NOT 'deploy' (the inverse allOf rule, lines 124-129)", () => {
    expect(() => parseFlueConfig({ mode: "in-process", deployTarget: "node" })).toThrow(
      /is only valid when mode is 'deploy'/,
    );
  });

  it("rejects a non-boolean commit_generated (lines 132-134)", () => {
    expect(() => parseFlueConfig({ commit_generated: "yes" })).toThrow(
      /runtime\.flue\.commit_generated/,
    );
    expect(() => parseFlueConfig({ commit_generated: 1 })).toThrow(/must be a boolean/);
  });

  it("a non-object raw block resolves to all-defaults (degrade, never throw)", () => {
    expect(parseFlueConfig(undefined).mode).toBe(DEFAULT_FLUE_RUN_MODE);
    expect(parseFlueConfig(null).mode).toBe(DEFAULT_FLUE_RUN_MODE);
    expect(parseFlueConfig(42 as unknown).sandbox).toBe("ever");
  });

  it("a valid deploy block (mode + matching target) resolves cleanly", () => {
    const cfg = parseFlueConfig({ mode: "deploy", deployTarget: "node", commit_generated: true });
    expect(cfg).toMatchObject({ mode: "deploy", deployTarget: "node", commit_generated: true });
  });
});

// ---------------------------------------------------------------------------
// provider — the engine/agent injection guards (structural rejection → FR-022 fail-closed).
// ---------------------------------------------------------------------------

describe("makeFlueRuntime — engine structural guard degrades to FR-022 fail-closed (on use; facet is lazy)", () => {
  it("an options.engine that is NOT an object fails closed on use (requestFacet stays lazy; FR-022)", async () => {
    const rt = makeFlueRuntime({ agent: STUB_AGENT, options: { engine: "not-an-engine" } });
    const handle = { kind: "in-process" } as const;
    // Lazy facet (mirrors @ever-zero/plugin-runtime-eve): requestFacet() does NOT throw — the kernel's
    // RuntimeRegistry captures it at boot — so the FR-022 error fires only on an actual generate().
    const facet = rt.requestFacet(handle);
    await expect(facet.generate("x")).rejects.toThrow(/engine|install|@flue\/runtime/i);
  });

  it("an options.engine missing streamOnce fails closed on use (structural guard; FR-022)", async () => {
    // Has runOnce but NOT streamOnce — fails the `typeof streamOnce === 'function'` guard (line 60-61).
    const rt = makeFlueRuntime({
      agent: STUB_AGENT,
      options: { engine: { runOnce: () => Promise.resolve({}) } },
    });
    const facet = rt.requestFacet({ kind: "in-process" });
    await expect(facet.generate("x")).rejects.toThrow(/engine|@flue\/runtime/i);
  });

  it("a STRUCTURALLY-VALID options.engine (runOnce + streamOnce) is accepted (the guard's true arm)", async () => {
    let ran = 0;
    const engine = {
      runOnce: (_i: unknown): Promise<unknown> => {
        ran += 1;
        return Promise.resolve({ type: "done", output: { text: "ok" } });
      },
      streamOnce: (_i: unknown): AsyncIterable<unknown> => ({
        async *[Symbol.asyncIterator]() {
          yield { type: "done", output: { text: "ok" } };
        },
      }),
    };
    const rt = makeFlueRuntime({ agent: STUB_AGENT, options: { engine } });
    const facet = rt.requestFacet({ kind: "in-process" });
    await facet.generate("hi");
    expect(ran).toBe(1);
  });

  it("the default agent may be injected through the options block (agentFromContext options arm)", () => {
    // No top-level agent / boot.agent — only options.agent. The runtime must accept it (no throw).
    expect(() => makeFlueRuntime({ options: { agent: STUB_AGENT } })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// deploy — creds present but no post-deploy URL yet (the honest pending; never a fabricated URL).
// ---------------------------------------------------------------------------

describe("escalateToDeploy — creds present, deploy URL not yet produced (P11)", () => {
  it("returns pending/deploy-not-run when the credential is present but resolveBaseUrl yields nothing", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "node",
      secret: (name) => (name === "FLUE_DEPLOY_TOKEN" ? "tok-real" : undefined),
      resolveBaseUrl: () => undefined, // the deploy has not produced a URL yet
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("deploy-not-run");
    expect(prov.baseUrl).toBeUndefined(); // NEVER fabricated
  });

  it("returns pending/deploy-not-run when creds present but NO resolveBaseUrl is wired at all", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "node",
      secret: (name) => (name === "FLUE_DEPLOY_TOKEN" ? "tok-real" : undefined),
      // resolveBaseUrl omitted → `ctx.resolveBaseUrl?.()` is undefined.
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("deploy-not-run");
  });

  it("a blank post-deploy URL is treated as ABSENT (pending, not a fake provision)", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "node",
      secret: () => "tok-real",
      resolveBaseUrl: () => "   ", // blank ⇒ absent
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("deploy-not-run");
  });
});

// ---------------------------------------------------------------------------
// eval-gate — L1 typecheck reject (empty/invalid module) + fail-closed CLI-absent.
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

function provenance(path: string): Provenance {
  return {
    target: "runtime:flue",
    artifact: path,
    dataVersion: "v1",
    seed: 1,
    path: "det",
    generator: "flue:agent-skeleton",
    sourceFacts: [],
    validators: [],
    status: "Untrusted",
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

function materialized(path: string, src = "export default 1;"): MaterializedArtifact {
  return { path, bytes: enc.encode(src), provenance: provenance(path) };
}

describe("evalFlueGate — L1 typecheck reject (empty module) is blocking, fail-fast (FR-009)", () => {
  it("rejects at L1 when a code artifact is EMPTY (never reaches L2 `flue build`)", async () => {
    // An empty module fails l1TypecheckOk (byteLength === 0) → the gate rejects BEFORE the build runner.
    const fake = makeFakeFlueBuild();
    const cand = brandUntrusted([materialized("agents/empty.ts", "")]);
    const verdict = await evalFlueGate(cand, fake, { requireGolden: false });
    expect(isEvalReject(verdict)).toBe(true);
    if (isEvalReject(verdict)) {
      expect(verdict.layer).toBe("typecheck");
      expect(verdict.diagnostics).toContain("agents/empty.ts");
      expect(verdict.blocking).toBe(true);
    }
    // Fail-fast: the L2 `flue build` runner was NEVER invoked.
    expect(fake.calls.length).toBe(0);
  });

  it("an EMPTY SKILL.md does NOT trigger the L1 reject (skills are not typechecked as code)", async () => {
    // The empty file is a skill copy, so it is excluded from the L1 code set — the gate still passes.
    const fake = makeFakeFlueBuild();
    const cand = brandUntrusted([
      materialized("agents/support.ts"),
      materialized("skills/triage/SKILL.md", ""),
    ]);
    const verdict = await evalFlueGate(cand, fake, { requireGolden: false });
    expect(isEvalReject(verdict)).toBe(false);
  });

  it("runFlueBuildGate fails closed when the `flue` CLI is absent (CL-2 — propagates, never silent pass)", async () => {
    const built: BuiltArtifact[] = [
      {
        descriptor: {
          path: "agents/support.ts",
          kind: "agent-entry",
          generatorHint: "deterministic",
          required: true,
          sourceFacts: [],
        },
        bytes: enc.encode("export default 1;"),
      },
    ];
    await expect(runFlueBuildGate(built, makeFakeFlueBuild({ absent: true }))).rejects.toThrow(/flue/i);
  });
});
