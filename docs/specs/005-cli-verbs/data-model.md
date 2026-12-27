# Data Model: The 0 CLI command surface

Entities, fields, relationships, and validation for the `0` command surface. Written as
TS-ish interfaces (the authoritative contracts live in `contracts/`). Every entity traces to
the design doc (§38–§40, §70, §24.5–§24.7) and the spec's Key Entities. The CLI owns the
*surface* shape; the things a verb drives (render, proxy, scaffold, console loop) are other
features.

---

## 1. The `0` binary and its two registers

The single entry point. One verb tree, one console, one shared `ever.yml` / data repo / Agent
(§70 lines 4427–4429).

```ts
/** Which surface an invocation uses. */
type Register =
  | "verb"      // deterministic one-shot framework CLI (0 build, 0 deploy …)
  | "console";  // bare 0 → agentic teaching console (feature 006) OR branch (feature 011)

interface CliInvocation {
  argv: string[];
  register: Register;          // "verb" iff a recognised verb is present; else "console"
  cwd: string;                 // used by repoContext to decide the bare-0 branch
  repoContext: RepoContext;
}

/** The cheap, no-model gate that decides the bare-0 branch (§24.7 lines 2251-2253). */
interface RepoContext {
  isEverRepo: boolean;         // an ever.yml + .ever/ present here
  dirState: "empty" | "has-content" | "detected-app" | "ever-repo";
  detectedApp?: "next" | "astro" | null;   // signal scan only; detection lives in feature 011
}
```

**Validation / invariants**

- `register === "verb"` **iff** `argv[0]` matches a registered command; otherwise `"console"`.
- The branch decision MUST be a filesystem gate — **no model call** decides the register
  (research D1).
- Bare-`0` branches: `empty → scaffold (feature 011)`, `has-content → autodiscover (011)`,
  `detected-app → offer in-place init (011)`, `ever-repo → console (006)` (spec FR-003/FR-004).

---

## 2. Verb (the one-shot unit)

A scriptable invocation that does exactly one thing and exits with a status code (§70.3 lines
4690–4695; spec FR-002).

```ts
type SideEffectClass =
  | "read-only"     // 0 why, 0 status, 0 inspect, 0 check, 0 logs, 0 config(read)
  | "data-diff"     // teaching verbs, 0 memory (direct guidance edit), 0 import, 0 add/remove (ever.yml diff)  [v2: NO 0 content update]
  | "deploy"        // 0 deploy/promote/rollback/alias/build
  | "autonomous"    // 0 loop, 0 goal, 0 workflow, 0 schedule, 0 watch
  | "session";      // bare 0 (console) — not a one-shot

interface Verb {
  name: string;                  // e.g. "build", "deploy", "fact", "shadow"
  topic?: string;                // for contributed 0 <topic>:<cmd> (e.g. "analytics")
  args: VerbArg[];
  flags: VerbFlag[];
  sideEffect: SideEffectClass;
  origin: "core" | "plugin";     // plugin verbs arrive at runtime (§70.4)
  machineOutput: true;           // every verb prints machine-readable output (FR-002)
  opensPrompt: false;            // a one-shot verb NEVER opens an interactive prompt (FR-002)
}

interface VerbArg  { name: string; required: boolean; variadic?: boolean; }
interface VerbFlag { name: string; takesValue: boolean; default?: string | boolean; }
```

**Validation / invariants**

- A `Verb` with `sideEffect !== "session"` MUST exit with a status code and MUST NOT open a
  prompt (FR-002). The `session` register is the bare `0` console only.
- `machineOutput` is always true so "another agent calls" the same surface (§70.3 line 4692;
  FR-030).

---

## 3. Teaching verb + destination

A verb whose payload is an **intent the model interprets**, not a CRUD write (§38.1 lines
2931–2933; research D4).

