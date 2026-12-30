# Phase 1 Data Model: Scaffolder & in-place init / autodiscovery

**Feature**: `011-scaffolder-init` · **Spec**: ./spec.md · **Plan**: ./plan.md

The entities below are the spec's "Key Entities" expressed as TypeScript-ish interfaces with
fields, relationships, and validation rules. They describe the *inputs and outputs* of the three
on-ramps — not a persisted database (this feature owns no store; it writes files + one commit,
§13.1 "the repo IS the site"). Every entity traces to the design doc.

> **Constitutional invariants encoded here** (Principle 1, FR-004/018/020/021, NFR-001/002/003):
> a produced repo contains **zero application-code files**; the root config is **`ever.yml`**
> (YAML, never `ever.config.ts`); accepted config names are fixed and **fail-fast on duplicates**;
> provider selections are **tokens** and any secret is **referenced by name**, never inlined.

---

## 1. `OnRamp` — the way a person begins (§24.7)

```ts
/** The three on-ramps in scope for this feature (spec.md Key Entities; §24.7). */
type OnRampKind =
  | "scaffold"        // new data repo via create-ever-zero / bare 0 in an empty dir
  | "autodiscover"    // ground in existing content (bare 0 in a dir with content)
  | "init-in-place";  // move in beside a detected app (0 init / bare 0 → choice (a))

// Out of scope (named only to draw the boundary, §24.7 callout):
//   "source-migration" (§24.1 → spec 015), "shadow" (§24.6 → spec 014).
```

## 2. `DirectoryClassification` — the bare-`0` branch decision (FR-008; §24.7)

```ts
/** Result of the cheap, deterministic scan that drives bare `0`. No model call (NFR-005). */
type DirectoryClassification =
  | { kind: "empty";        path: string }                         // → scaffold flow (FR-009)
  | { kind: "has-content";  path: string; content: ContentSummary } // → autodiscover (FR-010)
  | { kind: "detected-app"; path: string; detection: DetectionResult }; // → in-place offer (FR-011/012)
```

**Validation / rules**
- Exactly one `kind` is returned (discriminated union); overlap resolution is `[NEEDS CLARIFICATION:
  CL-1]` — see research.md.
- "empty" definition is `[NEEDS CLARIFICATION: CL-5]` (file-content vs. Git status).
- The scan MUST NOT read file *contents* for the branch decision beyond what classification needs;
  full indexing is downstream (`[NEEDS CLARIFICATION: CL-6]`).

## 3. `FrameworkSignal` & `DetectionResult` — detected-app evidence (FR-011; §24.7, §71.2)

```ts
type FrameworkId = "nextjs" | "astro"; // MVP only (NFR-007; §24.7, §71.2, §41B)

interface FrameworkSignal {
  /** What on disk proved the framework. */
  source: "next.config" | "astro.config" | "package.json-dependency";
  detail: string;        // e.g. "next.config.mjs" or "astro@^4.0.0"
}

interface DetectionResult {
  framework: FrameworkId | null;   // null → unrecognized (CL-3)
  signals: FrameworkSignal[];      // reported to the user before offering choices (FR-011)
  /** Extra context the doc shows being surfaced, e.g. "Contentful SDK", "DATABASE_URL in env" (§71.2). */
  notes?: string[];
}
```

**Validation / rules**
- `framework === null` (no Next/Astro signal) MUST NOT enter the detected-app branch — falls
  through per `[NEEDS CLARIFICATION: CL-3]`.
- `signals` MUST be non-empty when `framework !== null` (detection must be evidence-based, §24.7).

## 4. `DetectedAppChoice` — the three relationships offered (FR-012; §24.7, §71.2)

```ts
/** Offered when an app is detected. Verbatim from §71.2: (a) init in place (b) full source
 *  migration (c) just observe traffic. Only (a) is implemented by THIS feature. */
type DetectedAppChoice = "init-in-place" | "source-migration" | "observe-traffic";
//                         ^ in scope        ^ → spec 015         ^ → spec 014
```

