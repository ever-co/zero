/**
 * The install helper `0 add <skill>` calls — pull a catalogued skill into the site's `.ever/skills/`.
 * @ever-zero/catalog · packages/plugins/catalog/src/install.ts
 *
 * Spec 027-agentic-primitives §72.8 / catalog.policy.md R1–R3; residual: "`0 add <skill>` does not
 * pull a skill into `.ever/skills/`". This realizes the install contract:
 *
 *   1. Resolve the catalog row (disclosure LEVEL 1 — `name` + `description`) from the Skills catalog.
 *   2. Validate that level-1 manifest against the open Agent-Skills standard (FR-004) — reject a
 *      malformed name/description rather than write a broken skill.
 *   3. Plan the install path `<.ever/skills>/<name>/SKILL.md` and the SKILL.md text (the open-format
 *      YAML front-matter the catalog ships, R1).
 *   4. WRITE it through an injected {@link SkillFileSink} — REAL (idempotent: skip if present unless
 *      `force`). The sink is the only IO seam, so the package imports no `node:fs` and stays
 *      runtime-agnostic (Ever Zero owns where the bytes live; the CLI passes a Node-FS sink — see
 *      {@link installSkill}'s callers in apps/cli).
 *
 * What is REAL here: catalog resolution, level-1 validation, the deterministic SKILL.md front-matter
 * the open standard requires, the install plan, idempotent write-through, and the `.ever/skills/`
 * placement (a FACT — Principle 1; baked code is NEVER written here, R2/I2).
 *
 * What is a REALIZED SEAM (and WHY it stays infra-gated): the catalog ships ONLY level 1 (R1) — by
 * design it does NOT carry the full SKILL.md BODY or bundled scripts/references (levels 2/3). The
 * registry-fetch SEAM is realized — {@link SkillFetcher} is a real injection point, and supplying one
 * makes {@link installSkill} write the real level-2 body + level-3 files and flip `bodyPending` to
 * false (exercised end-to-end in test/install-fetcher.test.ts). What remains is only the LIVE wiring:
 * a default registry endpoint to point that fetcher at needs durable infra (an endpoint + network),
 * so it stays the creds/infra-gated `TODO(M2)`. Until a live registry is wired, the DEFAULT (no
 * fetcher) install carries the verbatim level-1 front-matter plus a body stub that points at
 * progressive disclosure; the skill is a valid Agent-Skills artifact the moment it lands (NFR-008).
 */

import { validateSkillManifest } from '@ever-zero/core';
import type { SkillManifest } from '@ever-zero/core';

import { findSkill } from './skills-catalog.js';
import type { SkillCatalogEntry } from './skills-catalog.js';

/** The default site-relative skills root (§13.1, §16b.1) — a FACT directory committed with the repo. */
export const SKILLS_ROOT = '.ever/skills';

/** The open Agent-Skills file every skill folder contains (§16b.1). */
export const SKILL_FILE = 'SKILL.md';

/**
 * The minimal write seam the install helper drives. The catalog package imports NO `node:fs`; the
 * caller (apps/cli) injects a sink — `nodeSkillSink` (in apps/cli's `add.ts`) is the conventional
 * Node implementation.
 * Keeping IO behind this seam lets the helper run in any runtime and lets tests assert on writes
 * without touching disk.
 */
export interface SkillFileSink {
  /** Resolve a `.ever/skills`-relative path to an absolute (or root-relative) path the sink writes. */
  resolve(...segments: string[]): string;
  /** Does a path already exist? Used for idempotent installs. */
  exists(path: string): Promise<boolean>;
  /** Create a directory (recursively). */
  mkdir(path: string): Promise<void>;
  /** Write a UTF-8 text file. */
  writeFile(path: string, contents: string): Promise<void>;
}

/**
 * One disclosure-LEVEL-3 bundled file a fetched skill body links to (a script / reference /
 * template). `path` is RELATIVE to the skill folder (`.ever/skills/<name>/`) — e.g.
 * `references/schema.md` or `scripts/run.sh`. `contents` is the eager text the sink writes to disk
 * (mirrors `@ever-zero/core`'s {@link import('@ever-zero/core').BundledResource} but materialized, since the
 * installer lands bytes on disk rather than streaming them into a model context).
 */
export interface FetchedBundledFile {
  /** Path RELATIVE to the skill folder. Forward-slash segments; the sink resolves the convention. */
  readonly path: string;
  /** The UTF-8 file contents to write under the skill folder (disclosure level 3, §16b.1). */
  readonly contents: string;
  /** Optional level-3 kind (script / reference / template) — informational; mirrors core. */
  readonly kind?: 'script' | 'reference' | 'template';
}