```ts
type TeachingVerbName =
  | "fact" | "correct" | "forget"           // → content
  | "prefer" | "always" | "never" | "tone"  // → .ever/instructions.md
  | "learn"                                  // → content + skills
  | "connect"                                // → .ever/ + a skill
  | "goal"                                   // → a goal the loop works
  | "init";                                  // [v2] → scaffold .ever/instructions.md + journal (§38.1 Table 30)

type TeachingDestination =
  | "content"                 // facts/corrections/forgets, learned docs
  | "instructions"            // .ever/instructions.md (prefer/always/never/tone)
  | "ever+skill"              // connect: .ever/ binding + a skill
  | "content+skills"          // learn: content + skills
  | "loop-goal"               // goal: an objective for 0 loop
  | "instructions+journal";   // [v2] init: scaffold guidance + journal in place

interface TeachingVerb extends Verb {
  name: TeachingVerbName;
  intent: string;             // free-text the model interprets; NEVER a field path + value
  declaredDestination: TeachingDestination;  // where the result is EXPECTED to land (Table 30)
  proposesDiff: true;         // result is a reviewable Git diff, never a hand-authored component
  appendsJournal: true;       // every model-interpreted teaching verb appends one ordered journal entry (FR-016)
}

// [v2] The non-teaching data verbs and the guidance escape hatch — NOT teaching verbs.
// There is NO `0 content update` field-write verb (§24.4/§38.1).
//
// SHIPPED reconciliation (spec FR-009d): bulk ingest is `0 content import` under a SCOPED
// `0 content <import|validate>` topic (the `0 content` name retained, `update` removed) AND a
// TOP-LEVEL `0 validate`. There is no standalone top-level `0 import`. Modeled below as both the
// scoped `content` topic actions and the top-level `validate`.
type DataVerbName = "content" | "validate";   // content <import|validate> → ingest/check; validate → top-level read-only check
type ContentAction = "import" | "validate";   // the ONLY `0 content` actions — never `update`
interface DataVerb extends Verb {
  name: DataVerbName;
  contentAction?: ContentAction;             // present for the scoped `0 content <action>` topic
  // no `intent`, no `declaredDestination`; `validate` is read-only (sideEffect "read-only", appends nothing)
}

// [v2 SHIPPED] Specialist sub-agents manager — the one-shot facet of the §38.2 sub-agent primitive.
type AgentsAction = "list" | "create";        // list = CI-safe one-shot; create = scoped-tools agent file
interface AgentsVerb extends Verb {
  name: "agents";
  action: AgentsAction;                       // 0 agents list | 0 agents create <name> --description --tools
}

// [v2 SHIPPED] Source-migration verb — detect→import→map→verify→cut over (feature 015).
interface MigrateVerb extends Verb {
  name: "migrate";
  section?: string;                           // 0 migrate [<section>]; invariant: appCodeLines === 0
}
interface MemoryVerb extends Verb {          // 0 memory <edit> — the ONLY direct, non-intent edit
  name: "memory";
  editsDirect: ".ever/instructions.md";      // guidance only, NEVER content (FR-009b, NFR-002)
  intent: false;                             // not model-interpreted — a direct hand-edit
  appendsJournal: false;                     // no model-interpreted journal entry (still a reviewable Git diff)
}
// Detailed ops-verb shapes (env/link/pull/promote/rollback/logs/inspect/domains/alias) and the
// console primitives are owned by `034-cli-ops-verbs`; the memory/skills/tools primitive formats
// by `027-agentic-primitives`; the journal/replay loop by `013-self-improvement`.
```

**Validation / invariants**

- A `TeachingVerb` MUST submit `intent` to the `AgentProvider`; it MUST NOT perform a direct
  field write. **v2: there is no `0 content update` verb** — editing content IS teaching
  (§24.4, §38.1 Table 30). The only sanctioned direct edit is the non-teaching `0 memory <edit>`
  escape hatch, scoped to durable guidance (`.ever/instructions.md`), never content (spec
  NFR-002, FR-009b; cross-ref `034-cli-ops-verbs`, `027-agentic-primitives`).
- `import` (ingest) and `validate` (read-only schema check) are **non-teaching** data verbs:
  they carry no `intent`/`declaredDestination` and append no journal entry. **Shipped:** ingest is
  `0 content import <source>` (scoped `0 content` topic, action ∈ `import|validate`) and the schema
  check is the top-level `0 validate` (read-only, non-zero exit on problems → CI gate). There is no
  standalone top-level `0 import`; `0 content` exposes no `update` action (spec FR-009d).
- `0 agents <list|create>` and `0 migrate [<section>]` are **non-teaching** verbs added in the
  shipped surface (FR-009e/FR-009f): `agents list` is a CI-safe one-shot listing, `agents create`
  writes an agent file (data diff), and `migrate` writes only confirmed facts (`appCodeLines: 0`).
- `0 why` and `0 validate` are **not** teaching verbs — they are read-only and append nothing
  (research D9; spec FR-009a/NFR-006).
- `declaredDestination` records the doc's stated landing (Table 30); the **model** still
  decides the precise file, so this is an expectation, not a write target.

---

