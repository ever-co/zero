// Exercise each package's helper from an isolated directory containing only synthetic values.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("explicit test configuration prevents fallback to parent directories", async () => {
  const root = process.cwd();
  const files = execFileSync("git", ["ls-files", "-z", "**/creds.ts", "**/live-creds.ts"], {
    encoding: "utf8",
  }).split("\0").filter(Boolean);
  assert.ok(files.length > 0);
  const originalDir = process.env.EVER_TEST_CONFIG_DIR;
  const originalMarker = process.env.ZERO_TEST_MARKER;
  const temp = mkdtempDisposableSync(join(tmpdir(), "zero-config-"));
  try {
    const local = join(temp.path, "Workspace", ".config");
    const explicit = join(temp.path, "explicit");
    mkdirSync(local, { recursive: true });
    mkdirSync(explicit);
    writeFileSync(join(local, "sample.env"), "ZERO_TEST_MARKER=local\n");
    writeFileSync(join(explicit, "sample.env"), "ZERO_TEST_MARKER=explicit\n");
    process.chdir(temp.path);
    for (const file of files) {
      for (const [location, expected] of [
        [join(temp.path, "missing"), undefined],
        ["", undefined],
        [explicit, "explicit"],
        [undefined, "local"],
      ]) {
        delete process.env.ZERO_TEST_MARKER;
        if (location === undefined) delete process.env.EVER_TEST_CONFIG_DIR;
        else process.env.EVER_TEST_CONFIG_DIR = location;
        // A fresh module for each case resets the helper's load-once guard.
        const url = pathToFileURL(join(root, file));
        url.searchParams.set("case", String(location));
        const helper = await import(url);
        helper.loadCreds();
        assert.equal(process.env.ZERO_TEST_MARKER, expected, file);
      }
    }
  } finally {
    process.chdir(root);
    if (originalDir === undefined) delete process.env.EVER_TEST_CONFIG_DIR;
    else process.env.EVER_TEST_CONFIG_DIR = originalDir;
    if (originalMarker === undefined) delete process.env.ZERO_TEST_MARKER;
    else process.env.ZERO_TEST_MARKER = originalMarker;
    temp.remove();
  }
});
