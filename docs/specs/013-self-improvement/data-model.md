# Data Model: Self-improvement loop, teaching journal & replay

**Feature**: `013-self-improvement` · **Plan**: ./plan.md · **Spec**: ./spec.md

The ten Key Entities from the spec, as TS-ish interfaces with fields, relationships, and validation. These are **design sketches**, not the shipped module. Everything written into the data repo is **data, never code** (constitution §1); the framework types below live in `packages/runtime/src/improve/`.

Anchors: §14, §38.1, §38.2, §52/Table 26, §62, §76.4/.5, §15.2, §13.1, Appendix C.1/C.5, Appendix L.

---

## Entity map & relationships

```
TeachingCommand ──appended in order──▶ JournalEntry ──N:1──▶ TeachingJournal
                                            │                      │
                                  (commitRef → repo diff)          │ read by (optionally --since tag)
                                                                   ▼
                                                              ReplayRun ──over──▶ DataModelKitTriple
                                                                   │ reports
                                                                   ▼
                                                            EvalScore[] (golden)

LoopSignals (traffic + evals + traces, read-only)
      │ observed by
      ▼
SelfImprovementLoop (observe→review→propose→preview→gate→promote→rollback)
      │ emits (delivery-only, never facts)
      ▼
ImprovementProposal ──renders into──▶ PreviewEnvironment (unique URL, link, not iframe)
      │ must pass
      ▼
EvalGate ──approve──▶ lands a commit + alias re-point ──▶ new DataModelKitTriple
                                                              │ rollback pins
                                                              ▼
                                                       prior DataModelKitTriple

StandingInstructions / LearnedState ◀──writeback── SelfImprovementLoop  (in .ever/)
```

---

## 1. `TeachingCommand` / `JournalEntry`

A single instruction a person gives the site — the atomic unit appended to the journal (FR-001). `TeachingCommand` is the in-flight intent; `JournalEntry` is its committed, code-free record on disk.

```ts
/** The teaching verbs (§39.1). Each states an intent the model interprets (§24.4). */
type TeachingVerb =
  | 'fact' | 'correct' | 'forget'
  | 'prefer' | 'always' | 'never' | 'tone'
  | 'goal' | 'learn' | 'connect';

/** Distinguishes interpreted teaching from a literal content edit (D3 / §24.4). */
type EntryKind = 'interpreted' | 'literal';

interface TeachingCommand {
  verb: TeachingVerb;
  /** The natural-language instruction, exactly as issued. */
  intent: string;
  /** Set when this teaching triggers a mutation/capability (D7) — excluded from replay (FR-011). */
  sideEffecting: boolean;
}

/** One committed, ordered, code-free record in .ever/journal/NNNN-*.json (FR-001/002/003/004). */
interface JournalEntry {
  /** Monotonic, zero-padded; the canonical replay order (FR-002, D1). */
  ordinal: number;
  kind: EntryKind;                 // D3
  verb: TeachingVerb;
  intent: string;                  // FR-003: facts about the teaching, NEVER code
  /** ISO-8601 time the command was accepted. */
  issuedAt: string;
  /** Who taught it (person or agent acting through the console, §39). */
  author: string;
  /** Git SHA of the resulting repo diff — a pointer, not the patch body (D2). */
  commitRef: string;
  sideEffecting: boolean;          // FR-011 / D7
  /** Optional literal payload only when kind === 'literal' (the escape hatch, §24.4). */
  literalContent?: string;
}
```

**Validation.** `ordinal` unique & increasing; `intent` non-empty; `commitRef` a valid SHA; **no code/patch in `intent`** (FR-003); `literalContent` present **iff** `kind === 'literal'`. A `sideEffecting` entry is permitted but flagged so replay skips it.

**Relationships.** Appended **in order** to exactly one `TeachingJournal`. `commitRef` points to the content/guidance change the teaching produced (the actual diff lives in Git, not in the entry).

