/**
 * The committed `.ever/` store seam + an in-memory default AND a real filesystem-backed store (028,
 * §14 / FR-014).
 *
 * The self-building synthesis pipeline reads/writes the route manifest, the demand ledger, and the
 * append-only content-gap log as `.ever/` DATA (Principle 1, FR-014). Two creds-free implementations
 * ship here:
 *
 *   - {@link InMemoryEverStore} — holds the latest manifest + ledger and an append-only gap log in
 *     process. The default for tests and the offline pass before any durable store is wired.
 *   - {@link FsEverStore} — a DURABLE store that lays the `.ever/` data out on the local filesystem
 *     via `node:fs` (no DB, no git creds, no network — CON-001/NFR-006). Every write survives the
 *     process: the manifest at `.ever/routes/manifest.json`, the ledger at `.ever/demand/ledger.json`,
 *     and each gap appended as JSON-lines at `.ever/gaps/gaps.jsonl`. A git-tracked `.ever/` makes
 *     each change a reviewable, reversible diff (FR-010, FR-014) — a bad batch is a revert.
 *
 * The live-Git data-plane store (`@ever-zero/git-*`, clone → write → commit → PR) is the M2 seam BEHIND
 * this same {@link EverStore} interface; wiring it in does not change the interface.
 *
 * NFR-006: these are OFFLINE reads/writes of committed data — never a production DB on the request path.
 */

import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { ContentGap, DemandLedger, RouteManifest } from './contracts.js';

/**
 * The committed `.ever/` store: the route manifest, the demand ledger, and the content-gap log. The
 * synthesis pipeline reads/writes through this seam; {@link InMemoryEverStore} and {@link FsEverStore}
 * are the two creds-free implementations shipped here (the live-Git data-plane is the M2 seam).
 *
 * NOTE: this mirrors the `EverStore` shape `@ever-zero/plugin-self-building` declares (the M0 seam pattern);
 * a real deploy resolves ONE store and both packages line up field-for-field.
 */
export interface EverStore {
  /** The current committed route manifest, or `undefined` when none has been committed yet. */
  readManifest(): Promise<RouteManifest | undefined>;
  /** Commit (replace) the route manifest. */
  writeManifest(manifest: RouteManifest): Promise<void>;
  /** The current committed demand ledger, or `undefined` when none has been committed yet. */
  readLedger(): Promise<DemandLedger | undefined>;
  /** Commit (replace) the demand ledger. */
  writeLedger(ledger: DemandLedger): Promise<void>;
  /** Append one content gap to the append-only gap log (the anti-thin-content surface, FR-007). */
  appendGap(gap: ContentGap): Promise<void>;
}

/**
 * An in-memory {@link EverStore}. Holds the latest manifest + ledger and an append-only gap log.
 * The default for tests and the offline pass before a durable store is wired — its data does NOT
 * survive the process (use {@link FsEverStore} for durability).
 */
export class InMemoryEverStore implements EverStore {
  private manifest: RouteManifest | undefined;
  private ledger: DemandLedger | undefined;
  private readonly gaps: ContentGap[] = [];

  constructor(seed?: { manifest?: RouteManifest; ledger?: DemandLedger }) {
    this.manifest = seed?.manifest;
    this.ledger = seed?.ledger;
  }

  async readManifest(): Promise<RouteManifest | undefined> {
    return this.manifest;
  }

  async writeManifest(manifest: RouteManifest): Promise<void> {
    this.manifest = manifest;
  }

  async readLedger(): Promise<DemandLedger | undefined> {
    return this.ledger;
  }

  async writeLedger(ledger: DemandLedger): Promise<void> {
    this.ledger = ledger;
  }

  async appendGap(gap: ContentGap): Promise<void> {
    this.gaps.push(gap);
  }

  /**
   * Read the logged content gaps (for tests / the operator's gap surface). Not part of the seam.
   * Returns a defensive COPY so a caller can never mutate the store's append-only gap log in place.
   */
  listGaps(): readonly ContentGap[] {
    return [...this.gaps];
  }
}

