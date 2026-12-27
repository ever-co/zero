/**
 * Re-audit #9 — the LOCKED governance defaults for the agentic primitives (027 §16b) and the policy
 * seam (016/026 §58). Each NEEDS-CLARIFICATION marker was replaced with a CONCRETE, documented,
 * CONFIGURABLE default; this file asserts the REAL locked behavior of each (not that a stub throws):
 *
 *  agentic/loop.ts
 *   (a) cache-keying of a tool-using render = an ORDERED digest of resolved tool I/O folds into the
 *       render cacheKey (identical tool I/O reuses; any divergence re-keys), with configurable mode;
 *   (b) budget-exhaustion render behavior = DEGRADE to the highest already-affordable tier (never
 *       hard-fail mid-render), with a configurable behavior;
 *  agentic/tools.ts
 *   (c) MCP revision target = pinned to the installed @modelcontextprotocol/sdk protocol revision,
 *       resolved creds-free from disk with the documented default + an override seam;
 *  agentic/memory.ts
 *   (d) memory persistence layout = FS-backed under `.ever/memory/<scope>/<key>` (matches the
 *       provider's resolveMemoryStore), traversal-hardened, with a configurable scope;
 *  policy/profile.ts — default-profile membership = baseline read + guidance-edit (write/deploy grant);
 *  policy/placement.ts — Trusted-Types-unenforceable fallback = §58 server-sanitize + CSP, marked
 *       `tt-unenforceable→server-sanitized`;
 *  policy/sandbox.ts — default server-sandbox backend = `node:vm`.
 *
 * Creds-free + deterministic — no model, no network, no real MCP, no pnpm install. The on-disk MCP
 * revision read is exercised against whatever is locally installed (the documented default when the
 * SDK is not reachable from @ever-zero/core, which is the expected creds-free path here).
 *
 * @ever-zero/core · packages/core/test/governance-defaults.test.ts
 */

import { describe, it, expect } from "vitest";

import {
  // (a) cache-keying
  toolIoDigest,
  renderCacheKey,
  defaultRenderCacheKeyMode,
  // (b) budget exhaustion
  resolveExhaustionBehavior,
  defaultBudgetExhaustionBehavior,
  highestAffordableTier,
  AFFORDABLE_TIER_LADDER,
  // (c) MCP revision
  DEFAULT_MCP_PROTOCOL_REVISION,
  UNRESOLVED_MCP_REVISION,
  readSdkProtocolRevision,
  resolveMcpProtocolRevision,
  // (d) memory layout
  MEMORY_ROOT,
  DEFAULT_MEMORY_SCOPE,
  memoryKeyPath,
  DEFAULT_MEMORY_LAYOUT,
  // profile membership
  DEFAULT_PROFILE_GRANTS,
  DEFAULT_PROFILE_NAME,
  grantsCapability,
  // trusted-types fallback
  TT_UNENFORCEABLE_MARKER,
  defaultTrustedTypesFallback,
  resolveTrustedTypesFallback,
  // sandbox backend
  DEFAULT_SERVER_SANDBOX_BACKEND,
  createDefaultServerSandbox,
} from "../src/index.js";
import type {
  ResolvedToolCall,
  RenderCacheKeyMode,
  BudgetExhaustionBehavior,
} from "../src/index.js";

// ===========================================================================
// (a) loop.ts — cache-keying of a tool-using render. LOCKED = tool-io-digest.
// ===========================================================================

