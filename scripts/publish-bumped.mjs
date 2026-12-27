#!/usr/bin/env node
/**
 * Idempotent release publish (companion to assert-private.mjs).
 *
 * Enumerates every PUBLISHABLE workspace package (same roots as the private guard) and
 * publishes ONLY those whose exact `name@version` is not already on the registry. This makes
 * the Release workflow a clean no-op (green) on a push to `main` that bumped no versions, and
 * publishes exactly the packages whose version changed — without the whole run failing on
 * "Cannot publish over previously published version" the way a bare `pnpm -r publish` does.
 *
 * Uses `pnpm publish` (NOT `npm publish`) so each package's `workspace:*` dependencies are
 * rewritten to real versions on publish; `publishConfig.access` ("restricted" for every
 * `@ever-zero/*`, public for the unscoped `create-ever-zero` and `ever-zero-cli`) is honored per package.
 *
 * Auth: relies on the npm auth the Release workflow already configures (NODE_AUTH_TOKEN +
 * setup-node's registry .npmrc). `npm view` reads that same auth, so private packages resolve.
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { planPublish, DEFAULT_ROOTS, prereleaseTag } from "./lib/publish-plan.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const roots = DEFAULT_ROOTS;
// pnpm is a shell script on Windows; allow the shell so local runs don't ENOENT (CI is Linux).
const SHELL = process.platform === "win32";

/** True iff `name@version` is already on the registry (so we should skip it). */
function isPublished(name, version) {
  try {
    const out = execFileSync("npm", ["view", `${name}@${version}`, "version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      shell: SHELL,
    }).trim();
    return out === version;
  } catch {
    return false; // E404 / not found → not published yet
  }
}

let published = 0;
let skipped = 0;
const failures = [];

// PURE decision (unit-tested in apps/e2e/test/release-scripts.test.ts): for each publishable
// package decide skip (already on registry) vs publish. `entries` is in the SAME encounter order
// as the original inline scan, so the interleaved skip/publish log output is byte-identical.
const { entries } = planPublish({ repoRoot, isPublished, roots });

for (const { name, version, dir, skip } of entries) {
  if (skip) {
    console.log(`skip    ${name}@${version} (already published)`);
    skipped++;
    continue;
  }

  // npm REJECTS a prerelease version published without an explicit --tag ("You must specify a tag
  // using --tag when publishing a prerelease version."). For a SemVer prerelease (version contains
  // a `-`) publish under the prerelease identifier's dist-tag (rc / beta / …) so the rc lands on its
  // own channel WITHOUT moving `latest`; stable versions keep publishing to `latest` (no --tag).
  const tag = prereleaseTag(version);
  const publishArgs = tag
    ? ["publish", "--no-git-checks", "--tag", tag]
    : ["publish", "--no-git-checks"];
  console.log(`publish ${name}@${version}${tag ? ` (dist-tag: ${tag})` : ""}`);
  try {
    // stdout stays live in the workflow log; stderr is captured so we can classify a failure below
    // (npm prints the "cannot publish over the previously published" 403 to stderr).
    execFileSync("pnpm", publishArgs, {
      cwd: dir,
      stdio: ["ignore", "inherit", "pipe"],
      encoding: "utf8",
      shell: SHELL,
    });
    published++;
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err && err.stderr != null
        ? String(err.stderr)
        : "";
    if (stderr) process.stderr.write(stderr);
    // Idempotent guard (the whole point of this script): `isPublished` is a best-effort pre-check
    // via `npm view`; a transient miss makes us attempt a publish the registry then rejects with a
    // 403 "cannot publish over the previously published versions". That exact version IS already on
    // the registry — which is the goal — so it is a SKIP, not a failure. Detect it from the 403 text
    // OR by re-confirming against the registry, so one flaky pre-check can't fail the whole release.
    // Any other error is a genuine failure.
    const alreadyOnRegistry =
      /cannot publish over the previously published/i.test(stderr) ||
      (/\b403\b/.test(stderr) && /previously published/i.test(stderr)) ||
      isPublished(name, version);
    if (alreadyOnRegistry) {
      console.log(`skip    ${name}@${version} (already published — registry rejected re-publish)`);
      skipped++;
    } else {
      failures.push(`${name}@${version}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

console.log(`\nRelease: ${published} published, ${skipped} skipped, ${failures.length} failed.`);
if (failures.length > 0) {
  for (const f of failures) console.error("   ✖ " + f);
  process.exit(1);
}