## 5. `ScaffoldOnboardingInputs` — what `create-ever-zero` collects (FR-002; §71.1, §41A)

```ts
type SeedSource =
  | { kind: "prompt"; intent?: string }      // (a) a prompt; `intent` is the typed sentence (FR-006/FR-036)
  | { kind: "docs"; folder: string }         // (b) a folder of docs (FR-005)
  | { kind: "blank" };                       // (c) nothing — start blank (FR-007)

type ModelServing = "hosted" | "local" | "in-browser"; // "who serves the model?" (§71.1; §34 hosted-first)

interface ScaffoldOnboardingInputs {
  name: string;                 // project name (also the created dir, e.g. "acme") (§71.1)
  seed: SeedSource;
  gitHost: GitHostToken;        // e.g. "github" | "gitlab" | "gitea" | "generic" (§35) — a TOKEN
  modelServing: ModelServing;   // hosted (AI Gateway) is the MVP default (§71.1, §12)
}

type GitHostToken = string;     // resolved via GitProvider registry (spec 008); never an inlined secret
```

**Validation / rules**
- `name` MUST be a valid directory/package name and MUST NOT collide with an existing non-empty
  target (re-run behavior `[NEEDS CLARIFICATION: CL-2]`).
- `seed.kind === "docs"` requires `folder` to exist and be readable; its contents ground the first
  render (FR-005).
- `gitHost` and `modelServing` are recorded as **tokens** in `ever.yml`; any credential is a
  by-name reference resolved through a secrets provider (NFR-003; Principle 9).
- Offline / no-host completion is `[NEEDS CLARIFICATION: CL-4]`.

## 6. `DataRepo` — what every on-ramp produces (FR-003/004; §13.1, Figure 6)

```ts
interface DataRepo {
  root: string;             // the repo IS the site (§13.1)
  config: EverYml;          // root ever.yml (§13.1)
  dotEver: DotEverFolder;   // framework-managed, committed, reviewable (FR-019; §13.1)
  contentFolders: ContentFolder[]; // domain folders at the root; facts only (§13.1, Figure 6)
  committed: true;          // every on-ramp commits its output (FR-003; §71.1)
}
```

**Hard invariant (Principle 1, FR-004/NFR-001):**
`contentFolders` and the repo as a whole contain **zero application-code files** — no components,
styles, `src/`, or `*.config.ts`. "An Ever Zero repo you open reads like a description of the business,
not a codebase" (§13.1). Verify the files written by the scaffold (§71.2).

## 7. `EverYml` — the declarative root config (FR-018; §13.1, §46, Appendix L.1)

```ts
/** Minimal shape emitted by this feature. The FULL field schema is Appendix I (out of scope). */
interface EverYml {
  site: { name: string; locales?: string[] };
  git: GitHostToken;                                   // "github" | "gitlab" | ... (§46)
  model: { provider: string; route?: string[] };       // e.g. { provider: "aisdk", route: ["anthropic","openai"] } (§46, §34)
  output?: "site" | "app" | "mobile";                  // the renderer (§61) — optional here
  // deploy?, cache?, brand?, improvement? — declared downstream; not authored by this on-ramp.
}
```

**Validation / rules**
- Serialized as **YAML**. MUST NOT be an executable config (`ever.config.ts` rejected — Appendix
  L.1, FR-018, NFR-002).
- File name at root MUST be `ever.yml` (canonical, non-colliding with `.ever/` dir — FR-020).
- No secret values appear in any field — provider tokens only (NFR-003).

## 8. `DotEverFolder` — the framework-managed folder (FR-019; §13.1, Figure 6)

```ts
interface DotEverFolder {
  path: ".ever/";
  instructionsMd: string;   // .ever/instructions.md — the agent's standing instructions (§13.1)
  stateJson: object;        // .ever/state.json — learned preferences, A/B outcomes (§13.1)
  kit: KitDir;              // .ever/kit/ — generated/curated component kit (§9.2); build input, not facts
  journal: JournalDir;      // .ever/journal/ — replayable teaching history (§38.1)
  evals: EvalsDir;          // .ever/evals/ — golden snapshots + rubrics (§13.1)
}
```

