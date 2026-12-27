/**
 * T039 — `0 why <artifact>` materialized-artifact provenance reader (creds-free, offline).
 *
 * `0 why` is READ-ONLY by construction (FR-015): the reader only READS the committed-artifact header,
 * `.ever/state.json`, and the cache sidecar — it appends nothing, writes nothing, opens no write path.
 * Asserts the FIXED resolution order (committed header → .ever/state.json → cache sidecar) and that the
 * rendered provenance surfaces the load-bearing fields `0 why` reports: target, strategy (det/ai),
 * sourceFacts, seed, dataVersion, model (on the AI path), the per-layer gate verdict, and status.
 *
 * RED first (TDD): drives `explainArtifact` (apps/cli/src/materialize-provenance.ts) before it exists.
 * Fixture-driven: writes a committed artifact + a .ever/state.json into a tmp dir (no live creds/network).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  explainArtifact,
  emptyArtifactProvenance,
  type ArtifactProvenanceView,
} from "../src/materialize-provenance.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

const STATE = path.join(".ever", "state.json");

/** A committed marked-artifact header in the `materialize-write.ts` format. */
const COMMITTED = `// @ever-generated — build artifact, never a fact; regenerated from facts. DO NOT EDIT.
// @ever-provenance target=runtime:a artifact=.ever-build/agent/entry.ts
// @ever-drift dataVersion=abc123 seed=7 path=ai generator=model:offline-fake
// @ever-source tool:search, agent.model
// DO NOT EDIT — regenerated from facts on dataVersion change (0 why .ever-build/agent/entry.ts).

export const entry = 1;
`;

describe("explainArtifact — fixed resolution order + read-only (FR-015)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("returns an empty (not-found) provenance when nothing explains the artifact", async () => {
    const view = await explainArtifact(dir, ".ever-build/nope.ts");
    expect(view.found).toBe(false);
    expect(view.readOnly).toBe(true);
    expect(view.note).toMatch(/no .*provenance|materialize/i);
  });

  it("reads the COMMITTED artifact header FIRST (target/strategy/seed/dataVersion/sourceFacts)", async () => {
    const artifactPath = ".ever-build/agent/entry.ts";
    const abs = path.join(dir, artifactPath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, COMMITTED, "utf8");

    const view = await explainArtifact(dir, artifactPath);
    expect(view.found).toBe(true);
    expect(view.readOnly).toBe(true);
    expect(view.target).toBe("runtime:a");
    expect(view.strategy).toBe("ai");
    expect(view.seed).toBe(7);
    expect(view.dataVersion).toBe("abc123");
    expect(view.sourceFacts).toEqual(["tool:search", "agent.model"]);
    // The AI path surfaces the model ref as the generator.
    expect(view.model).toBe("model:offline-fake");
    expect(view.source).toBe("committed-header");
  });

  it("falls back to .ever/state.json when the file has no committed header", async () => {
    const artifactPath = ".ever-build/tool/search.ts";
    const record = {
      target: "runtime:a",
      artifact: artifactPath,
      dataVersion: "deadbeef",
      seed: 3,
      path: "det",
      generator: "template:tool-module",
      sourceFacts: ["tool:search"],
      validators: [
        { kind: "typecheck", tool: "tsc", ok: true },
        { kind: "runtime-validate", tool: "validator:runtime:a", ok: true },
      ],
      status: "Trusted",
      timestamp: "2026-06-20T00:00:00.000Z",
    };
    const state = { materialize: { [`runtime:a::${artifactPath}`]: record } };
    await fs.mkdir(path.join(dir, ".ever"), { recursive: true });
    await fs.writeFile(path.join(dir, STATE), JSON.stringify(state), "utf8");

    const view = await explainArtifact(dir, artifactPath);
    expect(view.found).toBe(true);
    expect(view.source).toBe("state-json");
    expect(view.target).toBe("runtime:a");
    expect(view.strategy).toBe("det");
    expect(view.seed).toBe(3);
    expect(view.status).toBe("Trusted");
    // The per-layer gate verdict is surfaced (typecheck + runtime-validate, both ok).
    expect(view.gateVerdict.map((v) => v.kind)).toEqual(["typecheck", "runtime-validate"]);
    expect(view.gateVerdict.every((v) => v.ok)).toBe(true);
    // det path → no model.
    expect(view.model).toBeUndefined();
  });

  it("emptyArtifactProvenance is read-only and not-found", () => {
    const view: ArtifactProvenanceView = emptyArtifactProvenance(".ever-build/x.ts");
    expect(view.found).toBe(false);
    expect(view.readOnly).toBe(true);
    expect(view.gateVerdict).toEqual([]);
  });
});
