/**
 * 037 materialize engine — write/commit: the gitignored build cache + the marked committed artifact (T033).
 * @ever-zero/runtime · packages/runtime/src/materialize/materialize-write.ts
 *
 * Role: the write leg of the DRIVE half. The DEFAULT (`commit: false`) writes the gated artifact to a
 * configurable, `ever.output/`-class GITIGNORED build cache (`materialize.output` / `runtime.codegen.outDir`,
 * default {@link DEFAULT_MATERIALIZE_OUTPUT_DIR}) and points the runtime there — NEVER under `.ever/`
 * (the fact namespace, Principle 1). `commit: true` ADDITIONALLY writes a CLEARLY-MARKED generated
 * artifact into the tree — a `@ever-generated` banner, a `dataVersion`/`seed` drift line, a `DO NOT
 * EDIT` note + a `.gitattributes` `linguist-generated` marker — reviewable like a lockfile (Principle
 * 10), NEVER the source of truth (Principle 1); a golden eval is REQUIRED before the commit lands.
 *
 * Bring-your-own-code: the writer REFUSES to overwrite a USER-AUTHORED file (one with no generated
 * banner) — {@link OverwriteUserFileError}; a previously-committed `@ever-generated` file IS
 * regenerable and is overwritten (the banner says so). It also REFUSES to write anything under `.ever/`
 * — {@link WriteUnderEverError}. Writes are idempotent (same artifact → same bytes at the same path).
 *
 * The actual byte emission is a SEAM (`emit(path, bytes)`) the host supplies (the host owns disk; the
 * runtime never opens files itself, Principle 1). Reuses the `@ever-zero/core` `MaterializedArtifact` shape;
 * NO vendor (CON-001). Makes T017, T018 green.
 */

import type { MaterializedArtifact } from "@ever-zero/core";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The default `ever.output/`-class gitignored build-cache dir when none is configured (FR-018). */
export const DEFAULT_MATERIALIZE_OUTPUT_DIR = ".ever-build" as const;

/** The marker line that opens every COMMITTED generated artifact — the discriminator for I5 / FR-020. */
export const GENERATED_BANNER = "// @ever-generated — build artifact, never a fact; regenerated from facts. DO NOT EDIT." as const;

/** The byte-emission seam the host supplies (the runtime never touches the disk itself, Principle 1). */
export type EmitFn = (path: string, bytes: Uint8Array) => void | Promise<void>;

/** Thrown when a write would land under `.ever/` (the fact namespace) — categorically forbidden (I2). */
export class WriteUnderEverError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`materialize: refusing to write "${path}" under .ever/ — generated code is a build artifact, never a fact (Principle 1).`);
    this.name = "WriteUnderEverError";
    this.path = path;
  }
}

/** Thrown when a commit would overwrite a USER-AUTHORED file (no generated banner) — off-limits (I5). */
export class OverwriteUserFileError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`materialize: refusing to overwrite user-authored file "${path}" — it has no @ever-generated banner (bring-your-own-code is never clobbered, FR-025).`);
    this.name = "OverwriteUserFileError";
    this.path = path;
  }
}

/** Options for {@link writeMaterialized}. */
export interface WriteMaterializedOptions {
  /** false (DEFAULT) = cache-only; true = ALSO write a marked committed artifact (golden required). */
  readonly commit: boolean;
  /** The gitignored build-cache dir; default {@link DEFAULT_MATERIALIZE_OUTPUT_DIR}. MUST NOT be under .ever/. */
  readonly outDir?: string;
  /** Where the COMMITTED marked artifact lands (only when `commit`). MUST NOT be under .ever/. */
  readonly commitPath?: string;
  /** Whether the golden eval passed — REQUIRED to be true before a commit lands (FR-019). */
  readonly goldenOk?: boolean;
  /** The CURRENT text at `commitPath`, if a file exists there (so the writer can refuse a user file). */
  readonly existingFileText?: string;
  /** The byte-emission seam (the host writes to disk). */
  readonly emit: EmitFn;
}

/** The outcome of a write — the build-cache path the runtime is pointed at + the optional committed path. */
export interface WriteMaterializedResult {
  /** The gitignored build-cache path (where the runtime is pointed). */
  readonly path: string;
  /** The committed marked-artifact path, when `commit: true`. */
  readonly committedPath?: string;
}

/** True when a path is under the `.ever/` fact namespace (the categorical write ban, I2). */
function isUnderEver(path: string): boolean {
  const norm = path.replace(/\\/g, "/");
  return norm === ".ever" || norm.startsWith(".ever/") || norm.includes("/.ever/");
}

