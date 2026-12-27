/**
 * command-surface — the complete `0` command surface as a typed catalog.
 *
 * This is the runtime mirror of docs/specs/005-cli-verbs/contracts/command-surface.ts: every verb the
 * `0` binary exposes (or a register), with its args, flags, register, side-effect class, and —
 * for teaching verbs — the place its result is declared to land. Plugin-contributed verbs
 * (`0 <topic>:<cmd>`) are NOT listed here — they arrive at runtime via the kernel (§70.4).
 *
 * Used by `0 check`/diagnostics and by the never-prompt guard to look up a verb's contract.
 */

import type { VerbSpec } from "./contracts.js";

export const COMMAND_SURFACE: VerbSpec[] = [
  // ── register / entry ──
  { name: "(bare)", purpose: "Open the agentic console, or branch on directory contents (§24.7)",
    args: [], flags: [], register: "console", sideEffect: "session", fr: ["FR-003", "FR-004"] },
  { name: "init", purpose: "Initialize Ever Zero in place in the current repo (in-place init, §24.7)",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-005"] },

  // ── conventional project / deploy (v2: the Vercel-parity ops verbs) ──
  { name: "dev", purpose: "Run the renderer locally with live reload + preview URL",
    args: [], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "build", purpose: "Snapshot the data repo into an immutable render (ever.output/)",
    args: [], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-006"] },
  { name: "deploy", purpose: "Deploy via the configured target adapter (default preview)",
    args: [], flags: [
      { name: "prod", takesValue: false },
      { name: "prebuilt", takesValue: false }, // deploy the existing render, no re-render (FR-005)
      { name: "target", takesValue: true }, // --target=<env> (FR-005)
    ], register: "verb", sideEffect: "deploy", fr: ["FR-005"] },
  { name: "promote", purpose: "Re-point production at an existing render without rebuilding",
    args: [{ name: "deployment", required: true }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-002"] },
  { name: "rollback", purpose: "Re-point production at a previous render instantly (no rebuild)",
    args: [{ name: "deployment", required: false }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-003"] },
  { name: "alias", purpose: "Attach or move a custom/preview URL onto a deployment",
    args: [{ name: "deployment", required: true }, { name: "domain", required: true }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-011"] },
  { name: "domains", purpose: "Manage custom domains (ls | add | rm)",
    args: [{ name: "action", required: true }, { name: "domain", required: false }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-011"] },
  { name: "inspect", purpose: "Show one deployment's metadata: render, routes, tier mix, providers",
    args: [{ name: "deployment", required: true }], flags: [{ name: "logs", takesValue: false }],
    register: "verb", sideEffect: "read-only", fr: ["FR-010"] },
  // 049-deployments: the deployment-history enumeration verb (alias `0 list`) — closes the 034
  // open question "0 redeploy/0 list parity". Read-only, newest-first, creds-free local default.
  { name: "deployments", purpose: "List recorded deployments newest-first (env, status, url, commit); alias `0 list`",
    args: [], flags: [
      { name: "env", takesValue: true },
      { name: "project", takesValue: true },
      { name: "limit", takesValue: true },
      { name: "json", takesValue: false },
    ], register: "verb", sideEffect: "read-only", fr: ["FR-011", "FR-013", "FR-023"] },
  { name: "logs", purpose: "Stream provenance-rich render traces from a deployment",
    args: [], flags: [{ name: "follow", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-009"] },
  { name: "env", purpose: "Manage env-var references + per-environment model scoping",
    args: [{ name: "action", required: true }], flags: [{ name: "env", takesValue: true }], register: "verb", sideEffect: "data-diff", fr: ["FR-006", "FR-007"] },
  // 051-secrets-providers: manage secret VALUES in the ONE resolved secrets backend (additive to
  // `0 env`, which manages by-name REFERENCES). Honest capability reporting: a write-only backend's
  // `get` reports the limitation, never a fake value (051 FR-003/FR-007).
  { name: "secret", purpose: "Manage secret VALUES in the resolved secrets backend (ls | set | rm | get | descriptors)",
    args: [{ name: "action", required: true }, { name: "name", required: false }, { name: "value", required: false }],
    flags: [
      { name: "project", takesValue: true },
      { name: "env", takesValue: true },
      { name: "json", takesValue: false },
    ], register: "verb", sideEffect: "data-diff", fr: ["FR-004", "FR-007"] },
  { name: "link", purpose: "Bind the local data repo to a hosted project on one-app.ever.co (checked against your Ever One workspace when signed in)",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-008"] },
  { name: "pull", purpose: "Pull hosted project settings + env references into config; --resolve also writes the runtime env file (unifies `0 env pull`)",
    args: [], flags: [
      { name: "env", takesValue: true },
      { name: "resolve", takesValue: false }, // ALSO write the resolved runtime env file (collapses `0 env pull`)
      { name: "file", takesValue: true }, // the local env file `--resolve` writes
    ], register: "verb", sideEffect: "data-diff", fr: ["FR-008"] },

  // ── extension management ──
  { name: "add", purpose: "Install + configure an extension at runtime; wire ever.yml as a data diff",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-007", "FR-028"] },
  { name: "remove", purpose: "Uninstall an extension and unwire its ever.yml entry",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-007", "FR-028"] },
  { name: "plugins", purpose: "Lower-level management of third-party command plugins (oclif)",
    args: [{ name: "action", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-008"] },
  // 053-plugin-management: the per-project plugin ADMIN surface over the shared @ever-zero/plugin-admin
  // seam — list the no-exec census; enable/disable activation (deactivate ≠ uninstall, 053 FR-014);
  // configure validated options into the generic plugins.<name>.options block. Next-boot apply.
  { name: "plugin", purpose: "Administer installed plugins: census list; enable/disable activation; validated config (053)",
    args: [{ name: "action", required: true }, { name: "name", required: false }], flags: [
      { name: "json", takesValue: false },
      { name: "options", takesValue: true }, // JSON options object for `config`
      { name: "layer", takesValue: true }, // explicit selection layer for `enable`
    ], register: "verb", sideEffect: "data-diff", fr: ["FR-007", "FR-008"] },
  { name: "content", purpose: "Import or validate data non-interactively (no `content update`; use `0 memory`)",
    args: [{ name: "action", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-009"] },

  // ── named memory primitive (v2 teaching verbs, §38.1) ──
  { name: "memory", purpose: "Edit the durable guidance file (.ever/instructions.md) directly — escape hatch",
    args: [{ name: "edit", required: true }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-025"] },
  { name: "validate", purpose: "Check the data repo vs schemas; flag stale/contradictory facts (read-only)",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-026"] },
  { name: "agents", purpose: "Manage specialist sub-agents under .ever/agents/ (list | create)",
    args: [{ name: "action", required: true }, { name: "name", required: false }], flags: [],
    register: "verb", sideEffect: "data-diff", fr: ["FR-016"] },
  // ── governance (039 risk-tiers): show the resolved tier+posture; engage/clear the kill-switch ──
  { name: "compliance", purpose: "Show the resolved risk tier + posture, or engage/clear the kill-switch (show | kill | resume)",
    args: [{ name: "action", required: false }], flags: [{ name: "reason", takesValue: true }],
    register: "verb", sideEffect: "data-diff", fr: ["FR-012", "FR-015"] },

  // ── teaching verbs ──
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

  // ── automation ──
  { name: "loop", purpose: "Work autonomously toward a goal until an eval/budget stop bar",
    args: [{ name: "goal", required: true }], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-017"] },
  { name: "workflow", purpose: "Run a defined deterministic routine from .ever/workflows/",
    args: [{ name: "name", required: true }], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-018"] },
  { name: "schedule", purpose: "Run a teaching/refresh command on a cadence",
    args: [{ name: "cmd", required: true }, { name: "cadence", required: true }], flags: [],
    register: "verb", sideEffect: "autonomous", fr: ["FR-019"] },
  { name: "replay", purpose: "Re-run the teaching journal over the current model + kit",
    args: [], flags: [{ name: "since", takesValue: true }, { name: "model", takesValue: true }, { name: "kit", takesValue: true }],
    register: "verb", sideEffect: "data-diff", fr: ["FR-020"] },
  { name: "watch", purpose: "Regenerate as the repo or a connected source changes",
    args: [], flags: [], register: "verb", sideEffect: "autonomous", fr: ["FR-021"] },
  { name: "review", purpose: "Run the self-improvement review pass",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-022"] },
  { name: "eval", purpose: "Run the golden evals",
    args: [], flags: [{ name: "migration", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-022"] },

  // ── adoption ──
  { name: "shadow", purpose: "Front a live origin as a transparent proxy; learn an Ever Zero copy from traffic",
    args: [{ name: "url", required: true }], flags: [], register: "verb", sideEffect: "deploy", fr: ["FR-023"] },
  { name: "shadow:promote", purpose: "Cut route(s) over to Ever Zero, origin as fallback; mutation routes never cut over",
    args: [{ name: "route", required: true, variadic: true }], flags: [],
    register: "verb", sideEffect: "deploy", fr: ["FR-024"] },

  // ── migration (feature 015) ──
  { name: "migrate", purpose: "Detect → import → map → verify → cut over a Next/Astro/CMS site",
    args: [{ name: "section", required: false }], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-020"] },

  // ── platform / operational ──
  { name: "ui", purpose: "Open the optional dashboard plugin (ONLY when ever-plugin-ui is installed)",
    args: [], flags: [], register: "verb", sideEffect: "session", fr: ["FR-025"] },
  { name: "login", purpose: "Sign in to Ever One (one-app.ever.co or a configured host) and keep the API key, per host",
    args: [], flags: [
      { name: "host", takesValue: true },
      { name: "scope", takesValue: true }, // an extra scope (repeatable), e.g. project:secrets
    ], register: "verb", sideEffect: "read-only", fr: ["FR-026"] },
  // Ever One parity R108: forget the stored login / show who the key belongs to (both read-only
  // w.r.t. the data repo — the login lives in the owner-only credential store, never in ever.yml).
  { name: "logout", purpose: "Forget the stored Ever One login for a host",
    args: [], flags: [{ name: "host", takesValue: true }], register: "verb", sideEffect: "read-only", fr: ["FR-026"] },
  { name: "whoami", purpose: "Show who the Ever One key belongs to, its workspace, role, scopes and expiry",
    args: [], flags: [
      { name: "host", takesValue: true },
      { name: "project", takesValue: true },
    ], register: "verb", sideEffect: "read-only", fr: ["FR-026"] },
  { name: "check", purpose: "Diagnostics",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-027"] },
  { name: "config", purpose: "Read or set ever.yml",
    args: [], flags: [], register: "verb", sideEffect: "data-diff", fr: ["FR-027"] },
  { name: "status", purpose: "What is live and where",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-027"] },
  { name: "targets", purpose: "List the output targets the render kit ships + their author-visible maturity (018, FR-013)",
    args: [], flags: [], register: "verb", sideEffect: "read-only", fr: ["FR-027"] },

  // ── agent-surface verbs (feature 042-cli-agent-verbs; additive thin affordances over machinery
  //    the framework already owns — 037 materialization, the skills registry/catalog, the kernel
  //    boot resolution, the 036 layout resolver). Native-generic: targets/runtimes are opaque ids. ──
  { name: "export", purpose: "Materialize the agent for an external target via the generation layer (writes a build artifact OUTSIDE the data repo)",
    args: [{ name: "target", required: true }], flags: [
      { name: "out", takesValue: true },
      { name: "commit", takesValue: false },
      { name: "seed", takesValue: true },
      { name: "json", takesValue: false },
    ], register: "verb", sideEffect: "deploy", fr: ["FR-001", "FR-002", "FR-003", "FR-004"] },
  { name: "skills", purpose: "Inspect the Agent-Skills surface the project resolved: list | info <id> (read-only)",
    args: [{ name: "action", required: true }, { name: "id", required: false }], flags: [{ name: "json", takesValue: false }],
    register: "verb", sideEffect: "read-only", fr: ["FR-005", "FR-006", "FR-007"] },
  { name: "providers", purpose: "List the runtimes/providers the kernel resolved for this environment (read-only)",
    args: [{ name: "action", required: false }], flags: [{ name: "json", takesValue: false }],
    register: "verb", sideEffect: "read-only", fr: ["FR-008", "FR-009", "FR-010"] },
  { name: "adapters", purpose: "List the resolved runtimes/providers — the adapters view (alias of `providers list`, read-only)",
    args: [], flags: [{ name: "json", takesValue: false }], register: "verb", sideEffect: "read-only", fr: ["FR-008", "FR-009"] },
  { name: "new", purpose: "Scaffold ONE blank skill (SKILL.md) into the resolved layout — FACTS/MD only, never code",
    args: [{ name: "skill", required: true }], flags: [
      { name: "title", takesValue: true },
      { name: "description", takesValue: true },
      { name: "json", takesValue: false },
    ], register: "verb", sideEffect: "data-diff", fr: ["FR-011", "FR-012"] },
];

/** Look a verb up by its literal name (or `topic:cmd`). */
export function findVerb(name: string): VerbSpec | undefined {
  return COMMAND_SURFACE.find((v) => v.name === name);
}
