/**
 * eval-runner ERROR / edge arms — the assertion-failure and missing-file catch
 * arms `runEvals`'s happy-path tests don't reach, all REAL + creds-free (a tmp repo, no model):
 *
 *   - checkAssertion `file-contains` whose file is ABSENT → the read catch returns "expected file to
 *     exist" (NOT the substring-mismatch message);
 *   - checkAssertion `yaml-has-key` when ever.yml is ABSENT → the read catch returns "expected ever.yml
 *     to exist";
 *   - checkAssertion an UNKNOWN assertion kind → the default arm reports it as a failure;
 *   - loadParityCorpus's `resolveManifestSide`: a manifest that points at a NON-EXISTENT `…File` → the
 *     read catch resolves that side to "" (scored as low parity, a real fail signal), while the inline
 *     side still resolves.
 *
 * These are scored through the EXPORTED `scoreScenario` / `loadParityCorpus` seams — the same code
 * `runEvals` / `runMigrationParity` drive — so the assertions over the returned failure strings prove
 * the real error behavior, not a stub.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  scoreScenario,
  loadParityCorpus,
  MIGRATION_PARITY_DIR,
} from "../../src/eval-runner.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

describe("checkAssertion (via scoreScenario) — the missing-file / unknown-kind failure arms", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-evalerr-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("file-contains on an ABSENT file reports 'expected file to exist' (the read catch, not a text mismatch)", async () => {
    const score = await scoreScenario(dir, {
      name: "contains-missing",
      assert: [{ kind: "file-contains", path: "content/nope.md", text: "anything" }],
    });
    expect(score.passed).toBe(false);
    expect(score.failures[0]).toBe("expected file to exist: content/nope.md");
  });

  it("yaml-has-key when ever.yml is ABSENT reports 'expected ever.yml to exist' (the read catch)", async () => {
    // remove the ever.yml makeEverRepo wrote so the read throws → the catch arm.
    await fs.rm(path.join(dir, "ever.yml"));
    const score = await scoreScenario(dir, {
      name: "yaml-missing",
      assert: [{ kind: "yaml-has-key", key: "plugins" }],
    });
    expect(score.passed).toBe(false);
    expect(score.failures[0]).toBe("expected ever.yml to exist");
  });

  it("an UNKNOWN assertion kind is reported as a failure (the default arm)", async () => {
    const score = await scoreScenario(dir, {
      name: "unknown-kind",
      // a kind the union does not know → the switch default returns the unknown-kind failure.
      assert: [{ kind: "regex-matches", path: "x", pattern: "y" } as never],
    });
    expect(score.passed).toBe(false);
    expect(score.failures[0]).toBe("unknown assertion kind: regex-matches");
  });
});

describe("loadParityCorpus — resolveManifestSide reads a missing referenced file as '' (the catch arm)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-parityerr-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("resolves an absent originFile to '' while the inline ever side resolves (low parity, a real fail signal)", async () => {
    const parityDir = path.join(dir, MIGRATION_PARITY_DIR);
    await fs.mkdir(parityDir, { recursive: true });
    // a manifest pointing at a NON-EXISTENT originFile (the read catch → "") + an INLINE ever side.
    await fs.writeFile(
      path.join(parityDir, "p.json"),
      JSON.stringify({
        route: "/pricing",
        originFile: "captured/does-not-exist.html",
        ever: "the migrated pricing page body",
        parityBar: 0.9,
      }),
      "utf8",
    );
    const corpus = await loadParityCorpus(dir);
    const row = corpus.find((c) => c.route === "/pricing")!;
    expect(row).toBeTruthy();
    expect(row.originOutput).toBe(""); // the missing originFile resolved to empty (the catch arm)
    expect(row.everOutput).toBe("the migrated pricing page body"); // the inline side resolved
    expect(row.parityBar).toBe(0.9);
  });
});
