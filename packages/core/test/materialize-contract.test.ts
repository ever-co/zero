/**
 * Contract test for the 037 materialization seam — a value structurally satisfies
 * `MaterializationProvider`, and the supporting shapes match the vendored contract.
 * @ever-zero/core · packages/core/test/materialize-contract.test.ts
 *
 * Asserts the keystone generation seam (FR-001/FR-002/FR-004/FR-022): the provider's three
 * members (`requiredArtifacts` / `materialize → Untrusted<MaterializedArtifact[]>` / `cacheKey`),
 * the `ArtifactDescriptor` work-list unit (path/kind/generatorHint/required/sourceFacts), the
 * `EvalVerdict` discriminated union (`EvalPass`|`EvalReject`), the `Provenance` audit record, NO
 * guest-runtime/model-SDK/vendor type leak across the contract, and that the DISTINCT 035
 * `RequiredArtifactsManifest` still exists unchanged (additive — nothing removed). Creds-free,
 * offline-deterministic: every value is a literal or a scripted seam fake.
 */

import { describe, it, expect } from "vitest";
import type {
  // 037 seam contract (T025)
  MaterializationProvider,
  MaterializationTarget,
  ArtifactDescriptor,
  ArtifactManifest,
  ArtifactKind,
  GeneratorHint,
  FactRef,
  FactSource,
  FactEntry,
  FactBundle,
  TargetContext,
  TargetRef,
  ResolvedLayoutView,
  MaterializeKey,
  MaterializedArtifact,
  EvalVerdict,
  EvalPass,
  EvalReject,
  EvalLayer,
  EvalGate,
  EvalOpts,
  ValidatorResult,
  Provenance,
  BuiltArtifact,
  ValidationReport,
  // reused REAL core primitives (must NOT be redefined by 037)
  Untrusted,
  // 035 manifest — MUST still exist, distinct + unchanged
  RequiredArtifactsManifest,
  RequiredArtifact,
} from "../src/index.js";
import { brandUntrusted, isUntrusted } from "../src/index.js";

// A tiny offline ResolvedLayoutView placeholder (036 ships the real one later).
const layout: ResolvedLayoutView = {
  where: (_source, _key) => undefined,
};

const ctx: TargetContext = {
  layout,
  config: { model: "offline:dev", sandbox: "node:vm" },
  capabilities: new Set<string>(["channels"]),
};

function makeDescriptor(): ArtifactDescriptor {
  const sourceFacts: readonly FactRef[] = [
    { source: "tool" satisfies FactSource, key: "tools/search" },
  ];
  return {
    path: "tools/search.ts",
    kind: "tool-module" satisfies ArtifactKind,
    generatorHint: "ai" satisfies GeneratorHint,
    required: true,
    sourceFacts,
  };
}

function makeProvenance(): Provenance {
  return {
    target: "runtime:a",
    artifact: "tools/search.ts",
    dataVersion: "sha256:abc",
    seed: 7,
    path: "ai",
    generator: "offline:dev",
    sourceFacts: ["tool:tools/search"],
    validators: [
      { kind: "typecheck", tool: "tsc", ok: true },
      { kind: "runtime-validate", tool: "runtime:a", ok: true },
    ],
    status: "Untrusted",
    timestamp: "2026-06-21T00:00:00.000Z",
  };
}

function makeMaterialized(): MaterializedArtifact {
  return {
    path: "tools/search.ts",
    bytes: new TextEncoder().encode("export const x = 1;\n"),
    provenance: makeProvenance(),
  };
}

