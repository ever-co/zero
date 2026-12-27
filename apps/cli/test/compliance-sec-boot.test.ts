/**
 * 047-compliance-sec — the OPT-IN SEC framework takes REAL runtime effect at boot (A1).
 *
 * Root cause the fix closes: `@ever-zero/compliance-sec` was fully built + unit-tested but NEVER WIRED TO
 * BOOT. The kernel's `resolveGovernance` accepted a `frameworks` handshake, and the host recognized
 * `compliance.frameworks: [sec]`, but the two were never connected — selecting the SEC framework in
 * ever.yml had ZERO runtime effect. This suite drives the REAL `makeContext` boot over a REAL temp
 * `.ever/` repo and asserts:
 *   - an ever.yml with `compliance: { risk_tier: high, frameworks: [sec] }` boots with the SEC-supervised
 *     (tightened) posture APPLIED — audit mandated + tool-scope enforced — and `0 compliance show`
 *     (via `describePosture`) reflects it (FR-001/FR-004/FR-006/FR-007/FR-012 + Acceptance #2/#4);
 *   - a BELOW-minimum `risk_tier` (SEC's floor is `high`) with `frameworks: [sec]` REFUSES to boot
 *     (the FR-018 minimum-tier handshake — never a silent enable; Acceptance #9-style fail-loud).
 *
 * Creds-free / offline-deterministic: no model, no network. The mandated-audit destination is the
 * package's own conforming in-memory 17a-4 sink the host wires (the real WORM/archive transport stays an
 * opt-in swappable plugin). NO SEC type crosses the kernel seam (NFR-006) — the host hands the kernel
 * only the generic `{ name, minTier?, tighten? }` contribution + a generic `@ever-zero/core` AuditSink.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";
import { makeContext, loadSecGovernanceFrameworks } from "../src/kernel-bridge.js";
import { describePosture } from "../src/compliance-ops.js";
import { TIER_POSTURE } from "@ever-zero/core/governance";

const HIGH_SEC_YML = ["compliance:", "  risk_tier: high", "  frameworks:", "    - sec", ""].join("\n");
// A `high` SEC selection that DECLARES the `relationship` disclosure present (leaving the rest of the
// required set missing) — the input the boot-time disclosure validation (047 FR-007) reports over.
const HIGH_SEC_DISCLOSE_YML = [
  "compliance:",
  "  risk_tier: high",
  "  frameworks:",
  "    - sec",
  "compliance_sec:",
  "  disclosures:",
  "    present:",
  "      - relationship",
  "",
].join("\n");
const STANDARD_SEC_YML = ["compliance:", "  risk_tier: standard", "  frameworks:", "    - sec", ""].join(
  "\n",
);
const BARE_HIGH_YML = ["compliance:", "  risk_tier: high", ""].join("\n");

describe("047 · the SEC framework is threaded into boot (A1)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("boots at `high` with `frameworks: [sec]` and APPLIES the SEC-supervised (tightened) posture", async () => {
    await makeEverRepo(dir, HIGH_SEC_YML);
    const ctx = await makeContext({ cwd: dir });

    // The boot succeeded (not swallowed into the catch arm) and attached a posture.
    expect(ctx.resolved).not.toBeNull();
    const posture = ctx.resolved?.posture;
    expect(posture).toBeDefined();
    expect(posture?.tier).toBe("high");
    // The SEC supervised tightening survived the kernel floor-guard: audit mandated + tool-scope enforced.
    expect(posture?.auditMandated).toBe(true);
    expect(posture?.toolScopeEnforced).toBe(true);

    // `0 compliance show` reads the SAME boot posture (never re-decided) — the operator sees the tightening.
    const show = describePosture({ posture, killSwitchEngaged: false });
    expect(show.tier).toBe("high");
    expect(show.posture.auditMandated).toBe(true);
    expect(show.posture.toolScopeEnforced).toBe(true);
    expect(show.source).toBe("boot");
  });

  it("REFUSES to boot when `frameworks: [sec]` is selected BELOW the SEC minimum tier (FR-018 handshake)", async () => {
    // The host projects the SEC contribution (minTier 'high'); the kernel's minimum-tier handshake
    // rejects an active tier below it — a CONFIG ERROR, never a silent enable. `makeContext` catches the
    // boot throw into the offline-floor recovery path, so a below-minimum SEC selection leaves NO resolved
    // runtime (the framework refused to arm) — provably distinct from the high-tier success above.
    await makeEverRepo(dir, STANDARD_SEC_YML);
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.resolved).toBeNull();
    // The repo gate + offline floor still hold (a boot failure never leaves the CLI without an agent).
    expect(ctx.isEverRepo).toBe(true);
    expect(ctx.agent).not.toBeNull();
  });

  it("the below-minimum handshake throws with the SEC minimum-tier reason (fail-loud, not silent)", async () => {
    // Prove the refusal is the SEC minimum-tier handshake specifically (not some unrelated boot failure):
    // the host wiring for a `standard`-tier SEC selection carries the minTier 'high' contribution, and the
    // kernel resolver throws naming the unmet minimum. Drives the REAL kernel resolver via bootFromPlugins.
    const { bootFromPlugins } = await import("@ever-zero/kernel");
    const wiring = await loadSecGovernanceFrameworks({
      compliance: { risk_tier: "standard", frameworks: ["sec"] },
    } as never);
    expect(wiring).not.toBeNull();
    await expect(
      bootFromPlugins(
        {
          root: dir,
          env: { NODE_ENV: "test" },
          selection: { providers: {}, extensions: [], compliance: { risk_tier: "standard" } },
          mode: "dev",
          governanceFrameworks: wiring!.frameworks,
          ...(wiring!.auditSink !== undefined ? { governanceAuditSink: wiring!.auditSink } : {}),
        },
        [],
      ),
    ).rejects.toThrow(/high/);
  });

  it("047 FR-007: a real boot SURFACES disclosure present/missing findings; `0 compliance show` reports them", async () => {
    // The operator declares ONLY `relationship` present. On a REAL boot the disclosure validation runs and
    // attaches one attributable finding per required disclosure onto the context; `relationship` is present,
    // the rest of the required set is MISSING — surfaced, never silently assumed present (Acceptance #8).
    await makeEverRepo(dir, HIGH_SEC_DISCLOSE_YML);
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.resolved).not.toBeNull();

    // The findings were computed at boot and threaded onto the context (empty ONLY when SEC is unselected).
    expect(ctx.secDisclosures.length).toBeGreaterThan(0);
    const byKey = new Map(ctx.secDisclosures.map((f) => [f.key, f]));
    expect(byKey.get("relationship")?.status).toBe("present"); // the declared one is present
    // At least one REQUIRED disclosure the operator did NOT declare is reported MISSING (never assumed).
    const missingRequired = ctx.secDisclosures.filter(
      (f) => f.status === "missing" && f.severity === "required",
    );
    expect(missingRequired.length).toBeGreaterThan(0);
    expect(missingRequired.every((f) => f.key !== "relationship")).toBe(true);

    // `0 compliance show` (via describePosture) REPORTS the same findings + the missing-required count.
    const show = describePosture({
      posture: ctx.resolved?.posture,
      killSwitchEngaged: false,
      disclosures: ctx.secDisclosures,
    });
    expect(show.disclosures).toEqual(ctx.secDisclosures);
    expect(show.missingRequiredDisclosures).toBe(missingRequired.length);
    expect(show.missingRequiredDisclosures).toBeGreaterThan(0);
  });

  it("047 additive: with the SEC framework UNSELECTED, no disclosure findings are surfaced (opt-in no-op)", async () => {
    await makeEverRepo(dir, "agent: ever-provider-local\n");
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.secDisclosures).toEqual([]); // no framework ⇒ no disclosure validation runs
    const show = describePosture({ posture: ctx.resolved?.posture, killSwitchEngaged: false });
    expect(show.disclosures).toEqual([]);
    expect(show.missingRequiredDisclosures).toBe(0);
  });

  it("a bare `high` tier WITHOUT the SEC framework is unchanged (opt-in — additive no-op)", async () => {
    // No `frameworks: [sec]` ⇒ no framework loaded ⇒ the bare 039 posture. But a bare high tier mandates
    // audit with no host-wired sink, so the kernel fails closed at boot (the pre-existing 039 behaviour —
    // proving the SEC path is the ONLY thing that supplies the sink; the framework is never a default).
    await makeEverRepo(dir, BARE_HIGH_YML);
    expect(await loadSecGovernanceFrameworks({ compliance: { risk_tier: "high" } } as never)).toBeNull();
    const ctx = await makeContext({ cwd: dir });
    // Bare high fails closed (no sink) ⇒ boot swallowed ⇒ no resolved runtime; `0 compliance show` then
    // falls back to the safe default posture rather than surfacing an unaudited high tier.
    expect(ctx.resolved).toBeNull();
    const show = describePosture({ posture: ctx.resolved?.posture, killSwitchEngaged: false });
    expect(show.posture).toEqual(TIER_POSTURE.standard);
    expect(show.source).toBe("default");
  });
});
