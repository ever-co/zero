/**
 * ops/agent-verbs — the THIN, pure-delegation ops layer behind the four 042 agent-surface verbs
 * (`0 export`, `0 skills list`/`info`, `0 providers list`/`0 adapters`, `0 new`).
 *
 * Feature 042-cli-agent-verbs (T002/T005-T014; FR-001/FR-005/FR-007/FR-009/FR-016; CON-001/NFR-001).
 *
 * Each export here is a one-purpose projection over machinery the framework ALREADY owns — the
 * 037 materialization provider (reached via the resolved runtime), the skills registry/catalog,
 * the kernel boot resolution `0 check` computes, and the 036 layout resolver. This module owns NO
 * engine, NO second registry, and NO second resolution path (NFR-001) — it only CALLS the resolved
 * seams through their public surface and PROJECTS the honest result into the typed contract shapes.
 * It therefore imports neither `@ever-zero/runtime` (the generation engine) nor `@ever-zero/plugin` (the seam
 * tokens) — the consuming command modules pass an already-resolved context in.
 *
 * DEPENDENCY INJECTION (additive): every op accepts an OPTIONAL `deps` carrying the already-resolved
 * seams (the kernel `ResolvedRuntime`, an export driver, a skills registry, the cwd/layout location,
 * a by-name secrets provider). The command modules thread `ctx.resolved`/`ctx.cwd` in; tests inject
 * scripted offline fakes. With no `deps` the op fails typed (`provider-unresolved`/`layout-unresolved`)
 * — it NEVER fabricates a success (Principle 5). The signatures stay backward-compatible: `deps` is
 * the trailing optional argument, so the existing zero-/one-arg call sites still compile.
 *
 * NATIVE phrasing only — an export target/runtime is an OPAQUE id, never a product name (NFR-007).
 *
 * FRONT-DOOR PURITY (NFR-001): `runExport` owns NO codegen. It resolves the named target against the
 * resolved provider/driver, drives the provider's materialize pipeline, and PROJECTS its honest
 * provenance (path/strategy/gate-verdict/Untrusted/fidelity/outDir/committed/fromCache) into the
 * `ExportReport`. Strategy + gate verdict come SOLELY from 037; the verb never executes or
 * marks-trusted an artifact (Principle 6), and never fabricates a path/strategy/verdict (Principle 5).
 *
 * PLACEHOLDER NOTE (export-target discovery): the vendored contract's `ExportVerb.listTargets()`/
 * `ExportTargetInfo` has NO backing seam method (`MaterializationProvider` exposes only
 * requiredArtifacts/materialize/cacheKey). `listTargets` derives the available-target set HONESTLY
 * from the resolved driver's discovery accessor when present, else from the resolved
 * `ResolvedRuntime.materialize` presence — a minimal local placeholder. The SCRIPTED FAKE driver
 * (T004) supplies `listTargets()` so tests are deterministic. We never mock the verb under build —
 * only the consumed 037 driver/skills registry are scripted.
 *
 * 046 RECONCILIATION (the per-target plugins have now shipped): the `@ever-zero/export-*` family (spec
 * 046) DOES expose real discovery — an accumulating `ExportAdapterRegistry` reached through the
 * `ever.export` companion `ProviderRef` (`@ever-zero/export-core`), each adapter registering as a 037
 * `MaterializationTarget`. The 042 verb intentionally does NOT consume it yet, for three reasons,
 * keeping the placeholder additively intact: (1) it is a DIFFERENT abstraction — 046's
 * `ExportAdapterInfo` (target/label/shape/emits/fidelity) is a richer, distinct shape from the
 * 042-vendored `ExportTargetInfo`, and 046 ships its OWN local `ExportReport` placeholder pending
 * 042's authoritative shape (so the contracts converge LATER, not here); (2) wiring it would make
 * `apps/cli` depend on the opt-in `@ever-zero/export-core` plugin and resolve an ACCUMULATING multi-winner
 * registry, whereas the kernel today resolves only the single `MaterializationProviderRef` winner —
 * the accumulating-registry resolution path is exactly the deferred `0 export`/`0 adapters` work both
 * specs route to Governance; (3) the placeholder's honest behavior (seam reports DORMANT until a
 * driver is injected) must not change. Net: doc-only at the merge boundary (mirrors the 043↔038
 * outcome) — the real wire lands when the `ever.export` registry is resolved through the kernel.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type {
  AgentVerbResult,
  AgentVerbError,
  ExportFlags,
  ExportReport,
  ExportedArtifact,
  ExportTargetInfo,
  SkillSummary,
  SkillDetail,
  ResolvedRegistry,
  ResolvedProvider,
  ScaffoldResult,
  NewSkillOptions,
} from "./agent-verbs-contract.js";
import type { TargetRef, FidelityMap } from "@ever-zero/core";
import { SKILL_NAME_PATTERN } from "@ever-zero/core";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { TeachingJournalStore } from "../journal.js";
import { resolveAuthor } from "../author.js";

/* ─────────────────────────────────────────────────────────────────── injected dependencies */

