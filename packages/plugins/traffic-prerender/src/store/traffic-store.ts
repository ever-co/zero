/**
 * The `.ever/traffic/` write-back STORE (§8.1, FR-003/004/011, research D1/D4) — the repo-IO concern
 * the runtime deliberately leaves to "the kernel/GitProvider".
 *
 * `rollup()` (in @ever-zero/runtime) produces the `TrafficArtifact` OBJECT; PERSISTING it under
 * `.ever/traffic/` as a dated, diffable, git-reviewable file is this store's job (FR-003). It writes
 * BOTH a dated `summary@<date>.json` (the per-cycle artifact whose `git log .ever/traffic/` history
 * shows demand shift release-over-release, FR-004) AND a `latest.json` pointer the build/warm reads
 * (FR-005). The *git commit* itself rides Ever Zero's existing git data-plane — the store only writes the
 * files (NFR-003: this is DATA, never code; baked output lives in `ever.output/`, never here).
 *
 * Reads are CORRUPTION-SAFE: a missing or malformed `latest.json` returns `null` (via the runtime's
 * non-throwing `safeValidateArtifact`) so the build degrades to an empty head and NEVER fails on
 * absent/bad telemetry (D4, FR-009).
 *
 * Mirrors `FsEverStore` (packages/runtime/src/demand/store.ts): an injectable `node:fs/promises` seam
 * so a test needs no real disk, deterministic pretty-printed trailing-newline JSON for clean diffs.
 *
 * Grounding: §8.1, FR-003/004/005/009/011, NFR-003, research D1/D4. Nothing invented.
 */

import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import { safeValidateArtifact, type TrafficArtifact } from "@ever-zero/runtime";

/** The `.ever/traffic/` subdirectory the summaries live under, relative to the `.ever/` root. */
export const TRAFFIC_DIR = "traffic";
/** The `latest.json` pointer name the build/warm reads (the most-recent rollup, FR-005). */
export const LATEST_FILE = "latest.json";
/** The dated-summary filename prefix (`summary@<date>.json`, §76.6). */
export const SUMMARY_PREFIX = "summary@";

/** The result of a {@link TrafficStore.writeSummary}: the two paths written (dated + latest). */
export interface WriteSummaryResult {
  /** Absolute path of the dated `summary@<date>.json` written. */
  path: string;
  /** Absolute path of the `latest.json` pointer written. */
  latestPath: string;
}

/**
 * The `.ever/traffic/` artifact store seam: write a rollup as a dated + latest pair, read the latest
 * (corruption-safe → `null`), and list the dated history. {@link FsTrafficStore} is the creds-free
 * filesystem implementation; the live-Git data-plane is the M2 seam BEHIND this same interface.
 */
export interface TrafficStore {
  /** Write the artifact as `summary@<date>.json` + `latest.json`. `at` overrides the date (tests). */
  writeSummary(artifact: TrafficArtifact, at?: Date): Promise<WriteSummaryResult>;
  /** Read `latest.json`; a missing OR corrupt artifact returns `null` (empty-head fallback, D4). */
  readLatest(): Promise<TrafficArtifact | null>;
  /** The dated `summary@<date>.json` filenames, sorted ascending (the git-diffable history, FR-004). */
  listSummaries(): Promise<string[]>;
}

/** The minimal `node:fs/promises` surface {@link FsTrafficStore} needs — injectable so a test fakes disk. */
export interface TrafficStoreFs {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, encoding: "utf8"): Promise<void>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readdir(path: string): Promise<string[]>;
}

/** The default fs seam: real `node:fs/promises` (no creds; local disk only). */
export const nodeTrafficStoreFs: TrafficStoreFs = {
  mkdir: (path, options) => mkdir(path, options),
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  readFile: (path, encoding) => readFile(path, encoding),
  readdir: (path) => readdir(path),
};

/** Construction options for {@link FsTrafficStore}. */
export interface FsTrafficStoreOptions {
  /** The `.ever/` root the store lays `traffic/` out under (e.g. the repo's `.ever` dir). REQUIRED. */
  everDir: string;
  /** JSON indentation for the written files (default 2; deterministic, diff-friendly). */
  indent?: number;
  /** fs seam override (default real `node:fs/promises`); injectable so a test needs no real disk. */
  fs?: TrafficStoreFs;
}