> **As-built mapping (added during the docs↔code alignment pass — additive, the sketch above is retained).** The shipped `JournalEntry` (`apps/cli/src/contracts.ts`, read/written by `apps/cli/src/journal.ts`'s `TeachingJournalStore`) uses these field names — design-sketch name → shipped name:
> - `ordinal` (1-based, file `0001-…`) → **`index`** (0-based, file `0000-<slug>.json`; 4-digit zero-padded so lexical sort == numeric sort, proven by `apps/cli/test/journal.test.ts`).
> - `issuedAt` → **`at`** (ISO string).
> - `commitRef` → **`commit`** (optional Git SHA; the diff lives in Git).
> - `author` → **`author?`** (optional; resolved by `apps/cli/src/author.ts` `resolveAuthor`, falling back to `"unknown"`).
> - `sideEffecting` → **`sideEffecting?`** (optional boolean; replay's `isExcluded` keys solely on `=== true`).
> - new shipped field **`tag?`** — the optional marker `0 replay --since <tag>` resolves against (research.md D5/D16).
> - `kind` / `literalContent` (the D3 literal escape hatch) are **not yet present** on the shipped entry — an open `[NEEDS CLARIFICATION]` / future field (research.md G4), not a removed one.
>
> Semantics (ordered, append-only, code-free, one-commit-per-teaching, side-effect flag) are unchanged. See research.md **D16** for the full mapping and **G1** for the real `connect`-not-flagged-side-effecting code gap.

---

## 2. `TeachingJournal`

The ordered, append-only history of teaching intents in `.ever/journal/` (FR-001/002/005). The durable, portable record that makes learned behaviour replayable and the *why* auditable (§38.1 "Why a journal").

```ts
interface TeachingJournal {
  /** Where it lives in the data repo (constitution §1, §13.1). */
  path: '.ever/journal/';
  /** Every entry, in issue order; append-only — entries are never mutated or reordered. */
  entries: JournalEntry[];
  /** Optional named markers a replay --since can target (D5). */
  tags?: Array<{ name: string; afterOrdinal: number }>;
}
```

**Validation.** Append-only (an existing entry's bytes never change); `entries` strictly ordered by `ordinal` with no gaps; the journal is **code-free** (constitution §1). Retains the **full ordered history**, not only the end state (FR-005).

**Relationships.** Read by every `ReplayRun`; written one-entry-at-a-time by the teaching surface (feature 006) and never by the loop (the loop writes `.ever/instructions.md`/`state.json`, not the journal).

---

## 3. `ReplayRun`

An execution that re-applies the journalled intents, in order (optionally only those since a tag), over a chosen model+kit, reconstructing learned behaviour and reporting eval scores (FR-006–011).

```ts
interface ReplayTarget {
  /** Reconstruct over current config, or override the model/kit/fork. */
  model?: string;                  // FR-007 (--model)
  kit?: string;                    // FR-007 (--kit / RenderEngine swap)
  forkRepo?: string;               // FR-010 (replay onto a forked data repo)
}

interface ReplayRun {
  /** The triple the run reconstructs onto (FR-007/010). */
  target: ReplayTarget;
  /** Only entries after this tag/ordinal are re-applied (FR-008, D5). */
  since?: string;
  /** Entries actually re-applied (sideEffecting ones excluded — FR-011). */
  appliedOrdinals: number[];
  /** Entries skipped because they were side-effecting (FR-011 / D7). */
  skippedSideEffecting: number[];
  /** Golden-eval results for the reconstructed behaviour (FR-009). */
  evalScores: EvalScore[];
  /** Replay reports; it does NOT auto-adopt (D6). */
  promoted: false;
  startedAt: string;
  finishedAt: string;
}
```

**Validation.** `appliedOrdinals` ∩ `skippedSideEffecting` = ∅; replaying the **same journal twice over the same target** yields the **same resolved end state** (NFR-007, D4); `promoted` is always `false` (D6 — adoption is a separate gated step).

**Relationships.** Reads one `TeachingJournal`; targets one `DataModelKitTriple`; produces `EvalScore[]` the owner uses to accept/decline (spec scenario 2/3).

---

## 4. `LoopSignals`

The recorded inputs the loop observes — all already living in the repo and traces (FR-014, §52/Table 26). **Read-only** to the loop.

```ts
interface LoopSignals {
  /** "What is visited" — traffic rollup (feature 012, §8.1). */
  traffic: { path: '.ever/traffic/'; routes: RouteDemandRef[] };
  /** "What is correct" — eval scores (feature 017, §9.1). */
  evals: { path: '.ever/evals/'; scores: EvalScore[] };
  /** "What recurs" — generation traces with full provenance (§15.2). */
  traces: GenerationTraceRef[];
}

/** Full provenance per generation, enabling exact replay (§15.2 / NFR-007). */
interface GenerationTraceRef {
  resolvedIntent: string;
  groundingSnapshot: string;       // data sources drawn from
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: number;
  tier: 0 | 1 | 2 | 3;
  cache: 'hit' | 'miss';
  /** Signals the loop reviews (§14 Observe). */
  engagement?: number; errors?: number; latencyMs?: number; userSignal?: number;
}
```

**Validation.** The loop MUST draw **only** on these recorded signals (FR-014) — it never reaches into a live production DB. Signals are **data**, never executed as instructions (NFR-005, constitution §5).

---

## 5. `ImprovementProposal`

A pull request against the data repo produced by the loop, scoped to **delivery** and **never to facts** (FR-016/017/018), carrying an eval justification, rendering into a unique preview (FR-019).

```ts
/** The ONLY paths the loop may write (D10, §52). Content folders are read-only to it. */
type DeliveryWriteTarget =
  | '.ever/instructions.md'        // standing instructions (Appendix C.5)
  | '.ever/kit/'                   // component kit
  | '.ever/state.json'             // learned prefs / A/B outcomes
  | 'ever.yml#cache'               // cache / promotion policy
  | 'ever.yml#models'              // the model (a swappable field, §2)
  | 'ever.yml#improve';

type ImprovementAction =
  | 'promote'        // cheaper/faster (Tier-0 promotion, prebake)
  | 'distill'        // cheaper/faster (recurring generation → Tier-2 template)
  | 'block'          // safer (block a regression)
  | 'flag';          // safer (flag a low-faithfulness route)

interface ImprovementProposal {
  /** Always a PR against the data repo — "propose, never push" (FR-016). */
  prRef: string;
  action: ImprovementAction;       // FR-018: only cheaper/faster OR safer
  writes: DeliveryWriteTarget[];   // FR-017: delivery only; MUST NOT touch content facts
  /** Eval justification recorded with the proposal/landing commit (FR-024). */
  justification: { before: EvalScore[]; after: EvalScore[]; note: string };
  /** The immutable per-PR preview (FR-019). */
  preview: PreviewEnvironment;
  status: 'proposed' | 'in-preview' | 'gated-pass' | 'gated-block' | 'landed' | 'rolled-back';
}
```

**Validation.** `writes` ⊆ `DeliveryWriteTarget` — a diff touching any content fact is **rejected before the PR opens** (D10, FR-017/018). `action` is cheaper/faster or safer only (FR-018). Must carry a `justification` (FR-024). MUST NOT modify the determinism/safety layer (NFR-002).

**Relationships.** Emitted by `SelfImprovementLoop`; renders into one `PreviewEnvironment`; must pass the `EvalGate`; on approval lands a commit producing a new `DataModelKitTriple`.

---

## 6. `SelfImprovementLoop`

The optional, opt-in offline pipeline (FR-012/013): observe → review → propose → preview → gate → promote → (rollback).

```ts
type LoopStage =
  | 'observe' | 'review' | 'propose' | 'preview' | 'gate' | 'promote' | 'rollback';

interface SelfImprovementLoop {
  /** Opt-in; the site functions fully with the loop disabled (FR-012). */
  enabled: boolean;
  /** reviewed-PR first; per-route graduated autonomy (FR-027). */
  mode: 'reviewed-pr' | 'auto';
  stage: LoopStage;
  signals: LoopSignals;            // FR-014
  budget: BudgetGuard;             // FR-028 / NFR-008
  autonomy: AutonomyPolicy;        // FR-027
}

/** Per-route graduated autonomy (FR-027, §76.4). */
interface AutonomyPolicy {
  /** Default everywhere until a route earns autonomy. */
  default: 'human-approved';
  /** A route with long, stable, high-faithfulness history MAY auto-merge once gates pass. */
  perRoute: Record<string, 'human-approved' | 'auto-merge'>;
  /** The exact auto-promote eval bar is OPEN in the design (§28) — operator-set, not hard-coded. */
  autoBar?: { goldenMin?: number; faithfulnessNonRegressionCycles?: number };
}

/** Agent-run ceilings + budget caps; cannot run away (FR-028, §76.4/.5). */
interface BudgetGuard {
  perClientCap: number;
  perRouteCap: number;
  maxToolCalls: number;            // same ceiling as any agent run (§76.4)
  maxFileTouches: number;          // same ceiling as any agent run (§76.4)
  /** On breach: degrade to cheap-tier default + emit a traced anomaly (NFR-008). */
  onBreach: 'degrade-to-cheap-tier-and-trace';
}
```

**Validation.** With `enabled === false`, teaching + journal + replay still work (FR-012). The loop's **only output is a PR** — no code path mutates production directly (FR-016). It MUST NEVER touch the determinism/safety layer (NFR-002).

---

## 7. `EvalGate` (consumed — feature 017)

The render-quality harness every proposal must pass before landing (FR-022/023, §76.4).

```ts
interface EvalGate {
  /** Golden-snapshot diffs reviewed (FR-022). */
  goldenSnapshotDiff: EvalScore[];
  /** Faithfulness and policy MUST NOT regress (FR-022/023, NFR-005). */
  faithfulnessRegressed: boolean;
  policyRegressed: boolean;
  /** An LLM judge MAY advise but MUST NOT be the sole gate (FR-022). */
  llmJudgeAdvisory?: { verdict: string; confidence: number };
  /** A regression blocks the PR, not users (FR-023, §51). */
  result: 'pass' | 'block';
}

interface EvalScore {
  scenario: string;
  score: number;                   // 0..1 golden / faithfulness score
  baseline?: number;
}
```

**Validation.** `result === 'block'` if any golden-snapshot regresses, or `faithfulnessRegressed`, or `policyRegressed`, or any safety invariant fails (FR-023). The LLM judge is never the sole gate (FR-022).

---

## 8. `PreviewEnvironment` (consumed — feature 010 / §62)

An immutable per-PR deployment at a unique URL where a proposal runs and is reviewed (FR-019/020/021).

```ts
interface PreviewEnvironment {
  /** Unique, immutable URL — opened as a LINK, never an iframe (FR-020, NFR-006). */
  url: string;
  immutable: true;
  /** The same artifact projected two ways (FR-021, constitution §7). */
  review: {
    humanHtml: string;             // rendered HTML for humans
    agentDiff: string;             // Markdown/JSON projection for agents
  };
}
```

**Validation.** `url` is unique per proposal; **never** embedded as an iframe (FR-020/NFR-006); nothing it generates executes before the policy gate clears (NFR-006).

---

## 9. `DataModelKitTriple`

The versioned trio that defines a release; promotion re-points the production alias, rollback pins the previous triple — both without a rebuild (FR-025/026, §76.4, D12).

```ts
interface DataModelKitTriple {
  dataVersion: string;             // content hash of the repo (§13.1)
  modelVersion: string;            // via config (ever.yml models:)
  kitVersion: string;              // via config
}

interface Promotion {
  /** Re-point production alias at an already-rendered ever.output/ artifact — no rebuild (FR-025). */
  alias: 'production';
  triple: DataModelKitTriple;
  /** Recorded with the landing commit (FR-024). */
  evalJustification: { before: EvalScore[]; after: EvalScore[] };
}

interface Rollback {
  /** One-command revert: pin the previous triple — content via Git, model/kit via config (FR-026). */
  toTriple: DataModelKitTriple;
  rebuild: false;                  // no code redeploy (FR-026)
}
```

**Validation.** Promotion/rollback perform **no rebuild and no code redeploy** (FR-025/026). Rollback restores the prior triple's behaviour instantly (spec scenario 8).

---

## 10. `StandingInstructions` / `LearnedState`

The agent's evolving instructions and state the loop writes back into `.ever/`, making improvement compounding, durable, and portable (FR-029, NFR-003, §13.1, Appendix C.5).

```ts
interface StandingInstructions {
  path: '.ever/instructions.md';   // self-improvement writes here (§13.1, Appendix C.5)
  /** Markdown guidance; e.g. "When rendering JobsBoard: lead with team + location (A/B: +6%)". */
  markdown: string;
}

interface LearnedState {
  path: '.ever/state.json';        // learned preferences, A/B outcomes (Appendix C.1)
  preferences: Record<string, unknown>;
  abOutcomes: Array<{ variant: string; metric: string; delta: number }>;
}
```

**Validation.** Both live **in the data repo** under `.ever/`, committed and reviewable (FR-029, constitution §1) — guidance/config, **never code** (NFR-004). Versioned with the repo so any runtime can pick it up and continue (NFR-003, §13.1).

---

## Cross-cutting invariants

- **Code-free repo** — `JournalEntry`, `StandingInstructions`, `LearnedState`, and every committed artifact are data/guidance, never code (constitution §1, NFR-004).
- **Ordered & append-only** — the journal preserves issue order and is never rewritten (FR-002/005).
- **Delivery, not truth** — the loop's write-set excludes content facts by construction (FR-017/018).
- **Reproducible & replayable** — every generation's full provenance is recorded, so a proposal or landed change is reproducible and a bad response replayable offline against the exact data+model (NFR-007, §15.2).
- **Budget-bounded** — loop and replay honour per-client/per-route caps and per-run ceilings; breach degrades to cheap-tier + traces (NFR-008).

## As-built entity → code map (added during the docs↔code alignment pass — additive)

These ten design-sketch entities are realised in shipped code as follows (full per-FR table in research.md D15; nothing renamed or removed in the design — this maps the sketches to the implementation):

- **`TeachingCommand` / `JournalEntry`** → `apps/cli/src/contracts.ts` `JournalEntry` (field names per the as-built mapping under §1) + `apps/cli/src/journal.ts` `TeachingJournalStore`.
- **`TeachingJournal`** → the on-disk `.ever/journal/` directory the `TeachingJournalStore` lists in strict `index` order (append-only; the `git log` one-commit-per-teaching is the `GitProvider` step, `TODO(M2)` in `journal.ts`).
- **`ReplayRun`** + **`ReplayTarget`** + `SideEffectFilter`/`Replayer` → `apps/cli/src/commands/replay.ts` (`ReplayRun`, `ReplayTarget`, `EvalScore`, `isExcluded`, `applySince`); the re-run-through-Agent + eval scoring is `TODO(M2)` (research.md G2).
- **`LoopSignals`** + **`GenerationTraceRef`** → `packages/runtime/src/{traffic,demand,trace}/` (`traffic/rollup.ts`, `demand/contracts.ts` shapes, `trace/trace.ts`/`trace/replay.ts` provenance).
- **`ImprovementProposal`** (delivery) → the propose-only `0 review` shape (`apps/cli/src/commands/review.ts`); the delivery write-set guard + runtime Reviewer drive are `TODO(M2)`.
- **`SelfImprovementLoop`** + **`AutonomyPolicy`** + **`BudgetGuard`** → `apps/cli/src/commands/loop.ts` + `apps/cli/src/loop-budget.ts` (`parseLoopBudget`, `LoopBudget`, `LoopStop`) for the bounded run; the per-route autonomy dial is realised for shape growth in `@ever-zero/plugin-self-building`'s `gate/autonomy.ts` (`faithfulnessBarFor`/`reviewModeFor`).
- **`EvalGate`** → consumed (feature 017) + the plugin's `gate/gate.ts` `gateProposal` for shape proposals (the four-eval `ProposalEvals`).
- **`PreviewEnvironment`** → consumed (feature 010); the plugin's `PreviewRenderer` seam (`contracts.ts`) renders one immutable preview URL per shape proposal.
- **`DataModelKitTriple`** + **`Promotion`/`Rollback`** → consumed (feature 010); the trace replay's `ReplayVersions`/`replayDrift` (`packages/runtime/src/trace/replay.ts`) reasons over the data/model/kit triple for byte-exact reproducibility (NFR-007).
- **`StandingInstructions` / `LearnedState`** → the `.ever/instructions.md` + `.ever/state.json` skeleton emitted by `apps/create-ever-zero/src/templates/dotever.ts` (`planDotEverSkeleton`, `STATE_VERSION`); the loop's write-back is `TODO(M2)`.
- **v2 self-building entities** (`ShapeGrowthProposal`/`RouteManifestEntry`/`ContentGap`/`DemandLedger`) → shared shapes in `packages/runtime/src/demand/contracts.ts` (`RouteManifest(Entry)`, `RouteProposal`, `ContentGap`, `DemandLedger`), grown/retired by `@ever-zero/plugin-self-building`'s `manifest/route-manifest.ts`; the shape dimensions are `SHAPE_DIMENSIONS`/`ShapeDimension` (`shape/propose-shape.ts`, `contracts.ts`).
