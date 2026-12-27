/**
 * Token-mint + additive-surface test for the 035 runtime seam (FR-001/FR-015).
 * @ever-zero/core · packages/core/test/runtime-tokens.test.ts
 *
 * `AgentRuntimeRef` is minted via `defineToken<RuntimeProvider>(...)`, is phantom-typed exactly
 * like the existing refs, and `RuntimeProviderRef` aliases the SAME socket. Minting it is ADDITIVE:
 * `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` still exist and are unchanged. Also
 * a plugin that provides ONLY an `AgentProvider` keeps working, hosted by the native runtime (T037).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentRuntimeRef,
  RuntimeProviderRef,
  AgentProviderRef,
  GroundingProviderRef,
  DecodeBackendRef,
  createNativeRuntime,
  isUntrusted,
  makeOutput,
  partial,
  final,
  runtimeArtifactStatus,
} from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..", "src");

describe("AgentRuntimeRef token mint (FR-001) + additive surface (FR-015)", () => {
  it("AgentRuntimeRef is a phantom-typed ProviderRef with a stable id", () => {
    expect(AgentRuntimeRef).toBeDefined();
    expect(typeof AgentRuntimeRef.id).toBe("string");
    expect(AgentRuntimeRef.id.length).toBeGreaterThan(0);
    // runtime shape is just { id } — phantom field is type-only and frozen
    expect(Object.isFrozen(AgentRuntimeRef)).toBe(true);
  });

  it("RuntimeProviderRef aliases the SAME socket as AgentRuntimeRef", () => {
    expect(RuntimeProviderRef).toBe(AgentRuntimeRef);
    expect(RuntimeProviderRef.id).toBe(AgentRuntimeRef.id);
  });

  it("the existing tokens still exist, unchanged (additive — FR-015)", () => {
    expect(AgentProviderRef).toBeDefined();
    expect(GroundingProviderRef).toBeDefined();
    expect(DecodeBackendRef).toBeDefined();
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(GroundingProviderRef.id).toBe("@ever-zero/core:grounding-provider");
    expect(DecodeBackendRef.id).toBe("@ever-zero/core:decode-backend");
  });

  it("a v1 AgentProvider-only plugin still works, hosted by the native runtime (FR-002/FR-015)", async () => {
    const agentOnly = makeFakeAgent("v1");
    const native = createNativeRuntime(agentOnly);
    const h = await native.boot({ options: {}, secret: () => undefined });
    expect(native.requestFacet(h)).toBe(agentOnly);
  });
});

describe("T037 · minting AgentRuntimeRef removed/renamed nothing (additive-surface guard, FR-002/FR-015)", () => {
  it("the existing token IDs are byte-stable (no rename rode in with the runtime token)", () => {
    // Pin the EXACT ids, not just presence — a rename would silently break every existing plugin.
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(GroundingProviderRef.id).toBe("@ever-zero/core:grounding-provider");
    expect(DecodeBackendRef.id).toBe("@ever-zero/core:decode-backend");
    // The new token sits ALONGSIDE them under a distinct id (additive, never colliding).
    expect(AgentRuntimeRef.id).toBe("@ever-zero/core:agent-runtime");
    const ids = new Set([
      AgentProviderRef.id,
      GroundingProviderRef.id,
      DecodeBackendRef.id,
      AgentRuntimeRef.id,
    ]);
    expect(ids.size).toBe(4); // four DISTINCT sockets — the runtime token did not shadow an old one
  });

  it("the AgentProvider value-surface (Output/Delta helpers + Untrusted brand) is intact (nothing removed)", () => {
    // Minting the runtime seam must not have dropped or renamed the request-path value helpers a v1
    // AgentProvider plugin builds its Output/Delta with, nor the Untrusted brand its output carries.
    expect(typeof makeOutput).toBe("function");
    expect(typeof partial).toBe("function");
    expect(typeof final).toBe("function");
    expect(typeof isUntrusted).toBe("function");
  });

  it("a plugin providing ONLY AgentProvider is fully adapted by the native runtime as host", async () => {
    // The seam's promise: a v1 plugin that only knows `generate`/`stream` keeps working unchanged —
    // the native runtime hosts it, reporting honest absent facets and preserving every invariant.
    const agentOnly = makeFakeAgent("v1-only");
    const native = createNativeRuntime(agentOnly);

    // (1) Honest capabilities: request always; sessions/channels/schedules typed not-provided (FR-013).
    expect(native.capabilities.request).toBe(true);
    expect(native.capabilities.sessions.provided).toBe(false);
    expect(native.capabilities.channels.provided).toBe(false);
    expect(native.capabilities.schedules.provided).toBe(false);
    // No optional facet objects are faked onto a request-only runtime.
    expect(native.sessions).toBeUndefined();
    expect(native.channels).toBeUndefined();
    expect(native.schedules).toBeUndefined();

    // (2) Byte-identical hot path: requestFacet returns the EXACT agent, unwrapped (NFR-001).
    const h = await native.boot({ options: {}, secret: () => undefined });
    expect(native.requestFacet(h)).toBe(agentOnly);

    // (3) Output flowing through the hosted facet stays Untrusted (FR-014 — no trust minted by host).
    const out = await native.requestFacet(h).generate("hi");
    expect(isUntrusted(out)).toBe(true);

    // (4) Facts-shaped: a v1 agent declares no requiredArtifacts, so the seam forces no code (P1).
    expect(native.requiredArtifacts).toBeUndefined();
    expect(runtimeArtifactStatus(native, { name: "any" })).toEqual({ state: "not-applicable" });
  });
});

describe("T038 · the @ever-zero/core CL clarifications are tracked at their decision sites, linked to research.md", () => {
  // Each open `[NEEDS CLARIFICATION]` is recorded as a `TODO(035 CL-n)` at the exact src module that
  // owns the decision, and cites `research.md CL-n` so the marker is traceable (tasks.md T038). This
  // guard fails loudly if a future edit drops a marker or the research link. CL-3's decision site is
  // the kernel (`resolve-runtime.ts`) — out of @ever-zero/core by path — and is pinned in the kernel suite.
  const CORE_CL_SITES: ReadonlyArray<{ cl: string; file: string }> = [
    { cl: "CL-1", file: join(SRC, "runtime", "capabilities.ts") }, // capabilities-descriptor shape
    { cl: "CL-2", file: join(SRC, "runtime", "session.ts") }, // durable-session contract depth
    { cl: "CL-4", file: join(SRC, "runtime", "runtime-provider.ts") }, // channels/schedules bridge
    { cl: "CL-5", file: join(SRC, "tokens.ts") }, // canonical token naming
  ];

  for (const { cl, file } of CORE_CL_SITES) {
    it(`${cl} carries a TODO(035 ${cl}) marker linked to research.md at its decision site`, () => {
      const src = readFileSync(file, "utf8");
      expect(src.includes(`TODO(035 ${cl})`), `${file} must record TODO(035 ${cl})`).toBe(true);
      expect(src.includes(`research.md ${cl}`), `${file} must cite research.md ${cl}`).toBe(true);
    });
  }
});