## 4. Teaching journal

The ordered, append-only record of every teaching intent, kept as reviewable repo data so the
site's learned behaviour is portable and replayable (§38.1 lines 2985–2995; §45 Listing 16).

```ts
interface JournalEntry {
  index: number;              // strict order — replay re-runs in this order (FR-020)
  verb: TeachingVerbName;     // fact | correct | … | goal
  intent: string;            // the exact intent string the operator gave
  at: string;                // ISO timestamp
  tag?: string;              // optional tag for `0 replay --since <tag>` (semantics: NEEDS CLARIFICATION)
  commit?: string;           // resulting Git commit ref (provenance)
  author?: string;          // who taught it (e.g. editor@acme) — provenance, free (§71.4 line 4986)
  sideEffecting?: boolean;   // [v2 SHIPPED] true when the teaching triggers a mutation/capability —
                             // EXCLUDED from `0 replay` re-runs (reported skipped, never re-executed; FR-024)
}

interface TeachingJournal {
  entries: JournalEntry[];    // append-only; never reordered or rewritten
  location: ".ever/journal/"; // committed, reviewable repo data — "not code" (§38.1 line 2987)
}
```

**Validation / invariants**

- **Append-only.** Entries are added at the tail; never reordered, edited, or deleted (a lost
  or reordered entry corrupts `0 replay`, research D5).
- Written through the **`GitProvider`** (isomorphic-git + Octokit), never a shelled-out `git`.
- The journal stores **facts about how the site was taught**, never code (Constitution
  Principle 1).

---

## 5. Loop budget (bounded autonomy)

The caps that keep `0 loop` / `0 goal` from running away (§38.2 lines 3017–3018; §76.5 lines
6198–6220; research D7).

```ts
interface LoopBudget {
  evalBar: number;            // stop when this golden-eval quality is reached (e.g. 0.9)
  spendCeiling?: string;      // money cap (denial-of-wallet defence, §76.5)
  toolCallCeiling?: number;   // max tool calls (§76.5 line 6199)
  fileTouchCeiling?: number;  // max files the loop may touch (§76.5 line 6199)
}

interface AutonomousRun {
  goal: string;               // 0 loop "<goal>" / 0 goal "<objective>"
  budget: LoopBudget;         // REQUIRED — a run cannot start uncapped
  stoppedBy?: "eval-bar" | "budget" | "tool-calls" | "file-touch";  // why it stopped
  capHitTraced: true;         // a cap hit is a traced event, NOT a silent failure (§76.5 line 6207)
}
```

**Validation / invariants**

- `0 loop` / `0 goal` MUST refuse to start without a `LoopBudget` (spec NFR-004); enforcement
  is the runtime's, the CLI wires and surfaces the caps.
- Reaching any ceiling MUST surface a traced stop (`stoppedBy`), never continue spending.

---

## 6. Workflow and schedule

```ts
interface Workflow {
  name: string;               // 0 workflow <name>
  location: ".ever/workflows/";
  steps: string[];            // deterministic, defined steps (e.g. learn → regenerate → eval → deploy)
}

interface Schedule {
  command: string;            // 0 schedule "<cmd>" <cadence> — a teaching/refresh command
  cadence: string;            // e.g. "daily" (cadence grammar: NEEDS CLARIFICATION, spec Clarif. 5)
}
```

**Validation / invariants**

- A `Workflow` is **deterministic** defined steps (§38.2 Table 31 line 3017), distinct from a
  `loop` (autonomous).
- `Schedule.command` is itself a `0` invocation (e.g. `0 learn <feed>`), run on cadence (§38.2
  line 3007).

---

## 7. Shadow session + promotion (surface only)

The `0 shadow` verb surface; the proxy/parity loop is **feature 014** (§24.6, §71.3).

```ts
interface ShadowSession {
  origin: string;             // 0 shadow <url>
  shadowDomain: string;       // owner-only domain (e.g. shop-shadow.ever.internal)
  // routes, parity scores, corpus → feature 014 (runtime storage, not this surface)
}

interface ShadowPromotion {
  routes: string[];           // 0 shadow promote <route...> — variadic + globs (§71.3 line 4970)
  originFallback: true;       // origin retained as fallback after cut-over
  mutationRoutesExcluded: true; // side-effecting routes are NEVER auto-promoted (FR-024)
}
```

**Validation / invariants**

- `0 shadow promote` MUST NOT cut over a mutation (side-effecting POST) route via replay
  (FR-024; §71.3 line 4968 "/cart — (mutation, never replayed)").