/**
 * Render an ISO instant into the safe `<date>` token used in the dated filename. We keep the full ISO
 * timestamp (colons replaced with `-` so it is a legal filename on every OS) so two rollups on the same
 * calendar day do not collide AND the lexical sort of the filenames matches chronological order.
 */
export function summaryDateToken(at: Date): string {
  return at.toISOString().replace(/:/g, "-");
}

/** The dated filename for a rollup at `at` (`summary@<iso>.json`). */
export function summaryFileName(at: Date): string {
  return `${SUMMARY_PREFIX}${summaryDateToken(at)}.json`;
}

/** True for a `node:fs` "file/dir not found" (ENOENT) — the not-yet-written state. */
function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as NodeJS.ErrnoException).code === "ENOENT"
  );
}

/**
 * A creds-free, durable {@link TrafficStore} backed by the local filesystem (`node:fs`). It realises
 * the `.ever/traffic/` layout so every rollup is a reviewable, reversible diff (FR-004/011) — no DB,
 * no git creds, no network:
 *
 *   - the dated artifact → `.ever/traffic/summary@<iso>.json` (pretty, trailing-newline JSON);
 *   - the latest pointer → `.ever/traffic/latest.json` (same content, overwritten each rollup).
 *
 * Reads of `latest.json` are corruption-safe: a missing OR schema-invalid file returns `null` (the
 * empty-head fallback, D4) rather than throwing — the build never fails on bad telemetry (FR-009).
 */
export class FsTrafficStore implements TrafficStore {
  private readonly fs: TrafficStoreFs;
  private readonly indent: number;
  private readonly dir: string;
  private readonly latestFile: string;

  constructor(options: FsTrafficStoreOptions) {
    if (typeof options?.everDir !== "string" || options.everDir.length === 0) {
      throw new TypeError(
        "@ever-zero/traffic-prerender: FsTrafficStore requires a non-empty `everDir` (the .ever/ root).",
      );
    }
    this.fs = options.fs ?? nodeTrafficStoreFs;
    this.indent = Number.isFinite(options.indent as number) ? (options.indent as number) : 2;
    this.dir = join(options.everDir, TRAFFIC_DIR);
    this.latestFile = join(this.dir, LATEST_FILE);
  }

  /** The absolute `.ever/traffic/` directory this store writes under (for tests / operator tooling). */
  get trafficDir(): string {
    return this.dir;
  }

  /** The absolute `latest.json` path the build/warm reads. */
  get latestPath(): string {
    return this.latestFile;
  }

  private async writeJsonFile(path: string, value: unknown): Promise<void> {
    await this.fs.mkdir(dirname(path), { recursive: true });
    await this.fs.writeFile(path, `${JSON.stringify(value, null, this.indent)}\n`, "utf8");
  }

  async writeSummary(artifact: TrafficArtifact, at: Date = new Date()): Promise<WriteSummaryResult> {
    const datedPath = join(this.dir, summaryFileName(at));
    // Write the dated artifact (the per-cycle, git-diffable history) THEN the latest pointer the
    // build reads. Both carry the same content so a revert of either file is meaningful (FR-011).
    await this.writeJsonFile(datedPath, artifact);
    await this.writeJsonFile(this.latestFile, artifact);
    return { path: datedPath, latestPath: this.latestFile };
  }

  async readLatest(): Promise<TrafficArtifact | null> {
    let raw: string;
    try {
      raw = await this.fs.readFile(this.latestFile, "utf8");
    } catch (err) {
      if (isNotFound(err)) return null; // no summary committed yet → empty head (D4)
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Corrupt (non-JSON) latest.json → empty head, never a build failure (D4).
      return null;
    }
    // Schema-validate via the runtime's NON-throwing validator: a malformed artifact branches to null.
    const result = safeValidateArtifact(parsed);
    return result.ok ? result.artifact : null;
  }

  async listSummaries(): Promise<string[]> {
    let entries: string[];
    try {
      entries = await this.fs.readdir(this.dir);
    } catch (err) {
      if (isNotFound(err)) return []; // no .ever/traffic/ yet
      throw err;
    }
    // Only the dated summaries (not latest.json), sorted ascending — the ISO token sorts chronologically.
    return entries
      .filter((name) => name.startsWith(SUMMARY_PREFIX) && name.endsWith(".json"))
      .sort();
  }
}
