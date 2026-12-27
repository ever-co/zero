# Data Model: Two eval harnesses + observability (`017-eval-harnesses`)

Entities, fields, relationships, and validation for the render-faithfulness harness, the CLI-trajectory harness, and OpenTelemetry observability. Types are TS-ish sketches; the authoritative runtime schemas are Zod-via-Standard-Schema (Appendix L.3) and live in `contracts/`. Every entity traces to a spec Key Entity + design anchor.

> **As-built note.** The CLI-trajectory + observability entities below are shipped in `apps/e2e/src/` (Trajectory* / CorpusPassRate in `schemas.ts`; the observability entities under `src/otel/`). The render-faithfulness entities (`RenderEvalCase`, `Projection`, `GoldenSnapshot`/`GoldenDiff`, `FaithfulnessReport`, `DeterministicGateResult`, `JudgeRubricScore`, `RenderEvalResult`) are the **target contract** for the not-yet-extracted `@ever-zero/eval` (plan.md *As-built reconciliation*, G-2): the deterministic-gate + per-claim faithfulness they describe ship today in `packages/runtime/src/pipeline/validate.ts`+`ground.ts` (`checkFaithfulness`, `computeDataVersion`) and the proposal-level gate in `packages/plugins/self-building` (`ProposalEvals = {faithfulness, policy, a11y, linkIntegrity}`); in `apps/e2e` the render verdict is reached through the injected `RenderEvalEntry` seam. The *As-built additive entities* section at the end records the shipped helper/seam types beyond these contract entities.

> **Convention:** a `Version` is a content/config hash (data-version = content hash per §10/§13.1; model/kit versions are config-pinned). A `Route` is the stable URL pattern (e.g. `/careers/[slug]`, §76.3). A `Seed` makes a projection reproducible (P3).

---

## Render-faithfulness harness

### `RenderEvalCase` — the unit under test (spec: Render-quality eval corpus; FR-001)
The site's corpus entry in `.ever/evals/`. **Owned by the site.**
```ts
interface RenderEvalCase {
  id: string;                       // stable case id within the corpus
  intent: ResolvedIntent;           // resolved intent (e.g. { name: "jobs.detail", slug: "staff-eng" })
  dataVersion: Version;             // content hash of the grounding data
  kit: KitRef;                      // { name, version } — kitVersion is a cache key (§10)
  seed: Seed;                       // makes the projection pinnable (P3 / NFR-001)
  audience?: "html" | "markdown" | "json";   // bi-modal projection target (P7); default "html"
  source: "evals" | "migration";    // ".ever/evals/" or the §24.2 migration corpus
}
```
*Validation:* `intent`, `dataVersion`, `kit`, `seed` all required (the pinnable triple-plus-kit). `source="migration"` cases carry a back-reference to the original Next.js/Astro page for content-parity diffing (§24.2).

### `Projection` — what the Agent produced for a case (FR-001)
```ts
interface Projection {
  case: RenderEvalCase["id"];
  audience: "html" | "markdown" | "json";
  body: string;                     // inert HTML / Markdown / JSON (never client script — P6)
  claims: Claim[];                  // extracted checkable assertions (see FaithfulnessReport)
  groundingSnapshotRef: string;     // the snapshot the projection cites (provenance)
}
```

### `GoldenSnapshot` — pinned projection, diffed like code (spec: Golden snapshot; FR-004)
```ts
interface GoldenSnapshot {
  case: RenderEvalCase["id"];
  pinnedOn: { intent: ResolvedIntent; dataVersion: Version; seed: Seed };  // the triple (P3)
  projection: Projection;           // the frozen expected output
}
interface GoldenDiff {
  case: RenderEvalCase["id"];
  changed: boolean;
  diff: string;                     // human/agent-readable diff
  verdict: "improvement" | "regression" | "unreviewed";  // a REVIEWER decides — informative, not auto-blocking
}
```
*Validation:* a `GoldenDiff` MUST NOT by itself set the overall verdict to fail; `verdict` is set by a human/agent reviewer (FR-004, edge case). Golden cases are only meaningful under constrained decoding (NFR-001).

