/**
 * T017 — materialize/commit write: gitignored build cache (default) vs marked committed artifact.
 * @ever-zero/runtime · packages/runtime/test/materialize-write.test.ts
 *
 * Asserts: the default (`commit: false`) writes to an `ever.output/`-class GITIGNORED build cache at
 * the configurable `materialize.output` dir and points the runtime there; NO artifact path is under
 * `.ever/`. `commit: true` ADDITIONALLY writes a clearly-marked generated artifact (a `@generated`
 * banner + a `linguist-generated` `.gitattributes` + a `dataVersion`/`seed` drift line) and a golden
 * eval is required before that commit. Writes are idempotent. The writer REFUSES to write under
 * `.ever/` or over a user-authored file.
 *
 * FR-017, FR-018, FR-019; data-model §12; acceptance #12/#13.
 */

import { describe, it, expect } from "vitest";
import {
  writeMaterialized,
  buildCachePathFor,
  markedArtifactBytes,
  gitattributesEntry,
  WriteUnderEverError,
  OverwriteUserFileError,
  DEFAULT_MATERIALIZE_OUTPUT_DIR,
  GENERATED_BANNER,
} from "../src/materialize/materialize-write.js";
import {
  defaultFacts,
  instructionsDescriptor,
  makeEmitSpy,
  decode,
} from "./fixtures/materialize-fakes.js";
import { generateDeterministic } from "../src/materialize/index.js";

async function art() {
  return generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
}

describe("writeMaterialized (T017 — default cache-only, gitignored build cache)", () => {
  it("writes to the configurable gitignored build cache dir (never under .ever/)", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const out = await writeMaterialized(a, { commit: false, outDir: ".ever-build", emit: spy.emit });
    expect(out.path.startsWith(".ever-build/")).toBe(true);
    expect(out.path.includes(".ever/")).toBe(false);
    expect(spy.writes.length).toBe(1);
  });

  it("defaults the output dir to an ever.output/-class gitignored folder when none is configured", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const out = await writeMaterialized(a, { commit: false, emit: spy.emit });
    expect(out.path.startsWith(`${DEFAULT_MATERIALIZE_OUTPUT_DIR}/`)).toBe(true);
  });

  it("REFUSES to write under .ever/ (the fact namespace) — throws WriteUnderEverError", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    await expect(
      writeMaterialized(a, { commit: false, outDir: ".ever/generated", emit: spy.emit }),
    ).rejects.toBeInstanceOf(WriteUnderEverError);
  });

  it("is idempotent — writing the same artifact twice yields the same bytes at the same path", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const o1 = await writeMaterialized(a, { commit: false, outDir: ".ever-build", emit: spy.emit });
    const o2 = await writeMaterialized(a, { commit: false, outDir: ".ever-build", emit: spy.emit });
    expect(o1.path).toBe(o2.path);
    expect(spy.writes[0]!.bytes).toEqual(spy.writes[1]!.bytes);
  });

  it("does NOT add a @generated banner to the cache-only build artifact (it is disposable, not reviewed)", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    await writeMaterialized(a, { commit: false, outDir: ".ever-build", emit: spy.emit });
    expect(decode(spy.writes[0]!.bytes)).not.toContain(GENERATED_BANNER);
  });
});

describe("writeMaterialized (T017 — commit: true → a marked, reviewable artifact)", () => {
  it("writes a marked artifact (@generated banner + dataVersion/seed drift line) when commit:true + golden ok", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const out = await writeMaterialized(a, {
      commit: true,
      outDir: ".ever-build",
      commitPath: "src/generated/instructions.ts",
      goldenOk: true,
      emit: spy.emit,
    });
    // the committed file is written IN ADDITION to the build-cache copy (two writes).
    const committed = spy.writes.find((w) => w.path === "src/generated/instructions.ts");
    expect(committed).toBeDefined();
    const text = decode(committed!.bytes);
    expect(text).toContain(GENERATED_BANNER);
    expect(text).toContain("dataVersion=");
    expect(text).toContain("seed=7");
    expect(out.committedPath).toBe("src/generated/instructions.ts");
  });

  it("REQUIRES a golden eval before commit — refuses to commit when goldenOk is false", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    await expect(
      writeMaterialized(a, { commit: true, outDir: ".ever-build", commitPath: "src/g.ts", goldenOk: false, emit: spy.emit }),
    ).rejects.toThrow(/golden/i);
  });

  it("REFUSES to overwrite a user-authored file (no @generated marker) — throws OverwriteUserFileError", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    await expect(
      writeMaterialized(a, {
        commit: true,
        outDir: ".ever-build",
        commitPath: "src/hand-written.ts",
        goldenOk: true,
        emit: spy.emit,
        existingFileText: "export const mine = 1; // no banner — user authored",
      }),
    ).rejects.toBeInstanceOf(OverwriteUserFileError);
  });

  it("DOES overwrite a previously-committed @generated file (it is regenerable, never source of truth)", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const prior = `${GENERATED_BANNER}\n// old body\n`;
    const out = await writeMaterialized(a, {
      commit: true, outDir: ".ever-build", commitPath: "src/g.ts", goldenOk: true, emit: spy.emit,
      existingFileText: prior,
    });
    expect(out.committedPath).toBe("src/g.ts");
  });
});

describe("write helpers (T017 — path + marker primitives)", () => {
  it("buildCachePathFor joins the outDir and the artifact path", () => {
    expect(buildCachePathFor("instructions.txt", ".ever-build")).toBe(".ever-build/instructions.txt");
  });

  it("gitattributesEntry marks the build cache linguist-generated", () => {
    expect(gitattributesEntry(".ever-build")).toContain("linguist-generated");
    expect(gitattributesEntry(".ever-build")).toContain(".ever-build");
  });

  it("markedArtifactBytes embeds the provenance drift line", async () => {
    const a = await art();
    const bytes = markedArtifactBytes(a, "src/g.ts");
    const text = decode(bytes);
    expect(text).toContain(GENERATED_BANNER);
    expect(text).toContain(a.provenance.dataVersion);
  });
});
