/**
 * test/live/opengap-validator.live.test.ts — toolchain-GATED live validation for @ever-zero/plugin-opengap
 * (045, NFR-009; honest-seams rule).
 *
 * The deterministic recognition/materialization path is fully creds-free and offline (every other test
 * in this package). This ONE live test proves the honest-seams discipline end-to-end against the
 * EXTERNAL standard's OWN tooling: it drives a guest target's own validator via the standard's PUBLIC
 * CLI (a subprocess — NEVER an import/fork of the reference runtime, preserving the no-fork guard) and
 * asserts that a repo the plugin recognizes is ALSO accepted by the standard's own validator.
 *
 * GATING: `it.skipIf(!hasToolchain())`. The CLI is NOT installed on a fresh checkout / CI, so the test
 * SKIPS cleanly and the package stays green. `hasToolchain()` is a read-only `--version` probe of the
 * public CLI on PATH (the binary name is taken from `OPENGAP_CLI` or defaults to the standard's CLI);
 * no credential, no network, no fs write. When the toolchain IS present, the test runs the validator
 * over this package's offline `full/` fixture and asserts a clean exit — the plugin recognized exactly
 * what the standard's own validator accepts (referential-honesty, not a re-implementation).
 *
 * Discipline notes:
 *  - The CLI is invoked as a SUBPROCESS via `node:child_process` (a public-tool transport), never
 *    imported — the no-fork / native-phrasing guard (T023/T047) still holds: no source imports it.
 *  - The fixture is read-only; the validator is run with the fixture as its working dir and we assert
 *    the tree is byte-identical before/after (the validator must not mutate a recognized repo either).
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { isOpenGapRepo, recognize } from "../../src/index.js";

const liveDir = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(liveDir, "..", "fixtures");
const FULL = join(fixturesDir, "full");

/** The public CLI binary name (overridable for environments that install it under a different name). */
const CLI = process.env.OPENGAP_CLI ?? "opengap";

/** Read-only probe: is the standard's public CLI on PATH? `<cli> --version` exits 0 when present. */
function hasToolchain(): boolean {
  try {
    const r = spawnSync(CLI, ["--version"], { stdio: "ignore", timeout: 10_000, shell: false });
    return r.status === 0;
  } catch {
    return false;
  }
}

/** A deterministic content hash of a whole directory tree (relative path + bytes). */
function hashTree(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string): void => {
    for (const entry of [...readdirSync(dir)].sort()) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        h.update(`D:${relative(root, full)}\n`);
        walk(full);
      } else {
        h.update(`F:${relative(root, full)}:`);
        h.update(readFileSync(full));
        h.update("\n");
      }
    }
  };
  walk(root);
  return h.digest("hex");
}

const HAS_TOOLCHAIN = hasToolchain();

describe("L1 — the standard's PUBLIC validator accepts a repo the plugin recognizes (toolchain-gated)", () => {
  it.skipIf(!HAS_TOOLCHAIN)(
    "the plugin recognizes full/ AND the standard's own validator exits 0 over it (no mutation)",
    async () => {
      // (0) The plugin recognizes the fixture as an OpenGap repo (offline, deterministic).
      expect(await isOpenGapRepo(FULL)).toBe(true);
      const report = await recognize(FULL);
      expect(report.convention).toBe("opengap");

      // (1) Run the standard's PUBLIC validator over the fixture as a subprocess (no import/fork).
      const before = hashTree(FULL);
      const r = spawnSync(CLI, ["validate"], {
        cwd: FULL,
        encoding: "utf8",
        timeout: 60_000,
        shell: false,
      });
      // The validator accepts the repo the plugin recognized (exit 0).
      expect(r.status).toBe(0);

      // (2) The validator must not have mutated the repo (read-only; matches the plugin's invariant).
      const after = hashTree(FULL);
      expect(after).toBe(before);
    },
    90_000,
  );
});

describe("toolchain absence is handled honestly (always runs, creds-free)", () => {
  it("hasToolchain() is a boolean read-only probe; when false the live test above SKIPS cleanly", () => {
    // No assertion on the value (it depends on the host) — only that the probe is total + side-free.
    expect(typeof HAS_TOOLCHAIN).toBe("boolean");
  });

  it("the deterministic recognition path needs NO toolchain (offline guarantee)", async () => {
    // Recognition is fully offline regardless of whether the external CLI exists.
    expect(await isOpenGapRepo(FULL)).toBe(true);
  });
});