### `FaithfulnessReport` — the load-bearing trust signal (spec: Faithfulness score; FR-002/003)
```ts
interface Claim {
  text: string;
  citesSnapshot: string;            // the grounding snapshot this claim cites
  supported: boolean;               // verified against grounding (NFR-002)
  action: "kept" | "flagged" | "stripped";  // unsupported assertions flagged or stripped
}
interface FaithfulnessReport {
  case: RenderEvalCase["id"];
  route: Route;
  score: number;                    // 0..1, per-case
  claims: Claim[];
}
interface PerRouteFaithfulness {    // FR-003 — reported PER ROUTE, not just aggregate
  route: Route;
  p50: number;                      // operator-watched (§76.2: p50 >= 0.95 healthy)
  min: number;                      // operator-watched (no route < 0.85 healthy)
  caseCount: number;
}
```
*Validation:* a claim with `supported=false` MUST be `flagged` or `stripped`, never silently `kept` (NFR-002). `score` is per-claim-derived; the harness MUST NOT accept a raw model assertion as fact (P5).

### `DeterministicGateResult` — the binary hard gate (spec: Deterministic gate; FR-005)
```ts
interface DeterministicGateResult {
  case: RenderEvalCase["id"];
  schema: { pass: boolean; violations: string[] };   // kit-schema (Zod/Standard Schema)
  policy: { pass: boolean; violations: string[] };   // brand/voice policy
  a11y:   { pass: boolean; violations: string[] };   // axe-core (NFR-009, P11)
  pass: boolean;                    // = schema.pass && policy.pass && a11y.pass (BINARY, never a score)
}
```
*Validation:* `pass` is the AND of all three. If `pass=false`, the case **MUST NOT pass overall**, regardless of judge or faithfulness (FR-005, §76.1 "never renders").

### `JudgeRubricScore` — advisory only (spec: LLM-judge rubric score; FR-006)
```ts
interface JudgeRubricScore {
  case: RenderEvalCase["id"];
  tone: number;          // 0..1
  completeness: number;  // 0..1
  faithfulness: number;  // 0..1 (the judge's view; distinct from the deterministic FaithfulnessReport)
  rationale: string;     // produced via AgentProvider + Output.object (schema-validated)
  authority: "advisory"; // CONST — never the sole gate (FR-006)
}
```
*Validation:* `authority` is fixed to `"advisory"`. A `JudgeRubricScore` MUST NOT flip a `DeterministicGateResult` in either direction (edge case; gate-authority test).

