/**
 * Pure publish-decision helper for `scripts/publish-bumped.mjs` (idempotent release publish).
 *
 * `planPublish` answers the ONLY non-trivial decision the release script makes: given the
 * workspace roots, which PUBLISHABLE `name@version` packages are NOT already on the registry
 * (→ publish) and which already exist (→ skip). It is intentionally side-effect free:
 *   - filesystem reads are injected via `fs` (defaults to node:fs sync reads),
 *   - the registry probe is injected via `isPublished(name, version) => boolean`.
 *
 * This makes the load-bearing skip-already-published logic unit-testable WITHOUT touching the
 * registry or changing what the release pipeline actually does — `publish-bumped.mjs` calls this
 * and then performs the real `pnpm publish` for each entry of `toPublish`, exactly as before.
 *
 * A package is PUBLISHABLE iff its package.json parses and is not `private` and has both a
 * `name` and a `version` — mirroring the guard in publish-bumped.mjs (`assert-private.mjs` is the
 * companion that enforces every publishable `@ever-zero/*` is access-restricted).
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

/** @typedef {{ name: string, version: string, dir: string }} PublishEntry */
/** @typedef {{ name: string, version: string, dir: string, skip: boolean }} PlannedEntry */

/**
 * Default workspace roots scanned by the release scripts (packages, plugins, apps).
 * @type {readonly string[]}
 */
export const DEFAULT_ROOTS = ["packages", "packages/plugins", "apps"];

/**
 * Decide the npm dist-tag to publish a given SemVer `version` under.
 *
 * npm REJECTS a prerelease version published with no `--tag` ("You must specify a tag using
 * --tag when publishing a prerelease version."). A prerelease is any version carrying a SemVer
 * pre-release component — the part after the first `-` (e.g. `0.2.0-rc.5`, `1.0.0-beta.2`). For
 * those we publish under a dist-tag named for the prerelease IDENTIFIER (the segment before the
 * first `.` of the pre-release, i.e. `rc`, `beta`, `alpha`, `next`), which both satisfies npm's
 * requirement AND — crucially — does NOT move the `latest` dist-tag, so consumers on `latest`
 * never auto-resolve to a release candidate.
 *
 * Stable versions (no `-`) return `null`: they keep publishing to the default `latest` dist-tag
 * exactly as before (no `--tag` passed), so this change is purely ADDITIVE for stable releases.
 *
 * Build metadata (`+...`, SemVer §10) is not a pre-release and is ignored: `1.0.0+ci.7` → null.
 * A pre-release id is sanitized to its leading [A-Za-z0-9-] run (npm dist-tags forbid most other
 * characters); a numeric-only or empty id (e.g. `1.0.0-0`, `1.0.0-`) falls back to `prerelease`,
 * a valid non-numeric tag npm accepts (a bare number is rejected as it could be read as a version).
 *
 * @param {string} version — the package version (e.g. "0.2.0-rc.5").
 * @returns {string | null} the dist-tag to pass to `--tag`, or `null` for stable (publish to latest).
 */
export function prereleaseTag(version) {
  if (typeof version !== "string" || version.length === 0) {
    throw new TypeError("prereleaseTag: version must be a non-empty string");
  }
  // Strip SemVer build metadata first (everything from the first `+`): it never marks a prerelease.
  const noBuild = version.split("+", 1)[0];
  const dash = noBuild.indexOf("-");
  if (dash === -1) return null; // stable → default `latest` dist-tag (no --tag)

  const pre = noBuild.slice(dash + 1); // the full pre-release string, e.g. "rc.5" / "beta.2" / "0"
  const firstDot = pre.indexOf(".");
  const rawId = firstDot === -1 ? pre : pre.slice(0, firstDot); // identifier before the first dot
  // Keep only dist-tag-safe leading chars; npm forbids a tag that is empty or all-numeric (it must
  // not be parseable as a version), so fall back to the conventional `prerelease` tag in that case.
  const id = (rawId.match(/^[A-Za-z0-9-]+/)?.[0] ?? "");
  if (id.length === 0 || /^[0-9]+$/.test(id)) return "prerelease";
  return id;
}

/**
 * Enumerate every PUBLISHABLE package under `roots` (relative to `repoRoot`) and split them into
 * those that still need publishing and those already on the registry.
 *
 * @param {object} opts
 * @param {string} opts.repoRoot — absolute path of the monorepo root.
 * @param {(name: string, version: string) => boolean} opts.isPublished — true iff already on registry.
 * @param {readonly string[]} [opts.roots] — workspace roots to scan (defaults to DEFAULT_ROOTS).
 * @param {Pick<typeof import("node:fs"), "readFileSync" | "readdirSync" | "existsSync">} [opts.fs]
 *   — injectable fs (defaults to node:fs); lets tests drive a fixture tree.
 * @returns {{ entries: PlannedEntry[], toPublish: PublishEntry[], toSkip: PublishEntry[] }}
 *   `entries` is the FULL list in workspace-encounter order (roots × readdir order) with a
 *   per-item `skip` flag — iterate it to reproduce the script's exact interleaved log output.
 *   `toPublish`/`toSkip` are the same entries partitioned (encounter order preserved within each).
 */
export function planPublish({ repoRoot, isPublished, roots = DEFAULT_ROOTS, fs }) {
  if (typeof repoRoot !== "string" || repoRoot.length === 0) {
    throw new TypeError("planPublish: repoRoot must be a non-empty string");
  }
  if (typeof isPublished !== "function") {
    throw new TypeError("planPublish: isPublished must be a function");
  }
  const _readFileSync = fs?.readFileSync ?? readFileSync;
  const _readdirSync = fs?.readdirSync ?? readdirSync;
  const _existsSync = fs?.existsSync ?? existsSync;

  /** @type {PlannedEntry[]} */
  const entries = [];
  /** @type {PublishEntry[]} */
  const toPublish = [];
  /** @type {PublishEntry[]} */
  const toSkip = [];

  for (const root of roots) {
    const abs = join(repoRoot, root);
    if (!_existsSync(abs)) continue;
    for (const entry of _readdirSync(abs)) {
      const dir = join(abs, entry);
      const pj = join(dir, "package.json");
      if (!_existsSync(pj)) continue;
      let p;
      try {
        p = JSON.parse(_readFileSync(pj, "utf8"));
      } catch {
        continue;
      }
      if (p.private || !p.name || !p.version) continue; // private:true / shells never publish

      const item = { name: p.name, version: p.version, dir };
      const skip = isPublished(p.name, p.version);
      entries.push({ ...item, skip });
      if (skip) {
        toSkip.push(item);
      } else {
        toPublish.push(item);
      }
    }
  }

  return { entries, toPublish, toSkip };
}
