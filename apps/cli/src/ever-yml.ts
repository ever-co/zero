/**
 * ever.yml — read/set the declarative project config (Constitution Principle 1: data, never code).
 *
 * `0 config`, `0 add/remove`, `0 env`, `0 link` edit this file as a REVIEWABLE DATA DIFF
 * (§70.4 line 4740). Secrets are referenced BY NAME, never stored as values here (Principle 9).
 *
 * One parser only: YAML (JSON is a YAML subset), per Appendix L.1 Table 34. `ever.config.ts` is
 * rejected as executable.
 *
 * 053-plugin-management (FR-015/NFR-006 — no second drifting copy): the PURE helpers
 * (`readEverYml`/`writeEverYml`/`withPlugin`/`withoutPlugin`/`setDeep`/`withSecretRef`) now
 * DELEGATE to the ONE shared, host-agnostic implementation in `@ever-zero/plugin-admin` — the same
 * functions the plugin-admin write API and the platform call. Behavior is byte-identical for
 * every existing caller; the CLI-only helpers (`withSchedule`/`withGoal`) and the typed `EverYml`
 * view stay here. The `plugins:` key additionally supports the MAP form
 * (`plugins: { <name>: { options: … } }`) that carries the generic per-plugin options block
 * (053 FR-007) — read it through `pluginsListOf`, never as a bare array.
 */

import {
  pluginsListOf as sharedPluginsListOf,
  readEverYml as sharedReadEverYml,
  setDeep as sharedSetDeep,
  withPlugin as sharedWithPlugin,
  withoutPlugin as sharedWithoutPlugin,
  withSecretRef as sharedWithSecretRef,
  writeEverYml as sharedWriteEverYml,
  type PluginsField,
} from "@ever-zero/plugin-admin";

export type { PluginsField } from "@ever-zero/plugin-admin";

/** The declarative ever.yml shape (open record — plugins extend it; we type the parts we touch). */
export interface EverYml {
  /** selected providers/plugins, e.g. `agent: ever-provider-ai-sdk` (kernel selection surface). */
  [key: string]: unknown;
  /** installed extension package names — the historical array, or the 053 options-carrying map. */
  plugins?: PluginsField;
  /** secret REFERENCES by name (never values) — the env store holds the value (Principle 9). */
  env?: Record<string, string>;
  /** the hosted-project link (`0 link`). */
  link?: { project?: string; target?: string };
  /** scheduled `0` commands recorded declaratively (`0 schedule`); data, never code (Principle 1). */
  schedule?: ScheduleEntry[];
  /** the loop's standing objectives recorded declaratively (`0 goal`); data (Principle 1). */
  goals?: string[];
  /**
   * OPTIONAL site-level presentation block. `site.routeBase` is the fallback route base the `0 build`
   * collection scan uses for a routed `use: collection` folder when its own `.ever.yml` declares no
   * `route:` (precedence: marker `route` > `site.routeBase` > `/<dirname>`). Open block — plugins read
   * further keys (e.g. `site.name`, `site.brand`); we type only the part the route scan touches.
   */
  site?: { routeBase?: string; [key: string]: unknown };
  /**
   * the OPTIONAL declarative governance block (039 risk-tiers) — the risk tier the always-on native
   * governance ENGINE resolves ONCE at boot, plus the critical-tier kill-switch control. Data, never
   * code (Principle 1); `kill_switch.transportSecret` is a by-NAME reference (Principle 9). Absent ⇒
   * the engine resolves the safe default tier `standard` (FR-002) — additive for every pre-039 config.
   * `frameworks` is an OPAQUE pass-through reserved for 047-compliance-frameworks (never interpreted
   * here, FR-017). The CLI (the host) parses this and threads it into the kernel selection; the kernel
   * never opens ever.yml.
   */
  compliance?: ComplianceConfig;
}

/** The declarative `compliance:` block on ever.yml (039). Mirrors the on-ramp `CompliancePolicy`. */
export interface ComplianceConfig {
  /** One of `low|standard|high|critical`; absent ⇒ the default tier `standard` (FR-002/016). */
  risk_tier?: "low" | "standard" | "high" | "critical";
  /** The critical-tier kill-switch control — a declarative engage flag + a by-NAME transport secret. */
  kill_switch?: { engaged?: boolean; transportSecret?: string };
  /** Optional audit transport, referenced BY NAME (Principle 9) — the value lives in the secret store. */
  audit?: { transportSecret?: string; [key: string]: unknown };
  /** RESERVED for 047-compliance-frameworks — an opaque pass-through this engine never interprets. */
  frameworks?: unknown;
}