**Validation / rules**
- Committed and reviewable, but **clearly not the user's data** (FR-019; §13.1).
- `.ever/kit/` holds kit-layer build inputs versioned with the kit — the data repo proper stays
  code-free (Constitution "Data repo layout"). This feature creates the folder skeleton; it does
  not author kit code.

## 9. `ContentFolder` & `PerFolderMarker` — autodiscovery (FR-010/022; §13.1)

```ts
type FolderUse = "collection" | "rag" | "assets" | "singleton" | "ignore"; // §13.1

interface ContentFolder {
  path: string;
  use: FolderUse;            // inferred from contents, OR overridden by a marker
  route?: string;            // e.g. "/jobs" (collection) — from marker or inference
  inferredFrom: "front-matter-md" | "prose-or-pdf" | "images" | "marker"; // §13.1 inference table
}

interface PerFolderMarker {
  /** Accepted names (all equal; extensionless parsed as YAML): */
  // ever.yml | .ever.yml | ever.json | .ever.json | ever | .ever   (§13.1)
  use?: FolderUse;
  route?: string;
  schema?: unknown;          // an item schema for a collection (§13.1)
  describe?: string;         // natural-language guidance the model reads (§13.1)
}
```

**Inference table (zero-config first, §13.1) — applied when no marker is present:**

| Folder contents | Inferred `use` |
|---|---|
| Front-matter Markdown | `collection` (routed) |
| Prose / PDFs | `rag` (indexed for retrieval, not routed) |
| Images | `assets` |

**Validation / rules**
- A marker **overrides** inference (FR-022; §13.1 "Markers override inference").
- Two accepted config names in one folder → **fail fast** (FR-021, D6; §13.1).
- At the repo root only `ever.yml` is valid (collision rule, FR-020; §13.1).

---

## 10. `OnRampResult` — the typed output of the write on-ramps (FR-001/FR-003/FR-013; as built)

```ts
/** Returned by both `scaffold()` and `initInPlace()`. */
interface OnRampResult {
  root: string;             // the produced/initialized repo root
  createdPaths: string[];   // exactly what was written — basis for the non-destructiveness assertion (NFR-004)
  committed: true;          // every on-ramp commits (FR-003)
  configPath: string;       // always "<root>/ever.yml" (FR-018/FR-020)
}
```

## 11. `OnRampDeps` & the Git seam — injectable commit capability (NFR-011; as built)

```ts
/** Injected into scaffold()/initInPlace(); defaulted for the common path. */
interface OnRampDeps {
  git?: CommitCapableGitProvider;             // defaults to isomorphic-git (defaultGitProvider)
  author?: { name: string; email: string };   // defaults to DEFAULT_AUTHOR = { name: "Ever Zero", email: "noreply@zero.ever.co" }
}

interface CommitRequest {
  dir: string;
  add?: string[];                              // paths to stage; whole tree if omitted
  message: string;
  author: { name: string; email: string };
}

/** Extends the foundation `GitProvider` so a provider that satisfies this also binds GitProviderRef. */
interface CommitCapableGitProvider /* extends GitProvider */ {
  init(dir: string): Promise<void>;            // idempotent; never creates a NEW repo if one exists (FR-015)
  isRepo(dir: string): Promise<boolean>;
  commit(req: CommitRequest): Promise<string>; // returns the new commit sha
  remotes(dir: string): Promise<string[]>;     // used to assert "no new repository" (FR-015)
}
```

**Validation / rules**
- `scaffold`/`initInPlace` call `git.init(root)` (idempotent) then one `git.commit(...)`; an injected
  fake makes the non-destructiveness + "no new remote" assertions deterministic (FR-015, NFR-004).
- The chosen Git host is a TOKEN in `ever.yml`; no remote is required for the commit (CL-4 / NFR-011).

## 12. Detection / discovery options — additive tuning (NFR-010; as built)

