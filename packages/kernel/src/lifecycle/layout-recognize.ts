/**
 * The IO-bound, read-only layout recognizer — `LayoutResolver.detect` (036-agent-layout-recognition;
 * T030/T033/T028/T011/T022/T023/T025/T050).
 *
 * Role: perform the ONE read-only scan of a repository `root` that recognizes which of the three
 * generic conventions are present AS-IS — `ever` (the `.ever/` tree, the default, never plugin-gated),
 * `repo-root` (the `agent.yaml` + `SOUL.md` pair, never plugin-gated), and `filesystem` (an `agent/`
 * subtree with an entry module, recognized ONLY when a runtime plugin is enabled, OSS-only default) —
 * gather the per-concept candidate `Location`s each present convention provides on disk, and fold
 * them through the PURE @ever-zero/core assembler (`assembleProjectLayout`) into a frozen `ProjectLayout`.
 *
 * This unit lives in @ever-zero/kernel — NOT @ever-zero/core — precisely because @ever-zero/core is IO-free by
 * design (Constitution Principle 8; core ships only the pure token + types + precedence/merge/
 * assembler). The kernel already does fs IO under `src/discovery/{discover,manifest,schema}.ts`; the
 * read-only fs walk belongs here, mirroring that precedent and the 035 resolve-at-boot precedent
 * (`lifecycle/resolve-runtime.ts`).
 *
 * LOAD-BEARING READ-ONLY INVARIANT (FR — recognition never moves/renames/converts a file; P9 — the
 * strictest least-privilege posture in the system, `layoutResolverCapability`: read `<root>/**`,
 * write/net/secrets empty): every fs call below is a read (`access`/`stat`/`readdir`/`readFile`); the
 * recognizer NEVER writes, renames, or deletes, and NEVER executes a recognized hook/skill/entry
 * module — content is read as DATA only. The before/after directory-hash test proves byte-identity.
 *
 * runtimePluginEnabled is a plain boolean input the kernel passes (derived at boot from whether a
 * `runtime:` selection/plugin is present), NOT a RuntimeRegistry dependency — this avoids a
 * boot-ordering cycle (layout resolves EARLY in boot, before provider/runtime selection).
 *
 * NATIVE spec => GENERIC phrasing only (no product names). Additive: produces a `ProjectLayout` view
 * on top of the existing single-path `KernelOptions.root`; replaces nothing (CON-001).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/layout-recognize.ts
 */

import { access, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  assembleProjectLayout,
  conceptPath,
  LAYOUT_CONVENTIONS,
  LAYOUT_CONCEPTS,
  type Concept,
  type Convention,
  type DetectOptions,
  type DetectResult,
  type LayoutLocation,
  type LayoutResolver,
  type LayoutScan,
} from '@ever-zero/core';

/** Does `absPath` exist (read-only probe)? Any access error (incl. ENOENT) ⇒ absent. */
async function exists(absPath: string): Promise<boolean> {
  try {
    await access(absPath);
    return true;
  } catch {
    return false;
  }
}

/** Is `absPath` an existing directory (read-only stat)? Absent / non-dir ⇒ false. */
async function isDir(absPath: string): Promise<boolean> {
  try {
    return (await stat(absPath)).isDirectory();
  } catch {
    return false;
  }
}

/** Does directory `absDir` contain at least one immediate entry (read-only)? */
async function dirHasEntries(absDir: string): Promise<boolean> {
  try {
    return (await readdir(absDir)).length > 0;
  } catch {
    return false;
  }
}

/**
 * Recognize which conventions are present on disk (AS-IS), gating `filesystem` on the runtime-plugin
 * signal. Pure read-only fingerprints:
 *   - `ever`       a `.ever/` directory exists (never plugin-gated; the default).
 *   - `repo-root`  BOTH `agent.yaml` AND `SOUL.md` exist at the root (a lone `SOUL.md` is only a
 *                  Ever Zero instructions input, never a repo-root layout — research Decision 7).
 *   - `filesystem` an `agent/` directory with an entry module exists, AND a runtime plugin is
 *                  enabled (OSS-only default — research Decision 8).
 */