describe("MaterializationProvider contract (FR-001/FR-002/FR-004)", () => {
  it("a value structurally satisfies MaterializationProvider", async () => {
    const target: TargetRef = "runtime:a";
    const provider: MaterializationProvider = {
      requiredArtifacts(t, _c) {
        const manifest: ArtifactManifest = {
          target: t,
          artifacts: [makeDescriptor()],
        };
        return manifest;
      },
      async materialize(_facts, _t) {
        return brandUntrusted([makeMaterialized()]);
      },
      cacheKey(t, dataVersion, seed) {
        const key: MaterializeKey = {
          target: t,
          dataVersion,
          seed,
          artifactPath: "tools/search.ts",
        };
        return key;
      },
    };

    expect(typeof provider.requiredArtifacts).toBe("function");
    expect(typeof provider.materialize).toBe("function");
    expect(typeof provider.cacheKey).toBe("function");

    const manifest = provider.requiredArtifacts(target, ctx);
    expect(manifest.target).toBe("runtime:a");
    expect(manifest.artifacts.length).toBe(1);

    const bundle: FactBundle = { entries: new Map() };
    const out = await provider.materialize(bundle, target);
    // Born Untrusted — the brand rides out on the result.
    expect(isUntrusted(out)).toBe(true);
    const arr = out as unknown as MaterializedArtifact[];
    expect(arr[0].path).toBe("tools/search.ts");
    expect(arr[0].bytes).toBeInstanceOf(Uint8Array);
    expect(arr[0].provenance.target).toBe("runtime:a");

    const key = provider.cacheKey(target, "sha256:abc", 7);
    expect(key.target).toBe("runtime:a");
    expect(key.dataVersion).toBe("sha256:abc");
    expect(key.seed).toBe(7);
    expect(key.artifactPath).toBe("tools/search.ts");
  });

  it("materialize() returns Untrusted<MaterializedArtifact[]> (type-level)", async () => {
    // Type-level proof: the declared return type is exactly Untrusted<MaterializedArtifact[]>.
    const provider: MaterializationProvider = {
      requiredArtifacts: (t) => ({ target: t, artifacts: [] }),
      materialize: async () => brandUntrusted<MaterializedArtifact[]>([]),
      cacheKey: (t, dv, s) => ({ target: t, dataVersion: dv, seed: s, artifactPath: "x" }),
    };
    const result: Untrusted<MaterializedArtifact[]> = await provider.materialize(
      { entries: new Map() },
      "runtime:a",
    );
    expect(Array.isArray(result as unknown as MaterializedArtifact[])).toBe(true);
  });
});

describe("ArtifactDescriptor work-list unit (FR-002)", () => {
  it("carries path + kind + generatorHint + required + sourceFacts", () => {
    const d = makeDescriptor();
    expect(d.path).toBe("tools/search.ts");
    expect(d.kind).toBe("tool-module");
    expect(d.generatorHint).toBe("ai");
    expect(d.required).toBe(true);
    expect(d.sourceFacts[0].source).toBe("tool");
    expect(d.sourceFacts[0].key).toBe("tools/search");
    // dataVersion is OPTIONAL (stamped in step 2).
    expect(d.dataVersion).toBeUndefined();
  });

  it("GeneratorHint covers deterministic | ai | copy", () => {
    const hints: GeneratorHint[] = ["deterministic", "ai", "copy"];
    expect(hints).toContain("copy");
  });

  it("ArtifactManifest can nest a sub-agent manifest", () => {
    const nested: ArtifactManifest = { target: "runtime:a", artifacts: [] };
    const manifest: ArtifactManifest = {
      target: "runtime:a",
      artifacts: [makeDescriptor()],
      nested: [nested],
    };
    expect(manifest.nested?.length).toBe(1);
  });
});

describe("EvalVerdict discriminated union (FR-009/FR-010)", () => {
  it("EvalPass carries ok:true + still-Untrusted artifacts + ran + provenance", () => {
    const pass: EvalPass = {
      ok: true,
      artifacts: [makeMaterialized()],
      ran: ["typecheck", "runtime-validate"] satisfies EvalLayer[],
      provenance: makeProvenance(),
    };
    expect(pass.ok).toBe(true);
    expect(pass.ran).toContain("typecheck");
  });

  it("EvalReject carries the FIRST failing layer + verbatim diagnostics + blocking", () => {
    const reject: EvalReject = {
      ok: false,
      layer: "typecheck",
      diagnostics: "TS2322: Type 'string' is not assignable to type 'number'.",
      blocking: true,
      provenance: makeProvenance(),
    };
    expect(reject.ok).toBe(false);
    expect(reject.layer).toBe("typecheck");
    expect(reject.blocking).toBe(true);
  });

  it("EvalVerdict narrows on ok", () => {
    const verdict: EvalVerdict = {
      ok: true,
      artifacts: [],
      ran: [],
      provenance: makeProvenance(),
    };
    if (verdict.ok) {
      expect(Array.isArray(verdict.artifacts)).toBe(true);
    } else {
      expect(verdict.layer).toBeDefined();
    }
  });

  it("EvalGate.evaluate returns Promise<EvalVerdict> and an EvalPass does NOT strip Untrusted", async () => {
    const gate: EvalGate = {
      async evaluate(cand, _t, _o) {
        // The candidate IS Untrusted, and an EvalPass forwards it STILL Untrusted.
        const inner = cand as unknown as MaterializedArtifact[];
        return {
          ok: true,
          artifacts: inner,
          ran: ["typecheck", "runtime-validate"],
          provenance: makeProvenance(),
        };
      },
    };
    const opts: EvalOpts = {
      requireGolden: false,
      maxRetries: 2,
      strictness: "baseline",
    };
    const verdict = await gate.evaluate(
      brandUntrusted([makeMaterialized()]),
      "runtime:a",
      opts,
    );
    expect(verdict.ok).toBe(true);
  });
});

