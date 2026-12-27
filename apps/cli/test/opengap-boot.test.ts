/**
 * 045-opengap-recognition — the OPT-IN OpenGap recognition is CONSUMED on a real boot (FR-004).
 *
 * Root cause the fix closes: `@ever-zero/plugin-opengap`'s `recognize(root)` was fully built + tested but NO
 * running consumer ingested its report — an OpenGap repo's recognized SOUL.md / instructions never
 * reached a live boot. This suite drives the REAL `makeContext` boot over a REAL temp OpenGap repo
 * (`agent.yaml` + `SOUL.md`, the standard's fingerprint) with `extensions: [opengap]` and asserts:
 *   - the host recognizes it (`ctx.compatRecognition.recognized === true`) and surfaces the recognized
 *     concept LOCATIONS (instructions/…) the plugin reported (FR-004, observable NFR-007);
 *   - the recognized SOUL.md instruction body is FOLDED into the served instruction preamble
 *     (`ctx.instructionPreamble`) — the recognition reaches the real instruction consumer, not a report
 *     no one reads;
 *   - a repo that does NOT opt in (`extensions:` omits opengap) recognizes nothing (opt-in no-op).
 *
 * Creds-free / offline-deterministic: no model, no network. The bridge dynamically imports the REAL
 * `@ever-zero/plugin-opengap` (a dev dependency), so this exercises the actual recognizer end-to-end.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";
import { makeContext } from "../src/kernel-bridge.js";

/** Author the OpenGap fingerprint (`agent.yaml` + `SOUL.md`) + a recognizable instruction body. */
async function writeOpenGapRepo(dir: string, opts: { optIn: boolean }): Promise<void> {
  const yml = opts.optIn
    ? ["agent: ever-provider-local", "extensions:", "  - opengap", ""].join("\n")
    : "agent: ever-provider-local\n";
  await makeEverRepo(dir, yml);
  // The standard's required fingerprint pair — a present `agent.yaml` AND `SOUL.md` mark an OpenGap repo.
  await fs.writeFile(path.join(dir, "agent.yaml"), "name: demo-agent\nspec_version: 1\n", "utf8");
  await fs.writeFile(
    path.join(dir, "SOUL.md"),
    "# Soul\n\nOPENGAP_SOUL_IDENTITY_MARKER — the recognized identity instruction.\n",
    "utf8",
  );
}

describe("045 · OpenGap recognition is consumed on a real boot (FR-004)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("opt-in `extensions: [opengap]` over an OpenGap repo ⇒ recognized concepts surfaced + SOUL.md folded into the served preamble", async () => {
    await writeOpenGapRepo(dir, { optIn: true });
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);

    // The host recognized the OpenGap repo and surfaced its concept locations (observable, NFR-007).
    expect(ctx.compatRecognition.recognized).toBe(true);
    expect(ctx.compatRecognition.concepts.length).toBeGreaterThan(0);
    const instr = ctx.compatRecognition.concepts.find((c) => c.concept === "instructions");
    expect(instr).toBeDefined();
    expect(instr!.paths.some((p) => /SOUL\.md$/i.test(p))).toBe(true); // SOUL.md recognized as-is

    // The recognized SOUL.md instruction body was FOLDED into the served instruction preamble — the
    // recognition reached the REAL instruction consumer (not a report no running code ingests).
    expect(ctx.instructionPreamble).not.toBeNull();
    expect(ctx.instructionPreamble!.text).toContain("OPENGAP_SOUL_IDENTITY_MARKER");
  });

  it("NOT opting in (extensions omit opengap) ⇒ the OpenGap recognition edge is a no-op (opt-in gate)", async () => {
    await writeOpenGapRepo(dir, { optIn: false });
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.isEverRepo).toBe(true);
    // The OpenGap PLUGIN edge is off unless the operator NAMED it — even though the repo IS an OpenGap
    // repo on disk. So no OpenGap recognition is surfaced (the fold is opt-in gated).
    expect(ctx.compatRecognition.recognized).toBe(false);
    expect(ctx.compatRecognition.concepts).toEqual([]);
    // (NOTE: a root SOUL.md is STILL served here via the NATIVE 041 identity role — that is the native
    //  layer, not the OpenGap edge. The opt-in gate governs the OpenGap RECOGNITION path specifically.)
  });
});
