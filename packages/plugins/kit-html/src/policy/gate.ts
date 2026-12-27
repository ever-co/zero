/**
 * The PolicyGate orchestrator: parse → spend-cap → banned → allowlists → budgets → pin → result.
 *
 * Feature 016-policy-gate. The default {@link PolicyGate} implementation for this kit. It is TOTAL:
 * a reject yields NO manifest, hence NO entry to the Transformer (NFR-002, Acceptance #2). The only
 * way to a `GatePass` (and thus to compile) is to clear every check.
 *
 * Order matters (cheap/decisive checks first):
 *   1. spend caps (denial-of-wallet backstop, §76.5 / FR-020) — degrade before doing static work,
 *   2. static analysis (banned patterns, module/network allowlists, code budgets — FR-004/005/006/007),
 *   3. supply-chain pinning (resolve-then-freeze SRI manifest — FR-008/009).
 *
 * Rejections are reported as a {@link GateEvent} via an optional sink (FR-019, NFR-007) — a traced
 * anomaly signal, never a silent failure.
 */

import type { Untrusted } from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";
import { analyze, type BannedMatcherSpec } from "./analyze.js";
import { emptyManifest, type ResolvedDep, buildManifest } from "./sri.js";
import type {
  GateContext,
  GateEvent,
  GateResult,
  GeneratedCode,
  PolicyGate,
  RejectReason,
  SafetyProfile,
} from "./types.js";

/** Receives gate rejections / cap breaches for telemetry (FR-019). */
export type GateEventSink = (event: GateEvent) => void;

/** Options for constructing the gate. */
export interface GateOptions {
  /** Telemetry sink for rejections / cap breaches (FR-019, NFR-007). */
  readonly onEvent?: GateEventSink;
  /**
   * Resolve the deps the cleared code needs, so they can be pinned (resolve-then-freeze, §58).
   * Defaults to "no novel deps" (the inert default path pins nothing). The runtime/installer
   * supplies a real resolver when novel Tier-3 code introduces dependencies.
   */
  readonly resolveDeps?: (code: GeneratedCode) => readonly ResolvedDep[] | Promise<readonly ResolvedDep[]>;
  /** Clock injection for deterministic manifests in tests. */
  readonly now?: () => Date;
  /**
   * Extra source-level banned matchers appended AFTER the §58 minimum (FR-004 extension seam). They
   * can only ADD detections — never remove or weaken the floor. Default: none (behavior unchanged).
   */
  readonly extraMatchers?: readonly BannedMatcherSpec[];
  /**
   * Which engine analyzes the §58 banned MINIMUM (additive). Default `"auto"`: the precise AST walk
   * first, with the regex/token scanner as the automatic fallback when no parser is reachable / a
   * parse fails (the creds-free floor never regresses). `"regex"` forces the source-level scanner;
   * `"ast"` forces the AST and fails CLOSED if it cannot run (test/diagnostic use). Omitted ⇒ `"auto"`,
   * so existing callers are byte-for-byte unaffected.
   */
  readonly bannedEngine?: "auto" | "ast" | "regex";
  /**
   * How a thrown {@link resolveDeps} is treated. Resolution is supply-chain machinery that runs only
   * AFTER static analysis cleared the code; a resolver fault (registry down, fetch error) MUST fail
   * CLOSED — the gate is total and a Pass MUST carry a real frozen manifest, so a throw becomes a
   * Reject rather than silently pinning nothing. Default `"reject"` (fail-closed, NFR-002). Set to
   * `"empty-manifest"` only if your resolver is best-effort and an empty manifest is acceptable.
   */
  readonly onResolveError?: "reject" | "empty-manifest";
}

/** Construct the default kit policy gate. */
export function createPolicyGate(options: GateOptions = {}): PolicyGate {
  const now = options.now ?? (() => new Date());

  function emitReject(reason: RejectReason, ctx: GateContext, ruleId?: string): void {
    options.onEvent?.({
      kind: reason === "spend-cap-exceeded" ? "budget-cap-breach" : "policy-reject",
      reason,
      routeId: ctx.routeId,
      clientId: ctx.clientId,
      ...(ruleId ? { ruleId } : {}),
      at: now().toISOString(),
    });
  }

  return {
    async gate(
      code: Untrusted<GeneratedCode>,
      profile: SafetyProfile,
      ctx: GateContext,
    ): Promise<GateResult> {
      // The code is Untrusted<> — unwrap only to read its source for analysis. Nothing executes.
      const raw = unwrap(code);

      // 1. Spend caps (FR-020, §76.5): degrade to the safe fallback before any static work.
      if (ctx.spend.clientOverCap || ctx.spend.routeOverCap) {
        const ruleId = ctx.spend.clientOverCap ? "perClientCap" : "perRouteCap";
        emitReject("spend-cap-exceeded", ctx, ruleId);
        return { ok: false, reason: "spend-cap-exceeded", ruleId };
      }

      // 2. Static analysis (FR-004/005/006/007): first finding wins; the gate is total. The extra
      //    matchers (if any) run AFTER the §58 minimum (additive; the floor always wins first).
      const analyzeOptions =
        options.extraMatchers || options.bannedEngine
          ? {
              ...(options.extraMatchers ? { extraMatchers: options.extraMatchers } : {}),
              ...(options.bannedEngine ? { bannedEngine: options.bannedEngine } : {}),
            }
          : undefined;
      const finding = analyze(
        raw,
        profile.banned,
        profile.modules,
        profile.network,
        profile.budget,
        analyzeOptions,
      );
      if (finding) {
        emitReject(finding.reason, ctx, finding.ruleId);
        return { ok: false, reason: finding.reason, ruleId: finding.ruleId };
      }

      // 3. Supply-chain pinning (FR-008/009): resolve-then-freeze into a reviewable manifest. A
      //    resolver fault fails CLOSED by default (NFR-002): a Pass MUST carry a real manifest, so a
      //    throw becomes a Reject rather than silently pinning nothing.
      let deps: readonly ResolvedDep[] = [];
      if (options.resolveDeps) {
        try {
          deps = await options.resolveDeps(raw);
        } catch {
          if ((options.onResolveError ?? "reject") === "reject") {
            emitReject("sri-mismatch", ctx, "resolve-failed");
            return { ok: false, reason: "sri-mismatch", ruleId: "resolve-failed" };
          }
          deps = [];
        }
      }
      const manifest = deps.length > 0 ? buildManifest(deps, now) : emptyManifest(now);

      // PASS — the manifest is the ONLY entry to the Transformer (§9.3).
      return { ok: true, manifest };
    },
  };
}
