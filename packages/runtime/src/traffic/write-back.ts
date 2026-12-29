/**
 * Traffic write-back (§8.1, FR-003/004/011, NFR-003): lower a {@link TrafficArtifact} to a
 * commit the data-plane writes into `.ever/traffic/`, and read a committed artifact back.
 *
 * `rollup()` (rollup.ts) produces the artifact OBJECT only; its JSDoc punts the WRITE to "the
 * kernel." This module is the missing pure lowering + the committed-read helper that make the
 * write-back implementable WITHOUT the runtime importing a git vendor (Constitution P8, NFR-002):
 *
 *   - {@link artifactToCommit} turns a `TrafficArtifact` into a `CommitInput` whose single
 *     `CommitFile` is the artifact serialized to DETERMINISTIC JSON (the rollup already sorts
 *     routes by path, so two rollups of the same recorder produce BYTE-IDENTICAL files — diffable,
 *     FR-004). The commit is FACTS-ONLY (one JSON file under `.ever/traffic/`, never code — NFR-003,
 *     Principle 1), and the message is reproducible from the artifact's `generatedAt`.
 *   - {@link readCommittedArtifact} parses + STRICT-validates a committed file (bytes or string),
 *     returning a discriminated result so a corrupt/foreign file degrades to an empty head instead
 *     of throwing (the spec's resolved D4 edge case, FR-009).
 *
 * The COMMIT itself rides whatever the host already has: a caller passes a {@link CommitPort} — e.g.
 * `IsomorphicDataPlane.commit` from `@ever-zero/git-generic`, or any `git-*` adapter's `commit()`. The
 * port shape below is STRUCTURALLY byte-compatible with `@ever-zero/git-core`'s `CommitInput`/`CommitFile`/
 * `CommitResult` (contract.ts) — mirrored here (the M0 seam pattern the background-tail uses) so the
 * foundational runtime stays decoupled from the adapter package while any real adapter satisfies it.
 *
 * Grounding: §8.1, FR-003/004/009/011, NFR-002/003, Constitution P1/P8. Nothing invented.
 */

import { StrictTrafficArtifactSchema, safeValidateArtifact } from "./rollup.js";
import type { TrafficArtifact } from "../types.js";
import type { z } from "zod";

// ---------------------------------------------------------------------------
// The commit PORT — structurally byte-compatible with @ever-zero/git-core (NFR-002).
// ---------------------------------------------------------------------------

/**
 * One file in a {@link CommitInput}: a write (`{ path, bytes }`) or a deletion (`{ path, delete }`).
 * Byte-identical to `@ever-zero/git-core`'s `CommitFile`. Mirrored (not imported) to keep the foundational
 * runtime free of an adapter dependency (M0 seam pattern); any `git-*` adapter's value is assignable.
 */
export type CommitFile =
  | { path: string; bytes: Uint8Array }
  | { path: string; delete: true };

/**
 * A commit MUST contain ONLY facts — never code or generated artifacts (FR-022, Principle 1).
 * Byte-identical to `@ever-zero/git-core`'s `CommitInput`.
 */
export interface CommitInput {
  readonly files: readonly CommitFile[];
  readonly message: string;
  readonly author: { name: string; email: string };
  readonly branch?: string;
}

/** The data-version a commit produced — byte-identical to `@ever-zero/git-core`'s `DataVersion`. */
export interface CommitDataVersion {
  readonly ref: string;
  readonly hash: string;
}

/** A commit's result — byte-identical to `@ever-zero/git-core`'s `CommitResult`. */
export interface CommitResult {
  readonly sha: string;
  readonly dataVersion: CommitDataVersion;
}

/**
 * The capability the runtime needs to persist the artifact: commit a {@link CommitInput} and return a
 * {@link CommitResult}. Any `git-*` adapter's `commit(input)` satisfies this structurally — the
 * runtime never names a vendor (Constitution P8). The host wires it (mirroring how `warm` takes its
 * manifest), so a serverless/edge/Node target swaps the backend without touching the runtime.
 */
export type CommitPort = (input: CommitInput) => Promise<CommitResult>;

// ---------------------------------------------------------------------------
// Defaults — the committed path, author, and message (reproducible, FR-004).
// ---------------------------------------------------------------------------

/** The default `.ever/traffic/` directory the artifact is committed under (§8.1, §76.6). */
export const DEFAULT_TRAFFIC_DIR = ".ever/traffic/";

/** The default artifact filename the build/warm reads (the most-recent committed rollup, FR-005). */
export const DEFAULT_TRAFFIC_FILE = "rollup.json";