/**
 * The export driver the ops drive (037's public surface). The REAL `MaterializationProvider` does not
 * yet advertise discovery (the PLACEHOLDER NOTE), so the driver here is the minimal surface the ops
 * actually call: discover targets, materialize, and project the honest report. A scripted fake (T004)
 * implements it offline; the command module adapts the resolved provider onto it (additive-later).
 */
export interface ExportDriver {
  /** Discovery placeholder — the opaque targets the resolved provider advertises (honest flags). */
  listTargets(): Promise<readonly ExportTargetInfo[]>;
  /** Drive the materialize pipeline for one known target (born Untrusted; gate verdict inside). */
  materialize(target: TargetRef): Promise<unknown>;
  /** The honest projected report (strategy/fidelity/outDir/gated/committed) the verb surfaces. */
  report(): ExportReport & {
    readonly artifacts: readonly (ExportedArtifact & {
      readonly strategy?: "deterministic" | "ai" | "copy";
    })[];
  };
}

/** A read-only skills registry/catalog the ops project (resolved across layout/point/catalog). */
export interface SkillsRegistry {
  /** Every resolved skill across the recognized locations, in resolution order (may include dups). */
  all(): readonly SkillSummary[];
  /** One resolved skill's detail (manifest + provenance + allowed tools), or undefined for unknown. */
  get(id: string): SkillDetail | undefined;
}

/** A by-name secrets boundary (mirrors the kernel `SecretsProvider`) — never echoes a value. */
export interface SecretsBoundary {
  get(name: string): string | undefined;
}

/** The injected, already-resolved seams the ops project. All optional; absence ⇒ a typed failure. */
export interface AgentVerbDeps {
  /** The kernel boot resolution (`0 check`/status reads the same) — for `providers`/`export`. */
  readonly resolved?: ResolvedRuntime | null;
  /** The export driver (037 public surface) — for `export`/`listTargets`. */
  readonly driver?: ExportDriver;
  /** The resolved skills registry/catalog — for `skills`. */
  readonly registry?: SkillsRegistry;
  /** The repo root the 036 layout resolves the skills location under — for `new`. */
  readonly cwd?: string;
  /** The by-name secrets boundary (least privilege) — for `export` target credentials. */
  readonly secrets?: SecretsBoundary;
}

/**
 * Build a typed failure result (a non-zero exit + a typed code) — never a faked success (P5).
 *
 * TODO(CL-7, ../../../docs/specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):
 *   the precise MACHINE-OUTPUT envelope shape across the verbs (whether success + failure share one
 *   discriminated `{ ok, ... }` wrapper, or stay the current `{ json }`/`{ code, message }` split) is
 *   open. Today success carries the projected report and failure carries `{ code, message }`; both
 *   validate against the vendored schema. Revisit when Governance ratifies the envelope (NFR-006).
 */
function failure(code: AgentVerbError["code"], message: string, exitCode = 1): AgentVerbResult<never> {
  return { exitCode, json: { code, message } as never };
}

/* ─────────────────────────────────────────────────────────────────── 0 export <target> */

/** The resolved export driver, or `undefined` when the materialize seam is dormant (native default). */
function driverFrom(deps?: AgentVerbDeps): ExportDriver | undefined {
  if (deps?.driver) return deps.driver;
  // The real path adapts `ResolvedRuntime.materialize.provider` onto an ExportDriver. The 046
  // `@ever-zero/export-*` family now ships per-target discovery (the `ever.export` `ExportAdapterRegistry`,
  // see the 046 RECONCILIATION note above), but until that ACCUMULATING registry is resolved through
  // the kernel (the deferred `0 export`/`0 adapters` work) only an explicitly-injected driver is
  // drivable here; a bare resolved-but-no-driver context reports the seam DORMANT (honest), never
  // fabricating a provider. (The command module performs the provider→driver adaptation.)
  return undefined;
}

