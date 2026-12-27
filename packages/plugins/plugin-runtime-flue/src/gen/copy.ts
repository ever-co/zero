/**
 * @ever-zero/plugin-runtime-flue · gen/copy.ts — VERBATIM copy (skills + user-authored tools).
 *
 * Role (044, FR-007): copy each Agent-Skills `SKILL.md` byte-for-byte into the `skills/<n>/SKILL.md`
 *   slot (never generated / AI-touched / schema-transformed) and copy user-authored `tools/*.ts`
 *   as-is. Refuse to overwrite ANY user-authored file (`copy` is a hard zero-translation guarantee;
 *   data-model §4 — `copy` may NEVER upgrade to `ai`). A copied `SKILL.md` is not gated as code.
 *
 * Implemented (T022). Pure + deterministic.
 */

/** One verbatim copy unit: the source bytes and the target-relative output path. */
export interface CopyUnit {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/**
 * Copy a `SKILL.md` (or asset / user-authored module) byte-for-byte to its target slot. The bytes are
 * defensively COPIED (a fresh `Uint8Array`) so a later mutation of the source buffer can never alter
 * the materialized artifact — but the CONTENT is identical to the source (zero translation).
 */
export function copyVerbatim(source: Uint8Array, targetPath: string): CopyUnit {
  return { path: targetPath, bytes: Uint8Array.from(source) };
}

/** Options for {@link copyUserToolGuarded}: whether the target already exists (a user-authored file). */
export interface GuardedCopyOptions {
  /** True when the target path already holds a user-authored file — copy MUST refuse to clobber it. */
  readonly exists: boolean;
}

/**
 * Copy a user-authored `tools/*.ts` ONLY when its target does not already exist. If a user-authored
 * file is present at the target, throw rather than overwrite it — the LOAD-BEARING invariant that
 * materialization NEVER overwrites a user file (the data repo is the source of truth; P1/P10).
 */
export function copyUserToolGuarded(
  source: Uint8Array,
  targetPath: string,
  opts: GuardedCopyOptions,
): CopyUnit {
  if (opts.exists) {
    throw new Error(
      `@ever-zero/plugin-runtime-flue: refusing to overwrite the user-authored file "${targetPath}". ` +
        "`copy` is a hard zero-translation guarantee — materialization never clobbers a user file.",
    );
  }
  return copyVerbatim(source, targetPath);
}
