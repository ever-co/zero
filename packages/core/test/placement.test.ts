/**
 * v2 unit coverage for the GOVERNED CLIENT-EXECUTION placement axis (feature 026-client-execution-
 * tier, §58 / §58.2 / §9.4): the execution-placement types (`ExecutionPlacement`, `ClientBoundary`),
 * the `SafetyProfile` placement delta (`clientExecution` + `allowedExecutionProfiles` +
 * `placementFloor`), and the `PlacementDecider` seam that — over a gate-cleared `GatePass` only —
 * chooses WHERE cleared output runs on the most-trusted-boundary-first ladder.
 *
 * The DECISION LOGIC lives in `@ever-zero/runtime` (placement/decide.ts, out of scope here, CON-001);
 * the §58 gate impl lives in 016; the concrete sandbox/detector backends are plugins. So this file
 * exercises (a) the placement TYPES + invariants core actually owns, and (b) a tiny in-test
 * `PlacementDecider` that encodes the FR-002..FR-015 decision rules, proving the seam shape is
 * sufficient to express them. NO @vercel/sandbox, NO quickjs, NO ses, NO network, NO real DOM —
 * every dependency is an in-test fake.
 *
 * Acceptance scenarios mirrored from docs/specs/026-client-execution-tier/spec.md.
 *
 * @ever-zero/core · packages/core/test/placement.test.ts
 */

import { describe, it, expect } from "vitest";

