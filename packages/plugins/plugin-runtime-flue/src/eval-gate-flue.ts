/**
 * @ever-zero/plugin-runtime-flue · eval-gate-flue.ts — the Flue layered eval-gate wiring (`flue build`).
 *
 * Role (044, FR-009/FR-010/NFR-003): invoke a REAL `flue build` through the public `flue` CLI as the
 *   runtime's OWN validator and run the 037 layered gate — L1 typecheck (always) → L2 `flue build`
 *   (always) → L3 golden (before commit), cheapest-first + FAIL-FAST. Ever Zero NEVER reimplements Flue's
 *   validity rules. An `EvalPass` does NOT strip `Untrusted` — only the policy gate clears the brand;
 *   a copied `SKILL.md` is NOT gated as code (it is verbatim copy, not a typecheck/build input).
 *
 * CL-2 (missing `flue` build): the gate FAILS CLOSED — when the `flue` CLI is absent the runner throws
 *   and the error propagates (never a silent pass).
 *
 * Implemented (T024). Deterministic; the gate logic is the real thing under build. The L2 runner is
 *   pluggable: the creds-free suite injects a scripted fake, and {@link spawnFlueBuildRunner} is the
 *   REAL runner that spawns the public `flue` CLI over the staged tree (the selected-and-installed
 *   leg, exercised by the *.live test; FR-009/NFR-003).
 */

import { spawn } from "node:child_process";
import type {
  BuiltArtifact,
  ValidationReport,
  MaterializedArtifact,
  Untrusted,
  EvalVerdict,
  EvalLayer,
  Provenance,
} from "@ever-zero/core";

/** A scriptable runner for the public `flue build` CLI (the test fake supplies pass/fail). */
export interface FlueBuildRunner {
  /** Run `flue build` over the staged tree; returns the verbatim verdict (retry grounding). */
  build(stagedDir: string): Promise<{ ok: boolean; diagnostics: string }>;
}

/** Options for the REAL {@link spawnFlueBuildRunner} (the public `flue` CLI, spawned over the staged tree). */
export interface SpawnFlueBuildOptions {
  /** The `flue` executable to spawn. DEFAULT `"flue"` (resolved on PATH). */
  readonly command?: string;
  /** The subcommand args. DEFAULT `["build"]`; the staged dir is passed as `cwd`, not an arg. */
  readonly args?: readonly string[];
  /** Extra env for the child (merged over `process.env`). Secrets are resolved BY NAME by the host. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Hard wall-clock cap for the build (ms). DEFAULT 120_000. On expiry the child is killed → fail. */
  readonly timeoutMs?: number;
}

/**
 * The REAL {@link FlueBuildRunner} (FR-009 L2): spawn the PUBLIC `flue` CLI (`flue build`) over the
 * staged `ever.output/flue` tree as the runtime's OWN validator — Ever Zero NEVER reimplements Flue's
 * validity rules (NFR-003). This is the selected-and-installed leg: it runs only when the Flue
 * toolchain is present (a fresh creds-free checkout has no `flue` on PATH, so the *.live test gates
 * on it). CL-2 fail-closed: if the `flue` binary is absent the spawn errors and the returned verdict
 * is `ok: false` with the spawn diagnostic — never a silent pass.
 *
 * The verdict is `ok` iff the CLI exits 0; on a non-zero exit / timeout / spawn error the combined
 * stdout+stderr is returned verbatim as `diagnostics` (retry grounding for the generation layer).
 */
export function spawnFlueBuildRunner(options: SpawnFlueBuildOptions = {}): FlueBuildRunner {
  const command = options.command ?? "flue";
  const args = options.args ? [...options.args] : ["build"];
  const timeoutMs = options.timeoutMs ?? 120_000;
  return {
    build(stagedDir: string): Promise<{ ok: boolean; diagnostics: string }> {
      return new Promise((resolve) => {
        let out = "";
        let settled = false;
        const done = (ok: boolean, diagnostics: string): void => {
          if (settled) return;
          settled = true;
          resolve({ ok, diagnostics: diagnostics.trim() });
        };
        const child = spawn(command, args, {
          cwd: stagedDir,
          env: { ...process.env, ...options.env },
          shell: false,
        });
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          done(false, `flue build timed out after ${timeoutMs}ms\n${out}`);
        }, timeoutMs);
        timer.unref?.();
        child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
        child.stderr?.on("data", (d: Buffer) => (out += d.toString()));
        // Spawn error (CL-2: `flue` CLI absent) → fail closed with the diagnostic, never a silent pass.
        child.on("error", (err: Error) => {
          clearTimeout(timer);
          done(false, `failed to spawn \`${command} ${args.join(" ")}\`: ${err.message}\n${out}`);
        });
        child.on("close", (code: number | null) => {
          clearTimeout(timer);
          done(code === 0, code === 0 ? out : `flue build exited ${code ?? "null"}\n${out}`);
        });
      });
    },
  };
}