```ts
interface DetectOptions {
  extraDepSignals?: Readonly<Record<string, FrameworkId>>;  // EXTEND recognized deps (never shrink)
  extraNoteHints?: Readonly<Record<string, string>>;        // EXTEND surfaced notes
}
interface AutodiscoverOptions {
  extraIgnoredDirs?: Iterable<string>;                      // additive ignore set
  frontMatterSniffBytes?: number;                            // minimum and default 64 UTF-8 bytes, including BOM
}
interface ClassifyOptions {
  detect?: DetectOptions;
  autodiscover?: AutodiscoverOptions;
}
interface CollectDocsOptions {
  repoSubdir?: string;                                       // defaults to "docs"
  maxDepth?: number;                                         // defaults to MAX_WALK_DEPTH (32)
}
```

**Validation / rules**
- Every field is optional and defaults to the documented behavior; provided maps EXTEND the built-in
  tables, so detection/discovery can only GAIN recognition (NFR-010).
- Recognition sets are exported constants: `IMAGE_EXTS`, `PROSE_EXTS`, `MARKDOWN_EXTS`, `IGNORED_DIRS`,
  `FRONT_MATTER_SNIFF_BYTES`, `EMPTY_IGNORED`, `DOC_EXTS`, `CONFIG_EXTS` (FR-027/FR-031/FR-035).

## 13. `RepoContext` & `DirState` — the CLI register's filesystem gate (FR-024/FR-026; as built)

```ts
type DirState = "empty" | "has-content" | "detected-app" | "ever-repo"; // note the 4th state (FR-024)
type DetectedApp = "next" | "astro" | null;

interface RepoContext {
  cwd: string;
  isEverRepo: boolean;        // true iff ever.yml AND .ever/ are present (gates non-scaffold verbs)
  dirState: DirState;
  detectedApp: DetectedApp;
  everYmlPath: string | null;
  everDir: string | null;
}

type BareBranch =
  | { kind: "console"; repo: RepoContext }      // ever-repo (FR-024)
  | { kind: "scaffold"; repo: RepoContext }     // empty (FR-009)
  | { kind: "autodiscover"; repo: RepoContext } // has-content (FR-010)
  | { kind: "offer-init"; repo: RepoContext };  // detected-app (FR-011/FR-012)
```

**Validation / rules**
- `ever-repo` is decided FIRST; once `isEverRepo` is true, framework detection is not scanned
  (`detectedApp: null`). A lone `ever.yml` without `.ever/` is NOT an Ever Zero repo (FR-024).
- This is the CLI register's gate; the engine's typed equivalent is `DirectoryClassification` (§2).
  They mirror each other today and converge at the M2 engine relocation (research D12).

## 14. `STATE_VERSION` & in-place note — `.ever/` skeleton markers (NFR-012/FR-016; as built)

```ts
const STATE_VERSION = 1;                  // .ever/state.json schema marker (NFR-012)
const IN_PLACE_INSTRUCTIONS_NOTE: string; // appended to .ever/instructions.md on init-in-place (FR-016)
```

---

## Relationships (summary)

```
ScaffoldOnboardingInputs ──produces──▶ DataRepo
DirectoryClassification ──"empty"────▶ ScaffoldOnboardingInputs  (FR-009)
DirectoryClassification ──"has-content"──▶ ContentFolder[] (autodiscovery)  (FR-010)
DirectoryClassification ──"detected-app"──▶ DetectionResult ──offers──▶ DetectedAppChoice
DetectedAppChoice = "init-in-place" ──adds──▶ { DotEverFolder, EverYml }  to the SAME repo  (FR-013)
DataRepo ─has─▶ EverYml, DotEverFolder, ContentFolder[]   (all committed, FR-003)
ContentFolder ─may-have─▶ PerFolderMarker  (override, §13.1)
```

**In-place-init non-destructiveness (NFR-004, FR-014):** the `init-in-place` transition adds only
`{ DotEverFolder, EverYml }` to an existing repo; the set of pre-existing `contentFolders`/app files
is preserved byte-for-byte and no new repository is created (FR-015).
