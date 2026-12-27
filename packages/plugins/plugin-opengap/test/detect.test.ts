/**
 * @ever-zero/plugin-opengap — T007 detection signal (045, FR-003; acceptance #1; edge case).
 *
 * Offline-deterministic; no model/network/secrets. The OpenGap detection signal is a present
 * `agent.yaml` AND a present `SOUL.md` (read-only access probes). Against `minimal/` and `full/` the
 * signal fires and is deterministic; against `partial-signal/` (a lone `agent.yaml`) the result is
 * an honest "incomplete OpenGap repo" — `isOpenGap:false`, NOT a half-recognition and NOT a hard
 * error. The open `[NEEDS CLARIFICATION]` (partial-signal policy) is encoded as a skipped TODO
 * pending research.md.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { isOpenGapRepo } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T007 — detection signal: agent.yaml AND SOUL.md (FR-003)", () => {
  it("fires for the complete fixtures (both signals present)", async () => {
    expect(await isOpenGapRepo(fx("minimal"))).toBe(true);
    expect(await isOpenGapRepo(fx("full"))).toBe(true);
  });

  it("is deterministic — the same root yields the same answer every probe", async () => {
    const a = await isOpenGapRepo(fx("full"));
    const b = await isOpenGapRepo(fx("full"));
    expect(a).toBe(b);
    expect(a).toBe(true);
  });

  it("does NOT fire for a lone agent.yaml (incomplete OpenGap repo, honest not-an-error)", async () => {
    // partial-signal carries agent.yaml but NO SOUL.md => isOpenGap:false (not half-recognized).
    await expect(isOpenGapRepo(fx("partial-signal"))).resolves.toBe(false);
  });

  it("does NOT fire for a non-OpenGap root (neither signal present)", async () => {
    expect(await isOpenGapRepo(fixturesDir)).toBe(false);
  });

  // [NEEDS CLARIFICATION] (T007): whether a lone SOUL.md (no agent.yaml) should be reported as a
  // distinct "incomplete" sub-state vs a plain non-OpenGap repo. Default today: both incomplete
  // and non-OpenGap return false. Pinned pending research.md.
  it.todo("partial-signal sub-states are distinguished in the report (pending research.md)");
});