/**
 * The fetched levels 2 + 3 of a skill from the Ever Zero skill REGISTRY — the payload the
 * {@link SkillFetcher} seam returns. `body` is the disclosure-level-2 Markdown (the full SKILL.md
 * body the catalog does NOT ship, R1); `files` are the disclosure-level-3 bundled scripts /
 * references / templates. Mirrors `@ever-zero/core`'s {@link import('@ever-zero/core').SkillBody}, eagerly
 * materialized so the installer can write the bytes through the {@link SkillFileSink}.
 */
export interface FetchedSkillBody {
  /** The disclosure-level-2 SKILL.md Markdown body (no front-matter; the installer re-frames it). */
  readonly body: string;
  /** The disclosure-level-3 bundled files to land under the skill folder. Default none. */
  readonly files?: readonly FetchedBundledFile[];
}

/**
 * The REGISTRY-fetch seam that pulls a skill's disclosure level 2 (body) + level 3 (bundled files)
 * — the realized injection seam whose only remaining `TODO(M2)` is the LIVE registry endpoint to
 * point it at (creds/infra-gated; the catalog ships ONLY level 1 by design, R1).
 *
 * This MIRRORS the {@link SkillFileSink} injection: the catalog package imports NO network client;
 * a caller injects a fetcher (a `0 add` CLI points it at the real Ever Zero registry; a test points it
 * at a local fake HTTP server). When a fetcher is supplied to {@link installSkill}, the installer
 * writes the REAL level-2 body into SKILL.md (replacing the disclosure stub) plus every level-3
 * bundled file, and flips {@link InstallSkillResult.bodyPending} to `false`.
 *
 * DEFAULT remains seam-free: with NO fetcher, the install behaves exactly as before — the SKILL.md
 * carries the level-1 front-matter + the disclosure stub and `bodyPending` stays `true` (additive,
 * NFR-008 — the folder is a valid Agent-Skills artifact either way).
 *
 * @param entry the resolved catalog row (disclosure level 1 — `name` + `description`).
 * @returns the level-2 body + level-3 files, or `null`/`undefined` to fall back to the stub (so a
 *   registry MISS degrades to the historical default rather than failing the install).
 */
export interface SkillFetcher {
  fetch(entry: SkillCatalogEntry): Promise<FetchedSkillBody | null | undefined>;
}

/** Options for {@link installSkill}. */
export interface InstallSkillOptions {
  /** The site root the `.ever/skills/` directory lives under. Defaults to the sink's own root. */
  readonly siteRoot?: string;
  /** Overwrite an already-installed skill instead of the idempotent skip. Default `false`. */
  readonly force?: boolean;
  /**
   * Plan + validate + decide the status WITHOUT writing (no `mkdir`/`writeFile`). The returned
   * {@link InstallSkillResult} reports the status the real install WOULD produce (`'installed'` /
   * `'exists'` / `'updated'`) so a CLI can preview `0 add` safely. Default `false` (writes for real).
   */
  readonly dryRun?: boolean;
  /**
   * The injected REGISTRY-fetch seam (the realized `TODO(M2)`). When supplied, the installer pulls
   * the skill's disclosure level-2 body + level-3 bundled files via {@link SkillFetcher.fetch},
   * writes the REAL body into SKILL.md (replacing the stub) plus every bundled file, and reports
   * {@link InstallSkillResult.bodyPending}` === false`. Omitted (the DEFAULT) → the historical
   * behavior: stub body, `bodyPending` stays `true`. Additive; mirrors the {@link SkillFileSink}
   * injection. A fetcher that resolves to `null`/`undefined` (a registry MISS) degrades to the stub.
   */
  readonly fetcher?: SkillFetcher;
}

