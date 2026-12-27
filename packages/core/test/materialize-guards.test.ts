/**
 * REAL unit tests for the 037 materialization-seam RUNTIME guards/helpers —
 * `@ever-zero/core · src/materialize/*`.
 *
 * The sibling `materialize-contract.test.ts` proves the SHAPES (type-level, literals only)
 * but never invokes the runtime functions, so their bodies sat at ~8-33% line coverage.
 * This suite calls every exported runtime member over both accepting and rejecting inputs:
 *   - `isProvenance` / `isArtifactDescriptor` / `isMaterializationProvider` — the structural
 *     guards `0 why` and the conformance suite use at runtime (FR-022 / FR-002 / FR-001);
 *   - `factBundleKey` — the one canonical `${source}:${key}` join (data-model §6);
 *   - `isEvalPass` / `isEvalReject` — the complementary `EvalVerdict` narrowers (FR-009/010);
 *   - `MissingFactError` — the manifest/gather-mismatch throw (FR-013/§7).
 * Creds-free, offline-deterministic, no mocks — every input is a literal or a scripted fake.
 */

import { describe, it, expect } from "vitest";
import {
  isProvenance,
  isArtifactDescriptor,
  isMaterializationProvider,
  factBundleKey,
  isEvalPass,
  isEvalReject,
  MissingFactError,
  brandUntrusted,
  type Provenance,
  type ArtifactDescriptor,
  type FactRef,
  type MaterializationProvider,
  type MaterializedArtifact,
  type EvalVerdict,
} from "../src/index.js";

function validProvenance(): Provenance {
  return {
    target: "runtime:a",
    artifact: "tools/search.ts",
    dataVersion: "sha256:abc",
    seed: 7,
    path: "ai",
    generator: "offline:dev",
    sourceFacts: ["tool:tools/search"],
    validators: [{ kind: "typecheck", tool: "tsc", ok: true }],
    status: "Untrusted",
    timestamp: "2026-06-21T00:00:00.000Z",
  };
}

function validDescriptor(): ArtifactDescriptor {
  return {
    path: "tools/search.ts",
    kind: "tool-module",
    generatorHint: "ai",
    required: true,
    sourceFacts: [{ source: "tool", key: "tools/search" }],
  };
}

describe("isProvenance (FR-022 audit-record guard)", () => {
  it("accepts a full, valid Provenance record", () => {
    expect(isProvenance(validProvenance())).toBe(true);
  });

  it("accepts both trust statuses and both generation paths", () => {
    expect(isProvenance({ ...validProvenance(), status: "Trusted", path: "det" })).toBe(true);
  });

  it("rejects non-objects and null", () => {
    expect(isProvenance(null)).toBe(false);
    expect(isProvenance(undefined)).toBe(false);
    expect(isProvenance("provenance")).toBe(false);
    expect(isProvenance(42)).toBe(false);
  });

  it("rejects when a load-bearing field is missing or the wrong type", () => {
    const base = validProvenance();
    expect(isProvenance({ ...base, target: 123 })).toBe(false); // target not a string
    expect(isProvenance({ ...base, seed: "7" })).toBe(false); // seed not a number
    expect(isProvenance({ ...base, dataVersion: undefined })).toBe(false);
    const { artifact: _drop, ...withoutArtifact } = base;
    expect(isProvenance(withoutArtifact)).toBe(false);
  });

  it("rejects an out-of-enum path or status", () => {
    expect(isProvenance({ ...validProvenance(), path: "magic" })).toBe(false);
    expect(isProvenance({ ...validProvenance(), status: "Verified" })).toBe(false);
  });

  it("rejects when validators is not an array", () => {
    expect(isProvenance({ ...validProvenance(), validators: "none" })).toBe(false);
  });
});

describe("isArtifactDescriptor (FR-002 work-list-unit guard)", () => {
  it("accepts a full, valid descriptor", () => {
    expect(isArtifactDescriptor(validDescriptor())).toBe(true);
  });

  it("accepts a descriptor regardless of the optional dataVersion", () => {
    expect(isArtifactDescriptor({ ...validDescriptor(), dataVersion: "sha256:zz" })).toBe(true);
  });

  it("rejects non-objects and null", () => {
    expect(isArtifactDescriptor(null)).toBe(false);
    expect(isArtifactDescriptor(["a"])).toBe(false);
    expect(isArtifactDescriptor(0)).toBe(false);
  });

  it("rejects when a load-bearing field is missing or the wrong type", () => {
    const base = validDescriptor();
    expect(isArtifactDescriptor({ ...base, path: 1 })).toBe(false);
    expect(isArtifactDescriptor({ ...base, kind: 99 })).toBe(false);
    expect(isArtifactDescriptor({ ...base, generatorHint: null })).toBe(false);
    expect(isArtifactDescriptor({ ...base, required: "yes" })).toBe(false);
    expect(isArtifactDescriptor({ ...base, sourceFacts: "tool:x" })).toBe(false);
  });
});

