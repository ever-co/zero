/**
 * eval-runner — run the local golden evals under `.ever/evals/` (FR-022). READ-ONLY, creds-free.
 *
 * `0 eval` scores an Ever Zero copy against a standing corpus of GOLDEN scenarios. The creds-free local
 * floor runs DETERMINISTIC scenarios — assertions over the data repo that need no model call and no
 * network: "this content file exists", "this file contains this text", "ever.yml declares this key".
 * Each scenario is declarative data (Principle 1): a `.json` / `.yml` file under `.ever/evals/` with
 * a `name` and one or more `assert`s. The runner reads them, evaluates each assertion against the
 * repo, and reports a per-scenario pass/fail score. It NEVER mutates the repo (evals are read-only).
 *
 * A model-graded scenario (the richer §24.2 corpus) is the AgentProvider's half; this floor runs the
 * deterministic assertions that gate CI without any credential. An empty `.ever/evals/` scores 0/0
 * (a pass — nothing to fail), so a fresh repo's `0 eval` is green until golden scenarios are added.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { ContentParityScore, MigrationEvalResult } from "./migration-eval-types.js";
import { MIGRATION_PARITY_BAR_DEFAULT, scoreContentParity } from "./parity-scorer.js";

/** A single deterministic assertion within a golden scenario. Creds-free; read-only over the repo. */
export type EvalAssertion =
  /** a repo-relative file must exist. */
  | { kind: "file-exists"; path: string }
  /** a repo-relative file must exist AND contain `text` (substring match). */
  | { kind: "file-contains"; path: string; text: string }
  /** ever.yml must declare `key` at top level (presence check; value optional). */
  | { kind: "yaml-has-key"; key: string };

/** One golden scenario: a name + the assertions that must ALL hold for it to pass. */
export interface EvalScenario {
  /** the scenario name (defaults to the file stem when omitted in the file). */
  name: string;
  /** the assertions; the scenario passes iff every assertion holds. */
  assert: EvalAssertion[];
}

/** The per-scenario score `0 eval` reports. */
export interface EvalScore {
  /** the scenario name. */
  name: string;
  /** true iff every assertion in the scenario held. */
  passed: boolean;
  /** human-readable failures (empty when `passed`). */
  failures: string[];
}

/** The aggregate eval report: per-scenario scores + the pass/total tally + overall pass. */
export interface EvalReport {
  scores: EvalScore[];
  passed: number;
  total: number;
  /** true iff every scenario passed (vacuously true for an empty corpus). */
  ok: boolean;
  /**
   * The §24.2 migration PARITY benchmark (FR-017), present ONLY for the `migration` corpus when a
   * `.ever/evals/migration/parity/` corpus exists. The deterministic file-presence `scores` above
   * prove the migrated FILES landed; this proves each route renders the SAME facts as the original
   * (content diff + coverage) and reports the cold/warm latency comparison. When present, `ok` rolls
   * BOTH layers up (file-presence AND parity-bar). Absent ⇒ no parity corpus authored (unaffected).
   */
  parity?: MigrationParityReport;
}

/** The migration parity benchmark's report: per-route scores + the bar + the roll-up (FR-017/020). */
export interface MigrationParityReport {
  /** the per-route parity + latency roll-up (the contract's `MigrationEvalResult`). */
  readonly result: MigrationEvalResult;
  /** the per-route content-parity bar every route must clear to pass (owner-set; conservative default). */
  readonly bar: number;
  /** true iff EVERY route's content parity >= `bar` (a sub-bar route must not be cut over — NFR-006). */
  readonly pass: boolean;
}

const EVALS_DIR = path.join(".ever", "evals");

/**
 * The standing §24.2 migration corpus lives under `.ever/evals/migration/` — the DETERMINISTIC parity
 * scenarios `0 eval --migration` runs (assertions over a migrated data repo: the migrated content
 * exists, `appCodeLines: 0` markers hold, the carried facts are present). It is a SUBDIR of the golden
 * corpus so a plain `0 eval` runs the top-level floor while `--migration` runs this benchmark.
 */
export const MIGRATION_EVALS_DIR = path.join(".ever", "evals", "migration");

/**
 * The §24.2 PARITY corpus lives under `.ever/evals/migration/parity/` — the per-route manifests the
 * REAL `ParityScorer` runs (FR-017): each names a route, the captured ORIGINAL framework output, and
 * the migrated Ever Zero output to compare it against. A SUBDIR of the migration corpus so the file-presence
 * scenarios (`migration/*.json`) and the parity manifests (`migration/parity/*.json`) coexist.
 */
export const MIGRATION_PARITY_DIR = path.join(".ever", "evals", "migration", "parity");