describe("loop (a): cache-keying folds an ORDERED tool-I/O digest into the render key (LOCKED)", () => {
  const calls: ResolvedToolCall[] = [
    { name: "fetch-data", input: { url: "datarepo:jobs.md" }, output: { rows: 3 } },
    { name: "summarize", input: { rows: 3 }, output: { text: "three jobs" } },
  ];

  it("the locked default mode is 'tool-io-digest'", () => {
    expect(defaultRenderCacheKeyMode).toBe("tool-io-digest");
  });

  it("IDENTICAL tool I/O yields the SAME key (cache reuse) — the load-bearing rule", () => {
    const a = renderCacheKey("dv-1", calls);
    // A structurally-equal but freshly-built call list (different object identity, same values).
    const sameCalls: ResolvedToolCall[] = [
      { name: "fetch-data", input: { url: "datarepo:jobs.md" }, output: { rows: 3 } },
      { name: "summarize", input: { rows: 3 }, output: { text: "three jobs" } },
    ];
    const b = renderCacheKey("dv-1", sameCalls);
    expect(a).toBe(b);
    expect(a).toContain("#tio:");
    expect(a.startsWith("dv-1#tio:")).toBe(true);
  });

  it("object-KEY order in the I/O does NOT change the key (value-canonical digest)", () => {
    const reordered: ResolvedToolCall[] = [
      { name: "fetch-data", output: { rows: 3 }, input: { url: "datarepo:jobs.md" } },
      { name: "summarize", output: { text: "three jobs" }, input: { rows: 3 } },
    ];
    expect(renderCacheKey("dv-1", reordered)).toBe(renderCacheKey("dv-1", calls));
  });

  it("a DIVERGENT output re-keys (no stale reuse)", () => {
    const divergent: ResolvedToolCall[] = [
      { name: "fetch-data", input: { url: "datarepo:jobs.md" }, output: { rows: 4 } }, // 3 → 4
      { name: "summarize", input: { rows: 4 }, output: { text: "four jobs" } },
    ];
    expect(renderCacheKey("dv-1", divergent)).not.toBe(renderCacheKey("dv-1", calls));
  });

  it("CALL ORDER is significant (the digest is ordered)", () => {
    const swapped: ResolvedToolCall[] = [calls[1]!, calls[0]!];
    expect(toolIoDigest(swapped)).not.toBe(toolIoDigest(calls));
  });

  it("a PURE render (no tool calls) keeps the plain dataVersion — additive, zero-cost", () => {
    expect(renderCacheKey("dv-1", [])).toBe("dv-1");
    expect(renderCacheKey("dv-1")).toBe("dv-1");
  });

  it("the mode stays CONFIGURABLE: 'data-version-only' ignores tool I/O; 'uncacheable' always re-keys", () => {
    const legacy: RenderCacheKeyMode = "data-version-only";
    expect(renderCacheKey("dv-1", calls, legacy)).toBe("dv-1");
    const uncacheable = renderCacheKey("dv-1", calls, "uncacheable");
    expect(uncacheable).toContain("#uncacheable:");
    // Disjoint from a cacheable key for the same render.
    expect(uncacheable).not.toBe(renderCacheKey("dv-1", calls));
  });

  it("toolIoDigest is deterministic and fixed-width (8 hex chars)", () => {
    const d = toolIoDigest(calls);
    expect(d).toMatch(/^[0-9a-f]{8}$/);
    expect(toolIoDigest(calls)).toBe(d);
  });
});

// ===========================================================================
// (b) loop.ts — budget exhaustion. LOCKED = degrade-to-affordable.
// ===========================================================================

describe("loop (b): budget exhaustion DEGRADES to the highest affordable tier (LOCKED)", () => {
  it("the locked default behavior is 'degrade-to-affordable'", () => {
    expect(defaultBudgetExhaustionBehavior).toBe("degrade-to-affordable");
    expect(resolveExhaustionBehavior()).toBe("degrade-to-affordable");
  });

  it("the tier ladder is richest-first: tier-3 ⊋ tier-2 ⊋ tier-1", () => {
    expect(AFFORDABLE_TIER_LADDER).toEqual(["tier-3", "tier-2", "tier-1"]);
  });

  it("a generous remaining budget keeps the RICHEST tier (tier-3)", () => {
    expect(highestAffordableTier(20)).toBe("tier-3");
  });

  it("a tight budget DEGRADES down the ladder rather than hard-failing", () => {
    expect(highestAffordableTier(3)).toBe("tier-2"); // can't afford tier-3 (cost 8)
    expect(highestAffordableTier(0)).toBe("tier-1"); // floor: always affordable (cost 0)
  });

  it("NEVER returns undefined / never hard-fails — tier-1 is the floor even at a negative/NaN budget", () => {
    expect(highestAffordableTier(-5)).toBe("tier-1");
    expect(highestAffordableTier(Number.NaN)).toBe("tier-1");
    expect(highestAffordableTier(Infinity)).toBe("tier-3");
  });

  it("the behavior stays CONFIGURABLE (a route may opt to hard-fail or freeze the last valid plan)", () => {
    const hardFail: BudgetExhaustionBehavior = "hard-fail";
    expect(resolveExhaustionBehavior(hardFail)).toBe("hard-fail");
    expect(resolveExhaustionBehavior("freeze-last-valid")).toBe("freeze-last-valid");
  });
});