describe("factBundleKey (the one canonical `${source}:${key}` join)", () => {
  it("joins source and key with a single colon", () => {
    const ref: FactRef = { source: "tool", key: "tools/search" };
    expect(factBundleKey(ref)).toBe("tool:tools/search");
  });

  it("round-trips every fact source", () => {
    const sources = ["config", "instructions", "tool", "skill", "subagent", "schedule", "sandbox", "connection"] as const;
    for (const source of sources) {
      expect(factBundleKey({ source, key: "k" })).toBe(`${source}:k`);
    }
  });

  it("preserves a key that itself contains a colon (only the first separator is the join)", () => {
    expect(factBundleKey({ source: "config", key: "a:b" })).toBe("config:a:b");
  });
});

describe("isMaterializationProvider (FR-001 keystone-seam guard)", () => {
  const provider: MaterializationProvider = {
    requiredArtifacts: (t) => ({ target: t, artifacts: [] }),
    materialize: async () => brandUntrusted<MaterializedArtifact[]>([]),
    cacheKey: (t, dataVersion, seed) => ({ target: t, dataVersion, seed, artifactPath: "x" }),
  };

  it("accepts a value carrying all three load-bearing members", () => {
    expect(isMaterializationProvider(provider)).toBe(true);
  });

  it("rejects non-objects and null", () => {
    expect(isMaterializationProvider(null)).toBe(false);
    expect(isMaterializationProvider("provider")).toBe(false);
  });

  it("rejects when any of the three members is missing or not a function", () => {
    expect(isMaterializationProvider({ requiredArtifacts: () => {}, materialize: async () => {} })).toBe(false); // no cacheKey
    expect(
      isMaterializationProvider({ requiredArtifacts: () => {}, materialize: async () => {}, cacheKey: "nope" }),
    ).toBe(false); // cacheKey not a function
  });
});

describe("isEvalPass / isEvalReject (FR-009/010 verdict narrowers)", () => {
  const pass: EvalVerdict = {
    ok: true,
    artifacts: [],
    ran: ["typecheck", "runtime-validate"],
    provenance: validProvenance(),
  };
  const reject: EvalVerdict = {
    ok: false,
    layer: "typecheck",
    diagnostics: "TS2322: Type 'string' is not assignable to type 'number'.",
    blocking: true,
    provenance: validProvenance(),
  };

  it("isEvalPass is true for a pass and false for a reject", () => {
    expect(isEvalPass(pass)).toBe(true);
    expect(isEvalPass(reject)).toBe(false);
  });

  it("isEvalReject is the exact complement of isEvalPass", () => {
    expect(isEvalReject(reject)).toBe(true);
    expect(isEvalReject(pass)).toBe(false);
    expect(isEvalReject(pass)).toBe(!isEvalPass(pass));
    expect(isEvalReject(reject)).toBe(!isEvalPass(reject));
  });

  it("narrowing via the guards exposes the discriminant fields", () => {
    if (isEvalPass(pass)) {
      expect(pass.ran).toContain("typecheck");
    } else {
      throw new Error("expected pass");
    }
    if (isEvalReject(reject)) {
      expect(reject.layer).toBe("typecheck");
      expect(reject.blocking).toBe(true);
    } else {
      throw new Error("expected reject");
    }
  });
});

describe("MissingFactError (FR-013/§7 manifest/gather mismatch)", () => {
  it("is an Error subclass with the MissingFactError name", () => {
    const err = new MissingFactError("tool:tools/search", "tools/search.ts");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(MissingFactError);
    expect(err.name).toBe("MissingFactError");
  });

  it("records the offending refKey and artifactPath", () => {
    const err = new MissingFactError("config:model", "agent.ts");
    expect(err.refKey).toBe("config:model");
    expect(err.artifactPath).toBe("agent.ts");
  });

  it("builds a message naming the artifact, the missing fact, and the no-hole guarantee", () => {
    const err = new MissingFactError("skill:triage", "skills/triage.ts");
    expect(err.message).toContain('artifact "skills/triage.ts"');
    expect(err.message).toContain('fact "skill:triage"');
    expect(err.message).toContain("never generates from a hole");
  });

  it("can be thrown and caught by its concrete type", () => {
    const throwIt = () => {
      throw new MissingFactError("tool:x", "x.ts");
    };
    expect(throwIt).toThrow(MissingFactError);
    try {
      throwIt();
    } catch (e) {
      expect(e).toBeInstanceOf(MissingFactError);
      expect((e as MissingFactError).refKey).toBe("tool:x");
    }
  });
});
