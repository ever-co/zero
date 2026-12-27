/**
 * @ever-zero/runtime — the ONE shared, host-independent data-repo WATCH DECISION (spec 031, §15.4).
 *
 * The deployed target WATCHES the data repo and chooses the cheapest re-render path per change — it
 * does NOT blindly rebuild (§15.4). The DECISION (classify → act) is host-independent and IDENTICAL
 * on every deploy target; only the TRANSPORT differs (§15.3 closing paragraph; §15.4: "a thin
 * adapter per deploy target … same decision logic, different transport"). This module is the single
 * authoritative implementation of that decision (P1-3, FR-003..FR-008, FR-020, NFR-001): every
 * `WatchEdge.decide()` in every `packages/plugins/deploy-*` adapter MUST delegate here so no adapter
 * forks the policy (NFR-001).
 *
 * Hoisted verbatim (same shapes, same logic) out of the three `deploy-*` plugins'
 * `src/watch-contract.ts` copies, which now IMPORT and RE-EXPORT this one shared decision (their
 * `WatchEdge`s call `decide()` rather than forking the policy). The decision is PURE: no I/O, no Git
 * host SDK, no deploy-vendor SDK (CON-001, NFR-001). It assumes an ALREADY-VERIFIED push — HMAC
 * verification is a precondition the runtime watcher enforces BEFORE calling in (FR-015; see
 * `./watcher.ts`).
 *
 * Consumes (types only) from adjacent features — NEVER redefined here:
 *   - DataVersion  (@ever-zero/core, 008-git-providers §35, §10) — the content-addressed cache key the
 *     invalidation is keyed against. It is a field of the relocated `RevalidateAction`/`RebakeAction`
 *     shapes (now in `@ever-zero/core`), so this module no longer imports it directly; the decision logic
 *     here threads `push.headSha` (an opaque string) into those core-owned shapes.
 *
 * types now live in @ever-zero/core/watch; this module keeps the decision LOGIC.
 * `@ever-zero/core` landed `packages/core/src/watch.ts`, so the watch decision type bodies (`PushEvent`,
 * `DiffClass`, `StructuralReason`, `DiffClassification`, `RevalidateAction`, `RebakeAction`,
 * `ReRenderAction`, `WatchSecrets`, `RouteDependencyGraph`) are now IMPORTED from core and re-exported
 * below (byte-identical shapes) — the prior relocation deferral is closed. The decision logic itself
 * did not change.
 */

import type {
  // The watch decision TYPES, now owned by @ever-zero/core (packages/core/src/watch.ts) and re-exported
  // below so this module's public surface (and the deploy-* plugins consuming it) is unchanged.
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchSecrets,
  RouteDependencyGraph,
} from "@ever-zero/core";

// Re-export the relocated types so every existing `@ever-zero/runtime` consumer (watch/index.ts → the
// runtime barrel → the deploy-* plugins) keeps importing them unchanged — now transitively sourced
// from @ever-zero/core (the decision LOGIC below is unchanged).
export type {
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchSecrets,
  RouteDependencyGraph,
} from "@ever-zero/core";

// ---------------------------------------------------------------------------
// Trigger — the verified GitHub push (§15.4)
// `PushEvent` is now defined in @ever-zero/core (packages/core/src/watch.ts) and imported/re-exported at
// the top of this file; the validation LOGIC for it stays here.
// ---------------------------------------------------------------------------

/**
 * Fail-fast structural validation of a `PushEvent` before classification. The decision is pure and
 * assumes a well-formed, already-verified push (FR-015); a malformed payload (e.g. a hand-built
 * adapter object missing a `files` list) should surface a CLEAR error here rather than a downstream
 * `Cannot read properties of undefined`. Validation is additive: a correctly-shaped `PushEvent`
 * (the only thing the public types permit) always passes.
 *
 * @throws TypeError describing the first structural defect found.
 */