async function detectConventions(
  root: string,
  runtimePluginEnabled: boolean,
): Promise<Convention[]> {
  const detected: Convention[] = [];

  if (await isDir(join(root, '.ever'))) detected.push('ever');

  const hasManifest = await exists(join(root, 'agent.yaml'));
  const hasSoul = await exists(join(root, 'SOUL.md'));
  if (hasManifest && hasSoul) detected.push('repo-root');

  if (runtimePluginEnabled) {
    const agentDir = join(root, 'agent');
    if ((await isDir(agentDir)) && (await dirHasEntries(agentDir))) {
      detected.push('filesystem');
    }
  }

  // Stable, precedence-ordered (ever < repo-root < filesystem) so detection never depends on
  // probe order — mirrors the deterministic-output discipline of the pure layer.
  return LAYOUT_CONVENTIONS.filter((c) => detected.includes(c));
}

/**
 * Probe whether a convention's candidate fact-path for `concept` exists on disk, returning a
 * `'detected'` `Location` when it does (a folder path ending in `/`, or a file). `undefined` when
 * the convention does not define the concept or the path is absent. Pure read-only existence check.
 */
async function probeConcept(
  root: string,
  convention: Convention,
  concept: Concept,
): Promise<LayoutLocation | undefined> {
  const relPath = conceptPath(convention, concept);
  if (relPath === undefined) return undefined;
  // A trailing-slash path is a directory; otherwise a file. We accept either kind of existence —
  // the existence of the named entry is the recognition signal (FR — recognize present locations).
  const abs = join(root, relPath);
  if (!(await exists(abs))) return undefined;
  return { convention, path: relPath, source: 'detected' };
}

/**
 * Gather every present convention's candidate `Location`s per concept into a `LayoutScan` — the
 * in-memory recognition input the PURE assembler folds (merge → precedence → frozen view). One scan
 * over the closed concept × convention matrix; only on-disk-present candidates are recorded.
 */
async function buildScan(
  root: string,
  detected: readonly Convention[],
): Promise<LayoutScan> {
  const candidates: { [K in Concept]?: LayoutLocation[] } = {};
  for (const concept of LAYOUT_CONCEPTS) {
    const locs: LayoutLocation[] = [];
    for (const convention of detected) {
      const loc = await probeConcept(root, convention, concept);
      if (loc !== undefined) locs.push(loc);
    }
    if (locs.length > 0) candidates[concept] = locs;
  }
  return { root, detected, candidates };
}

/**
 * Recognize the layout of a repository `root` (read-only) and assemble the frozen `ProjectLayout`
 * + the `DetectResult` (root, every convention found AS-IS, the precedence/override-applied chosen
 * view). The host-parsed `ever.yml layout:` overrides (tier-1 config) are passed through to the pure
 * assembler; `runtimePluginEnabled` (default `false` — OSS-only) gates the `filesystem` fingerprint.
 *
 * READ-ONLY: every fs call is a read; no writes/renames/deletes; recognized modules are NEVER
 * executed (content read as data only). Deterministic: the same tree + same options yields a
 * structurally identical result.
 */
export async function recognizeLayout(
  root: string,
  opts: DetectOptions = {},
): Promise<DetectResult> {
  const runtimePluginEnabled = opts.runtimePluginEnabled ?? false;
  const detected = await detectConventions(root, runtimePluginEnabled);
  const scan = await buildScan(root, detected);
  const chosen = assembleProjectLayout(scan, opts.layoutOverride ?? {});
  return Object.freeze({
    root,
    detected: Object.freeze([...detected]) as readonly Convention[],
    chosen,
  });
}

/**
 * Build the always-on native {@link LayoutResolver} backed by `node:fs` (read-only). There is
 * exactly ONE resolver; what varies per project is the `ProjectLayout` it produces. The returned
 * object exposes ONLY `detect` — no write/move/delete surface exists (P9; T050).
 */
export function createNodeLayoutResolver(): LayoutResolver {
  return {
    detect(root: string, opts?: DetectOptions): Promise<DetectResult> {
      return recognizeLayout(root, opts ?? {});
    },
  };
}