/** Join an `outDir` and a target-relative artifact path into the build-cache path. */
export function buildCachePathFor(artifactPath: string, outDir: string): string {
  const dir = outDir.replace(/\/+$/, "");
  return `${dir}/${artifactPath}`;
}

/** The `.gitattributes` line that marks an output dir `linguist-generated` (derived output, not source). */
export function gitattributesEntry(outDir: string): string {
  const dir = outDir.replace(/\/+$/, "");
  return `${dir}/**            -diff linguist-generated`;
}

/** True when a file's text opens with (or carries) the {@link GENERATED_BANNER} → a regenerable artifact. */
export function isGeneratedArtifact(text: string): boolean {
  return text.includes(GENERATED_BANNER);
}

/**
 * Wrap an artifact's bytes in the COMMITTED marker header — the `@ever-generated` banner, the
 * provenance drift line (`dataVersion`/`seed`/`path`/`generator`), the source-facts line, and a
 * DO-NOT-EDIT note (regenerated on `dataVersion` change). This is what makes a committed artifact
 * reviewable like a lockfile and self-describing for `0 why` + drift detection (FR-019).
 */
export function markedArtifactBytes(artifact: MaterializedArtifact, committedPath: string): Uint8Array {
  const p = artifact.provenance;
  const header = [
    GENERATED_BANNER,
    `// @ever-provenance target=${p.target} artifact=${committedPath}`,
    `// @ever-drift dataVersion=${p.dataVersion} seed=${p.seed} path=${p.path} generator=${p.generator}`,
    `// @ever-source ${p.sourceFacts.join(", ")}`,
    `// DO NOT EDIT — regenerated from facts on dataVersion change (0 why ${committedPath}).`,
    "",
  ].join("\n");
  const body = decoder.decode(artifact.bytes);
  return encoder.encode(`${header}\n${body.endsWith("\n") ? body : `${body}\n`}`);
}

/**
 * Write a gated artifact. ALWAYS writes the gitignored build-cache copy (the runtime is pointed there);
 * when `commit: true` ALSO writes a marked committed artifact (golden required; never over a user file;
 * never under `.ever/`). Idempotent: the same artifact → the same bytes at the same path.
 */
export async function writeMaterialized(
  artifact: MaterializedArtifact,
  options: WriteMaterializedOptions,
): Promise<WriteMaterializedResult> {
  const outDir = options.outDir ?? DEFAULT_MATERIALIZE_OUTPUT_DIR;
  if (isUnderEver(outDir)) throw new WriteUnderEverError(buildCachePathFor(artifact.path, outDir));

  const cachePath = buildCachePathFor(artifact.path, outDir);
  if (isUnderEver(cachePath)) throw new WriteUnderEverError(cachePath);

  // The cache-only build artifact is disposable + unreviewed → NO banner (it is not a committed file).
  // TODO(NEEDS-CLARIFICATION, spec.md Clarifications "Build-cache eviction policy"): the build cache is
  //   keyed per `(target, dataVersion, seed, artifactPath)` and SNAPSHOTS ACCUMULATE as facts evolve
  //   (every dataVersion that ever materialized leaves an entry under `outDir`). The eviction/retention
  //   policy for stale snapshots — a size cap, a max age, keep-last-N per artifact, or none (GC handled
  //   by the host) — is NOT specified and is deferred to the plan. Today this writer only WRITES;
  //   it never prunes. When pinned, the prune hook belongs here (write-then-evict) or in a host sweep.
  await options.emit(cachePath, artifact.bytes.slice());

  if (!options.commit) {
    return { path: cachePath };
  }

  // --- commit: true — the marked, reviewable artifact ---
  const commitPath = options.commitPath ?? cachePath;
  if (isUnderEver(commitPath)) throw new WriteUnderEverError(commitPath);
  if (options.goldenOk !== true) {
    throw new Error(`materialize: refusing to commit "${commitPath}" — the golden eval is REQUIRED before a commit lands (FR-019).`);
  }
  // Bring-your-own-code: an existing file with NO banner is user-authored and off-limits.
  if (options.existingFileText !== undefined && !isGeneratedArtifact(options.existingFileText)) {
    throw new OverwriteUserFileError(commitPath);
  }

  await options.emit(commitPath, markedArtifactBytes(artifact, commitPath));
  return { path: cachePath, committedPath: commitPath };
}
