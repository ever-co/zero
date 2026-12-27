/**
 * @ever-zero/core · onramp/layout/recognize.ts — the PURE `LayoutResolver.detect` over an INJECTED
 * read-only filesystem reader (036-agent-layout-recognition; research Decision 1/8). T030/T033/T034.
 *
 * NATIVE spec => GENERIC phrasing only. This is the always-on native resolver's recognition core:
 * a read-only scan of `root` that yields every present `Convention` AS-IS and the precedence- and
 * union-resolved frozen `ProjectLayout`. There is exactly ONE resolver; what varies per project is
 * the `ProjectLayout` it produces.
 *
 * LOAD-BEARING IO-FREE-CORE SPLIT (Constitution P1 + P8): @ever-zero/core is IO-free, so the actual
 * filesystem walk is NOT done with `node:fs` here — it is performed against an INJECTED read-only
 * {@link LayoutFsReader} (`exists`/`stat`/`readDir`/`readFile`; read-only, no write/rename/delete).
 * @ever-zero/core ships the reader INTERFACE + the pure recognizer that consumes it; the KERNEL supplies
 * a concrete `node:fs`-backed reader at boot (the kernel already does fs in discovery). This honors
 * the strict {@link layoutResolverCapability} (read `<root>/**`, write/net/secrets empty) AND keeps
 * @ever-zero/core dependency-light (no `node:fs` import).
 *
 * LOAD-BEARING READ-ONLY INVARIANT (FR-002, CON-001): recognition NEVER moves/renames/deletes/
 * rewrites a file. The reader exposes only read ops, so this is enforced by construction; the
 * recognizer additionally reads bodies AS DATA only (it executes nothing — FR-013) and never escapes
 * the root (it composes only repo-root-relative paths — T023).
 *
 * DETECTION SIGNALS (data-model §2.1; research Decision 7/8):
 *   - `ever`        the `.ever/` directory exists. The DEFAULT; never plugin-gated.
 *   - `repo-root`   the REQUIRED `agent.yaml` + `SOUL.md` pair both exist. Never plugin-gated.
 *   - `filesystem`  the `agent/` directory exists AND a runtime plugin is enabled
 *                   (`DetectOptions.runtimePluginEnabled`; OSS-only default — gated off by default).
 *
 * PRECEDENCE per concept (FR-007/FR-008): `ever.yml layout:` (config) > `.ever/` (dotever) > the
 * single present non-`.ever/` convention (detected) > the `.ever/` default path (default). With >=3
 * conventions present the 'detected'/'single present' tier is unreachable (`.ever/` wins absent an
 * override). `locate()` surfaces ALL on-disk candidate bindings (dual/multi); `resolve()` applies
 * precedence/union to the single authoritative binding.
 *
 * FR/CON: FR-001/FR-004/FR-014 (per-concept read-only recognition), FR-002 (non-destructive),
 *   FR-005 (dual/union), FR-006/FR-007/FR-008 (override + precedence), FR-013 (read as data),
 *   NFR-002 (least privilege — read-only over root, no writes/net/secrets), NFR-003 (deterministic),
 *   CON-001/CON-002 (additive — never moves/renames/converts a file; never replaces root).
 *
 * [NEEDS CLARIFICATION] (T019/T048 — route to Governance): the ABSENT override-TARGET behavior is
 * pinned to the proposed default — an explicit `ever.yml layout:` override STILL WINS at tier-1
 * `config` even when its named path is absent on disk (the author asked for it), and the binding's
 * `reason` records an honest missing-target warning (it is neither silently dropped nor a hard boot
 * block). See `resolveBinding` below. Whether to escalate the warning to an error is a governance
 * question; the warn-but-honor default is implemented.
 *
 * [NEEDS CLARIFICATION] (T023/T048 — route to Governance): the SYMLINK / OUT-OF-REPO policy is
 * pinned to the proposed default — the recognizer composes only repo-root-relative paths and never
 * escapes `root`; symlink targets are read AS DATA only (never followed out of the repo into
 * instruction assembly, never executed). Whether to resolve/forbid in-repo symlinks specifically is
 * a governance question; the read-as-data, never-follow-out-of-root default is implemented.
 */

import type {
  Concept,
  Convention,
  DetectOptions,
  DetectResult,
  LayoutBinding,
  LayoutOverrides,
  LayoutResolver,
  Location,
  LocationSource,
  ProjectLayout,
} from "./types.js";
import { LAYOUT_CONCEPTS, isUnionConcept } from "./concepts.js";
import { conceptPath } from "./conventions.js";
import { applyPrecedence } from "./precedence.js";
import { mergeUnion as mergeUnionImpl } from "./merge.js";
import { normalizeOverride } from "./project-layout.js";

/** Lightweight `stat`-like result the recognizer needs (no `node:fs.Stats` dependency). */
export interface LayoutFsStat {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
}