// ===========================================================================
// (c) tools.ts — MCP revision pinned to the installed SDK. LOCKED default 2025-11-25.
// ===========================================================================

describe("tools (c): MCP revision pins to the installed @modelcontextprotocol/sdk (LOCKED)", () => {
  it("the documented default revision is '2025-11-25' (the installed sdk@1.29.0 LATEST_PROTOCOL_VERSION)", () => {
    expect(DEFAULT_MCP_PROTOCOL_REVISION).toBe("2025-11-25");
  });

  it("resolution is creds-free + deterministic and yields a concrete revision (never the sentinel)", () => {
    const resolved = resolveMcpProtocolRevision();
    expect(resolved).not.toBe(UNRESOLVED_MCP_REVISION);
    // Either the on-disk SDK revision (reachable) OR the documented default (not reachable here).
    const fromDisk = readSdkProtocolRevision();
    if (fromDisk === UNRESOLVED_MCP_REVISION) {
      expect(resolved).toBe(DEFAULT_MCP_PROTOCOL_REVISION);
    } else {
      expect(resolved).toBe(fromDisk);
      expect(fromDisk).toMatch(/^\d{4}-\d{2}-\d{2}$/); // a date-shaped MCP revision
    }
    // Deterministic for a fixed install.
    expect(resolveMcpProtocolRevision()).toBe(resolved);
  });

  it("an explicit pin OVERRIDES resolution (configurable seam — e.g. the RC)", () => {
    expect(resolveMcpProtocolRevision({ revision: "2026-07-28" })).toBe("2026-07-28");
  });

  it("readSdkProtocolRevision never throws and returns a string (resolved or the honest sentinel)", () => {
    const r = readSdkProtocolRevision();
    expect(typeof r).toBe("string");
    expect(r.length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// (d) memory.ts — FS-backed layout under .ever/memory/<scope>/<key>. LOCKED.
// ===========================================================================

describe("memory (d): FS-backed layout `.ever/memory/<scope>/<key>` (LOCKED, matches provider)", () => {
  it("the locked root + default scope + layout descriptor match the provider's fsMemoryStore", () => {
    expect(MEMORY_ROOT).toBe(".ever/memory/");
    expect(DEFAULT_MEMORY_SCOPE).toBe("site");
    expect(DEFAULT_MEMORY_LAYOUT).toEqual({
      driver: "fs",
      root: ".ever/memory/",
      defaultScope: "site",
      pattern: ".ever/memory/<scope>/<key>",
    });
  });

  it("resolves a key to `.ever/memory/<scope>/<key>` with the default (site) scope", () => {
    expect(memoryKeyPath("ab-verdict.md")).toBe(".ever/memory/site/ab-verdict.md");
    expect(memoryKeyPath("notes/foo.md")).toBe(".ever/memory/site/notes/foo.md");
  });

  it("strips a model-supplied `/memory/` or leading-slash prefix (same note, one location)", () => {
    expect(memoryKeyPath("/memory/x.md")).toBe(".ever/memory/site/x.md");
    expect(memoryKeyPath("memory/x.md")).toBe(".ever/memory/site/x.md");
    expect(memoryKeyPath("x.md")).toBe(".ever/memory/site/x.md");
  });

  it("HARDENS against `..` traversal — a key can NEVER escape the memory root", () => {
    expect(memoryKeyPath("../../etc/passwd")).toBe(".ever/memory/site/etc/passwd");
    expect(memoryKeyPath("a/../../b.md")).toBe(".ever/memory/site/a/b.md");
    // No `..` segment survives.
    expect(memoryKeyPath("../escape").includes("..")).toBe(false);
  });

  it("the scope stays CONFIGURABLE (route / tenant) without changing the layout", () => {
    expect(memoryKeyPath("x.md", "route")).toBe(".ever/memory/route/x.md");
    expect(memoryKeyPath("x.md", "tenant")).toBe(".ever/memory/tenant/x.md");
  });
});

// ===========================================================================
// profile.ts — default-profile membership = read + guidance-edit. LOCKED.
// ===========================================================================

describe("profile: default membership grants read + guidance-edit; write/deploy need a grant (LOCKED)", () => {
  it("the locked default grant set is exactly [read, guidance-edit]", () => {
    expect([...DEFAULT_PROFILE_GRANTS]).toEqual(["read", "guidance-edit"]);
  });

  it("the default profile name for a client-eligible route is 'balanced'", () => {
    expect(DEFAULT_PROFILE_NAME).toBe("balanced");
  });

  it("baseline capabilities are granted by default; write + deploy are WITHHELD", () => {
    expect(grantsCapability("read")).toBe(true);
    expect(grantsCapability("guidance-edit")).toBe(true);
    expect(grantsCapability("write")).toBe(false); // requires an explicit grant
    expect(grantsCapability("deploy")).toBe(false); // requires an explicit grant
  });

  it("an EXPLICIT grant set raises the membership (configurable, additive)", () => {
    const elevated = ["read", "guidance-edit", "write", "deploy"] as const;
    expect(grantsCapability("write", elevated)).toBe(true);
    expect(grantsCapability("deploy", elevated)).toBe(true);
  });

  it("DEFAULT_PROFILE_GRANTS is frozen (the baseline cannot be mutated in place)", () => {
    expect(Object.isFrozen(DEFAULT_PROFILE_GRANTS)).toBe(true);
  });
});

// ===========================================================================
// placement.ts — Trusted-Types-unenforceable → §58 server-sanitize + CSP. LOCKED.
// ===========================================================================

describe("placement: TT-unenforceable falls back to §58 server-sanitize + CSP, marked (LOCKED)", () => {
  it("the locked default fallback is 'server-sanitize' and the marker is the §58 tag", () => {
    expect(defaultTrustedTypesFallback).toBe("server-sanitize");
    expect(TT_UNENFORCEABLE_MARKER).toBe("tt-unenforceable→server-sanitized");
  });

  it("when TT is UNENFORCEABLE, the default compensates server-side (sanitize + CSP) and marks it", () => {
    const r = resolveTrustedTypesFallback(/* trustedTypesEnforced */ false);
    expect(r.reason).toBe("tt-unenforceable-server-sanitized");
    expect(r.marker).toBe(TT_UNENFORCEABLE_MARKER);
    expect(r.sanitize).toBe(true);
    expect(r.csp).toBe(true);
  });

  it("when TT IS enforceable, the fallback is a no-op (no compensation needed)", () => {
    const r = resolveTrustedTypesFallback(true);
    expect(r.reason).toBe("client-eligible");
    expect(r.sanitize).toBe(false);
    expect(r.csp).toBe(false);
    expect(r.marker).toBeUndefined();
  });

  it("the behavior stays CONFIGURABLE: 'refuse' yields the bare reason with no compensation", () => {
    const r = resolveTrustedTypesFallback(false, "refuse");
    expect(r.reason).toBe("trusted-types-unenforceable");
    expect(r.sanitize).toBe(false);
    expect(r.csp).toBe(false);
  });
});

// ===========================================================================
// sandbox.ts — default server-sandbox backend = node:vm. LOCKED.
// ===========================================================================

describe("sandbox: default server-sandbox backend is `node:vm` (LOCKED, creds-free)", () => {
  it("the locked default backend constant is 'node:vm'", () => {
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
  });

  it("the REAL default sandbox reports its backend HONESTLY as node:vm (not the microVM it stands in for)", () => {
    const sandbox = createDefaultServerSandbox();
    expect(sandbox.backend).toBe("node:vm");
    expect(sandbox.backend).toBe(DEFAULT_SERVER_SANDBOX_BACKEND);
  });

  it("the heavier backends remain representable behind the seam (configurable, additive)", () => {
    // The union widened to allow a swapped-in backend to report its real name — a string literal
    // assignment proves the type stayed open, additive over the old `'vercel-sandbox'` literal.
    const swapped: typeof DEFAULT_SERVER_SANDBOX_BACKEND = "vercel-sandbox";
    expect(swapped).toBe("vercel-sandbox");
  });
});