/** The outcome of an install — a typed, inspectable result (no throw on the idempotent skip). */
export interface InstallSkillResult {
  /** The skill's open-standard `name` (folder under `.ever/skills/`). */
  readonly name: string;
  /** The level-1 manifest written into the SKILL.md front-matter (R1). */
  readonly manifest: SkillManifest;
  /** The path the SKILL.md was (or would be) written to. */
  readonly path: string;
  /** `'installed'` (written), `'exists'` (idempotent skip), or `'updated'` (forced overwrite). */
  readonly status: 'installed' | 'exists' | 'updated';
  /**
   * `true` while the full body/bundled files are still the level-1 stub (no {@link
   * InstallSkillOptions.fetcher} was supplied, or it returned a registry MISS). The recipe lands as
   * a valid artifact regardless; this flags that levels 2/3 are not yet pulled. Flips to `false`
   * when an injected fetcher pulls the REAL level-2 body + level-3 files onto disk.
   */
  readonly bodyPending: boolean;
  /**
   * The skill-folder-relative paths of disclosure-level-3 bundled files written by an injected
   * {@link InstallSkillOptions.fetcher} (empty with no fetcher / a registry MISS / a body that
   * ships no files). Additive — existing callers ignore it. `SKILL.md` itself is not listed here.
   */
  readonly bundledFiles: readonly string[];
  /**
   * `true` when {@link InstallSkillOptions.dryRun} was set: nothing was written, but `status` is the
   * outcome a real install WOULD produce. Default `false`. Additive — existing callers ignore it.
   */
  readonly dryRun: boolean;
}

/** Raised when `0 add <name>` names a skill the catalog does not list. */
export class UnknownSkillError extends Error {
  /** The unknown skill name the caller asked for. */
  readonly skillName: string;
  constructor(skillName: string) {
    super(
      `unknown skill "${skillName}" — not in the Ever Zero Skills catalog. Run \`0 add\` with a ` +
        `catalogued skill name (see the Skills catalog, §72.8).`,
    );
    this.name = 'UnknownSkillError';
    this.skillName = skillName;
  }
}

/** Raised when a catalog row's level-1 manifest fails the open-standard constraints (FR-004). */
export class InvalidSkillManifestError extends Error {
  /** The skill whose level-1 manifest failed validation. */
  readonly skillName: string;
  /** The validation issues from `@ever-zero/core`'s `validateSkillManifest`. */
  readonly issues: readonly string[];
  constructor(skillName: string, issues: string[]) {
    super(`skill "${skillName}" has an invalid level-1 manifest: ${issues.join('; ')}`);
    this.name = 'InvalidSkillManifestError';
    this.skillName = skillName;
    this.issues = issues;
  }
}

/** Options for {@link renderSkillMarkdown} (all optional; defaults reproduce the historical output). */
export interface RenderSkillMarkdownOptions {
  /**
   * The line-ending to join with. Default `'\n'` (the historical output, and the open standard's
   * canonical form). Pass `'\r\n'` only if a caller specifically needs CRLF.
   */
  readonly eol?: '\n' | '\r\n';
}

/**
 * Render the open Agent-Skills `SKILL.md` for a catalog row. Level 1 (the YAML front-matter) is the
 * verbatim catalog metadata (R1, the only part the catalog ships). The body is a progressive-
 * disclosure stub until the registry fetch (the `TODO(M2)` seam) replaces it with the real level-2
 * body + level-3 bundled files. The result is a VALID Agent-Skills artifact either way (NFR-008).
 *
 * Deterministic and byte-stable for a given row (so idempotent re-installs never thrash the file).
 * The optional {@link RenderSkillMarkdownOptions} default to the historical `'\n'`-joined output.
 */
export function renderSkillMarkdown(
  entry: SkillCatalogEntry,
  options: RenderSkillMarkdownOptions = {},
): string {
  const eol = options.eol ?? '\n';
  return [
    '---',
    `name: ${entry.name}`,
    // description may contain ':' / quotes; emit a safe double-quoted scalar.
    `description: ${JSON.stringify(entry.description)}`,
    '---',
    '',
    `# ${entry.name}`,
    '',
    entry.description,
    '',
    '<!--',
    'TODO(M2): the full SKILL.md body (disclosure level 2) and bundled scripts/references',
    '(level 3) are fetched from the Ever Zero skill registry on `0 add`. The Skills catalog ships',
    'ONLY level-1 metadata by design (catalog.policy.md R1), so until the registry endpoint is',
    'wired this body is a stub. The front-matter above is the real, validated level-1 manifest;',
    'this folder is already a valid Anthropic Agent-Skills artifact (NFR-008).',
    '-->',
    '',
  ].join(eol);
}

/**
 * Render the open Agent-Skills `SKILL.md` for a catalog row with a REAL disclosure-level-2 body
 * fetched from the skill registry (the {@link SkillFetcher} seam) — used by {@link installSkill}
 * when an {@link InstallSkillOptions.fetcher} is supplied. The level-1 front-matter is identical to
 * {@link renderSkillMarkdown} (verbatim catalog metadata, R1); the disclosure STUB is replaced by
 * the fetched `body` verbatim, so the installed SKILL.md carries the real level-2 instructions and
 * `bodyPending` flips to `false`.
 *
 * Deterministic and byte-stable for a given (row, body) pair. The body is trimmed of surrounding
 * blank lines and re-joined with `eol` so a fetched CRLF/LF mix lands canonical (idempotent
 * re-installs never thrash the file). Defaults to the historical `'\n'`-joined output.
 */