/**
 * The READ-ONLY filesystem reader the pure recognizer is injected with — the IO boundary that keeps
 * @ever-zero/core IO-free. It exposes ONLY read operations (no write/rename/delete), matching the
 * strictest P9 posture in the system. The kernel supplies a `node:fs`-backed implementation at boot.
 */
export interface LayoutFsReader {
  /** Does `path` (repo-root-relative or absolute) exist? */
  exists(path: string): Promise<boolean>;
  /** Stat `path` (file vs directory), or `undefined` when it does not exist. */
  stat(path: string): Promise<LayoutFsStat | undefined>;
  /** List the immediate entry names under directory `path` (read-only). */
  readDir(path: string): Promise<readonly string[]>;
  /** Read `path` as UTF-8 text (read-only; used only for fingerprint signals, never mutated). */
  readFile(path: string): Promise<string>;
}

/** Normalize a candidate fact-path to a canonical repo-root-relative POSIX string (T025). */
function posixPath(path: string): string {
  return path.split("\\").join("/");
}

/** Does `path` exist on disk (file OR directory)? Read-only existence probe. */
async function present(reader: LayoutFsReader, path: string): Promise<boolean> {
  return reader.exists(path);
}

/**
 * Detect every layout convention present on disk, AS-IS. `ever`/`repo-root` are never plugin-gated;
 * `filesystem` (`agent/`) counts ONLY when a runtime plugin is enabled (OSS-only default).
 */
async function detectConventions(
  reader: LayoutFsReader,
  runtimePluginEnabled: boolean,
): Promise<Convention[]> {
  const detected: Convention[] = [];
  // `ever` — the `.ever/` tree.
  if (await present(reader, ".ever/")) detected.push("ever");
  // `repo-root` — signalled by the `agent.yaml` + `SOUL.md` identity PAIR (research Decision 7; a
  // lone SOUL.md is only an instructions INPUT), OR by the presence of any repo-root CONCEPT folder
  // at the root (`memory/`, `skills/`, `knowledge/`, ...). The concept-folder signal lets a repo
  // carry root concept dirs alongside `.ever/` (the dual case) without an identity pair. Never
  // plugin-gated.
  if (await hasRepoRootSignal(reader)) detected.push("repo-root");
  // `filesystem` — the `agent/` subtree; plugin-gated (OSS-only default).
  if (runtimePluginEnabled && (await present(reader, "agent/"))) detected.push("filesystem");
  return detected;
}

/**
 * The `repo-root` convention's presence signal: the `agent.yaml` + `SOUL.md` identity pair, OR any
 * repo-root concept fact-path present on disk. Read-only existence probes only.
 */
async function hasRepoRootSignal(reader: LayoutFsReader): Promise<boolean> {
  if ((await present(reader, "agent.yaml")) && (await present(reader, "SOUL.md"))) return true;
  for (const concept of LAYOUT_CONCEPTS) {
    const path = conceptPath("repo-root", concept);
    if (path === undefined) continue;
    if (await present(reader, path)) return true;
  }
  return false;
}

/**
 * Gather every present on-disk candidate `Location` for a concept across the detected conventions
 * (source `'detected'`). A convention contributes a candidate only when its per-concept fact-path
 * both is DEFINED for that convention AND exists on disk. Deterministic order: by `LAYOUT_CONVENTIONS`
 * order, which lists `ever` first.
 */
async function gatherCandidates(
  reader: LayoutFsReader,
  detected: readonly Convention[],
  concept: Concept,
): Promise<Location[]> {
  const out: Location[] = [];
  for (const convention of detected) {
    const path = conceptPath(convention, concept);
    if (path === undefined) continue;
    if (await present(reader, path)) {
      out.push({ convention, path: posixPath(path), source: "detected" });
    }
  }
  return out;
}

/** Map a normalized override `Location` to its precedence-tier `LocationSource` (config). */
function overrideSource(): LocationSource {
  return "config";
}

/**
 * Build the single resolved `LayoutBinding` for one concept from its candidates + optional override.
 * - An explicit override is authoritative (tier-1 `config`). It STILL WINS even when its target is
 *   absent on disk (the author asked for it), but the reason records the missing-target warning
 *   honestly (T019; research proposed default — not silent, not a hard boot block).
 * - UNION-capable concepts (skills/knowledge) with >1 present convention (or a >1-entry override
 *   list) merge into one dual binding, `.ever/`-first.
 * - Everything else takes the single precedence winner; greenfield falls back to the `.ever/`
 *   default path.
 */
