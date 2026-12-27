/**
 * E-F47 · WHOLE-PRODUCT e2e: the ALWAYS-ON 039 RISK-TIER GOVERNANCE engine at BOOT, plus the
 * critical-tier KILL-SWITCH data-diff round-trip — driven through the shipped `0` binary as a child
 * process (039-risk-tiers; FR-002/FR-012/FR-015/FR-016, Principle 1).
 *
 * `0 compliance` is a genuinely UNCOVERED end-user flow. NOTHING in the suite drives the operator face
 * of the always-on governance engine the way it actually runs: as `0` invocations whose argv routes
 * through oclif, where `0 compliance show` READS the `GovernancePosture` the kernel resolved ONCE at
 * boot from the declarative `compliance.risk_tier` in ever.yml, and `0 compliance kill`/`resume` engage
 * /clear the kill-switch as a reviewable DATA DIFF on ever.yml (never code). This suite is that missing
 * leg. It SPAWNS the EXACT shipped `0` entry (`apps/cli/dist/bin/run.js`, the `bin["0"]` from
 * `ever-zero-cli`) across separate invocations in fresh temp data repos:
 *
 *   1. `0 init` + `0 compliance show`   — with NO `compliance:` block, the engine resolves the safe
 *                                         default tier `standard` AT BOOT (`source:"boot"`).
 *   2. `compliance.risk_tier: low`      — a declared low tier resolves at boot to the low posture
 *                                         (`source:"boot"`, allow-by-default, no audit, no kill-switch).
 *   3. `compliance.risk_tier: standard` — the declared standard tier resolves at boot, unchanged posture.
 *   4. `compliance.risk_tier: high|critical` — REAL GAP (pinned as-built, see below): a mandated-audit
 *                                         tier with no resolvable AuditSink at the kernel layer makes the
 *                                         boot FAIL CLOSED, and `0 compliance show` then SILENTLY reports
 *                                         the safe-default `standard` posture (`source:"default"`).
 *   5. kill → resume                    — `0 compliance kill --reason <r>` persists
 *                                         `compliance.kill_switch.engaged:true` as a DATA DIFF on ever.yml
 *                                         AND `0 compliance show` then reports `killSwitchEngaged:true`;
 *                                         `0 compliance resume` clears it back to `false` (the data-diff
 *                                         round-trip). `0 compliance kill` with no `--reason` is a typed
 *                                         usage failure (exit 2) — an attributable reason is required.
 *
 * REAL GAP FOUND (asserted honestly, never faked; pinned as-built, NOT "fixed" speculatively):
 *   `resolveGovernance` (packages/kernel/src/lifecycle/governance-resolve.ts) FAILS CLOSED — a tier whose
 *   posture has `auditMandated:true` (high + critical, per the fixed `TIER_POSTURE` mapping) with no
 *   resolvable `AuditSink` THROWS at boot (Acceptance #9 / NFR-002). No `AuditSink` is bound at the kernel
 *   layer in v1, so declaring `risk_tier: high|critical` in ever.yml makes `bootKernel` throw; the CLI
 *   (`apps/cli/src/kernel-bridge.ts`) CATCHES the boot failure (`resolved = null`), and `0 compliance
 *   show` then describes the FALLBACK default posture (`describePosture` ⇒ tier `standard`,
 *   `source:"default"`) WITHOUT surfacing the fail-closed refusal. The fail-closed boot is by design; the
 *   SILENT downgrade in `0 compliance show` (no error, no "boot refused" signal — an operator who asked
 *   for `critical` is shown `standard` and could believe the strict posture is active) is the gap. This
 *   suite pins the ACTUAL as-built behavior so a future decision (surface the refusal vs. bind a default
 *   sink) is a deliberate, reviewed change — and so the gap is visible in CI. The kill-switch posture is
 *   the CRITICAL tier's, but `0 compliance kill`/`resume` operate on the ever.yml data diff + the
 *   in-memory runtime kill-switch (creds-free), so they work regardless of the boot-time tier resolution.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key; the governance engine is pure data + the in-memory audit sink default — no model,
 * no network, no credential (Principle 4). Every assertion is on REAL spawned stdout + the REAL ever.yml
 * bytes the kill/resume data diff wrote.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

function resolveZeroBin(): string {
  const main = require.resolve("ever-zero-cli");
  let dir = path.dirname(main);
  let root: string | null = null;
  for (;;) {
    const pj = path.join(dir, "package.json");
    if (existsSync(pj)) {
      try {
        if ((JSON.parse(readFileSync(pj, "utf8")) as { name?: string }).name === "ever-zero-cli") {
          root = dir;
          break;
        }
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (root === null) throw new Error("could not locate the ever-zero-cli package root from its main entry");
  const pj = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    bin?: string | Record<string, string>;
  };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("ever-zero-cli package.json has no bin['0']");
  return path.join(root, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runZero(args: readonly string[], cwd: string, timeoutMs = 80_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: {
        ...process.env,
        EVER_AGENT_OFFLINE: "1",
        AI_GATEWAY_API_KEY: "",
        CI: "1",
        FORCE_COLOR: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`\`0 ${args.join(" ")}\` timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function lastJson(out: string): { ok: boolean; exitCode: number; output: any; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: any; commit?: string };
}

/** The slice of the `0 compliance show` result this suite reads (the resolved tier + posture + source). */
interface ComplianceShow {
  action: "show";
  tier: "low" | "standard" | "high" | "critical";
  posture: {
    tier: string;
    permissionModeDefault: string;
    gateDisposition: string;
    auditMandated: boolean;
    toolScopeEnforced: boolean;
    killSwitchEnabled: boolean;
  };
  killSwitchEngaged: boolean;
  source: "boot" | "default";
}