function assertValidPush(push: PushEvent): void {
  if (push == null || typeof push !== "object") {
    throw new TypeError("PushEvent must be an object.");
  }
  if (typeof push.headSha !== "string" || push.headSha.length === 0) {
    throw new TypeError("PushEvent.headSha must be a non-empty string.");
  }
  const files = push.files as PushEvent["files"] | undefined;
  if (files == null || typeof files !== "object") {
    throw new TypeError("PushEvent.files must be an object with added/modified/removed arrays.");
  }
  for (const k of ["added", "modified", "removed"] as const) {
    if (!Array.isArray(files[k])) {
      throw new TypeError(`PushEvent.files.${k} must be an array of paths.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Classification + Action + secrets + dependency-graph TYPES (Table 39, §15.4) now live in
// @ever-zero/core (packages/core/src/watch.ts): `DiffClass`, `StructuralReason`, `DiffClassification`,
// `RevalidateAction`, `RebakeAction`, `ReRenderAction`, `WatchSecrets`, `RouteDependencyGraph`.
// They are imported + re-exported at the top of this file (byte-identical shapes); the decision
// LOGIC that produces and consumes them stays below.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Path → signal mapping helpers (classification-policy.md "Path → signal mapping")
// ---------------------------------------------------------------------------

/** A content file that maps to an existing route — the `content` class precondition (Table 39 row 1). */
const CONTENT_ROOT = "content/";

/**
 * The `.ever/instructions/` subtree (the rendering-voice/guidance facts, §8). By default an edit
 * here is the safety-default `instructions` structural reason (→ re-bake); the finer
 * `instructionsRevalidate` threshold (research D2) can instead revalidate exactly the routes the
 * graph records as grounded on the changed instruction file. Kept in sync with the matching
 * {@link DEFAULT_STRUCTURAL_PATHS} `instructions` rule.
 */
const INSTRUCTIONS_ROOT = ".ever/instructions/";

/** The conventional `data:` prefix every revalidation tag carries (`data:<key>`, FR-007). */
const DATA_TAG_PREFIX = "data:";

/**
 * One row of the path → structural-signal table: a path PREFIX (or exact filename match when it has
 * no trailing slash) and the {@link StructuralReason} it maps to (classification-policy.md
 * "Path → signal mapping"). Evaluated in order; the first match wins.
 */
export interface StructuralPathRule {
  /**
   * The normalised path or prefix to match. A value ending in `/` matches by `startsWith` (a
   * directory subtree, e.g. `.ever/kit/`); a value without a trailing `/` matches exactly (a single
   * file, e.g. `ever.yml`).
   */
  readonly match: string;
  /** The structural reason a match contributes (forces a re-bake — FR-006/FR-020). */
  readonly reason: StructuralReason;
}

/**
 * The DEFAULT structural-path table (classification-policy.md). Exported (frozen) so adapters can
 * inspect / extend the policy; passing custom `structuralPaths` to {@link classify} REPLACES this
 * table, so spread it to extend rather than override (e.g. `[...DEFAULT_STRUCTURAL_PATHS, …]`).
 * Order matters — the first matching rule wins.
 */
export const DEFAULT_STRUCTURAL_PATHS: readonly StructuralPathRule[] = Object.freeze([
  { match: "ever.yml", reason: "ever.yml" },
  { match: "ever.yaml", reason: "ever.yml" },
  { match: ".ever/kit/", reason: "kit-asset" },
  { match: ".ever/instructions/", reason: "instructions" }, // safety default — re-bake (research D2)
  { match: ".ever/skills/", reason: "skills" }, // safety default — re-bake (research D2)
  { match: ".ever/traffic/", reason: "hot-set-shift" }, // committed demand summary shift (§8.1)
] as const);

/**
 * Tunable knobs for {@link classify} / {@link decide}. Every field is OPTIONAL and defaults to the
 * established behavior, so existing callers (`classify(push, deps)`, `decide(push, deps, secrets)`)
 * are completely unaffected (additive — NFR-001 policy is unchanged by default).
 */
export interface ClassifyOptions {
  /**
   * The content root prefix a content file lives under (Table 39 "content edit" row).
   * @default "content/"
   */
  readonly contentRoot?: string;
  /**
   * The path → structural-signal table. REPLACES {@link DEFAULT_STRUCTURAL_PATHS} when supplied;
   * spread the default to extend it. Evaluated in order, first match wins.
   * @default DEFAULT_STRUCTURAL_PATHS
   */
  readonly structuralPaths?: readonly StructuralPathRule[];
  /**
   * FINER `.ever/instructions` THRESHOLD (research D2; spec.md [NEEDS CLARIFICATION] resolution, M1).
   *
   * By DEFAULT a `.ever/instructions/` edit is the safety-default `structural` `instructions` reason
   * → a full re-bake (the conservative MVP: an instruction change can alter rendering anywhere). When
   * the dependency graph is KNOWN and fresh it can do better: it records exactly which routes are
   * grounded on / influenced by a given instruction file, so a push CONFINED to instruction files
   * that all map to known routes can be handled as a precise REVALIDATE-AFFECTED over exactly those
   * routes — NO build, NO redeploy — instead of a blanket re-bake.
   *
   * Opt in by setting this `true`. It only relaxes the policy when ALL of the following hold (else it
   * falls back to the safety-default re-bake, never under-invalidating — research D4):
   *   - the graph is known/fresh for the head dataVersion (`deps.isKnownFor`), AND
   *   - every changed file is a `.ever/instructions/` file (the diff is CONFINED to instructions —
   *     no `content/`, no other structural signal would otherwise force a re-bake), AND
   *   - every such instruction file maps to ≥1 known route via {@link RouteDependencyGraph}.
   * When any instruction file maps to NO route (an unknown/global instruction), the safety default
   * (re-bake) is kept. Defaults to `false`, so every existing caller is byte-unchanged (additive).
   *
   * @default false
   */
  readonly instructionsRevalidate?: boolean;
  /**
   * MIXED-COMMIT EDGE-CASE policy (spec.md Edge Cases [NEEDS CLARIFICATION] resolution, M1).
   *
   * A MIXED commit (content + structural) escalates to a re-bake (the highest-cost action the diff
   * requires — FR-020), which re-renders the whole site from HEAD and so already covers the touched
   * content routes. When this is `true`, the re-bake ADDITIONALLY carries a precise revalidate over
   * the touched content routes ({@link RebakeAction.alsoRevalidate}) so they refresh on the very next
   * request WITHOUT waiting for the (slower) re-bake to land — a strictly additive optimisation on
   * top of the re-bake, never a replacement for it. Defaults to `false`, so a mixed push stays
   * rebake-only for every existing caller (additive — FR-020).
   *
   * @default false
   */
  readonly mixedAlsoRevalidate?: boolean;
}

/** Ensure a directory prefix ends in exactly one `/` (so `startsWith` matches a subtree boundary). */
function asPrefix(root: string): string {
  return root.endsWith("/") ? root : `${root}/`;
}

/** Normalise a changed-file path to the repo convention: POSIX slashes, no leading "./" or "/". */
function normalizePath(path: string): string {
  // Single pass: collapse back-slashes then strip a leading "./" or "/" — POSIX, repo-relative.
  return path.replace(/\\/g, "/").replace(/^\.?\//, "");
}

/**
 * The path → structural-signal table lookup (classification-policy.md "Path → signal mapping").
 * A rule whose `match` ends in `/` matches a subtree (`startsWith`); otherwise it matches the exact
 * file. First matching rule wins. Defaults to {@link DEFAULT_STRUCTURAL_PATHS}.
 */
function structuralReasonFor(
  path: string,
  rules: readonly StructuralPathRule[] = DEFAULT_STRUCTURAL_PATHS,
): StructuralReason | undefined {
  const p = normalizePath(path);
  for (const rule of rules) {
    const m = rule.match;
    if (m.endsWith("/") ? p.startsWith(m) : p === m) return rule.reason;
  }
  return undefined;
}

/**
 * Derive the data key for a changed file. By convention the data key is the repo-relative POSIX
 * path of the content file (the `data:<path>` tag the revalidation route purges — see
 * `docs/specs/031-remote-watch-deploy/contracts/revalidate-route.contract.md`).
 */
function dataKeyFor(path: string): string {
  return normalizePath(path);
}

/** A content file lives under the content root (`content/...`) — Table 39 "content edit" row. */
function isContentFile(path: string, contentRoot: string = CONTENT_ROOT): boolean {
  return normalizePath(path).startsWith(asPrefix(contentRoot));
}

/** An instruction file lives under `.ever/instructions/` (the finer-threshold candidate, research D2). */
function isInstructionFile(path: string): boolean {
  return normalizePath(path).startsWith(INSTRUCTIONS_ROOT);
}

/**
 * Coarse path fallback: map `content/about.md` → `/about`, `content/blog/x.md` → `/blog`. The
 * fallback OVER-invalidates (a whole section), never under-invalidates (research D4).
 */
function coarseRouteFor(path: string, contentRoot: string = CONTENT_ROOT): string {
  const prefix = asPrefix(contentRoot);
  const rel = normalizePath(path);
  const p = rel.startsWith(prefix) ? rel.slice(prefix.length) : rel;
  const seg = p.split("/")[0] ?? "";
  const name = seg.replace(/\.[a-z0-9]+$/i, "");
  return name === "" || name === "index" ? "/" : `/${name}`;
}

/**
 * The FINER `.ever/instructions` threshold (research D2). Returns a precise REVALIDATE-AFFECTED
 * classification (class `content`, the affected routes as `touchedRoutes`) when the diff is CONFINED
 * to `.ever/instructions/` files that ALL map to ≥1 known route via the dependency graph; otherwise
 * returns `undefined` so {@link classify} keeps the safety-default re-bake (research D4 — never
 * under-invalidate). Only consulted when `instructionsRevalidate` is opted in and the graph is fresh.
 *
 * Instruction files are NOT `content/` files, so they have no `data:` data key — the precise
 * invalidation is by ROUTE (`touchedRoutes` → `RevalidateAction.paths`), exactly the routes the
 * graph records as grounded on / influenced by the changed instruction file(s) (§10, FR-007).
 */
function classifyInstructionsRevalidate(
  files: readonly string[],
  deps: RouteDependencyGraph,
): DiffClassification | undefined {
  if (files.length === 0) return undefined;
  const touchedRoutes = new Set<string>();
  for (const file of files) {
    // CONFINED-to-instructions precondition: any non-instruction file means this is not a pure
    // instruction edit — bail to the established (safety-default) classification.
    if (!isInstructionFile(file)) return undefined;
    const routes = deps.routesForDataKey(dataKeyFor(file));
    // An instruction that grounds NO known route is global/unknown in scope ⇒ keep the safety
    // default (re-bake): we cannot prove which routes it affects, so we must not narrow (D4).
    if (routes.length === 0) return undefined;
    for (const r of routes) touchedRoutes.add(r);
  }
  // A precise, route-scoped revalidate-affected — NO build, NO redeploy (FR-005). No data keys: the
  // invalidation is keyed by route (the graph mapped instruction → routes), not by a content data key.
  return { class: "content", touchedRoutes: [...touchedRoutes], changedDataKeys: [] };
}

// ---------------------------------------------------------------------------
// classify — Table 39 (PURE, host-independent) (FR-004, FR-007, NFR-001)
// ---------------------------------------------------------------------------

/**
 * Classify a verified push's changed-file list into `content | structural | mixed` and resolve the
 * touched routes + changed data keys (classification-policy.md Table 39). PURE — no I/O, host
 * independent (FR-008, NFR-001). Assumes an already-verified push (FR-015).
 *
 * - A new route (a content file under a route that does not yet exist) is `structural` (`new-route`).
 *   The dependency graph tells us which routes already exist; a changed/removed content file whose
 *   route is unknown to the graph is treated as a new route.
 * - `.ever/` instruction/skill edits default to `structural` for safety (research D2).
 * - A push mixing content + structural escalates to `mixed` (→ `structural` at decide time, FR-020).
 *
 * @param push The (already-verified) push to classify.
 * @param deps The route → data-key dependency graph (precise vs. coarse invalidation, §10).
 * @param options Optional, additive tuning of the path policy; defaults to the established behavior.
 * @throws TypeError when `push`/`deps` are missing or `push.files` is malformed (fail-fast clarity).
 */
export function classify(
  push: PushEvent,
  deps: RouteDependencyGraph,
  options: ClassifyOptions = {},
): DiffClassification {
  assertValidPush(push);
  if (deps == null || typeof deps.isKnownFor !== "function" || typeof deps.routesForDataKey !== "function") {
    throw new TypeError("classify: `deps` must be a RouteDependencyGraph (isKnownFor + routesForDataKey).");
  }

  const {
    contentRoot = CONTENT_ROOT,
    structuralPaths = DEFAULT_STRUCTURAL_PATHS,
    instructionsRevalidate = false,
  } = options;

  const all = [...push.files.added, ...push.files.modified, ...push.files.removed];
  const structuralReasons = new Set<StructuralReason>();
  const changedDataKeys = new Set<string>();
  const touchedRoutes = new Set<string>();
  let sawContent = false;

  const graphKnown = deps.isKnownFor(push.headSha);

  // FINER `.ever/instructions` THRESHOLD (research D2, M1): when opted in AND the graph is fresh, a
  // push CONFINED to instruction files that all map to known routes becomes a precise
  // revalidate-affected (class `content`) instead of the safety-default re-bake. When the precondition
  // does not hold, `classifyInstructionsRevalidate` returns undefined and we fall through to the
  // established Table-39 classification below (the safety default — never under-invalidating, D4).
  if (instructionsRevalidate && graphKnown) {
    const narrowed = classifyInstructionsRevalidate(all, deps);
    if (narrowed) return narrowed;
  }

  for (const file of all) {
    const reason = structuralReasonFor(file, structuralPaths);
    if (reason) {
      structuralReasons.add(reason);
      continue;
    }
    if (isContentFile(file, contentRoot)) {
      const key = dataKeyFor(file);
      changedDataKeys.add(key);
      if (graphKnown) {
        const routes = deps.routesForDataKey(key);
        if (routes.length === 0) {
          // A content file no existing route grounds on ⇒ a NEW route (structural — Table 39).
          structuralReasons.add("new-route");
          continue;
        }
        for (const r of routes) touchedRoutes.add(r);
      } else {
        // Coarse fallback: over-invalidate by the nearest route prefix (research D4).
        touchedRoutes.add(coarseRouteFor(file, contentRoot));
      }
      sawContent = true;
    } else {
      // An unrecognised top-level file under no known route — treat as a new route (structural).
      structuralReasons.add("new-route");
    }
  }

  const structural = structuralReasons.size > 0;
  const klass: DiffClass = structural ? (sawContent ? "mixed" : "structural") : "content";

  return {
    class: klass,
    touchedRoutes: [...touchedRoutes],
    changedDataKeys: [...changedDataKeys],
    ...(structural ? { structuralReasons: [...structuralReasons] } : {}),
  };
}

// ---------------------------------------------------------------------------
// decideAction — classification → exactly one ReRenderAction (PURE) (FR-005, FR-006, FR-020)
// ---------------------------------------------------------------------------

/** The subset of {@link ClassifyOptions} that affects the action mapping (not just classification). */
export type DecideActionOptions = Pick<ClassifyOptions, "mixedAlsoRevalidate">;

/**
 * The host-independent action decision (classification-policy.md "decide"). Maps a classification
 * to exactly one `ReRenderAction` keyed off `dataVersion`:
 *   - `content` ⇒ `revalidate` (precise tags/paths, NO build/redeploy — FR-005, NFR-002, FR-007)
 *   - `structural` | `mixed` ⇒ `rebake` (Deploy Hook by NAME — FR-006, FR-014, FR-020)
 * PURE; identical on every target (FR-008, NFR-001). The Deploy-Hook URL is emitted BY NAME only
 * (`deployHookRef`), never inlined (FR-014).
 *
 * ADDITIVE mixed-commit edge case (M1): when `options.mixedAlsoRevalidate` is set and the
 * classification is `mixed` with touched content routes/keys, the re-bake additionally carries a
 * precise {@link RebakeAction.alsoRevalidate} over those routes (spec.md Edge Cases). Defaults off,
 * so a mixed push stays rebake-only for every existing caller (additive — FR-020).
 *
 * @throws TypeError when `secrets.deployHookUrlRef` is missing for a structural/mixed re-bake — the
 *   action would otherwise carry an empty `deployHookRef` and the transport would fire nothing.
 */
export function decideAction(
  push: PushEvent,
  classification: DiffClassification,
  secrets: WatchSecrets,
  options: DecideActionOptions = {},
): ReRenderAction {
  if (classification.class === "content") {
    return revalidateFor(push, classification);
  }
  // structural | mixed → escalate to a re-bake (the highest-cost action the diff requires, FR-020).
  if (secrets == null || typeof secrets.deployHookUrlRef !== "string" || secrets.deployHookUrlRef.length === 0) {
    throw new TypeError(
      "decideAction: a structural/mixed re-bake requires secrets.deployHookUrlRef (the Deploy-Hook URL, by name — FR-014).",
    );
  }
  // MIXED-COMMIT edge case (M1, spec.md Edge Cases): a re-bake re-renders the whole site, but when
  // the caller opts in we ALSO carry a precise revalidate over the content routes the mixed diff
  // touched, so they refresh on the very next request without waiting for the re-bake to land. Only
  // when the diff actually touched content (a pure-structural push has nothing to revalidate). This is
  // strictly additive to the re-bake — `alsoRevalidate` is absent otherwise (FR-020, FR-007).
  const alsoRevalidate =
    options.mixedAlsoRevalidate === true &&
    classification.class === "mixed" &&
    (classification.changedDataKeys.length > 0 || classification.touchedRoutes.length > 0)
      ? revalidateFor(push, classification)
      : undefined;
  return {
    kind: "rebake",
    deployHookRef: secrets.deployHookUrlRef, // BY NAME — the URL secret is never inlined (FR-014)
    forSha: push.headSha,
    ...(alsoRevalidate ? { alsoRevalidate } : {}),
  };
}

/**
 * Build the precise content {@link RevalidateAction} for a classification: a `data:<key>` tag per
 * changed data key, a path per touched route, keyed off the head `dataVersion` already in the cache
 * key — never a blanket purge (FR-007, §15.4 caption). Shared by the content-class action and the
 * mixed-commit `alsoRevalidate` rider so the two are byte-identical for the same touched routes.
 */
function revalidateFor(push: PushEvent, classification: DiffClassification): RevalidateAction {
  return {
    kind: "revalidate",
    tags: classification.changedDataKeys.map((k) => `${DATA_TAG_PREFIX}${k}`),
    paths: [...classification.touchedRoutes],
    dataVersion: push.headSha,
  };
}

// ---------------------------------------------------------------------------
// decide — the full shared decision: classify → decideAction (PURE) (FR-008, NFR-001, NFR-007)
// ---------------------------------------------------------------------------

/**
 * The full host-independent decision: classify the (already-verified) push, then choose the action.
 * Every `WatchEdge.decide()` delegates here so the decision is byte-identical on every target — the
 * §15.3/§15.4 "same decision, different transport" guarantee (FR-008, NFR-001). The same head SHA
 * always yields the same action (idempotent input → output; NFR-007).
 *
 * @param options Optional, additive tuning of the path policy; defaults to the established behavior,
 *   so `decide(push, deps, secrets)` is unchanged for every existing caller.
 */
export function decide(
  push: PushEvent,
  deps: RouteDependencyGraph,
  secrets: WatchSecrets,
  options: ClassifyOptions = {},
): ReRenderAction {
  // Forward the mixed-commit edge-case opt-in to the action mapping (additive — defaults off, so the
  // action is byte-identical for every existing caller; classification options stay with `classify`).
  return decideAction(push, classify(push, deps, options), secrets, {
    mixedAlsoRevalidate: options.mixedAlsoRevalidate,
  });
}

// ---------------------------------------------------------------------------
// Type guards for the discriminated action union (handy for adapters + tests)
// ---------------------------------------------------------------------------

export function isRevalidate(a: ReRenderAction): a is RevalidateAction {
  return a != null && a.kind === "revalidate";
}
export function isRebake(a: ReRenderAction): a is RebakeAction {
  return a != null && a.kind === "rebake";
}