### `RenderEvalResult` — the combined verdict (FR-005/006/007)
```ts
interface RenderEvalResult {
  case: RenderEvalCase["id"];
  route: Route;
  gate: DeterministicGateResult;          // hard, binary
  faithfulness: FaithfulnessReport;       // per-claim/per-route
  golden: GoldenDiff;                     // informative
  judge: JudgeRubricScore;                // advisory
  pass: boolean;                          // = gate.pass && !faithfulnessRegressed && !policyRegressed
  blocks: "promotion" | null;             // a regression blocks PROMOTION, never end users (FR-007)
}
```
*Authority order (computed):* `gate.pass` is necessary; then a faithfulness or policy **regression** (vs the route's prior baseline / golden) blocks promotion; the golden diff is reviewed; the judge advises. (§76.1.)

**Relationships:** `RenderEvalCase 1—1 Projection`; `Projection 1—1 {GoldenDiff, FaithfulnessReport, DeterministicGateResult, JudgeRubricScore} → RenderEvalResult`. `PerRouteFaithfulness` aggregates many `FaithfulnessReport`s by route.

---

## CLI-trajectory harness (`apps/e2e`)

### `TrajectoryTask` — a scripted CLI task (spec: Trajectory task; FR-009/010)
**Owned by the framework**, lives in `apps/e2e/tasks/*.yaml`.
```ts
interface TrajectoryBudget {        // the per-task ceilings (§76.1 worked example)
  toolCalls: number;                // e.g. <= 12
  filesTouched: number;             // e.g. <= 4
  turns: number;                    // e.g. <= 6
  wallMs: number;                   // e.g. <= 90_000
}
interface TrajectoryTask {
  id: string;                       // e.g. "add-contact-form"
  prompt: string;                   // "add a contact form to /contact, wired to the email tool"
  sandboxFixture: string;           // "fixture://acme-careers" — ephemeral data repo (FR-011)
  budget: TrajectoryBudget;
}
```
*Validation:* every budget field required and > 0. `sandboxFixture` MUST resolve to a throwaway fixture, never a production repo (NFR-006, P4).

### `TrajectoryResult` — recorded actuals + handoff verdict (spec: Trajectory result; FR-012/013)
```ts
interface TrajectoryActuals {
  toolCalls: number;
  filesTouched: string[];           // actual paths touched (e.g. content/contact.md, ever.yml, .ever/kit/ContactForm.schema)
  turns: number;
  errors: number;
  wallMs: number;
}
interface TrajectoryResult {
  task: TrajectoryTask["id"];
  actuals: TrajectoryActuals;
  budgetPass: boolean;              // every actual <= its ceiling
  renderEval: RenderEvalResult["pass"]; // FR-013 — the artifact-boundary handoff verdict
  pass: boolean;                    // = budgetPass && renderEval  (BOTH required)
}
```
*Validation:* `pass` requires **both** `budgetPass` and `renderEval` (FR-013/014 — a budget-passing run whose page fails render-eval MUST NOT pass overall; a render-passing page that blew the budget MUST NOT pass either, FR-009/§76.1).

### `CorpusPassRate` — the release gate (spec: Corpus pass-rate gate; FR-015/016)
```ts
interface CorpusPassRate {
  total: number;                    // e.g. 50
  passed: number;                   // e.g. 47
  rate: number;                     // 0.94
  threshold: number;                // >= 0.90 — RATIFIED as DEFAULT_CORPUS_THRESHOLD = 0.9 (apps/e2e/src/schemas.ts; resolves the [NEEDS CLARIFICATION]). Overridable per-call/--threshold.
  gatePass: boolean;                // rate >= threshold
  blocks: "cli-console-release" | null;  // blocks the release, not users
}
```

**Relationships:** `TrajectoryTask 1—1 TrajectoryResult`; `TrajectoryResult.renderEval` is produced by the **render harness** at the artifact boundary (the single coupling, FR-014); many `TrajectoryResult`s roll up to one `CorpusPassRate`.

---

## Observability

### `ProvenanceKeys` — carried on every span (spec: Provenance keys; FR-019, NFR-005)
```ts
interface ProvenanceKeys {
  intent: ResolvedIntent;           // resolved intent
  groundingSnapshot: string;        // the snapshot the response cited
  dataVersion: Version;             // ever.data@vNNN
  modelVersion: string;             // model id / version
  kitVersion: string;               // kit@vNN
  seed: Seed;
  tier: 0 | 1 | 2 | 3;              // render tier
  cache: "hit-exact" | "hit-semantic" | "miss";
}
```
*Validation:* all keys required; together they form the **replay recipe** — pinning the triple reproduces the exact response offline (§76.2, NFR-005).

### `GenerationTrace` — one served request (spec: Generation trace; FR-018)
```ts
interface Span {
  name: "http.request" | "route.resolve" | "cache.lookup" | "ground.snapshot"
       | "agent.generate" | "project.html" | "eval.sample" | "cache.write" | string;
  durationMs: number;
  provenance: ProvenanceKeys;       // every span carries them (FR-019)
  attributes: Record<string, string | number>;  // e.g. ever.tier, ever.cache, ever.cost_usd, ever.route
}
interface AgentSubtree {            // contributed by the AgentProvider (AI SDK + Gateway) — §76.2
  promptTokens: number;
  outputTokens: number;
  provider: string;                 // e.g. "anthropic"
  model: string;
  fallbackHops: number;             // gateway fallback count
  costUsd: number;
  constrainBackend?: string;        // e.g. "xgrammar" (local tier only)
}
interface GenerationTrace {
  traceId: string;
  route: Route;
  spans: Span[];                    // route resolve, cache lookup, ground, project, eval sample, cache write
  agent: AgentSubtree;              // correlated WITHIN the same trace (one query, FR-018)
  totalMs: number;
}
```

### `OperatorSignals` — the dashboard (spec: Operator dashboard signals; FR-021/023)
```ts
interface CostPerRoute {            // §76.3 — a live descending grouping
  route: Route;
  usdPer1k: number;                 // $/1k requests; directs promotion/prebake/review attention
  band: "<\$0.04" | "\$0.04-1" | "\$1-4" | string;  // Table-7 band; ">= $1-4" is a SIGNAL, not a failure
}
interface OperatorSignals {
  tierMix: { tier0_1: number; tier2: number; tier3: number };  // share at each (healthy: >=90% at 0/1)
  cacheHitRate: number;             // exact + semantic (healthy 90-98%)
  perRouteFaithfulness: PerRouteFaithfulness[];  // p50 + per-route min
  costPerRoute: CostPerRoute[];     // descending
}
```

### `AnomalyAlert` — early warning (spec: anomaly alerts; FR-022)
```ts
interface AnomalyAlert {
  kind: "tier3-spike" | "eval-score-drop" | "injection-pattern-match";  // §76.2/§51
  route?: Route;
  observed: number;
  baseline: number;
  firedAt: string;                  // ISO — "before users are affected"
}
```
*Validation:* an alert fires on a spike vs baseline, surfaced through the cost-per-route / faithfulness signals (FR-022). A persistently high cost-per-route band is a **signal**, not a harness failure (edge case).

**Relationships:** `GenerationTrace 1—1 ProvenanceKeys` (per span) `+ 1—1 AgentSubtree`. `OperatorSignals` aggregates many `GenerationTrace`s (tier mix, cache rate, cost/route) and many `FaithfulnessReport`s (per-route faithfulness). `AnomalyAlert`s derive from `OperatorSignals` thresholds.

---

## Cross-entity invariants (must hold across the whole feature)

1. **Authority order** — `DeterministicGateResult.pass=false ⇒ RenderEvalResult.pass=false`, irrespective of `JudgeRubricScore` or `FaithfulnessReport` (FR-005/006).
2. **Single coupling** — the *only* place a `TrajectoryResult` reads render quality is `renderEval` at the artifact boundary; no other field of either harness references the other (FR-014, NFR-010).
3. **Replay** — `GenerationTrace` + `ProvenanceKeys` reproduce a response offline; the same triple drives feature-013 rollback (NFR-005).
4. **Owner/location** — `RenderEvalCase` lives in the site's `.ever/evals/`; `TrajectoryTask` lives in the framework `apps/e2e/tasks/` (FR-001/016).
5. **Loop ceilings** — an autonomous `0 loop` agent run is itself bounded by a `TrajectoryBudget` (FR-017). *(As-built: NOT yet enforced — Known gap G-1; the loop is bounded by faithfulness bars + review mode in `packages/plugins/self-building` today.)*

---

## As-built additive entities (shipped helpers/seams beyond the contract entities)

> New types the shipped MVP added on top of the entities above; all in `apps/e2e/src/`. They are additive (no entity above changed) and trace to FR-024..031 / NFR-011..013.

### `RenderEvalEntry` — the injected artifact-boundary seam (FR-024; `handoff.ts`)
```ts
interface RenderEvalEntry {
  // Run render-eval over what the agent produced in the sandbox; only `.pass` crosses back (NFR-010).
  evaluateSandbox(input: { cwd: string; fixture: string }): Promise<{ pass: boolean }>;
}
// makeHandoff(entry) → (sandbox) => { pass }   // narrows to EXACTLY { pass }
// alwaysPassEntry  — dry-run default (NOT for CI)
// alwaysFailEntry  — fail-closed default (a forgotten injection fails loud)
```

### Trajectory helper constants/functions (FR-025/027; `schemas.ts`, `budget.ts`)
```ts
const DEFAULT_CORPUS_THRESHOLD = 0.9;                          // ratifies Q1
const WORKED_EXAMPLE_BUDGET: TrajectoryBudget;                 // {12,4,6,90_000}
function overallPass(p: { budgetPass: boolean; renderEval: boolean }): boolean;  // single pass rule
const PASS_REQUIRES_BOTH = true;                               // invariant marker (re-exported value)

// budget.ts — single dimension table + derived reporting
interface BudgetBreakdown { toolCalls: BudgetLine; filesTouched: BudgetLine; turns: BudgetLine; wallMs: BudgetLine }
interface BudgetLine { actual: number; ceiling: number; pass: boolean }
type BudgetDimension = keyof BudgetBreakdown;
const BUDGET_DIMENSIONS;                                       // {key,label,actualOf}[] — the source of truth
function failedDimensions(b): BudgetDimension[];              // canonical-order blown ceilings
function explainBudget(b): string;                            // one-line human explanation
```
*Invariant:* `budgetPass(b) === (failedDimensions(b).length === 0)`.

### Corpus gate options (FR-026; `corpus.ts`)
```ts
interface CorpusGateOptions {
  threshold?: number;                                          // default DEFAULT_CORPUS_THRESHOLD
  isPass?: (r: TrajectoryResult) => boolean;                   // default r => r.pass (PASS_REQUIRES_BOTH)
}
// corpusPassRate(results, threshold | CorpusGateOptions) — empty corpus throws; out-of-range threshold throws (RangeError, [0,1]).
```

### Sandbox open options (FR-028; `sandbox.ts`)
```ts
interface OpenSandboxOptions {
  prefix?: string;                  // mkdtemp prefix (default "ever-e2e-"); stays under tmpdir (NFR-006)
  requireFixture?: boolean;         // throw on a missing fixture instead of seeding an empty tree (default false)
}
// withSandbox(ref, fn, keep?, options?) — always disposes unless keep; callback error surfaced over dispose error.
// fixtureName(ref) — rejects a non-fixture:// scheme AND an empty name.
```

### Corpus loader options (FR-029; `tasks.ts`)
```ts
const TASK_FILE_EXTENSIONS = [".yaml", ".yml"];
interface LoadCorpusOptions { recursive?: boolean }            // descend subdirs (default false)
// loadTask(path) validates at load, naming the file (+ cause); loadCorpus/listTaskFiles return STABLE sorted order.
```

### Agent recorder options (FR-030; `runner.ts`)
```ts
interface RecordAgentRunOptions { seed?: number; signal?: AbortSignal }  // forwarded as GenOpts ONLY when pinned
// recordAgentRun(agent, prompt, options?) → TrajectoryActuals
//   turns = count of terminal `final` deltas; a stream rejection ⇒ errors += 1 (not a throw);
//   toolCalls/filesTouched stubbed to 0 / [] (G-3/M5).
```

### Observability seams/helpers (FR-031, NFR-013; `src/otel/`)
```ts
interface SpanExporter { export(trace: GenerationTrace): void }            // token-selected (P8/P9)
interface OtelOptions { exporter?: SpanExporter; baseline?: AnomalyBaseline; now?: () => string }
interface OtelObservability {                                              // contribution surface
  readonly configured: boolean;                                           // false ⇒ every method is a no-op (FR-020)
  record(trace): void;
  signals(perRouteFaithfulness?: PerRouteFaithfulness[]): OperatorSignals;
  anomalies(signals): AnomalyAlert[];
  replayRecipe(trace): ProvenanceKeys;                                    // throws on an empty (span-less) trace
  recordedTraces(): readonly GenerationTrace[];                           // defensive copy; [] when unconfigured
}
const RenderTierLiteral; const CacheOutcome;                              // provenance enums (provenance.ts)
const PROVENANCE_ATTR_PREFIX = "ever.";
function provenanceAttributes(p, { prefix?, paramSeparator? }?);          // flatten → ever.* attrs
function isCorrelated(trace): boolean;
function correlationIssues(trace): string[];                             // reasons; isCorrelated === (issues.length===0)
const COST_BANDS; function costBand(usdPer1k): string;                    // Table-7 (§76.3)
interface AnomalyBaseline { tier3Share; tier3Delta; faithfulnessFloor; injectionHits?; injectionFloor? }
const DEFAULT_BASELINE; const DEFAULT_INJECTION_FLOOR = 1;                // injectionFloor clamped to >= 1
```

### Plugin surface (NFR-013; `plugin.ts`)
```ts
interface E2ePluginOptions { otel?: OtelOptions; sinkName?: string }
const DEFAULT_OBSERVABILITY_SINK_NAME = "ever-e2e-otel";
// createE2ePlugin(options?) → EverPlugin (definePlugin name "@ever-zero/e2e"):
//   CommandPoint += {name:"e2e run"}, {name:"eval"}; ObservabilityPoint += a no-op-safe sink; hooks.observe forwards.
//   Declares NO `provides` — the harness consumes seams (Principle 2).
```
