# Contract: Execution placement — the gate also decides WHERE (v2)

**Feature** 016-policy-gate (owns the placement *contract*) · **Extended by**
`026-client-execution-tier` (owns the decision *logic* + the sandbox seams) · **Design** §58
("the gate also decides placement"), §58.2 (the three policy-selected places), §9.4
(the Worker → QuickJS-WASM/SES client boundary; NO iframe). FR-021–024, NFR-009. Constitution P6.

**The invariant.** Once the gate clears an output (a `GatePass`), placement decides *where* the
*same* cleared artifact runs among three policy-selected places. Placement is a **policy choice over
a cleared artifact, not a separate authoring path or fork** (§9.4). Regardless of placement, "nothing
executes until policy clears" holds — the client is **never** the fallback-of-record (FR-023).

## Shipped shape (as-built — additive alignment)

Placement is carried as a **separate `PlacementDecision` constructed ONLY over a `GatePass`**, NOT as
a field on `GatePass`/`GateResult`. The `GatePass` is the proof-the-gate-ran token the decision
consumes — there is no `PlacementDecision` overload over a `GateReject` or raw output (FR-021/023,
NFR-002). Shipped in `packages/core/src/policy/{placement.ts, profile.ts, sandbox.ts}` (the seam) and
`packages/plugins/kit-html/src/policy/placement.ts` (`createPlacementDecider`, the kit's decision).

```ts
type ExecutionPlacement = "server-edge" | "server-sandbox" | "client"; // ladder, most-trusted-first (FR-021)
type ClientBoundary = "worker" | "worker-quickjs" | "worker-ses";      // never "iframe" (FR-017)

// The profile delta. Built-ins default clientExecution: "deny" (FR-022).
type ClientExecution = "deny" | "allow-worker" | "allow-worker-quickjs";
type ExecutionProfileName = "standard" | "sandbox-worker" | "sandbox-shadowrealm" | "isolated-vm"; // no iframe profile

interface PlacementFloor {                 // identical across strict/balanced/trusted (FR-015/017)
  noIframeEver: true;
  gateBeforeExecution: true;               // any tier, any placement (NFR-002)
  noClientExecOfUnclearedOutput: true;     // client never the fallback-of-record (FR-023)
  ladderNeverDowngradesIsolation: true;
}

interface PlacementProfile extends SafetyProfile { // 016 profile + the placement delta (CON-001 of 026)
  clientExecution: ClientExecution;                 // default "deny"
  allowedExecutionProfiles: readonly ExecutionProfileName[];
  placementFloor: PlacementFloor;
}

interface PlacementDecision {              // constructed ONLY over a GatePass
  placement: ExecutionPlacement;
  boundary?: ClientBoundary;              // present iff placement === "client"
  reason: PlacementReason;
  cleared: GatePass;                      // the gate-cleared input this decision was made over
}

interface PlacementDecider {
  decide(cleared: GatePass, profile: PlacementProfile,
         caps: ClientRuntimeCapabilities, req: PlacementRequest): PlacementDecision;
}
```

## Invariants (asserted by the placement harness)

1. **Post-gate only** — a `PlacementDecision` is constructed only over a `GatePass`; there is no path
   that places un-cleared output (FR-021/023, NFR-002).
2. **Server-edge default** — absent an opt-in, placement is `server-edge` (FR-021).
3. **Default-deny** — every built-in profile sets `clientExecution: "deny"`; `client` is selected only
   when the profile permits it, the required execution profile is in `allowedExecutionProfiles`, AND a
   client runtime is detected (FR-022/023). Any refusal/downgrade resolves to `server-edge` and emits
   a `PlacementEvent` (FR-024).
4. **No iframe** — `ClientBoundary` has no iframe member; `allowedExecutionProfiles` has no
   `sandbox-iframe` member — both unrepresentable (FR-017).
5. **Floor identity** — `placementFloor` is the same frozen value across strict/balanced/trusted;
   `trusted` relaxes CHECKS, never the floor (edge case "over-trust").

## Boundary with feature `026-client-execution-tier`

This feature (016) owns the **contract shapes above** (the `PlacementDecision`, the `PlacementProfile`
delta, the `PlacementFloor`). Feature `026` owns the **decision logic** (`createPlacementDecider`'s
ladder, capability detection, the Trusted-Types-unenforceable policy) and the **concrete sandbox host
backends** (the Worker / QuickJS-WASM / SES client host and the Vercel Sandbox server microVM). `026`
*extends* this contract (its CON-001); it MUST NOT fork the banned-pattern/allowlist/budget/SRI
machinery. The decision logic ships in `packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts`
consuming the kit's `createPlacementDecider`.

> [NEEDS CLARIFICATION: the placement floor under `trusted` (coordinated with `026`); the
> Trusted-Types-unenforceable fallback policy (server-fallback vs proceed-on-Worker-alone) — both
> routed to Governance. The QuickJS-WASM-vs-plain-Worker selection rule is spec Clarifications #2.]