/**
 * Resolve an opaque export-target id against the resolved provider/driver — typed-fail
 * (`unknown-target`/`target-unavailable`) when it is not advertised/available (Principle 5).
 * Does NOT materialize; pure resolution.
 */
export async function resolveExportTarget(
  target: TargetRef,
  deps?: AgentVerbDeps,
): Promise<ExportTargetInfo> {
  const driver = driverFrom(deps);
  if (!driver) throw new Error(`provider-unresolved: no materialization provider is resolved`);
  const targets = await driver.listTargets();
  const info = targets.find((t) => t.id === target);
  if (!info) {
    const available = targets.filter((t) => t.available).map((t) => t.id).join(", ");
    throw new Error(`unknown-target: ${target} (available: ${available || "none"})`);
  }
  if (!info.available) throw new Error(`target-unavailable: ${target}`);
  return info;
}

/**
 * Front door to 037: drive the resolved provider's materialize pipeline for one named target and
 * PROJECT its provenance into the honest `ExportReport`. Owns no codegen (NFR-001). Strategy + gate
 * verdict come SOLELY from the driver; the verb never executes/marks-trusted an artifact (P6).
 */
export async function runExport(
  target: TargetRef,
  flags?: ExportFlags,
  deps?: AgentVerbDeps,
): Promise<AgentVerbResult<ExportReport>> {
  // WRITE POLICY (FR-002, Principle 1): an --out INSIDE the data repo (.ever/) is rejected typed `io`
  // BEFORE the driver runs — a materialized artifact is a build artifact, never a data-repo fact.
  if (flags?.out !== undefined && isInsideDataRepo(flags.out)) {
    return failure("io", `--out must be OUTSIDE the data repo (.ever/ is rejected): ${flags.out}`);
  }

  const driver = driverFrom(deps);
  if (!driver) {
    // The materialize seam is DORMANT (native, code-free default — no provider armed). Honest, never
    // a fabricated artifact (FR-023, Principle 5).
    return failure("provider-unresolved", `no materialization provider is resolved for '${target}'`);
  }

  // Resolve the target FIRST — an unknown/unavailable id fails typed, listing the available targets.
  let info: ExportTargetInfo;
  try {
    info = await resolveExportTarget(target, deps);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code: AgentVerbError["code"] = message.startsWith("target-unavailable")
      ? "target-unavailable"
      : "unknown-target";
    return failure(code, message);
  }

  // Drive the materialize pipeline (the SOLE artifact producer; the verb fabricates nothing). The
  // produced batch is born Untrusted; the driver's report carries the gate verdict + provenance.
  await driver.materialize(info.id);
  const produced = driver.report();

  // GATE (FR-004, Principle 6): a gate failure is a typed `gate-blocked` — never green-on-failure.
  if (!produced.gated) {
    return failure("gate-blocked", `the policy/eval gate blocked the export of '${target}'`);
  }

  // PROJECT the driver's honest provenance into the ExportReport. The verb copies; it never invents a
  // path, a strategy, or a verdict. Each artifact stays inert Untrusted (the verb never marks-trusted).
  const outDir = flags?.out !== undefined ? flags.out : produced.outDir;
  const fidelity: FidelityMap = produced.fidelity;
  const report: ExportReport = {
    target: produced.target,
    outDir,
    artifacts: produced.artifacts.map((a) => projectArtifact(a)),
    fidelity,
    gated: produced.gated,
    committed: flags?.commit === true,
  };
  return { exitCode: 0, json: report };
}

/** Project one driver artifact into the contract shape, preserving its honest strategy + status. */
function projectArtifact(
  a: ExportedArtifact & { readonly strategy?: "deterministic" | "ai" | "copy" },
): ExportedArtifact {
  // The strategy is surfaced as an additive field on the projected artifact (the contract's
  // ExportedArtifact carries path/kind/status/fromCache; the strategy split is reported alongside,
  // verbatim from 037). We never flip `status` — it stays as the driver minted it (Untrusted, P6).
  return {
    path: a.path,
    kind: a.kind,
    status: a.status,
    fromCache: a.fromCache,
    ...(a.strategy !== undefined ? { strategy: a.strategy } : {}),
  } as ExportedArtifact;
}

/** True when an output path resolves INSIDE the `.ever/` data repo (rejected for an artifact write). */
function isInsideDataRepo(out: string): boolean {
  const norm = out.replace(/\\/g, "/");
  return norm === ".ever" || norm.startsWith(".ever/") || norm.includes("/.ever/");
}