/** The eval corpus to run: the default golden floor, or the migration parity benchmark (§24.2). */
export type EvalCorpus = "golden" | "migration";

/**
 * One parity-corpus manifest (a `.ever/evals/migration/parity/<name>.json` file). Names a route + the
 * captured ORIGINAL output and the migrated Ever Zero output to score it against. Either inline strings
 * (`origin`/`ever`) OR repo-relative file paths (`originFile`/`everFile`); a file ref wins when both
 * are present. `parityBar` overrides the default per-route bar (the doc fixes no number — owner-set).
 */
export interface ParityManifest {
  /** the route this entry scores (e.g. "/blog"). */
  route: string;
  /** the captured ORIGINAL framework output (inline). */
  origin?: string;
  /** the migrated Ever Zero output (inline). */
  ever?: string;
  /** a repo-relative path to the captured ORIGINAL output (preferred over `origin`). */
  originFile?: string;
  /** a repo-relative path to the migrated Ever Zero output (preferred over `ever`). */
  everFile?: string;
  /** per-route content-parity bar override (default {@link MIGRATION_PARITY_BAR_DEFAULT}). */
  parityBar?: number;
}

/** Resolve the on-disk directory for a corpus selector. */
function corpusDir(corpus: EvalCorpus): string {
  return corpus === "migration" ? MIGRATION_EVALS_DIR : EVALS_DIR;
}

/**
 * Read + parse every scenario file under the chosen corpus dir (default `.ever/evals/`, or
 * `.ever/evals/migration/` for the migration benchmark). Tolerates a missing dir (→ no scenarios). The
 * default `corpus: "golden"` preserves the prior single-argument behavior for existing callers.
 */
export async function loadScenarios(cwd: string, corpus: EvalCorpus = "golden"): Promise<EvalScenario[]> {
  const dir = path.join(cwd, corpusDir(corpus));
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return []; // no evals dir → an empty corpus (a vacuous pass).
  }
  const files = names.filter((n) => /\.(json|ya?ml)$/i.test(n)).sort();
  const scenarios: EvalScenario[] = [];
  for (const file of files) {
    const raw = await fs.readFile(path.join(dir, file), "utf8");
    // JSON is a YAML subset, so the YAML parser reads both (Appendix L.1: one parser).
    const parsed = parseYaml(raw) as unknown;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Partial<EvalScenario>;
      scenarios.push({
        name: typeof obj.name === "string" ? obj.name : file.replace(/\.[^.]+$/, ""),
        assert: Array.isArray(obj.assert) ? (obj.assert as EvalAssertion[]) : [],
      });
    }
  }
  return scenarios;
}

/** Evaluate one assertion against the repo. Returns `null` on pass, or a failure message on fail. */
async function checkAssertion(cwd: string, a: EvalAssertion): Promise<string | null> {
  switch (a.kind) {
    case "file-exists": {
      try {
        await fs.access(path.join(cwd, a.path));
        return null;
      } catch {
        return `expected file to exist: ${a.path}`;
      }
    }
    case "file-contains": {
      let body: string;
      try {
        body = await fs.readFile(path.join(cwd, a.path), "utf8");
      } catch {
        return `expected file to exist: ${a.path}`;
      }
      return body.includes(a.text) ? null : `expected ${a.path} to contain: ${a.text}`;
    }
    case "yaml-has-key": {
      let raw: string;
      try {
        raw = await fs.readFile(path.join(cwd, "ever.yml"), "utf8");
      } catch {
        return "expected ever.yml to exist";
      }
      const doc = parseYaml(raw) as Record<string, unknown> | null;
      return doc && typeof doc === "object" && a.key in doc
        ? null
        : `expected ever.yml to declare key: ${a.key}`;
    }
    default:
      // An unknown assertion kind is a failure (a scenario must be runnable to pass).
      return `unknown assertion kind: ${(a as { kind: string }).kind}`;
  }
}

/** Score a single scenario: it passes iff every assertion holds. */
export async function scoreScenario(cwd: string, scenario: EvalScenario): Promise<EvalScore> {
  const failures: string[] = [];
  for (const a of scenario.assert) {
    const failure = await checkAssertion(cwd, a);
    if (failure !== null) failures.push(failure);
  }
  return { name: scenario.name, passed: failures.length === 0, failures };
}

/**
 * Read + parse every parity manifest under `.ever/evals/migration/parity/`, resolving each manifest's
 * ORIGINAL + Ever Zero outputs (a `…File` path is read from disk; otherwise the inline string is used). A
 * missing dir → no manifests (the migration corpus simply reports no parity layer). READ-ONLY.
 */
export async function loadParityCorpus(cwd: string): Promise<
  ReadonlyArray<{ route: string; originOutput: string; everOutput: string; parityBar: number }>