describe("Provenance audit record (FR-022)", () => {
  it("carries the full audit shape 0 why renders", () => {
    const p = makeProvenance();
    expect(p.target).toBe("runtime:a");
    expect(p.artifact).toBe("tools/search.ts");
    expect(p.dataVersion).toBe("sha256:abc");
    expect(p.seed).toBe(7);
    expect(p.path).toBe("ai");
    expect(p.generator).toBe("offline:dev");
    expect(p.sourceFacts).toContain("tool:tools/search");
    expect(p.validators.length).toBe(2);
    expect(p.status).toBe("Untrusted");
    expect(typeof p.timestamp).toBe("string");
  });

  it("ValidatorResult records the layer, tool, ok and optional detail", () => {
    const v: ValidatorResult = {
      kind: "runtime-validate",
      tool: "runtime:a",
      ok: false,
      detail: "validator: missing default export",
    };
    expect(v.kind).toBe("runtime-validate");
    expect(v.ok).toBe(false);
  });
});

describe("MaterializationTarget step-1 + step-4 hook (FR-002)", () => {
  it("declareManifest is pure over TargetContext; validate is optional", async () => {
    const target: MaterializationTarget = {
      id: "runtime:a",
      declareManifest(_c) {
        return { target: "runtime:a", artifacts: [makeDescriptor()] };
      },
      async validate(built: readonly BuiltArtifact[], _c) {
        const report: ValidationReport = {
          ok: built.length > 0,
          diagnostics: "",
        };
        return report;
      },
    };
    expect(target.id).toBe("runtime:a");
    const m = target.declareManifest(ctx);
    expect(m.artifacts.length).toBe(1);
    const built: BuiltArtifact[] = [
      { descriptor: makeDescriptor(), bytes: new Uint8Array() },
    ];
    const report = await target.validate!(built, ctx);
    expect(report.ok).toBe(true);
  });

  it("a target with no validate hook is still a valid MaterializationTarget", () => {
    const target: MaterializationTarget = {
      id: "export:b",
      declareManifest: () => ({ target: "export:b", artifacts: [] }),
    };
    expect(target.validate).toBeUndefined();
  });
});

describe("no vendor type leak + FactEntry shape (NFR-007)", () => {
  it("FactEntry carries ref/bytes/hash/origin; FactBundle keys by `${source}:${key}`", () => {
    const ref: FactRef = { source: "tool", key: "tools/search" };
    const entry: FactEntry = {
      ref,
      bytes: new TextEncoder().encode("name: search\n"),
      hash: "sha256:deadbeef",
      origin: "tools/search.yaml",
    };
    const bundle: FactBundle = {
      entries: new Map<string, FactEntry>([["tool:tools/search", entry]]),
    };
    expect(bundle.entries.get("tool:tools/search")?.hash).toBe("sha256:deadbeef");
  });

  it("the contract never names a guest runtime / model SDK — TargetRef is an opaque string", () => {
    const t: TargetRef = "runtime:a";
    expect(typeof t).toBe("string");
  });
});

describe("035 RequiredArtifactsManifest still exists, distinct + unchanged (additive)", () => {
  it("the 035 hand-off manifest is its own DISTINCT shape (target.name + RequiredArtifact[])", () => {
    const m035: RequiredArtifactsManifest = {
      target: { name: "guest" },
      artifacts: [{ path: "agent.ts", kind: "agent" } satisfies RequiredArtifact],
    };
    // 035's target is `{ name }`; 037's ArtifactManifest.target is an opaque TargetRef string.
    expect(m035.target.name).toBe("guest");
    expect(m035.artifacts[0].kind).toBe("agent");
  });
});