/** The minimal `node:fs/promises` surface {@link FsEverStore} needs — injectable so a test can fake disk. */
export interface FsEverStoreFs {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  appendFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

/** The default fs seam: real `node:fs/promises` (no creds; local disk only). */
export const nodeFsEverStore: FsEverStoreFs = {
  mkdir: (path, options) => mkdir(path, options),
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  appendFile: (path, data, encoding) => appendFile(path, data, encoding),
  readFile: (path, encoding) => readFile(path, encoding),
};

/** Construction options for {@link FsEverStore} — the `.ever/` root + the layout paths within it. */
export interface FsEverStoreOptions {
  /** The `.ever/` root the store lays its data out under (e.g. the repo's `.ever` dir). REQUIRED. */
  everDir: string;
  /** Where the route manifest lives, relative to `everDir`. Default `routes/manifest.json` (§14). */
  manifestPath?: string;
  /** Where the demand ledger lives, relative to `everDir`. Default `demand/ledger.json` (§8.1). */
  ledgerPath?: string;
  /** Where gaps are appended (JSON-lines), relative to `everDir`. Default `gaps/gaps.jsonl` (FR-007). */
  gapsPath?: string;
  /** JSON indentation for the manifest/ledger files (default 2; deterministic, diff-friendly). */
  indent?: number;
  /** fs seam override (default real `node:fs/promises`); injectable so a test needs no real disk. */
  fs?: FsEverStoreFs;
}

/**
 * A DURABLE, creds-free {@link EverStore} backed by the local filesystem (`node:fs`). It realizes the
 * §14 `.ever/` data layout so every committed change SURVIVES the process and is a reviewable,
 * reversible diff (FR-010, FR-014) — without any DB, git creds, or network (CON-001, NFR-006):
 *
 *   - the route manifest → `.ever/routes/manifest.json` (pretty-printed, trailing-newline JSON);
 *   - the demand ledger  → `.ever/demand/ledger.json` (same);
 *   - each content gap   → APPENDED to `.ever/gaps/gaps.jsonl` as one JSON object per line (the
 *     append-only gap log; the request path never rewrites prior gaps).
 *
 * Reads tolerate a not-yet-written file (a missing manifest/ledger reads as `undefined`, the
 * not-yet-committed state). The live-Git data-plane store is the M2 seam BEHIND this interface.
 */
export class FsEverStore implements EverStore {
  private readonly fs: FsEverStoreFs;
  private readonly indent: number;
  private readonly manifestFile: string;
  private readonly ledgerFile: string;
  private readonly gapsFile: string;

  constructor(options: FsEverStoreOptions) {
    if (typeof options?.everDir !== 'string' || options.everDir.length === 0) {
      throw new TypeError(
        '@ever-zero/runtime: FsEverStore requires a non-empty `everDir` (the .ever/ root to lay data out under).',
      );
    }
    this.fs = options.fs ?? nodeFsEverStore;
    this.indent = Number.isFinite(options.indent as number) ? (options.indent as number) : 2;
    this.manifestFile = join(options.everDir, options.manifestPath ?? join('routes', 'manifest.json'));
    this.ledgerFile = join(options.everDir, options.ledgerPath ?? join('demand', 'ledger.json'));
    this.gapsFile = join(options.everDir, options.gapsPath ?? join('gaps', 'gaps.jsonl'));
  }

  /** The absolute path the manifest is read from / written to (for tests / operator tooling). */
  get manifestPath(): string {
    return this.manifestFile;
  }

  /** The absolute path the ledger is read from / written to. */
  get ledgerPath(): string {
    return this.ledgerFile;
  }

  /** The absolute path the gap log is appended to. */
  get gapsPath(): string {
    return this.gapsFile;
  }

  private async writeJsonFile(path: string, value: unknown): Promise<void> {
    await this.fs.mkdir(dirname(path), { recursive: true });
    await this.fs.writeFile(path, `${JSON.stringify(value, null, this.indent)}\n`, 'utf8');
  }

  private async readJsonFile<T>(path: string): Promise<T | undefined> {
    let raw: string;
    try {
      raw = await this.fs.readFile(path, 'utf8');
    } catch (err) {
      // A not-yet-written file is the not-yet-committed state, not an error.
      if (isNotFound(err)) return undefined;
      throw err;
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) return undefined;
    return JSON.parse(trimmed) as T;
  }

  async readManifest(): Promise<RouteManifest | undefined> {
    return this.readJsonFile<RouteManifest>(this.manifestFile);
  }

  async writeManifest(manifest: RouteManifest): Promise<void> {
    await this.writeJsonFile(this.manifestFile, manifest);
  }

  async readLedger(): Promise<DemandLedger | undefined> {
    return this.readJsonFile<DemandLedger>(this.ledgerFile);
  }

  async writeLedger(ledger: DemandLedger): Promise<void> {
    await this.writeJsonFile(this.ledgerFile, ledger);
  }

  async appendGap(gap: ContentGap): Promise<void> {
    // Append-only: one JSON object per line (JSON-lines). Prior gaps are never rewritten (FR-007).
    await this.fs.mkdir(dirname(this.gapsFile), { recursive: true });
    await this.fs.appendFile(this.gapsFile, `${JSON.stringify(gap)}\n`, 'utf8');
  }

  /**
   * Read back the append-only content-gap log from disk (for tests / the operator's gap surface).
   * Parses the JSON-lines file; a not-yet-written log reads as an empty array. Not part of the seam.
   */
  async listGaps(): Promise<ContentGap[]> {
    let raw: string;
    try {
      raw = await this.fs.readFile(this.gapsFile, 'utf8');
    } catch (err) {
      if (isNotFound(err)) return [];
      throw err;
    }
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ContentGap);
  }
}

/** True for a `node:fs` "file not found" error (ENOENT) — the not-yet-committed state. */
function isNotFound(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}