/** The default committer identity for a facts-only traffic commit (overridable per call). */
export const DEFAULT_TRAFFIC_AUTHOR = { name: "ever", email: "ever@localhost" } as const;

/** Options for {@link artifactToCommit} (all optional; the defaults are deterministic, FR-004). */
export interface ArtifactToCommitOptions {
  /**
   * The directory the artifact file is written under. Defaults to {@link DEFAULT_TRAFFIC_DIR}. Pass
   * `config.trafficArtifactPath` here to honor a deployment's configured location (§8.1, runtime.ts:74).
   * Trailing/leading slashes are normalized so `.ever/traffic` and `.ever/traffic/` are equivalent.
   */
  dir?: string;
  /** The artifact filename within {@link ArtifactToCommitOptions.dir}. Defaults to {@link DEFAULT_TRAFFIC_FILE}. */
  file?: string;
  /** A full path override (e.g. `.ever/traffic/summary@<date>.json`); wins over `dir`+`file` when set. */
  path?: string;
  /** The commit author. Defaults to {@link DEFAULT_TRAFFIC_AUTHOR}. */
  author?: { name: string; email: string };
  /** The commit branch (when the data-plane targets a specific branch). Omitted by default. */
  branch?: string;
  /** JSON indentation for the written file (default 2; deterministic, diff-friendly). */
  indent?: number;
  /** Override the commit message (default is reproducible from the artifact's `generatedAt`, FR-004). */
  message?: string;
}

/** Join a dir + file into a forward-slashed repo-relative path (handles trailing/leading slashes). */
function joinRepoPath(dir: string, file: string): string {
  const cleanDir = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  const cleanFile = file.replace(/\\/g, "/").replace(/^\/+/, "");
  return cleanDir.length === 0 ? cleanFile : `${cleanDir}/${cleanFile}`;
}

/**
 * Serialize an artifact to the deterministic, trailing-newline JSON the committed file carries. The
 * rollup already sorts routes by path, so two rollups of the same recorder produce IDENTICAL bytes —
 * the file is diffable and reproducible (FR-004). Exported for tests / operator tooling.
 */
export function serializeArtifact(artifact: TrafficArtifact, indent = 2): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(artifact, null, indent)}\n`);
}

/** The default reproducible commit message for a rollup at `generatedAt` (FR-004). */
export function trafficCommitMessage(artifact: TrafficArtifact): string {
  return `chore(traffic): roll up demand ${artifact.generatedAt}`;
}

/**
 * Lower a {@link TrafficArtifact} into a facts-only {@link CommitInput} the data-plane writes into
 * `.ever/traffic/`. The single file is the artifact serialized to deterministic JSON (FR-004); the
 * message is reproducible from `generatedAt`; the commit carries NO code (one JSON fact file, NFR-003,
 * Principle 1). PURE — no IO, no clock — so it is trivially testable + byte-stable.
 */
export function artifactToCommit(
  artifact: TrafficArtifact,
  options: ArtifactToCommitOptions = {},
): CommitInput {
  const path =
    options.path ??
    joinRepoPath(options.dir ?? DEFAULT_TRAFFIC_DIR, options.file ?? DEFAULT_TRAFFIC_FILE);
  const bytes = serializeArtifact(artifact, options.indent ?? 2);
  const input: CommitInput = {
    files: [{ path, bytes }],
    message: options.message ?? trafficCommitMessage(artifact),
    author: options.author ?? { ...DEFAULT_TRAFFIC_AUTHOR },
    ...(options.branch !== undefined ? { branch: options.branch } : {}),
  };
  return input;
}

// ---------------------------------------------------------------------------
// The committed-read helper (FR-009, D4 corruption-safe).
// ---------------------------------------------------------------------------

/** The result of reading a committed artifact: the validated artifact, or a typed degradation. */
export type ReadCommittedResult =
  | { ok: true; artifact: TrafficArtifact }
  | { ok: false; reason: "not-json" | "schema-invalid"; error?: z.ZodError };

/** Decode a committed artifact's raw bytes/string to a JSON value, or report it is not JSON. */
function parseJson(source: Uint8Array | string): { ok: true; value: unknown } | { ok: false } {
  const text = typeof source === "string" ? source : new TextDecoder().decode(source);
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/**
 * Read a committed `.ever/traffic/` artifact from its raw bytes or string contents and STRICT-validate
 * it (ISO date-times required) via {@link safeValidateArtifact}. Corruption-safe: a non-JSON or
 * schema-invalid file returns a typed `{ ok: false }` rather than throwing — the prebaker degrades to
 * an empty head and NEVER fails on a bad/foreign artifact (the spec's resolved D4, FR-009).
 *
 * @param source the committed file's bytes (e.g. from `readBlob`) or its decoded string contents
 */
export function readCommittedArtifact(source: Uint8Array | string): ReadCommittedResult {
  const parsed = parseJson(source);
  if (!parsed.ok) return { ok: false, reason: "not-json" };
  const result = safeValidateArtifact(parsed.value, StrictTrafficArtifactSchema);
  return result.ok
    ? { ok: true, artifact: result.artifact }
    : { ok: false, reason: "schema-invalid", error: result.error };
}

/** The empty head an absent/corrupt artifact degrades to (D4). A stamped, schema-valid empty rollup. */
export function emptyArtifact(version = "1", at: string = new Date(0).toISOString()): TrafficArtifact {
  return { version, generatedAt: at, routes: [] };
}

// ---------------------------------------------------------------------------
// The committed warm SOURCE — what `Runtime.warm({ source })` reads from (FR-005/009/025).
// ---------------------------------------------------------------------------

/**
 * A committed artifact source the prebaker may warm from instead of the in-process recorder (FR-005).
 * Every variant is the COMMITTED `.ever/traffic/` artifact — never a live DB (the {@link assertCommittedOnly}
 * guard in the runtime refuses a `postgres://`/`db://` string, FR-009/025):
 *   - `{ file }`   — a filesystem path (optionally a `file://` URL) read via an injected/default reader;
 *   - `{ url }`    — a URL string passed THROUGH the no-DB guard (a `file://` passes; a DB URL throws);
 *   - `{ bytes }`  — the already-read committed file bytes (e.g. from a git `readBlob`) — no fs, no guard;
 *   - `{ contents }` — the already-read committed file string contents — no fs, no guard.
 */