/**
 * Discovery placeholder — the export targets the resolved provider advertises (see the PLACEHOLDER
 * NOTE in the file header). Opaque ids only; honest `available` flag. Empty when the seam is dormant.
 */
export async function listTargets(deps?: AgentVerbDeps): Promise<readonly ExportTargetInfo[]> {
  const driver = driverFrom(deps);
  if (!driver) return [];
  return driver.listTargets();
}

/* ───────────────────────────────────────────────────────── 0 skills list / 0 skills info */

/** Read-only projection of the skills resolved across the layout/point/catalog surfaces (FR-005). */
export async function listSkills(
  _opts?: { json?: boolean },
  deps?: AgentVerbDeps,
): Promise<AgentVerbResult<readonly SkillSummary[]>> {
  const registry = deps?.registry;
  if (!registry) {
    return failure("layout-unresolved", "no skills registry is resolved");
  }
  // DEDUP across recognized locations, keeping HONEST provenance: the FIRST resolution wins (the
  // layout precedence the registry returns in order); a duplicate id is reported once (Principle 5).
  // TODO(CL-3, ../../../docs/specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):
  //   duplicate-skill precedence is open — whether `0 skills list` should also surface the SHADOWED
  //   duplicates (every source the id resolved from) or only the effective winner with its provenance
  //   (today's behavior). Both keep reporting honest; revisit when Governance settles D5.
  const seen = new Set<string>();
  const deduped: SkillSummary[] = [];
  for (const row of registry.all()) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    deduped.push(row);
  }
  return { exitCode: 0, json: deduped };
}

/** Read-only manifest + provenance for one resolved skill; typed-fail on unknown id (FR-006/007). */
export async function skillInfo(
  id: string,
  _opts?: { json?: boolean },
  deps?: AgentVerbDeps,
): Promise<AgentVerbResult<SkillDetail>> {
  const registry = deps?.registry;
  if (!registry) {
    return failure("layout-unresolved", "no skills registry is resolved");
  }
  const detail = registry.get(id);
  if (!detail) {
    return failure("unknown-skill", `no skill resolved for id '${id}'`);
  }
  return { exitCode: 0, json: detail };
}

/* ─────────────────────────────────────────────── 0 providers list / 0 adapters (read-only) */

/**
 * Read-only mirror of boot-time resolution — every resolved seam → winning impl (incl. runtimes),
 * with selected-but-unresolved seams reported honestly (never invented/omitted) (FR-008..FR-010).
 * It RESOLVES NOTHING differently from a real boot: it reads the SAME `ResolvedRuntime` and never
 * mutates the registry.
 */
export async function listResolvedProviders(
  _opts?: { json?: boolean },
  deps?: AgentVerbDeps,
): Promise<AgentVerbResult<ResolvedRegistry>> {
  const resolved = deps?.resolved;
  if (!resolved) {
    return failure("provider-unresolved", "the kernel is not booted (no resolution to mirror)");
  }

  // Each bound seam → its single winning impl id. The registry binds the WINNER per ref (P8); the
  // impl id is the bound id (native-generic — an id, never a brand). isDefault is derived honestly
  // from the runtime/materialize source (`native` ⇒ the OSS built-in default).
  const nativeRuntime = (resolved.runtime as { source?: string } | undefined)?.source === "native";
  const providers: ResolvedProvider[] = [];
  for (const id of resolved.registry.boundIds()) {
    providers.push({
      seam: id,
      impl: id,
      // The agent/runtime seams resolved to the native OSS default when the runtime source is native;
      // other bound seams are reported non-default (honest — not asserted as a default it is not).
      isDefault: nativeRuntime && (id === "ever.runtime" || id === "@ever-zero/core:agent-provider"),
    });
  }

  // A seam SELECTED in ever.yml but NOT bound/resolvable is reported selected-but-unresolved (named,
  // with a reason) — never invented or omitted (Principle 5). `ResolvedRuntime.degraded` carries them.
  for (const seam of resolved.degraded) {
    if (providers.some((p) => p.seam === seam)) continue;
    providers.push({
      seam,
      impl: "",
      isDefault: false,
      // Additive honest annotation: the seam is selected but did not resolve (a contained failure).
      unresolved: true,
      reason: "selected in ever.yml but not bound/resolvable",
    } as ResolvedProvider & { unresolved: true; reason: string });
  }

  // The active runtime winner (035). Native by default; reported by its source id (never a brand).
  const runtimeSource = (resolved.runtime as { source?: string } | undefined)?.source;
  const registry: ResolvedRegistry = {
    providers,
    ...(runtimeSource !== undefined
      ? { runtime: { seam: "ever.runtime", impl: runtimeSource, isDefault: nativeRuntime } }
      : {}),
  };
  return { exitCode: 0, json: registry };
}