/** Spawn `0 init` then `0 compliance show` in a fresh repo carrying the given (optional) compliance block. */
async function showWithComplianceBlock(yamlBlock: string | null): Promise<ComplianceShow> {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef47-"));
  try {
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    if (yamlBlock !== null) {
      await fs.appendFile(path.join(repo, "ever.yml"), `\n${yamlBlock}\n`, "utf8");
    }
    const show = await runZero(["compliance", "show"], repo);
    expect(show.code, show.stderr).toBe(0);
    const res = lastJson(show.stdout);
    expect(res.ok).toBe(true);
    return res.output as ComplianceShow;
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
}

describe("E-F47 · spawned `0 compliance` — risk-tier resolved at boot + kill-switch data-diff (039)", () => {
  it("NO compliance block → the always-on engine resolves the safe DEFAULT tier `standard` at boot", async () => {
    const show = await showWithComplianceBlock(null);
    expect(show.action).toBe("show");
    expect(show.tier).toBe("standard");
    expect(show.source).toBe("boot"); // the engine is always-on; absence ⇒ the default posture, AT boot
    // The standard posture: prompt mode, ask gate, no mandated audit / tool-scope / kill-switch.
    expect(show.posture).toMatchObject({
      tier: "standard",
      gateDisposition: "ask",
      auditMandated: false,
      toolScopeEnforced: false,
      killSwitchEnabled: false,
    });
    expect(show.killSwitchEngaged).toBe(false);
  }, 90_000);

  it("`risk_tier: low` resolves at boot to the LOW posture (allow-by-default, no audit, no kill-switch)", async () => {
    const show = await showWithComplianceBlock("compliance:\n  risk_tier: low");
    expect(show.tier).toBe("low");
    expect(show.source).toBe("boot"); // a non-mandated-audit tier boots clean — the declared tier wins
    expect(show.posture).toMatchObject({
      tier: "low",
      gateDisposition: "allow-by-default",
      auditMandated: false,
      killSwitchEnabled: false,
    });
  }, 90_000);

  it("`risk_tier: standard` resolves at boot to the STANDARD posture (the declared tier, source=boot)", async () => {
    const show = await showWithComplianceBlock("compliance:\n  risk_tier: standard");
    expect(show.tier).toBe("standard");
    expect(show.source).toBe("boot");
    expect(show.posture.gateDisposition).toBe("ask");
    expect(show.posture.auditMandated).toBe(false);
  }, 90_000);

  it(
    "REAL GAP: `risk_tier: high` mandates audit; with no AuditSink the boot fails closed and `0 compliance show` SILENTLY reports the default `standard` posture (source=default)",
    async () => {
      // The HIGH posture has auditMandated:true. `resolveGovernance` fails closed (Acceptance #9) when a
      // mandated-audit tier has no resolvable AuditSink, and the kernel binds none at its layer in v1 —
      // so bootKernel throws, the CLI catches it (resolved=null), and `0 compliance show` describes the
      // FALLBACK default posture. AS-BUILT (the gap): the operator who declared `high` is shown
      // `standard`/`source:"default"` with NO boot-refusal signal. We assert the ACTUAL behavior (never
      // fake the strict posture) and pin it so a future fix (surface the refusal / bind a default sink) is
      // a deliberate, reviewed change.
      const show = await showWithComplianceBlock("compliance:\n  risk_tier: high");
      expect(show.tier).toBe("standard"); // NOT "high" — the boot fell back to the safe default
      expect(show.source).toBe("default"); // the tell-tale: no posture was attached at boot (refused)
      expect(show.posture.auditMandated).toBe(false); // the fallback standard posture, not high's mandate
    },
    90_000,
  );

  it(
    "REAL GAP (critical): `risk_tier: critical` likewise fails closed at boot → reported as default `standard`",
    async () => {
      // Same fail-closed path as `high` (critical also mandates audit + enables the kill-switch). The
      // declared `critical` posture is NEVER surfaced by `0 compliance show` without an AuditSink.
      const show = await showWithComplianceBlock("compliance:\n  risk_tier: critical");
      expect(show.tier).toBe("standard");
      expect(show.source).toBe("default");
      expect(show.posture.killSwitchEnabled).toBe(false); // the fallback standard posture, not critical's
    },
    90_000,
  );

  describe("kill-switch — engage/clear as a reviewable ever.yml DATA DIFF (FR-012, Principle 1)", () => {
    let repo: string;

    beforeAll(async () => {
      repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef47-kill-"));
      const init = await runZero(["init"], repo);
      expect(init.code, init.stderr).toBe(0);
    }, 120_000);

    afterAll(async () => {
      if (repo) await fs.rm(repo, { recursive: true, force: true });
    });

    it("`0 compliance kill` with NO --reason is a typed usage failure (an attributable reason is required)", async () => {
      const before = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      const kill = await runZero(["compliance", "kill"], repo);
      expect(kill.code).toBe(2);
      const res = lastJson(kill.stdout);
      expect(res.ok).toBe(false);
      expect(res.exitCode).toBe(2);
      expect(res.output.error).toBe("usage");
      // The refused kill never touched ever.yml (no data diff on a usage error).
      expect(await fs.readFile(path.join(repo, "ever.yml"), "utf8")).toBe(before);
    }, 90_000);

    it("`kill --reason` engages the switch as an ever.yml data diff; `show` reflects it; `resume` clears it", async () => {
      // ENGAGE — a real attributable reason persists compliance.kill_switch.engaged:true (a DATA DIFF).
      const kill = await runZero(["compliance", "kill", "--reason", "incident-42"], repo);
      expect(kill.code, kill.stderr).toBe(0);
      const killRes = lastJson(kill.stdout);
      expect(killRes.ok).toBe(true);
      expect(killRes.output).toMatchObject({ action: "kill", engaged: true, reason: "incident-42" });
      // The data diff landed on ever.yml: the declarative engaged flag is now true (reviewable, not code).
      const afterKill = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      expect(afterKill).toMatch(/kill_switch:\s*\n\s*engaged:\s*true/);

      // SHOW reflects the engaged switch (read live from compliance.kill_switch.engaged).
      const shown = await runZero(["compliance", "show"], repo);
      expect(shown.code, shown.stderr).toBe(0);
      const showRes = lastJson(shown.stdout).output as ComplianceShow;
      expect(showRes.killSwitchEngaged).toBe(true);

      // RESUME — clears the declarative flag back to false (the data-diff round-trip), audited.
      const resume = await runZero(["compliance", "resume"], repo);
      expect(resume.code, resume.stderr).toBe(0);
      const resumeRes = lastJson(resume.stdout);
      expect(resumeRes.ok).toBe(true);
      expect(resumeRes.output).toMatchObject({ action: "resume", engaged: false });
      const afterResume = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      expect(afterResume).toMatch(/kill_switch:\s*\n\s*engaged:\s*false/);

      // SHOW after resume reports the switch cleared.
      const shown2 = await runZero(["compliance", "show"], repo);
      expect(shown2.code, shown2.stderr).toBe(0);
      const show2Res = lastJson(shown2.stdout).output as ComplianceShow;
      expect(show2Res.killSwitchEngaged).toBe(false);
    }, 180_000);
  });
});