export type WarmSource =
  | { file: string }
  | { url: string }
  | { bytes: Uint8Array }
  | { contents: string };

/** The minimal file-read seam {@link resolveWarmSource} needs for a `{ file }` source (injectable). */
export type WarmFileReader = (path: string) => Promise<Uint8Array | string>;

/** Decode a local file URL once. Plain paths may contain literal percent signs. */
export function fileUrlToPath(source: string): string {
  if (!source.startsWith("file://")) return source;
  let pathname: string;
  try {
    pathname = new URL(source).pathname;
  } catch {
    return source.slice("file://".length);
  }
  // URL.pathname keeps percent escapes. Decoding must not introduce new path boundaries.
  if (/%(?:2f|5c|00)/i.test(pathname)) throw new TypeError("Invalid file URL path");
  const path = decodeURIComponent(pathname);
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}

/** The default `{ file }` reader: lazy `node:fs/promises` (only loaded when a file source is used). */
const defaultWarmFileReader: WarmFileReader = async (path) => {
  const { readFile } = await import("node:fs/promises");
  return readFile(path);
};

/**
 * Resolve a {@link WarmSource} to a validated {@link TrafficArtifact}. The DB guard runs FIRST for the
 * string-bearing variants ({@link assertCommittedOnly} via the injected `assertSource`): a `postgres://`
 * etc. throws BEFORE any read (FR-009/025). A corrupt/foreign committed file degrades to {@link emptyArtifact}
 * (never a throw — the empty-head fallback, D4/FR-009). Returns the artifact + whether it degraded.
 *
 * @param source the committed artifact source
 * @param deps   `assertSource` (the no-DB guard) + an optional file `read` seam (default node:fs)
 */
export async function resolveWarmSource(
  source: WarmSource,
  deps: { assertSource: (s: string) => void; read?: WarmFileReader },
): Promise<{ artifact: TrafficArtifact; degraded: boolean }> {
  const read = deps.read ?? defaultWarmFileReader;

  // string sources go through the no-DB guard first (a file:// passes; a DB URL throws — FR-009/025).
  if ("url" in source) {
    deps.assertSource(source.url);
    const raw = await read(fileUrlToPath(source.url));
    return finalize(readCommittedArtifact(raw));
  }
  if ("file" in source) {
    deps.assertSource(source.file);
    const raw = await read(fileUrlToPath(source.file));
    return finalize(readCommittedArtifact(raw));
  }
  // pre-read bytes/contents: already a committed artifact in hand — no path, no fs, no guard needed.
  if ("bytes" in source) return finalize(readCommittedArtifact(source.bytes));
  return finalize(readCommittedArtifact(source.contents));
}

/** Map a {@link ReadCommittedResult} to the resolve outcome, degrading a bad artifact to empty (D4). */
function finalize(result: ReadCommittedResult): { artifact: TrafficArtifact; degraded: boolean } {
  return result.ok
    ? { artifact: result.artifact, degraded: false }
    : { artifact: emptyArtifact(), degraded: true };
}