- Before anything enters the repo, personalised/authenticated responses are bucketed by
  visitor class and PII-stripped (NFR-007) — enforced in feature 014; the verb surface only
  triggers it.
- Arity: the table says `<route>`; the transcript shows multiple args + a glob — modelled as
  `routes: string[]` pending confirmation (spec Clarification 6).

---

## 8. Extension-contributed verb

A `0 <topic>:<cmd>` command added by an installed plugin at runtime (§70.4 lines 4724–4763).

```ts
interface ContributedVerb extends Verb {
  origin: "plugin";
  topic: string;              // e.g. "analytics" → 0 analytics report; or a deploy target → 0 <target>:logs
  fromPackage: string;        // ever-plugin-NAME / @ever-zero/proto-NAME providing it
  appearsInHelpOnInstall: true;  // shows in 0 --help the moment the plugin installs (FR-028)
  removableCleanly: true;     // 0 remove reverses it (FR-028)
}
```

**Validation / invariants**

- A contributed verb appears in `0 --help` **without any core rebuild** (§70.4 line 4726;
  FR-028) and `0 remove` cleanly reverses the addition (line 4762).
- Loading/grant/wiring is delegated to `@ever-zero/kernel` (research D3); this surface only routes
  to it.
- `0 ui` is itself a contributed verb from the optional `ever-plugin-ui` — **absent until
  `0 add ui`** (§71.5 lines 5031–5033; FR-025).

---

## 9. Register-choice rule (the operator-facing relationship)

```ts
/**
 * The rule of thumb (§70.3 line 4709):
 *   name the EXACT change  → use a verb       (register "verb")
 *   name only the INTENT   → open the console  (register "console")
 * They share state, so an operator moves between them freely (§70.3 line 4710).
 */
```

---

## 10. Command base + context seams (v2 SHIPPED — additive)

The as-built `EverCommand` base and the kernel-bridge `CommandContext` carry additive seams beyond
the minimal contract. These do not change any verb's observable one-shot contract.

```ts
interface EverCommandBase {
  readonly opensPrompt: false;   // INVARIANT (FR-002) — a one-shot verb never prompts
  requiresBoot: boolean;         // [v2] default true; read-only/no-provider verbs set false to skip
                                 // kernel/AgentProvider boot (validate/memory/init/check/status/config)
  oneShot(ctx: CommandContext): Promise<VerbResult>;  // the body every verb implements
}

/** [v2] `--profile <name>` is read from raw argv by the base and honored by ANY verb (FR-031). */
type ProfileFlag = string | undefined;

/** The shipped CommandContext (kernel-bridge) — richer than the minimal contract sockets. */
interface ShippedCommandContext {
  cwd: string;
  isEverRepo: boolean;
  repo: RepoContext;             // the bare-0 branch gate
  agent: AgentProvider | null;   // NULLABLE: null outside an Ever Zero repo / before boot / no provider
  resolved: ResolvedRuntime | null;  // the kernel boot result, when booted
  journal: TeachingJournalStore; // the ordered append-only store
  config: EverYml;               // effective ever.yml (with a --profile overlay applied if selected)
  profile: Profile | null;       // the applied --profile overlay, or null (FR-031)
  log(line: string): void;       // machine-readable logger so another agent can drive 0 (FR-030)
}
```

**Validation / invariants**

- `requiresBoot = false` MUST NOT change the one-shot contract (machine output, status-code exit,
  never prompt); it only skips provider resolution for verbs that need none (FR-032).
- A `--profile` overlay is declarative and applied at context-build time; secrets stay by name
  (NFR-009). The overlay is the `0` surface of the §034 `--profile` primitive (FR-031).

---

## Entity relationships (summary)

- **`0` binary** → has two **Registers**; a **Verb** is the unit of the verb register, the
  **console** is the unit of the console register.
- **TeachingVerb** *is-a* **Verb**; it appends a **JournalEntry** to the **TeachingJournal**
  and proposes a reviewable diff to **content** or **`.ever/`**.
- **AutonomousRun** (`loop`/`goal`) *requires* a **LoopBudget**; **Workflow** and **Schedule**
  are the deterministic/cadenced automation siblings.
- **ShadowSession** + **ShadowPromotion** are the adoption surface (internals → feature 014).
- **ContributedVerb** *is-a* **Verb** with `origin: "plugin"`, resolved through `@ever-zero/kernel`
  at runtime; `0 ui` is one such verb.
