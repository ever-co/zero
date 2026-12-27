/**
 * Contract: the complete `0` command surface, as a typed catalog.
 *
 * This is the machine-checkable form of the design doc's §70.1 tables and the
 * teaching/automation tables of §38.1/§38.2. Every entry is a verb the `0` binary
 * exposes (or a register), with its args, flags, register, side-effect class, and — for
 * teaching verbs — the place its result is declared to land.
 *
 * This file is a CONTRACT, not an implementation. It fixes the WHAT of the surface; the HOW
 * (oclif Command classes, dispatch) lives in `apps/cli/src` (the runtime mirror is
 * `apps/cli/src/command-surface.ts`). Plugin-contributed verbs (`0 <topic>:<cmd>`) are NOT
 * listed here — they arrive at runtime via the kernel (§70.4).
 *
 * SHIPPED-STATE NOTE (v2 / apps/cli): the as-built catalog adds the non-teaching data verbs
 * `validate`/`memory`, the sub-agent manager `agents`, the Vercel-parity ops verbs `pull`/`domains`,
 * the migration verb `migrate`, and richer flags on `deploy`/`env`/`inspect`/`replay`/`eval`. The
 * former "literal escape hatch" `0 content` is RETAINED but SCOPED to `import|validate` only (NO
 * `content update`). Also note oclif's shipped `topicSeparator` is a SPACE (so `0 shadow promote`,
 * `0 analytics report`), though contributed/topic verbs are keyed `topic:cmd` for lookup here. The
 * detailed ops-verb semantics are owned by 034-cli-ops-verbs; this catalog only carries the verbs.
 *
 * Grounding: spec FR-001..FR-030; design §38, §39, §40, §70. Nothing invented.
 */

export type Register = "verb" | "console";

export type SideEffectClass =
  | "read-only"
  | "data-diff"
  | "deploy"
  | "autonomous"
  | "session";

/** Where a teaching verb's result is declared to land (§38.1 Table 30). The MODEL decides the
 *  precise file; this is the doc's stated destination, not a write target. */
export type TeachingDestination =
  | "content"
  | "instructions"          // .ever/instructions.md
  | "ever+skill"            // .ever/ binding + a skill
  | "content+skills"
  | "loop-goal"
  | "instructions+journal"  // [v2] init — scaffold .ever/instructions.md + the journal in place
  | "none";                 // 0 why — read-only, lands nowhere

export interface VerbArg {
  name: string;
  required: boolean;
  variadic?: boolean;
}

export interface VerbFlag {
  name: string;
  takesValue: boolean;
  default?: string | boolean;
}

export interface VerbSpec {
  /** literal invocation token after `0` (or `topic:cmd` for contributed verbs) */
  name: string;
  /** one-line purpose, verbatim-faithful to §70.1 */
  purpose: string;
  args: VerbArg[];
  flags: VerbFlag[];
  register: Register;
  sideEffect: SideEffectClass;
  /** teaching verbs only */
  teaching?: { intent: true; destination: TeachingDestination; appendsJournal: boolean };
  /** spec requirement(s) this verb satisfies */
  fr: string[];
}

/**
 * The catalog. Order groups by what you are doing, mirroring §70.1.
 * `[NC]` in a purpose marks a NEEDS-CLARIFICATION shape (see plan Complexity & Risks).
 */
