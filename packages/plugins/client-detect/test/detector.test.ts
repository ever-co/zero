/**
 * @ever-zero/plugin-client-detect · test/detector.test.ts — the REAL probe over environment fixtures
 * (026-client-execution-tier FR-007/FR-024).
 *
 * This drives the ACTUAL detection logic (no mock of the probe) over explicit `EnvironmentView`
 * fixtures modelling real engines:
 *  - a Chromium-like view (Worker + WASM + WebGPU + Trusted-Types enforced),
 *  - a Firefox/Safari-like view (Worker + WASM but NO Trusted-Types enforcement, FR-013),
 *  - a Prompt-API view (Chrome built-in on-device model),
 *  - a server/no-runtime view (all false → falls back to the server, FR-006),
 *  - a WASM-blocked view (memory pressure: wasm:false short-circuits the QuickJS path, FR-024).
 * It asserts the derived `ClientRuntimeCapabilities` exactly and that the plugin's `provides` wires the
 * detector behind its token. Creds-free, deterministic, Node — no DOM/jsdom.
 */

import { describe, it, expect } from "vitest";
import {
  createClientRuntimeDetector,
  deriveCapabilities,
  classifyEligibility,
  readEnvironment,
  NO_CLIENT_RUNTIME,
  ClientRuntimeDetectorRef,
  clientDetectPlugin,
  CLIENT_DETECT_TOKEN,
} from "../src/index.js";
import type { EnvironmentView, GlobalLike } from "../src/index.js";
import type { PlacementRequest } from "@ever-zero/core";
import { supportsClientExecution, supportsClientModel } from "@ever-zero/core";

const req = (routeId = "/r"): PlacementRequest => ({
  routeId,
  clientId: "client-1",
  optIn: { placement: "auto", profile: "balanced" },
});

// --- engine fixtures (presence-only views) -------------------------------------------------------
const CHROMIUM: EnvironmentView = {
  hasWorker: true,
  hasWebAssembly: true,
  hasWebGpu: true,
  hasWebLlm: true,
  hasPromptApi: false,
  trustedTypesEnforced: true,
};
const FIREFOX: EnvironmentView = {
  hasWorker: true,
  hasWebAssembly: true,
  hasWebGpu: false,
  hasWebLlm: false,
  hasPromptApi: false,
  trustedTypesEnforced: false, // Trusted Types unenforceable (FR-013/021)
};
const PROMPT_API: EnvironmentView = {
  hasWorker: true,
  hasWebAssembly: true,
  hasWebGpu: false,
  hasWebLlm: false,
  hasPromptApi: true,
  trustedTypesEnforced: true,
};
const SERVER: EnvironmentView = {}; // nothing present

describe("deriveCapabilities (FR-007) — pure mapping over an EnvironmentView", () => {
  it("Chromium-like: worker + wasm + webgpu + webllm + trusted-types, no promptApi", () => {
    const caps = deriveCapabilities(CHROMIUM);
    expect(caps).toEqual({
      worker: true,
      webgpu: true,
      webllm: true,
      promptApi: false,
      trustedTypesEnforced: true,
      wasm: true,
    });
    // Execution-eligible (has a Worker); model-eligible (webgpu+webllm).
    expect(supportsClientExecution(caps)).toBe(true);
    expect(supportsClientModel(caps)).toBe(true);
  });

  it("Firefox/Safari-like: worker present but Trusted Types NOT enforced (defense-in-depth lost, FR-013)", () => {
    const caps = deriveCapabilities(FIREFOX);
    expect(caps.worker).toBe(true);
    expect(caps.wasm).toBe(true);
    expect(caps.trustedTypesEnforced).toBe(false);
    // Execution-eligible (Worker is the boundary), but NOT model-eligible (no webgpu+webllm, no promptApi).
    expect(supportsClientExecution(caps)).toBe(true);
    expect(supportsClientModel(caps)).toBe(false);
  });

  it("Prompt-API browser: model-eligible via the built-in on-device model alone (§12.1)", () => {
    const caps = deriveCapabilities(PROMPT_API);
    expect(caps.promptApi).toBe(true);
    expect(supportsClientModel(caps)).toBe(true); // promptApi satisfies the model path on its own
  });

  it("server / no runtime: every capability false → server-side by default (FR-006)", () => {
    const caps = deriveCapabilities(SERVER);
    expect(caps).toEqual({
      worker: false,
      webgpu: false,
      webllm: false,
      promptApi: false,
      trustedTypesEnforced: false,
    });
    expect(supportsClientExecution(caps)).toBe(false);
    expect(supportsClientModel(caps)).toBe(false);
  });

  it("the optional wasm flag is TRI-STATE (FR-024): true / false attached, omitted left off", () => {
    // Explicit false (memory pressure / blocked WASM) is carried so the ladder short-circuits the
    // QuickJS path to the server rather than a plain-Worker downgrade (FR-015/024).
    const blocked = deriveCapabilities({ hasWorker: true, hasWebAssembly: false });
    expect(blocked.wasm).toBe(false);
    expect("wasm" in blocked).toBe(true);

    // Omitted ⇒ the flag is left OFF (assumed available; plugin instantiation is authoritative).
    const unknownWasm = deriveCapabilities({ hasWorker: true });
    expect("wasm" in unknownWasm).toBe(false);
  });
});