async function resolveBinding(
  reader: LayoutFsReader,
  concept: Concept,
  root: string,
  candidates: readonly Location[],
  override: LayoutOverrides[Concept],
): Promise<LayoutBinding | undefined> {
  if (override !== undefined) {
    const locs = normalizeOverride(concept, override);
    if (locs.length === 0) return undefined;
    if (isUnionConcept(concept) && locs.length > 1) {
      return mergeUnionImpl(concept, root, locs);
    }
    // Single override location: bind directly at tier-1 `config`, with an honest missing-target
    // warning when the named path is absent on disk.
    const loc = locs[0]!;
    const exists = await present(reader, loc.path);
    const reason = exists
      ? `ever.yml layout: override -> ${loc.path}`
      : `ever.yml layout: override -> ${loc.path} (warning: target not found on disk)`;
    return Object.freeze({
      concept,
      root,
      convention: loc.convention,
      paths: Object.freeze([posixPath(loc.path)]) as readonly string[],
      source: overrideSource(),
      reason,
    });
  }
  // No override.
  if (isUnionConcept(concept) && candidates.length > 1) {
    return mergeUnionImpl(concept, root, candidates);
  }
  return applyPrecedence(concept, root, candidates);
}

/**
 * Build ALL on-disk candidate bindings for a concept (one binding per present candidate location),
 * for `locate()` — the audit view that surfaces dual/multi alternatives even when the concept is
 * EXCLUSIVE (e.g. `.ever/memory/` AND root `memory/`). When the resolved binding is itself a merged
 * union (skills/knowledge), it already lists every path, so the single union binding is the locate
 * view. Otherwise every present candidate surfaces as its own binding, in detection order.
 */
function locateBindings(
  concept: Concept,
  root: string,
  candidates: readonly Location[],
  resolved: LayoutBinding | undefined,
): readonly LayoutBinding[] {
  // Union concepts already fold every path into the single resolved binding.
  if (resolved !== undefined && resolved.paths.length > 1) {
    return Object.freeze([resolved]);
  }
  // An override-chosen binding overrides the on-disk candidates for the authoritative view, but the
  // locate() view still surfaces it first followed by the on-disk alternatives.
  const bindings: LayoutBinding[] = [];
  const seen = new Set<string>();
  const push = (b: LayoutBinding): void => {
    const key = b.paths.join(" ");
    if (seen.has(key)) return;
    seen.add(key);
    bindings.push(b);
  };
  if (resolved !== undefined && resolved.source === "config") push(resolved);
  for (const loc of candidates) {
    const source: LocationSource = loc.convention === "ever" ? "dotever" : "detected";
    push(
      Object.freeze({
        concept,
        root,
        convention: loc.convention,
        paths: Object.freeze([posixPath(loc.path)]) as readonly string[],
        source,
        reason: `present (${loc.convention}) -> ${loc.path}`,
      }),
    );
  }
  if (bindings.length === 0 && resolved !== undefined) push(resolved);
  return Object.freeze(bindings);
}

/**
 * Build the FROZEN per-concept `ProjectLayout` from the recognized `detected` conventions + the
 * resolved/located bindings. `resolve()` is the single precedence/union winner; `locate()` is the
 * full audit view (ALL on-disk candidates). Frozen for the process lifetime — the hot path never
 * re-scans (NFR-003; the contract's frozen-after-boot invariant).
 */
function freezeLayout(
  root: string,
  detected: readonly Convention[],
  resolved: Map<Concept, LayoutBinding>,
  located: Map<Concept, readonly LayoutBinding[]>,
): ProjectLayout {
  const frozenDetected = Object.freeze([...detected]) as readonly Convention[];
  return Object.freeze({
    root,
    detected: frozenDetected,
    locate(concept: Concept): readonly LayoutBinding[] {
      return located.get(concept) ?? [];
    },
    resolve(concept: Concept): LayoutBinding | undefined {
      return resolved.get(concept);
    },
  });
}

/**
 * Build the always-on native layout resolver over an injected read-only {@link LayoutFsReader}.
 * The returned `detect` performs a read-only scan of `root`: it detects every present convention,
 * gathers per-concept candidates, and assembles the frozen `ProjectLayout` (precedence + union +
 * override). It NEVER writes/renames/deletes and reads file bodies as DATA only.
 */
export function createLayoutResolver(reader: LayoutFsReader): LayoutResolver {
  return {
    async detect(root: string, opts?: DetectOptions): Promise<DetectResult> {
      const runtimePluginEnabled = opts?.runtimePluginEnabled === true;
      const overrides: LayoutOverrides = opts?.layoutOverride ?? {};

      const detected = await detectConventions(reader, runtimePluginEnabled);

      const resolved = new Map<Concept, LayoutBinding>();
      const located = new Map<Concept, readonly LayoutBinding[]>();
      for (const concept of LAYOUT_CONCEPTS) {
        const candidates = await gatherCandidates(reader, detected, concept);
        const binding = await resolveBinding(
          reader,
          concept,
          root,
          candidates,
          overrides[concept],
        );
        if (binding !== undefined) resolved.set(concept, binding);
        const all = locateBindings(concept, root, candidates, binding);
        if (all.length > 0) located.set(concept, all);
      }

      const chosen = freezeLayout(root, detected, resolved, located);
      return Object.freeze({
        root,
        detected: Object.freeze([...detected]) as readonly Convention[],
        chosen,
      });
    },
  };
}
