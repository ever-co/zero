/**
 * T018 — a committed generated artifact is never the source of truth.
 * @ever-zero/runtime · packages/runtime/test/commit-not-source-of-truth.test.ts
 *
 * Asserts FR-020: a hand-edited COMMITTED (`commit: true`) artifact is OVERWRITTEN by the next
 * `dataVersion`-triggered regeneration (the `@generated DO NOT EDIT` banner says so); a file with NO
 * generated marker is treated as USER-AUTHORED and left untouched. The discriminator is the banner:
 * banner present → regenerable snapshot; banner absent → off-limits user file.
 *
 * FR-020; data-model §12; acceptance edge: hand-edit.
 */

import { describe, it, expect } from "vitest";
import {
  writeMaterialized,
  isGeneratedArtifact,
  OverwriteUserFileError,
  GENERATED_BANNER,
} from "../src/materialize/materialize-write.js";
import { defaultFacts, instructionsDescriptor, makeEmitSpy, decode } from "./fixtures/materialize-fakes.js";
import { generateDeterministic } from "../src/materialize/index.js";

async function art() {
  return generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
}

describe("isGeneratedArtifact (T018 — the banner is the discriminator)", () => {
  it("recognizes a marked @generated file", () => {
    expect(isGeneratedArtifact(`${GENERATED_BANNER}\nexport const x = 1;\n`)).toBe(true);
  });
  it("treats a file with no banner as user-authored", () => {
    expect(isGeneratedArtifact("export const x = 1; // hand written")).toBe(false);
  });
  it("a hand-edited body under an intact banner is STILL generated (regenerable, overwritten on regen)", () => {
    expect(isGeneratedArtifact(`${GENERATED_BANNER}\n// I edited this by hand\nexport const x = 2;\n`)).toBe(true);
  });
});

describe("commit overwrite policy (T018)", () => {
  it("OVERWRITES a hand-edited committed @generated file on the next regen", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    const handEdited = `${GENERATED_BANNER}\n// human tweak that will be lost\nexport const x = 999;\n`;
    const out = await writeMaterialized(a, {
      commit: true, outDir: ".ever-build", commitPath: "src/g.ts", goldenOk: true, emit: spy.emit,
      existingFileText: handEdited,
    });
    expect(out.committedPath).toBe("src/g.ts");
    const committed = spy.writes.find((w) => w.path === "src/g.ts");
    // The freshly-regenerated content REPLACES the hand edit (no "999" survives).
    expect(decode(committed!.bytes)).not.toContain("999");
    expect(decode(committed!.bytes)).toContain(GENERATED_BANNER);
  });

  it("NEVER overwrites a user-authored (no-banner) file even with commit:true", async () => {
    const a = await art();
    const spy = makeEmitSpy();
    await expect(
      writeMaterialized(a, {
        commit: true, outDir: ".ever-build", commitPath: "src/mine.ts", goldenOk: true, emit: spy.emit,
        existingFileText: "export const mine = 42; // my own code, no banner",
      }),
    ).rejects.toBeInstanceOf(OverwriteUserFileError);
  });
});