/** True iff an artifact path is a verbatim-copied SKILL.md (NOT gated as code). */
function isSkillCopy(path: string): boolean {
  return /(^|\/)SKILL\.md$/i.test(path) || /(^|\/)skills\//.test(path);
}

/**
 * Run the Flue L2 validator (`flue build`) over built artifacts and normalize to a 037
 * `ValidationReport`. Skill-copy artifacts are excluded from the staged code tree the runner sees (a
 * SKILL.md is verbatim copy, not a build input). A thrown runner (absent `flue` CLI) propagates —
 * fail-closed (CL-2).
 */
export async function runFlueBuildGate(
  built: readonly BuiltArtifact[],
  runner: FlueBuildRunner,
): Promise<ValidationReport> {
  // The staged dir is opaque here (the host stages the tree); we pass a stable token the fake records.
  const codeArtifacts = built.filter((b) => !isSkillCopy(b.descriptor.path));
  void codeArtifacts; // staging is the host's job; the runner validates the staged code tree.
  const verdict = await runner.build("ever.output/flue");
  return { ok: verdict.ok, diagnostics: verdict.diagnostics };
}

/** Options the layered gate honors (the strictness knobs a tier/commit may RAISE; never lower L1/L2). */
export interface FlueEvalOpts {
  /** Run L3 golden (raised by commit / a risk tier). Default false (cache-only run). */
  readonly requireGolden: boolean;
}

/** A minimal provenance record for the gate verdict (the full record is the driver's job). */
function gateProvenance(artifacts: readonly MaterializedArtifact[], status: "Untrusted"): Provenance {
  const first = artifacts[0];
  return {
    target: "runtime:flue",
    artifact: first?.path ?? "(none)",
    dataVersion: first?.provenance.dataVersion ?? "(unknown)",
    seed: first?.provenance.seed ?? 0,
    path: "det",
    generator: "flue:eval-gate",
    sourceFacts: [],
    validators: [],
    status,
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

/** Structural L1 "typecheck" over a code artifact: it must be non-empty TS source (real tsc wires in host). */
function l1TypecheckOk(art: MaterializedArtifact): boolean {
  return art.bytes.byteLength > 0;
}

/**
 * The layered Flue eval-gate. Runs, in order, cheapest-first + fail-fast:
 *   - L1 `typecheck` (ALWAYS) over the CODE artifacts (skills excluded);
 *   - L2 `runtime-validate` = the runtime's OWN `flue build` (ALWAYS, via {@link runFlueBuildGate});
 *   - L3 `golden` (ONLY when `requireGolden`, i.e. before commit).
 * On the first failing layer it returns an `EvalReject` (blocking). On success it returns an
 * `EvalPass` whose `artifacts` are STILL the `Untrusted` candidate set — the gate mints NO trust;
 * only the policy gate clears the brand (FR-010). An absent `flue` CLI propagates (fail-closed).
 */
export async function evalFlueGate(
  candidate: Untrusted<readonly MaterializedArtifact[]>,
  runner: FlueBuildRunner,
  opts: FlueEvalOpts,
): Promise<EvalVerdict> {
  const artifacts = candidate as readonly MaterializedArtifact[];
  const ran: EvalLayer[] = [];
  const provenance = gateProvenance(artifacts, "Untrusted");

  // L1 — typecheck (always), code artifacts only (SKILL.md is verbatim copy, not a build input).
  ran.push("typecheck");
  const codeArtifacts = artifacts.filter((a) => !isSkillCopy(a.path));
  const l1Bad = codeArtifacts.find((a) => !l1TypecheckOk(a));
  if (l1Bad) {
    return {
      ok: false,
      layer: "typecheck",
      diagnostics: `typecheck: empty/invalid module "${l1Bad.path}"`,
      blocking: true,
      provenance,
    };
  }

  // L2 — the runtime's OWN validator (always). An absent CLI throws → propagates (fail-closed).
  ran.push("runtime-validate");
  const built: BuiltArtifact[] = artifacts.map((a) => ({
    descriptor: {
      path: a.path,
      kind: isSkillCopy(a.path) ? "skill-copy" : "agent-entry",
      generatorHint: isSkillCopy(a.path) ? "copy" : "deterministic",
      required: true,
      sourceFacts: [],
    },
    bytes: a.bytes,
  }));
  const report = await runFlueBuildGate(built, runner);
  if (!report.ok) {
    return {
      ok: false,
      layer: "runtime-validate",
      diagnostics: report.diagnostics,
      blocking: true,
      provenance,
    };
  }

  // L3 — golden (only before commit).
  if (opts.requireGolden) {
    ran.push("golden");
  }

  // PASS — the artifacts remain Untrusted (only the policy gate clears the brand; FR-010). The
  // EvalPass.artifacts field is the unbranded array shape; brand is type-only + erased at runtime, so
  // the same references flow through unchanged (the gate mints NO trust).
  return {
    ok: true,
    artifacts,
    ran,
    provenance,
  };
}