export function renderSkillMarkdownWithBody(
  entry: SkillCatalogEntry,
  body: string,
  options: RenderSkillMarkdownOptions = {},
): string {
  const eol = options.eol ?? '\n';
  // Normalize the fetched body to the requested EOL and strip surrounding blank lines so the
  // framed file is byte-stable regardless of the registry's line-ending convention.
  const bodyLines = body.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '').split('\n');
  return [
    '---',
    `name: ${entry.name}`,
    `description: ${JSON.stringify(entry.description)}`,
    '---',
    '',
    ...bodyLines,
    '',
  ].join(eol);
}

/**
 * Resolve where a fetched disclosure-level-3 bundled file lands under the skill folder. The
 * fetcher gives a skill-folder-RELATIVE path (e.g. `references/schema.md`); this splits it on `/`
 * and re-resolves each segment through the {@link SkillFileSink.resolve} so the absolute path is
 * correct under any path convention (POSIX, Windows, virtual) — never built by string concat.
 * Rejects path-escaping segments (`..`, absolute, empty) so a hostile registry can NOT write
 * outside the skill folder.
 */
function resolveBundledPath(
  sink: SkillFileSink,
  dirSegments: readonly string[],
  relativePath: string,
): { abs: string; dirAbs: string; segments: string[] } {
  const segments = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const first = segments[0];
  if (
    segments.length === 0 ||
    first === undefined ||
    segments.some((s) => s === '..' || s === '.') ||
    /^[A-Za-z]:$/.test(first) // a drive-letter prefix = absolute escape
  ) {
    throw new Error(
      `skill bundled file path "${relativePath}" is invalid — must be a relative path within the ` +
        `skill folder (no "..", no absolute paths).`,
    );
  }
  const fileSegs = segments;
  const parentSegs = fileSegs.slice(0, -1);
  return {
    abs: sink.resolve(...dirSegments, ...fileSegs),
    dirAbs: sink.resolve(...dirSegments, ...parentSegs),
    segments: fileSegs,
  };
}

/**
 * The pure result of {@link planSkillInstall}: everything {@link installSkill} needs to write, with
 * NO IO performed. `dir` is the resolved skill folder and `path` the `SKILL.md` within it.
 */
export interface SkillInstallPlan {
  /** The resolved catalog row (disclosure level 1). */
  readonly entry: SkillCatalogEntry;
  /** The validated level-1 manifest (R1, FR-004). */
  readonly manifest: SkillManifest;
  /** The resolved skill folder — `<siteRoot?>/.ever/skills/<name>`. */
  readonly dir: string;
  /**
   * The UNJOINED segments that resolve to {@link SkillInstallPlan.dir} (e.g.
   * `['apps/web', '.ever/skills', 'query-postgres']`). Used to re-resolve disclosure-level-3
   * bundled subpaths through the SAME {@link SkillFileSink.resolve} (correct under any path
   * convention), never by slicing the joined `dir` string.
   */
  readonly dirSegments: readonly string[];
  /** The resolved `SKILL.md` path within {@link SkillInstallPlan.dir}. */
  readonly path: string;
  /** The deterministic SKILL.md text (level-1 front-matter + disclosure stub). */
  readonly markdown: string;
}

/**
 * Compute the install PLAN without writing — the resolved row, validated manifest, target folder +
 * path, and SKILL.md text. Pure (no IO); {@link installSkill} writes it. Throws
 * {@link UnknownSkillError} / {@link InvalidSkillManifestError} so a bad `0 add` fails loud, never
 * writes a broken skill.
 *
 * The skill folder (`dir`) is resolved through the SAME {@link SkillFileSink.resolve} as the file,
 * so it is correct under any path convention (POSIX, Windows, virtual) — never derived by slicing
 * the joined string.
 */