export const COMMAND_SURFACE: VerbSpec[] = [
  // ── register / entry ────────────────────────────────────────────────────────────────────
  { name: "(bare)", purpose: "Open the agentic console, or branch on directory contents (§24.7)",
    args: [], flags: [], register: "console", sideEffect: "session", fr: ["FR-003", "FR-004"] },
  // v2 SHIPPED: `0 init` is ONE verb with both facets — it adds `.ever/` + a minimal root `ever.yml`
  // (operator facet, FR-005) AND scaffolds `.ever/instructions.md` + the teaching journal in place
  // (teaching facet, FR-009c). Idempotent: an already-initialized repo is left untouched.
  { name: "init", purpose: "Initialize Ever Zero in place: add .ever/ + ever.yml AND scaffold instructions.md + journal (§24.7, §38.1)",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-005", "FR-009c"] },

  // ── conventional project / deploy (conventional names, FR-006/FR-029) ───────────────
  { name: "dev", purpose: "Run the renderer locally with live reload + preview URL — next dev/vite",
    args: [], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "build", purpose: "Snapshot the data repo into deployable artifacts (prebake tiers) — next build",
    args: [], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "deploy", purpose: "Deploy via the configured target adapter — vercel/wrangler",
    // v2 SHIPPED flags: --prebuilt (deploy the existing immutable render, no re-render) and
    // --target=<env> (pick the environment), per §62. Detailed semantics owned by 034.
    args: [], flags: [
      { name: "prod", takesValue: false },
      { name: "prebuilt", takesValue: false },
      { name: "target", takesValue: true },
    ], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "promote", purpose: "Promote an existing build to production without rebuilding — vercel promote",
    args: [{ name: "deployment", required: true }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "rollback", purpose: "Repoint production at a previous deployment instantly — vercel rollback",
    args: [{ name: "deployment", required: false }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "alias", purpose: "Attach or move a domain/alias onto a deployment — vercel alias",
    args: [{ name: "deployment", required: true }, { name: "domain", required: true }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "inspect", purpose: "Show one deployment's metadata: routes, tier mix, build log — vercel inspect",
    // v2 SHIPPED: --logs surfaces the provenance-rich render traces alongside the metadata.
    args: [{ name: "deployment", required: true }], flags: [{ name: "logs", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-006"] },
  { name: "logs", purpose: "Stream runtime + render logs from a deployment — vercel logs",
    args: [], flags: [{ name: "follow", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-006"] },
  { name: "env", purpose: "Manage SECRET REFERENCES in ever.yml + the target's env store — vercel env",
    args: [{ name: "action", required: true }],
    // v2 SHIPPED: per-environment scoping via --env (production|preview|development); env action set
    // is <ls|add|update|rm|pull|run> (run injects vars for a subcommand without writing to disk).
    flags: [{ name: "env", takesValue: true }], register: "verb", sideEffect: "data-diff", fr: ["FR-006"] }, // ls|add|update|rm|pull|run
  { name: "link", purpose: "Bind the local repo to a hosted project on one-app.ever.co — vercel link",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-006"] },
  // v2 SHIPPED: 0 pull is distinct from 0 link (the vercel link/pull split, §62) — pulls hosted
  // project settings + env REFERENCES into config; --env scopes the pull. Detailed semantics = 034.
  { name: "pull", purpose: "Pull hosted project settings + env references into config — vercel pull",
    args: [], flags: [{ name: "env", takesValue: true }], register: "verb", sideEffect: "data-diff", fr: ["FR-006"] },
  // v2 SHIPPED: 0 domains — custom-domain management (ls | add | rm), §62 Table 33. Semantics = 034.
  { name: "domains", purpose: "Manage custom domains (ls | add | rm) — vercel domains",
    args: [{ name: "action", required: true }, { name: "domain", required: false }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-006"] },

  // ── extension management (delegates to @ever-zero/kernel) ─────────────────────────────────────
  { name: "add", purpose: "Install + configure an extension at runtime; wire ever.yml as a data diff — astro add",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-007", "FR-028"] },
  { name: "remove", purpose: "Uninstall an extension and unwire its ever.yml entry",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-007", "FR-028"] },
  { name: "plugins", purpose: "Lower-level management of third-party command plugins (oclif)",
    args: [{ name: "action", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-008"] }, // install|list|remove

  // ── non-teaching data ops (v2 SHIPPED, §24.4/§38.1) ──────────────────────────────────────
  // RESOLVED (v2): there is NO `0 content update` field-write. The shipped surface keeps a SCOPED
  // `0 content <import|validate>` topic (data ingest + read-only check, never `update`) AND ALSO
  // exposes a TOP-LEVEL `0 validate`. Editing content IS teaching (fact/correct/forget/learn). The
  // open clarification on surface shape is resolved by the code in favor of BOTH: the residual
  // scoped `0 content` topic and the top-level `0 validate` coexist. `0 import` is NOT a top-level
  // verb — bulk ingest is `0 content import`.
  { name: "content", purpose: "Import or validate DATA non-interactively (import|validate ONLY — NO `content update`; use teaching verbs or `0 memory`, §24.4)",
    args: [{ name: "action", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-009", "FR-009a"] }, // import|validate
  { name: "validate", purpose: "Check the data repo vs schemas; flag stale/contradictory facts — READ-ONLY (no repo change)",
    args: [], flags: [{ name: "json", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-009a"] },
  // v2 SHIPPED: 0 memory <edit> — the named-memory escape hatch. The ONLY direct, non-intent edit
  // verb; scoped to durable guidance (.ever/instructions.md), NEVER content; appends no journal entry.
  { name: "memory", purpose: "Edit durable guidance (.ever/instructions.md) directly — the named escape hatch (FR-009b)",
    args: [{ name: "edit", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-009b"] },
  // v2 SHIPPED: 0 agents <list|create> — manage specialist sub-agents under .ever/agents/ (§38.2).
  // Console sub-agent primitives are owned by 006/034; this is the one-shot management facet.
  { name: "agents", purpose: "Manage specialist sub-agents under .ever/agents/ (list | create) — §38.2",
    args: [{ name: "action", required: true }, { name: "name", required: false }], flags: [],
    register: "verb", sideEffect: "data-diff", fr: ["FR-009e"] },

  // ── teaching verbs (intent → model → reviewable diff; each appends one journal entry) ─────
  { name: "fact", purpose: "Teach a fact — the model files it where it belongs → content",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "content", appendsJournal: true }, fr: ["FR-010", "FR-011", "FR-016"] },
  { name: "correct", purpose: "Fix a wrong belief → the relevant content",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "content", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "forget", purpose: "Retract stale knowledge → removed from content",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "content", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "prefer", purpose: "Record a soft preference → .ever/instructions.md",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "instructions", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "always", purpose: "Record a hard rule → .ever/instructions.md",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "instructions", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "never", purpose: "Record a prohibition → .ever/instructions.md",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "instructions", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "tone", purpose: "Record the rendering voice → .ever/instructions.md",
    args: [{ name: "text", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "instructions", appendsJournal: true }, fr: ["FR-010", "FR-016"] },
  { name: "learn", purpose: "Ingest a doc or site as durable knowledge → content + skills",
    args: [{ name: "file|url", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "content+skills", appendsJournal: true }, fr: ["FR-012", "FR-016"] },
  { name: "connect", purpose: "Bind a live data source so facts stay fresh → .ever/ + a skill (secret by name)",
    args: [{ name: "dsn", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "ever+skill", appendsJournal: true }, fr: ["FR-013", "FR-016"] },
  { name: "goal", purpose: "State an objective the loop pursues",
    args: [{ name: "objective", required: true }], flags: [], register: "verb", sideEffect: "data-diff",
    teaching: { intent: true, destination: "loop-goal", appendsJournal: true }, fr: ["FR-014", "FR-016"] },
  { name: "why", purpose: "Explain a render's provenance — READ-ONLY by construction (no repo change)",
    args: [{ name: "url", required: true }], flags: [], register: "verb", sideEffect: "read-only",
    teaching: { intent: true, destination: "none", appendsJournal: false }, fr: ["FR-015"] },

  // ── automation ───────────────────────────────────────────────────────────────────────────
  { name: "loop", purpose: "Work autonomously toward a goal until an eval/budget stop bar",
    args: [{ name: "goal", required: true }], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-017"] },
  { name: "workflow", purpose: "Run a defined deterministic routine from .ever/workflows/",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-018"] },
  { name: "schedule", purpose: "Run a teaching/refresh command on a cadence [NC: cadence grammar]",
    args: [{ name: "cmd", required: true }, { name: "cadence", required: true }], flags: [],
    register: "verb", sideEffect: "autonomous", fr: ["FR-019"] },
  { name: "replay", purpose: "Re-run the teaching journal over the current model + kit",
    // RESOLVED (v2 SHIPPED): the §71.4 --model flag IS supported, alongside --kit and --fork; the
    // replay target triple is { model?, kit?, forkRepo? } (omitted = current config). Replay NEVER
    // auto-promotes and NEVER re-runs side-effecting entries (they are reported as skipped).
    args: [], flags: [
      { name: "since", takesValue: true },
      { name: "model", takesValue: true },
      { name: "kit", takesValue: true },
      { name: "fork", takesValue: true },
    ],
    register: "verb", sideEffect: "data-diff", fr: ["FR-020"] },
  { name: "watch", purpose: "Regenerate as the repo or a connected source changes",
    args: [], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-021"] },
  { name: "review", purpose: "Run the self-improvement review pass",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-022"] },
  { name: "eval", purpose: "Run the golden evals",
    // v2 SHIPPED: --migration gates a migration's golden evals (the migrate cut-over CI gate).
    args: [], flags: [{ name: "migration", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-022"] },

  // ── adoption (surface only; proxy/parity loop = feature 014) ─────────────────────────────
  { name: "shadow", purpose: "Front a live origin as a transparent proxy; learn an Ever Zero copy from traffic",
    args: [{ name: "url", required: true }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-023"] },
  // RESOLVED (v2 SHIPPED): the route arg IS variadic with globs allowed — `0 shadow promote
  // /products /product/*`. NOTE: shipped oclif `topicSeparator` is a SPACE, so the live invocation
  // is `0 shadow promote` (space), though this catalog keys it `shadow:promote` for lookup.
  { name: "shadow:promote", purpose: "Cut route(s) over to Ever Zero, origin as fallback; mutation routes never cut over",
    args: [{ name: "route", required: true, variadic: true }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-024"] },

  // ── migration (v2 SHIPPED; feature 015 owns the orchestrator) ────────────────────────────
  // Detect → import → map → verify → cut over a Next/Astro/CMS site. Writes only confirmed FACTS
  // (skill + tool decl, markup-free KitSchema, name-only EnvRef); invariant `appCodeLines: 0`.
  { name: "migrate", purpose: "Detect → import → map → verify → cut over a Next/Astro/CMS site (feature 015)",
    args: [{ name: "section", required: false }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-009f"] },

  // ── platform / operational ───────────────────────────────────────────────────────────────
  { name: "ui", purpose: "Open the optional dashboard plugin (ONLY when ever-plugin-ui is installed)",
    args: [], flags: [], register: "verb", sideEffect: "session", fr: ["FR-025"] },
  { name: "login", purpose: "Authenticate to one-app.ever.co or a configured Git host",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-026"] },
  { name: "check", purpose: "Diagnostics",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-027"] },
  { name: "config", purpose: "Read or set ever.yml",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-027"] },
  { name: "status", purpose: "What is live and where",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-027"] },
];