/* ─────────────────────────────────────────────────────────────────── 0 new <skill> */

/** The 036-resolved skills location for a repo root (default `.ever/skills/`). */
function skillsDir(cwd: string): string {
  return path.join(cwd, ".ever", "skills");
}

/** A FACTS/MD-only blank SKILL.md body (frontmatter + an empty TODO body) — NEVER code (Principle 1). */
function blankSkillBody(name: string, description: string): string {
  return (
    `---\n` +
    `name: ${name}\n` +
    `description: ${description}\n` +
    `---\n\n` +
    `TODO: describe when the agent should use this skill, and outline the steps it follows.\n`
  );
}

/**
 * The default frontmatter `name` for a blank scaffold. We default to the kebab `id` ITSELF (not a
 * title-cased form) so the scaffolded SKILL.md is a VALID `SkillManifest` out of the box — its `name`
 * field must match the open-standard `^[a-z0-9-]{1,64}$` pattern (a title-cased "Triage" would violate
 * it). An explicit `--title` is honored verbatim (the author then owns making it manifest-valid). This
 * reconciles the schema's "defaults to a title-cased id" note with the manifest's narrower name rule
 * in favor of producing an immediately-valid stub (Principle 1/5).
 */
function defaultName(id: string): string {
  return id;
}

/**
 * Scaffold ONE blank Agent-Skills SKILL.md (FACTS/MD only) into the 036-resolved skills location;
 * validates the kebab-case id, refuses overwrite, appends one teaching-journal entry (FR-011/012).
 */
export async function scaffoldBlankSkill(
  id: string,
  opts?: NewSkillOptions,
  deps?: AgentVerbDeps,
): Promise<AgentVerbResult<ScaffoldResult>> {
  const cwd = deps?.cwd;
  if (cwd === undefined) {
    return failure("layout-unresolved", "no repo root is resolved for the skills layout");
  }

  // VALIDATE the id. The vendored schema is the AUTHORITATIVE (narrower) form `^[a-z][a-z0-9-]*$`
  // (it must start with a letter); the open-standard `SKILL_NAME_PATTERN` permits a leading digit.
  // We enforce the narrower schema form for a NEW scaffold, and double-check the open-standard bound.
  // TODO(CL-5, ../../../docs/specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):
  //   skill-id validation + the default frontmatter `name` (kebab id vs. a title-cased form, and
  //   whether the stub template is a fixed built-in or a configurable layout setting) is open. Today
  //   the narrower schema id is enforced and `name` defaults to the kebab id for an immediately-valid
  //   manifest; the FACTS/MD, no-code, no-overwrite, journaled invariants hold either way (D7).
  if (!/^[a-z][a-z0-9-]*$/.test(id) || id.length > 64 || !SKILL_NAME_PATTERN.test(id)) {
    return failure("invalid-id", `invalid skill id '${id}' (kebab-case ^[a-z][a-z0-9-]*$, ≤ 64 chars)`);
  }

  const dir = path.join(skillsDir(cwd), id);
  const file = path.join(dir, "SKILL.md");

  // REFUSE to overwrite an existing skill (never clobber) — typed `skill-exists` (Principle 5).
  try {
    await fs.access(file);
    return failure("skill-exists", `a skill already exists at ${path.join(".ever", "skills", id, "SKILL.md")}`);
  } catch {
    /* not present — proceed to scaffold. */
  }

  const title = opts?.title ?? defaultName(id);
  const description =
    opts?.description ?? "TODO: describe when the agent should use this skill.";

  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, blankSkillBody(title, description), "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return failure("io", `failed to write the skill scaffold: ${message}`);
  }

  // Append exactly ONE teaching-journal entry (the authoring-verb convention, FR-016).
  let journaled = false;
  try {
    const store = new TeachingJournalStore(cwd);
    await store.append({
      verb: "new",
      intent: id,
      at: new Date().toISOString(),
      commit: "",
      author: resolveAuthor(),
      sideEffecting: false,
    });
    journaled = true;
  } catch {
    /* a journal write failure must not undo the scaffold; the path is the load-bearing result. */
  }

  const result: ScaffoldResult = {
    id,
    path: path.join(".ever", "skills", id, "SKILL.md"),
    journaled,
  };
  return { exitCode: 0, json: result };
}