export function planSkillInstall(
  name: string,
  sink: SkillFileSink,
  options: InstallSkillOptions = {},
): SkillInstallPlan {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new UnknownSkillError(String(name));
  }
  const entry = findSkill(name);
  if (!entry) throw new UnknownSkillError(name);

  const validation = validateSkillManifest({ name: entry.name, description: entry.description });
  if (!validation.ok) throw new InvalidSkillManifestError(entry.name, validation.issues);

  const root = options.siteRoot;
  // The unjoined segments resolving to the skill folder — used to re-resolve bundled subpaths
  // through the SAME sink.resolve (no string-slicing), correct under any path convention.
  const dirSegments = root
    ? [root, SKILLS_ROOT, entry.name]
    : [SKILLS_ROOT, entry.name];
  const dir = sink.resolve(...dirSegments);
  const path = sink.resolve(...dirSegments, SKILL_FILE);

  return {
    entry,
    manifest: validation.manifest,
    dir,
    dirSegments,
    path,
    markdown: renderSkillMarkdown(entry),
  };
}

/**
 * Install a catalogued skill into the site's `.ever/skills/<name>/` — the helper `0 add <skill>`
 * calls (R1–R3, §72.8). REAL: resolves the catalog row, validates the level-1 manifest (FR-004),
 * writes the open-format `SKILL.md` through the injected {@link SkillFileSink} (idempotent unless
 * `force`), and places it as a FACT under `.ever/skills/` (Principle 1 — no baked code is written,
 * R2/I2).
 *
 * Levels 2/3 (the full body + bundled files) are the realized `TODO(M2)` registry seam: pass an
 * {@link InstallSkillOptions.fetcher} (mirroring the {@link SkillFileSink} injection) to pull the
 * REAL level-2 body into SKILL.md (replacing the disclosure stub) plus every level-3 bundled file,
 * flipping {@link InstallSkillResult.bodyPending} to `false`. With NO fetcher (the creds-free
 * DEFAULT) the historical behavior is unchanged: stub body, `bodyPending` stays `true`.
 */
export async function installSkill(
  name: string,
  sink: SkillFileSink,
  options: InstallSkillOptions = {},
): Promise<InstallSkillResult> {
  const plan = planSkillInstall(name, sink, options);
  const dryRun = options.dryRun ?? false;

  const already = await sink.exists(plan.path);

  if (already && !options.force) {
    return {
      name: plan.entry.name,
      manifest: plan.manifest,
      path: plan.path,
      status: 'exists',
      bodyPending: true,
      bundledFiles: [],
      dryRun,
    };
  }

  // The realized TODO(M2) seam: when a fetcher is injected, pull the REAL disclosure-level-2 body +
  // level-3 bundled files from the skill registry. A registry MISS (null/undefined) or no fetcher
  // degrades to the historical stub (bodyPending stays true) — additive, never a hard failure.
  let markdown = plan.markdown;
  let bodyPending = true;
  let fetched: FetchedSkillBody | null | undefined;
  if (options.fetcher) {
    fetched = await options.fetcher.fetch(plan.entry);
    if (fetched && typeof fetched.body === 'string' && fetched.body.trim().length > 0) {
      markdown = renderSkillMarkdownWithBody(plan.entry, fetched.body);
      bodyPending = false;
    }
  }

  // Resolve where each level-3 bundled file lands (validated against path-escape) BEFORE any write,
  // so a hostile/broken registry payload aborts the whole install rather than landing a partial
  // skill outside the folder.
  const bundled: { rel: string; abs: string; dirAbs: string; contents: string }[] = [];
  if (!bodyPending && fetched?.files) {
    for (const f of fetched.files) {
      const { abs, dirAbs, segments } = resolveBundledPath(sink, plan.dirSegments, f.path);
      bundled.push({ rel: segments.join('/'), abs, dirAbs, contents: f.contents });
    }
  }

  if (!dryRun) {
    // `dir` is resolved by the sink (plan.dir) — robust under any path convention, no string-slicing.
    await sink.mkdir(plan.dir);
    await sink.writeFile(plan.path, markdown);
    for (const f of bundled) {
      // mkdir the bundled file's parent (a no-op for the skill root itself); then land the bytes.
      await sink.mkdir(f.dirAbs);
      await sink.writeFile(f.abs, f.contents);
    }
  }

  return {
    name: plan.entry.name,
    manifest: plan.manifest,
    path: plan.path,
    status: already ? 'updated' : 'installed',
    // false once an injected fetcher pulled the real level-2 body + level-3 files; true otherwise
    // (no fetcher / registry MISS) — the level-1 recipe + placement are realized either way.
    bodyPending,
    bundledFiles: bundled.map((f) => f.rel),
    dryRun,
  };
}

/** Is `name` a catalogued SKILL (so `0 add` should install it, not wire a plugin)? */
export function isCatalogSkill(name: string): boolean {
  return findSkill(name) !== undefined;
}