> {
  const dir = path.join(cwd, MIGRATION_PARITY_DIR);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return []; // no parity corpus → the migration eval reports file-presence only.
  }
  const files = names.filter((n) => /\.(json|ya?ml)$/i.test(n)).sort();
  const out: { route: string; originOutput: string; everOutput: string; parityBar: number }[] = [];
  for (const file of files) {
    const raw = await fs.readFile(path.join(dir, file), "utf8");
    const parsed = parseYaml(raw) as Partial<ParityManifest> | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.route !== "string") continue;
    const originOutput = await resolveManifestSide(cwd, parsed.originFile, parsed.origin);
    const everOutput = await resolveManifestSide(cwd, parsed.everFile, parsed.ever);
    out.push({
      route: parsed.route,
      originOutput,
      everOutput,
      parityBar: typeof parsed.parityBar === "number" ? parsed.parityBar : MIGRATION_PARITY_BAR_DEFAULT,
    });
  }
  return out;
}

/** Resolve one side of a manifest: a repo-relative file (preferred) else the inline string else "". */
async function resolveManifestSide(cwd: string, file: string | undefined, inline: string | undefined): Promise<string> {
  if (typeof file === "string" && file.length > 0) {
    try {
      return await fs.readFile(path.join(cwd, file), "utf8");
    } catch {
      return ""; // a missing referenced file scores as empty output (parity will be low — a real fail signal).
    }
  }
  return typeof inline === "string" ? inline : "";
}

/**
 * Run the §24.2 migration PARITY benchmark over the `.ever/evals/migration/parity/` corpus (FR-017):
 * score each route's CONTENT PARITY (content diff + coverage) of the migrated Ever Zero output vs the
 * captured original, roll up the per-route results, and gate on the per-route bar. READ-ONLY +
 * deterministic. Returns `null` when no parity corpus is authored (so the caller omits the layer).
 *
 * The latency leg is corpus-driven and machine-dependent, so the file-corpus form reports parity only
 * (latency 0/0); the in-code {@link scoreParityCorpus} drives the cold/warm latency comparison with an
 * injected clock for the deterministic e2e/unit (asserting warm < cold, NFR-007).
 */
export async function runMigrationParity(cwd: string): Promise<MigrationParityReport | null> {
  const corpus = await loadParityCorpus(cwd);
  if (corpus.length === 0) return null;
  const routes = corpus.map((r) => {
    const parity: ContentParityScore = scoreContentParity(r.route, r.everOutput, r.originOutput);
    return {
      route: r.route,
      parity,
      latency: { route: r.route, coldVsOriginSsr: 0, warmVsOrigin: 0 },
    };
  });
  const result: MigrationEvalResult = { routes };
  // Each route gates on its OWN bar (a manifest may override the conservative default).
  const pass = corpus.every((r, i) => routes[i]!.parity.score >= r.parityBar);
  // Report the corpus-wide bar as the default unless a single uniform override was used.
  const bars = new Set(corpus.map((r) => r.parityBar));
  const bar = bars.size === 1 ? [...bars][0]! : MIGRATION_PARITY_BAR_DEFAULT;
  return { result, bar, pass };
}

/**
 * Run every scenario in the chosen corpus and report per-scenario scores + the tally. `corpus`
 * defaults to the golden floor under `.ever/evals/`; `"migration"` runs the §24.2 parity benchmark
 * under `.ever/evals/migration/` — both the deterministic file-presence scenarios AND (when authored)
 * the per-route content-PARITY corpus under `migration/parity/` (FR-017). The run is READ-ONLY: no
 * file under `cwd` is written. An empty corpus is a vacuous pass (`ok: true`, 0/0). `ok` rolls up BOTH
 * the file-presence scenarios and the parity bar. The default argument preserves the prior call sites.
 */
export async function runEvals(cwd: string, corpus: EvalCorpus = "golden"): Promise<EvalReport> {
  const scenarios = await loadScenarios(cwd, corpus);
  const scores: EvalScore[] = [];
  for (const scenario of scenarios) {
    scores.push(await scoreScenario(cwd, scenario));
  }
  const passed = scores.filter((s) => s.passed).length;
  const scenariosOk = passed === scores.length;

  // The migration corpus additionally runs the §24.2 content-parity benchmark when authored. `ok`
  // becomes the AND of the file-presence pass and the parity-bar pass (a sub-bar route fails the gate).
  if (corpus === "migration") {
    const parity = await runMigrationParity(cwd);
    if (parity) {
      return { scores, passed, total: scores.length, ok: scenariosOk && parity.pass, parity };
    }
  }
  return { scores, passed, total: scores.length, ok: scenariosOk };
}