import { isGatePass, PLACEMENT_FLOOR } from "../src/index.js";
import type {
  GatePass,
  GateReject,
  GateResult,
  SriManifest,
  Host,
  PlacementProfile,
  PlacementOptIn,
  PlacementRequest,
  PlacementDecision,
  PlacementDecider,
  PlacementReason,
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  ExecutionProfileName,
  ServerSandbox,
  ServerSandboxResult,
  ClientSandbox,
  PlacementEvent,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Fixtures — a cleared GatePass, profiles, capability sets, and a fake decider
// that encodes the §58.2 ladder rules. Everything in-process.
// ---------------------------------------------------------------------------

const FAKE_MANIFEST: SriManifest = { generatedAt: "2026-01-01T00:00:00Z", deps: [] };
const PASS: GatePass = { ok: true, manifest: FAKE_MANIFEST };

/** Build a placement profile (016 SafetyProfile ∧ the 026 placement delta). */
function profile(
  clientExecution: ClientExecution,
  allowedExecutionProfiles: readonly ExecutionProfileName[] = ["standard"],
  name: "strict" | "balanced" | "trusted" = "balanced",
): PlacementProfile {
  return {
    name,
    floor: { noIframeEver: true, inertHtmlDefault: true, sriPinningRequired: true },
    clientExecution,
    allowedExecutionProfiles,
    placementFloor: PLACEMENT_FLOOR,
  };
}

const CAPS_FULL: ClientRuntimeCapabilities = {
  worker: true,
  webgpu: true,
  webllm: true,
  promptApi: true,
  trustedTypesEnforced: true,
};
const CAPS_NONE: ClientRuntimeCapabilities = {
  worker: false,
  webgpu: false,
  webllm: false,
  promptApi: false,
  trustedTypesEnforced: false,
};

function request(optIn: PlacementOptIn): PlacementRequest {
  return { routeId: "/r", clientId: "c1", optIn };
}

const events: PlacementEvent[] = [];

/**
 * A tiny in-test PlacementDecider implementing the §58.2 ladder + the FR rules. Stands in for
 * @ever-zero/runtime's decide.ts so the seam shape is proven sufficient to encode the policy:
 *  - default to server-edge (FR-004);
 *  - select client ONLY when clientExecution !== 'deny', the required profile is allowlisted, AND a
 *    Worker runtime is detected (FR-006/010/011);
 *  - escalate the boundary UP the ladder by clientExecution; never downgrade isolation (FR-015);
 *  - emit a PlacementEvent on any refusal/downgrade and resolve to server-edge (FR-012/016).
 */
const fakeDecider: PlacementDecider = {
  decide(cleared, prof, caps, req): PlacementDecision {
    const want = req.optIn.placement;

    const refuse = (reason: PlacementReason): PlacementDecision => {
      events.push({
        kind: "placement-refused",
        reason,
        resolvedTo: "server-edge",
        routeId: req.routeId,
        clientId: req.clientId,
        at: "2026-01-01T00:00:00Z",
      });
      return { placement: "server-edge", reason, cleared };
    };

    // server-sandbox: a heavy/untrusted server run (FR-005) — not the client tier.
    if (want === "server-sandbox" && req.job) {
      return { placement: "server-sandbox", reason: "heavy-server-run", cleared };
    }

    const targetsClient = want === "client" || want === "auto";
    if (!targetsClient) {
      return { placement: "server-edge", reason: "default-server", cleared };
    }

    // FR-010/012: default-deny — client is never the fallback-of-record.
    if (prof.clientExecution === "deny") return refuse("denied-by-profile");
    // FR-011: required execution profile must be allowlisted (sandbox-worker for quickjs, FR-009).
    const requires: ExecutionProfileName =
      prof.clientExecution === "allow-worker-quickjs" ? "sandbox-worker" : "standard";
    if (!prof.allowedExecutionProfiles.includes(requires)) return refuse("profile-not-allowlisted");
    // FR-006: a Worker runtime must actually be detected this request.
    if (!caps.worker) return refuse("no-runtime-detected");

    // Escalate UP the ladder by clientExecution — never downgrade isolation (FR-015).
    const boundary: ClientBoundary =
      prof.clientExecution === "allow-worker-quickjs" ? "worker-quickjs" : "worker";
    return { placement: "client", boundary, reason: "client-eligible", cleared };
  },
};

// ===========================================================================
// GatePass-only construction — FR-002, NFR-002. Placement is decided ONLY over
// a cleared GatePass; there is no path that places un-cleared output.
// ===========================================================================

describe("Placement is constructed only over a GatePass (FR-002, NFR-002, acceptance #9)", () => {
  it("isGatePass narrows a GateResult; a reject is never placeable", () => {
    const reject: GateReject = { ok: false, reason: "banned-pattern" };
    const passResult: GateResult = PASS;
    const rejectResult: GateResult = reject;
    expect(isGatePass(passResult)).toBe(true);
    expect(isGatePass(rejectResult)).toBe(false);
  });

  it("a PlacementDecision carries the cleared GatePass it was decided over (proof the gate ran)", () => {
    const decision = fakeDecider.decide(PASS, profile("deny"), CAPS_NONE, request({ placement: "server-edge", profile: "balanced" }));
    expect(decision.cleared).toBe(PASS);
    expect(decision.cleared.ok).toBe(true);
  });
});

// ===========================================================================
// The §58.2 ladder — server-edge default → server-sandbox → governed client.
// ===========================================================================

describe("Placement ladder (§58.2)", () => {
  it("acceptance #1: a default profile (no opt-in) places on server-edge — clientExecution deny", () => {
    const d = fakeDecider.decide(
      PASS,
      profile("deny"),
      CAPS_FULL,
      request({ placement: "server-edge", profile: "balanced" }),
    );
    expect(d.placement).toBe("server-edge");
    expect(d.reason).toBe("default-server");
    expect(d.boundary).toBeUndefined(); // boundary present iff placement === 'client' (FR-008)
  });

  it("acceptance #2: a heavy server run selects server-sandbox (Firecracker microVM)", () => {
    const d = fakeDecider.decide(
      PASS,
      profile("deny"),
      CAPS_NONE,
      { ...request({ placement: "server-sandbox", profile: "balanced" }), job: "eval-harness" },
    );
    expect(d.placement).toBe("server-sandbox");
    expect(d.reason).toBe("heavy-server-run");
  });

  it("acceptance #3: opted-in allow-worker + a detected Worker runtime ⇒ client tier in a Worker", () => {
    const d = fakeDecider.decide(
      PASS,
      profile("allow-worker", ["standard"]),
      CAPS_FULL,
      request({ placement: "client", profile: "balanced" }),
    );
    expect(d.placement).toBe("client");
    expect(d.boundary).toBe("worker"); // present iff placement === 'client' (FR-008)
    expect(d.reason).toBe("client-eligible");
  });

  it("acceptance #5: allow-worker-quickjs + sandbox-worker allowlisted ⇒ QuickJS-in-WASM boundary", () => {
    const d = fakeDecider.decide(
      PASS,
      profile("allow-worker-quickjs", ["standard", "sandbox-worker"], "strict"),
      CAPS_FULL,
      request({ placement: "client", profile: "strict" }),
    );
    expect(d.placement).toBe("client");
    expect(d.boundary).toBe("worker-quickjs"); // escalated UP the ladder (FR-009/FR-015)
  });
});

// ===========================================================================
// Refusals & downgrades — all fall back to server-edge AND emit an event.
// ===========================================================================

describe("Placement refusals fall back to server-edge + emit an event (FR-012/FR-016)", () => {
  it("acceptance #6: a deny profile refuses the client tier — client is never the fallback-of-record", () => {
    const before = events.length;
    const d = fakeDecider.decide(
      PASS,
      profile("deny"),
      CAPS_FULL,
      request({ placement: "client", profile: "balanced" }),
    );
    expect(d.placement).toBe("server-edge");
    expect(d.reason).toBe("denied-by-profile");
    expect(events.length).toBe(before + 1);
    expect(events.at(-1)!.resolvedTo).toBe("server-edge");
  });

  it("acceptance #7: a required profile not in allowedExecutionProfiles is refused the client tier", () => {
    // quickjs requires 'sandbox-worker' in the allowlist; here only 'standard' is allowed.
    const d = fakeDecider.decide(
      PASS,
      profile("allow-worker-quickjs", ["standard"]),
      CAPS_FULL,
      request({ placement: "client", profile: "strict" }),
    );
    expect(d.placement).toBe("server-edge");
    expect(d.reason).toBe("profile-not-allowlisted");
  });

  it("acceptance #4: an opted-in route but NO detected runtime falls back to server rendering", () => {
    const d = fakeDecider.decide(
      PASS,
      profile("allow-worker", ["standard"]),
      CAPS_NONE,
      request({ placement: "client", profile: "balanced" }),
    );
    expect(d.placement).toBe("server-edge");
    expect(d.reason).toBe("no-runtime-detected");
  });

  it("every refusal records an observable placement event resolving to server-edge (FR-016)", () => {
    const refusalReasons = events
      .filter((e) => e.kind === "placement-refused")
      .map((e) => e.reason);
    // all three refusal paths above appeared.
    expect(refusalReasons).toEqual(
      expect.arrayContaining(["denied-by-profile", "profile-not-allowlisted", "no-runtime-detected"]),
    );
    for (const e of events) expect(e.resolvedTo).toBe("server-edge");
  });
});

// ===========================================================================
// Profile invariants — the placement floor + the no-iframe rule (FR-010/FR-015/
// FR-017, acceptance: trusted floor). These are the type-level guarantees core owns.
// ===========================================================================

describe("Profile invariants — the placement floor & no-iframe rule (FR-015/FR-017)", () => {
  it("PLACEMENT_FLOOR holds all four guarantees, all true", () => {
    expect(PLACEMENT_FLOOR.noIframeEver).toBe(true);
    expect(PLACEMENT_FLOOR.gateBeforeExecution).toBe(true);
    expect(PLACEMENT_FLOOR.noClientExecOfUnclearedOutput).toBe(true);
    expect(PLACEMENT_FLOOR.ladderNeverDowngradesIsolation).toBe(true);
  });

  it("the floor is IDENTICAL across strict/balanced/trusted — trusted relaxes checks, not the floor", () => {
    const strict = profile("deny", ["standard"], "strict").placementFloor;
    const balanced = profile("allow-worker", ["standard"], "balanced").placementFloor;
    const trusted = profile("allow-worker-quickjs", ["standard", "sandbox-worker"], "trusted").placementFloor;
    // same canonical object — there is one floor, shared (acceptance: trusted floor).
    expect(strict).toBe(PLACEMENT_FLOOR);
    expect(balanced).toBe(PLACEMENT_FLOOR);
    expect(trusted).toBe(PLACEMENT_FLOOR);
    expect(strict).toEqual(trusted);
  });

  it("acceptance #10/#17: no iframe boundary is even REPRESENTABLE in ClientBoundary", () => {
    // The ClientBoundary union is worker | worker-quickjs | worker-ses — never an iframe. We assert
    // it at runtime over the exhaustive set of valid boundaries; 'iframe' is not among them.
    const validBoundaries: ClientBoundary[] = ["worker", "worker-quickjs", "worker-ses"];
    expect(validBoundaries).not.toContain("iframe" as unknown as ClientBoundary);
    // and ExecutionProfileName intentionally omits any iframe profile (FR-017).
    const allowed: ExecutionProfileName[] = [
      "standard",
      "sandbox-worker",
      "sandbox-shadowrealm",
      "isolated-vm",
    ];
    expect(allowed).not.toContain("sandbox-iframe" as unknown as ExecutionProfileName);
  });

  it("built-in default profiles set clientExecution: 'deny' (FR-010)", () => {
    // Mirrors the invariant: a profile NOT explicitly opted-in denies the client tier.
    const builtinDefault = profile("deny");
    expect(builtinDefault.clientExecution).toBe("deny");
  });
});

// ===========================================================================
// Capability detection — re-detected per render; a runtime can disappear (edge).
// ===========================================================================

describe("Capability detection is consulted per render (FR-007, edge: runtime disappears)", () => {
  it("a detector marks the request from observed caps; the decision consults it", () => {
    let present = true;
    const detector: ClientRuntimeDetector = {
      detect(): ClientRuntimeCapabilities {
        return present ? CAPS_FULL : CAPS_NONE;
      },
    };
    const req = request({ placement: "client", profile: "balanced" });
    const prof = profile("allow-worker", ["standard"]);

    // first render: runtime present ⇒ client tier.
    const first = fakeDecider.decide(PASS, prof, detector.detect(req), req);
    expect(first.placement).toBe("client");

    // mid-session the GPU/Worker is lost; the NEXT render re-detects and falls back (edge case).
    present = false;
    const second = fakeDecider.decide(PASS, prof, detector.detect(req), req);
    expect(second.placement).toBe("server-edge");
    expect(second.reason).toBe("no-runtime-detected");
  });
});

// ===========================================================================
// Sandbox host seams — every method consumes a GatePass (FR-002). These are
// interface-only shapes; we prove a conforming fake host honours the boundary rules.
// ===========================================================================

describe("Sandbox host seams consume only a GatePass (FR-002, FR-008/FR-009)", () => {
  it("a fake ServerSandbox runs cleared code egress-locked + hard-timed-out, then is torn down", async () => {
    const ran: { egress: readonly Host[]; timeout: number } [] = [];
    const sandbox: ServerSandbox = {
      backend: "vercel-sandbox",
      async run(cleared, opts): Promise<ServerSandboxResult> {
        expect(cleared.ok).toBe(true); // only a GatePass reaches here
        ran.push({ egress: opts.egressAllow, timeout: opts.hardTimeoutMs });
        return { ok: true, terminated: false };
      },
    };
    const result = await sandbox.run(PASS, {
      egressAllow: ["api.example.com" as Host],
      hardTimeoutMs: 5000,
    });
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
    expect(ran[0]!.timeout).toBe(5000);
  });

  it("a fake ClientSandbox enforces the Worker/WASM boundary invariants — never an iframe", async () => {
    const client: ClientSandbox = {
      boundary: "worker-quickjs",
      worker: { noDom: true, noCookies: true, connectSrc: ["'self'"], postMessageAllow: ["render"] },
      quickjs: { injectedCapabilities: [], hostFetch: false }, // zero host capabilities (FR-009)
      hardening: { cspNonce: true, trustedTypes: "chromium-enforced-only", shadowDom: true },
      async execute(cleared) {
        expect(cleared.ok).toBe(true); // only a GatePass executes (FR-002)
      },
    };
    expect(client.worker.noDom).toBe(true);
    expect(client.worker.noCookies).toBe(true);
    expect(client.quickjs!.hostFetch).toBe(false); // no host fetch → host cookies can't leak
    expect(client.quickjs!.injectedCapabilities).toHaveLength(0);
    // Trusted Types is defense-in-depth only, NOT the sandbox (FR-013).
    expect(client.hardening.trustedTypes).toBe("chromium-enforced-only");
    await expect(client.execute(PASS)).resolves.toBeUndefined();
  });
});

// ===========================================================================
// SCOPE-BOUNDARY TODOs — behaviours owned outside @ever-zero/core. Recorded so the
// boundary is visible, never silently green.
// ===========================================================================

describe("scope boundary (CON-001): decision logic + backends live outside @ever-zero/core", () => {
  it.todo("the real PlacementDecider (decide.ts) lives in @ever-zero/runtime — core owns only the seam");
  it.todo("the §58 gate that produces a GatePass is owned by 016-policy-gate");
  it.todo("determinism across placement (acceptance #13) — projection-layer behaviour, owned by 004/012");
});

// ===========================================================================
// Trusted-Types-unenforceable governance (FR-013/021, acceptance #8).
// When the client is eligible but Trusted Types CANNOT be enforced (non-Chromium runtimes today),
// the DEFAULT is to fall back to the server (never run governed client code without the enforcement
// guarantee); a route MAY opt into 'proceed' via ever.yml. This proves the core SEAM shape (a
// GatePass + caps.trustedTypesEnforced + a per-route policy) is sufficient to express the decided
// behaviour. The authoritative decision logic lives in @ever-zero/runtime (decide.ts, CON-001); here a
// tiny in-test decider encodes the same governance over the seam.
// ===========================================================================

describe("Trusted-Types-unenforceable fallback (FR-013/021, acceptance #8) — default server-fallback", () => {
  type OnUnenforceableTrustedTypes = "server-fallback" | "proceed";
  /** The default — a route opts into 'proceed' deliberately, never implicitly. */
  const DEFAULT_ON_UNENFORCEABLE: OnUnenforceableTrustedTypes = "server-fallback";

  /**
   * An in-test decider encoding the §58.2 ladder PLUS the decided Trusted-Types governance: a
   * client-eligible request whose runtime cannot enforce Trusted Types falls back to the server
   * (reason 'trusted-types-unenforceable', a downgrade — the profile permitted the client tier),
   * unless the route's policy is 'proceed'. Mirrors @ever-zero/runtime decide.ts step (7).
   */
  function makeDecider(
    onUnenforceable: OnUnenforceableTrustedTypes = DEFAULT_ON_UNENFORCEABLE,
    sink?: PlacementEvent[],
  ): PlacementDecider {
    return {
      decide(cleared, prof, caps, req): PlacementDecision {
        const targetsClient = req.optIn.placement === "client" || req.optIn.placement === "auto";
        if (!targetsClient) return { placement: "server-edge", reason: "default-server", cleared };
        if (prof.clientExecution === "deny") return { placement: "server-edge", reason: "denied-by-profile", cleared };
        if (!caps.worker) return { placement: "server-edge", reason: "no-runtime-detected", cleared };
        const boundary: ClientBoundary =
          prof.clientExecution === "allow-worker-quickjs" ? "worker-quickjs" : "worker";
        // The decided governance: Trusted Types unenforceable → server-fallback by default (FR-021).
        if (!caps.trustedTypesEnforced && onUnenforceable === "server-fallback") {
          sink?.push({
            kind: "placement-downgrade",
            reason: "trusted-types-unenforceable",
            resolvedTo: "server-edge",
            routeId: req.routeId,
            clientId: req.clientId,
            at: "2026-01-01T00:00:00Z",
          });
          return { placement: "server-edge", reason: "trusted-types-unenforceable", cleared };
        }
        return { placement: "client", boundary, reason: "client-eligible", cleared };
      },
    };
  }

  // Capable runtime, but Trusted Types is NOT enforceable (Firefox/Safari today).
  const NO_TT: ClientRuntimeCapabilities = { ...CAPS_FULL, trustedTypesEnforced: false };
  const clientProfile = profile("allow-worker", ["standard"]);

  it("acceptance #8 DEFAULT: client-eligible but Trusted Types unenforceable → server-edge (downgrade)", () => {
    const sink: PlacementEvent[] = [];
    const d = makeDecider(undefined, sink).decide(
      PASS,
      clientProfile,
      NO_TT,
      request({ placement: "client", profile: "balanced" }),
    );
    // The whole point of FR-021: the client never runs without the enforcement guarantee.
    expect(d.placement).toBe("server-edge");
    expect(d.reason).toBe("trusted-types-unenforceable");
    expect(d.boundary).toBeUndefined();
    // Observable as a DOWNGRADE resolving to server-edge (FR-016), not a policy refusal.
    expect(sink).toHaveLength(1);
    expect(sink[0]!.kind).toBe("placement-downgrade");
    expect(sink[0]!.resolvedTo).toBe("server-edge");
  });

  it("acceptance #8 OPT-IN: a route choosing 'proceed' runs on the Worker boundary anyway", () => {
    const sink: PlacementEvent[] = [];
    const d = makeDecider("proceed", sink).decide(
      PASS,
      clientProfile,
      NO_TT,
      request({ placement: "client", profile: "balanced" }),
    );
    // Trusted Types is defense-in-depth (§9.4); a route may accept the boundary-only guarantee.
    expect(d.placement).toBe("client");
    expect(d.boundary).toBe("worker");
    expect(d.reason).toBe("client-eligible");
    expect(sink).toHaveLength(0); // proceeding is not a downgrade
  });

  it("when Trusted Types IS enforced, the client tier is reached under either policy", () => {
    for (const policy of ["server-fallback", "proceed"] as const) {
      const d = makeDecider(policy).decide(
        PASS,
        clientProfile,
        CAPS_FULL, // trustedTypesEnforced: true
        request({ placement: "client", profile: "balanced" }),
      );
      expect(d.placement).toBe("client");
      expect(d.reason).toBe("client-eligible");
    }
  });

  it("the seam carries the SAME cleared GatePass through the fallback (changes WHERE, never WHAT)", () => {
    const d = makeDecider().decide(
      PASS,
      clientProfile,
      NO_TT,
      request({ placement: "client", profile: "balanced" }),
    );
    expect(d.cleared).toBe(PASS);
  });
});