describe("classifyEligibility — reuses @ever-zero/core predicates (single source of truth)", () => {
  it("splits execution vs model eligibility per FR-007/014", () => {
    expect(classifyEligibility(deriveCapabilities(CHROMIUM))).toMatchObject({
      executionEligible: true,
      modelEligible: true,
    });
    expect(classifyEligibility(deriveCapabilities(FIREFOX))).toMatchObject({
      executionEligible: true,
      modelEligible: false,
    });
    expect(classifyEligibility(NO_CLIENT_RUNTIME)).toMatchObject({
      executionEligible: false,
      modelEligible: false,
    });
  });
});

describe("createClientRuntimeDetector — implements the @ever-zero/core ClientRuntimeDetector seam", () => {
  it("detect(req) returns capabilities from an injected static EnvironmentView", () => {
    const detector = createClientRuntimeDetector({ env: CHROMIUM });
    const caps = detector.detect(req());
    expect(caps.worker).toBe(true);
    expect(caps.webgpu).toBe(true);
    expect(caps.wasm).toBe(true);
  });

  it("re-detects PER call via a per-request env function (a runtime can disappear mid-session, §12.1)", () => {
    // Model a GPU loss between renders: first request sees WebGPU, the second does not.
    let firstCall = true;
    const detector = createClientRuntimeDetector({
      env: (_r: PlacementRequest): EnvironmentView => {
        const view: EnvironmentView = firstCall ? CHROMIUM : FIREFOX;
        firstCall = false;
        return view;
      },
    });
    const a = detector.detect(req("/first"));
    const b = detector.detect(req("/second"));
    expect(a.webgpu).toBe(true);
    expect(b.webgpu).toBe(false); // re-detected; eligibility recomputed, not cached
  });

  it("with NO env configured, reads the live host — in Node that is all-false (server-side, FR-006)", () => {
    const detector = createClientRuntimeDetector();
    const caps = detector.detect(req());
    // Vitest runs in Node: no Worker/WebGPU/window globals → not client-eligible.
    expect(caps.worker).toBe(false);
    expect(supportsClientExecution(caps)).toBe(false);
  });
});

describe("readEnvironment — production adapter over a GlobalLike snapshot", () => {
  it("reads presence of capability markers off an injected global (no real globalThis needed)", () => {
    // A fabricated browser-Worker-like global: Worker ctor + WebAssembly + navigator.gpu + LanguageModel.
    const fakeGlobal: GlobalLike = {
      Worker: function Worker() {} as unknown,
      WebAssembly: { instantiate: () => Promise.resolve() },
      navigator: { gpu: {} },
      trustedTypes: { createPolicy: () => ({}) },
      LanguageModel: {},
      __everWebLlmLoadable: true,
    };
    const env = readEnvironment(fakeGlobal);
    expect(env).toEqual({
      hasWorker: true,
      hasWebAssembly: true,
      hasWebGpu: true,
      hasWebLlm: true,
      hasPromptApi: true,
      trustedTypesEnforced: true,
    });
  });

  it("the real Node globalThis reports no client runtime (the server default, FR-006)", () => {
    const env = readEnvironment(); // real globalThis in the Node test process
    expect(env.hasWorker).toBe(false);
    expect(env.hasWebGpu).toBe(false);
    expect(env.hasPromptApi).toBe(false);
  });
});

describe("the plugin entry (definePlugin) — token-wired, work-free at import", () => {
  it("provides the detector behind ClientRuntimeDetectorRef and is creds-free in its manifest", () => {
    expect(clientDetectPlugin.name).toBe("@ever-zero/plugin-client-detect");
    expect(CLIENT_DETECT_TOKEN).toBe("ever.client-detect");
    const provided = clientDetectPlugin.provides ?? [];
    const reg = provided.find((p) => p.ref === ClientRuntimeDetectorRef);
    expect(reg).toBeDefined();
    // The impl is a factory over the plugin context; constructing it yields a working detector.
    const factory = reg!.impl as (ctx: unknown) => { detect: (r: PlacementRequest) => unknown };
    const detector = factory({});
    expect(typeof detector.detect).toBe("function");
    expect(detector.detect(req())).toMatchObject({ worker: false }); // Node host → server-side
  });
});