/** One recorded schedule: a `0` command + its normalized cadence (FR-019). Data, never code. */
export interface ScheduleEntry {
  /** the `0` command to re-run (e.g. `0 learn https://example.com/feed`). */
  command: string;
  /** the normalized cadence descriptor kind (named | interval | cron). */
  cadence: string;
  /** the cadence kind, surfaced so a job runner can dispatch without re-parsing. */
  kind: "named" | "interval" | "cron";
}

/** Read ever.yml, or `{}` if absent. Never throws on a missing file. (Shared impl, 053 FR-015.) */
export async function readEverYml(cwd: string): Promise<EverYml> {
  return (await sharedReadEverYml(cwd)) as EverYml;
}

/** Write ever.yml as a deterministic, reviewable YAML diff. Returns the serialized text. */
export async function writeEverYml(cwd: string, doc: EverYml): Promise<string> {
  return sharedWriteEverYml(cwd, doc);
}

/** The installed-plugins list — the ONE reader over BOTH `plugins:` shapes (053 FR-003). */
export function pluginsListOf(doc: EverYml): string[] {
  return sharedPluginsListOf(doc);
}

/** Append a plugin to `plugins:` idempotently. Returns the updated doc (caller persists it). */
export function withPlugin(doc: EverYml, name: string): EverYml {
  return sharedWithPlugin(doc, name);
}

/** Remove a plugin from `plugins:`. Returns the updated doc. */
export function withoutPlugin(doc: EverYml, name: string): EverYml {
  return sharedWithoutPlugin(doc, name);
}

/**
 * Record a scheduled `0` command + cadence in `schedule:` idempotently (`0 schedule`, FR-019). A
 * duplicate (same command AND cadence) is a no-op — re-scheduling the same cadence does not append a
 * second entry; a NEW cadence for the same command replaces the prior entry (one cadence per command).
 * Returns the updated doc (caller persists it). Data, never code (Principle 1).
 */
export function withSchedule(doc: EverYml, entry: ScheduleEntry): EverYml {
  // Drop any prior entry for the SAME command (one cadence per command), then append the new one.
  const others = (doc.schedule ?? []).filter((s) => s.command !== entry.command);
  return { ...doc, schedule: [...others, entry] };
}

/**
 * Record a standing loop objective in `goals:` idempotently (`0 goal`, FR-014/-016). A duplicate
 * objective is a no-op (goals are a set, ordered by first-seen). Returns the updated doc. Data,
 * never code (Principle 1).
 */
export function withGoal(doc: EverYml, objective: string): EverYml {
  const goals = doc.goals ?? [];
  if (goals.includes(objective)) return { ...doc, goals: [...goals] };
  return { ...doc, goals: [...goals, objective] };
}

/**
 * Set a value at a dot-path into the config, creating intermediate object blocks as needed, and
 * return a NEW doc (the input is never mutated — a reviewable data diff, Principle 1). A single
 * segment (`agent`) sets a shallow key; a nested path (`build.css.minify`) descends into/creates the
 * `build` and `build.css` blocks. Numeric-looking segments are still treated as object KEYS (ever.yml
 * blocks are records, not arrays), so `a.0.b` nests under a `"0"` key — deterministic + reviewable.
 *
 * A segment whose existing value is a NON-object scalar is overwritten with a fresh object so the
 * deeper path can land (setting `a.b.c` after `a.b` was a string replaces the string with `{c: …}`) —
 * the last write wins, exactly like editing the YAML by hand.
 */
export function setDeep(doc: EverYml, dotPath: string, value: unknown): EverYml {
  return sharedSetDeep(doc, dotPath, value);
}

/**
 * Reject any attempt to write a secret VALUE into ever.yml (Principle 9 / NFR-009). Only a
 * reference by name is permitted. Returns the updated `env:` map.
 */
export function withSecretRef(doc: EverYml, name: string, ref: string): EverYml {
  // `ref` is itself a NAME (e.g. "@vercel/blob-token"), not a literal value — the shared impl
  // keeps the high-entropy-literal guard in force (Principle 9, 053 NFR-002).
  return sharedWithSecretRef(doc, name, ref);
}
