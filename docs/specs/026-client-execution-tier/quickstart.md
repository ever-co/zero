# Quickstart — Governed client-side execution tier

**Feature**: `026-client-execution-tier` · **Plan**: ./plan.md

How a developer exercises and verifies the placement axis once it is built on top of the policy
gate (`016-policy-gate`). Everything here maps to an acceptance scenario in `./spec.md` and a
design-doc section (§58, §58.2, §9.4, §12.1, §60). No real backend is required to prove the
*decision* logic — the goal is to prove placement is a **policy choice over the cleared IR**, the
server is the default, the client is gated and opt-in, the ladder never downgrades isolation, and
nothing runs that the gate did not clear (M-level proof that the seam is real and typed).

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build`.
- Feature `016-policy-gate` resolvable: `@ever-zero/core` exports `PolicyGate` / `GatePass` /
  `SafetyProfile`. This feature extends those.
- The placement seams resolvable from `@ever-zero/core` (`PlacementDecider`, `PlacementProfile`,
  `ClientSandbox`, `ServerSandbox`) and the demo backends from `@ever-zero/plugin-client-sandbox` /
  `@ever-zero/plugin-sandbox-vercel` / `@ever-zero/plugin-client-detect`.

> **Shipped export names (as of 2026-06).** The decision *logic* ships in `@ever-zero/runtime`: the bare
> function `decide(cleared, profile, caps, req, deps?)` is re-exported at the package root as
> **`decidePlacement`** (along with `classifyClientCaps`, `isPlacementRefusal`, `resolveBoundary`,
> `requiredBoundary`, `detectClientEligibility`, `NO_CLIENT_RUNTIME`, `fallbackToServer`,
> `PLACEMENT_FLOOR`, `asGatePass`, and `createPlacementDecider`). The snippets below write `decide(...)`
> for readability; substitute `decidePlacement` when importing from `@ever-zero/runtime`, or use
> `createPlacementDecider(...)` from `@ever-zero/kit-html`'s placement module. The seam *types* live
> in `@ever-zero/core/policy`. The `makeVercelSandbox()` / `makeClientSandbox()` factories below are the
> concrete backend plugins (`@ever-zero/plugin-sandbox-vercel` / `@ever-zero/plugin-client-sandbox`), which are
> **not yet scaffolded** — those sections prove the seam shape; run them against a conforming fake
> until the plugins land (see plan.md "Implementation status" + research.md "Known gaps").

---

## 1. Clear output through the gate first (placement only runs over a GatePass)

Placement is made **only** over a gate-cleared value. There is no API to place raw output
(FR-002, NFR-002).

```ts
import { gate } from '@ever-zero/plugin-policy-gate'; // feature 016
const result = await gate(untrustedCode, strictProfile, ctx);
if (!result.ok) return serveSafeFallback();      // rejected → 016 handles the fallback
const cleared = result;                          // a GatePass — the ONLY input to placement
```

**Check (FR-002).** Try to construct a `PlacementDecision` from a `GateReject` or raw output —
`tsc` MUST fail (`decide(...)` accepts only a `GatePass`). Placement cannot run ahead of the gate.

---

## 2. Default profile → server/edge (no opt-in, client denied)

A default profile sets `clientExecution: 'deny'`; with no opt-in, placement is `server-edge`
(FR-004, FR-010, acceptance #1).

```ts
const decision = decide(cleared, balancedProfile, caps, { routeId, clientId, optIn: { placement: 'auto', profile: 'balanced' } });
expect(decision.placement).toBe('server-edge');
expect(decision.reason).toBe('default-server');
// output ships as inert HTML + Solid islands; generated code never reaches the client as script
```

---

## 3. Heavy server-side run → Vercel Sandbox Firecracker microVM

A build step / data transform / eval-harness run goes to the server sandbox, egress-firewalled to
the profile allowlist with a hard timeout, torn down after (FR-005, acceptance #2).

```ts
const decision = decide(cleared, balancedProfile, caps, { routeId, clientId, optIn: { placement: 'server-sandbox', profile: 'balanced' }, job: 'eval-harness' });
expect(decision.placement).toBe('server-sandbox');

const sandbox: ServerSandbox = makeVercelSandbox();
const run = await sandbox.run(cleared, { egressAllow: balancedProfile.network.allow, hardTimeoutMs: 30_000 });
// a non-allowlisted egress, or a timeout, returns { terminated: true } — a failed placement, never trusted
```

---

## 4. Opt a route into the client tier (declarative ever.yml)

The opt-in is **data** the Agent edits, not code (FR-020, Constitution P1). The full schema is
owned by scaffold; this is the placement selection surface (`contracts/placement-policy.schema.json`).

```yaml
# ever.yml (placement selection surface for a route / output-mode)
execution:
  placement: client
  profile: strict
  clientExecution: allow-worker-quickjs
  allowedExecutionProfiles: [standard, sandbox-worker]
```

---

## 5. Client-eligible request → Web Worker

With the opt-in **and** a detected runtime (Worker support), placement is `client` in a
capability-stripped Worker (FR-006, FR-008, acceptance #3).

```ts
const caps = detector.detect(req);               // { worker: true, ... }
const decision = decide(cleared, strictProfile /* allow-worker */, caps, req);
expect(decision.placement).toBe('client');
expect(decision.boundary).toBe('worker');
expect(decision.reason).toBe('client-eligible');

// the Worker has no DOM, no cookies, a CSP-locked connect-src, and a postMessage allow-list
const box: ClientSandbox = makeClientSandbox('worker');
expect(box.worker.noDom).toBe(true);
expect(box.worker.noCookies).toBe(true);
```

---

## 6. Untrusted code → QuickJS-in-WASM with ZERO host capabilities

Under `allow-worker-quickjs`, untrusted generated JS runs in a QuickJS-in-WASM interpreter inside
the Worker; the guest is injected **nothing** — no host `fetch` (FR-009, acceptance #5).

```ts
const decision = decide(cleared, strictProfile /* allow-worker-quickjs */, caps, req);
expect(decision.boundary).toBe('worker-quickjs');

// browser-context assertion: the guest cannot reach host capabilities
const box = makeClientSandbox('worker-quickjs');
expect(box.quickjs!.hostFetch).toBe(false);
expect(box.quickjs!.injectedCapabilities).toEqual([]);
// guest code calling fetch(...) or document.cookie finds no such global (host cookies cannot leak)
```

---

## 7. No runtime detected → fall back to SERVER (client is never the fallback-of-record)

Opted in, but the device reports no client runtime → `server-edge`, plus a `PlacementEvent`
(FR-006, FR-012, FR-016, acceptance #4, #12).

```ts
const caps = { worker: false, webgpu: false, webllm: false, promptApi: false, trustedTypesEnforced: false };
const decision = decide(cleared, strictProfile, caps, req);
expect(decision.placement).toBe('server-edge');
expect(decision.reason).toBe('no-runtime-detected');
// a PlacementEvent { kind: 'placement-downgrade', resolvedTo: 'server-edge' } is emitted;
// the visitor still gets a usable server-rendered page
```

---

## 7b. Trusted Types unenforceable → fall back to SERVER (settled default, FR-021)

Opted in and a Worker runtime is present, but the browser cannot enforce
`require-trusted-types-for 'script'` (Firefox / Safari / WebKit). The spec-target default refuses
client execution and serves the request server-side, recording a `PlacementEvent` (FR-021,
acceptance #8).

```ts
const caps = { worker: true, webgpu: false, webllm: false, promptApi: false, trustedTypesEnforced: false };
// kit-html: enable the FR-021 branch (currently opt-in; the spec target is for this to be the DEFAULT):
const decider = createPlacementDecider({ onEvent, fallbackWhenTrustedTypesUnenforceable: true });
const decision = decider.decide(cleared, strictProfile, caps, req);
expect(decision.placement).toBe('server-edge');
expect(decision.reason).toBe('trusted-types-unenforceable');
// a PlacementEvent { kind: 'placement-downgrade', resolvedTo: 'server-edge',
//   reason: 'trusted-types-unenforceable' } is emitted; the visitor still gets a server-rendered page.
// (An operator MAY relax this per opted-in route; even then the Worker/WASM/SES boundary still holds.)
```

> **Shipped caveat (FR-021).** The reason code, the server-fallback branch, and the `PlacementEvent`
> are all implemented in `@ever-zero/kit-html`, but the branch is gated behind
> `PlacementOptions.fallbackWhenTrustedTypesUnenforceable`, which **currently defaults to PROCEED** —
> so without the explicit flag above, the shipped kit decider returns `{ placement: 'client' }` here,
> and `@ever-zero/runtime` `decidePlacement(...)` does not yet evaluate `caps.trustedTypesEnforced` at all.
> Flipping the default + adding the runtime guard is the remaining work (research.md "Known gaps",
> tasks T033). The spec scenario above is the **target** behavior.

---

## 8. Deny profile / profile-not-allowlisted → server (client gated, not the fallback)

```ts
// clientExecution: 'deny' (the default) → never client (FR-010, acceptance #6)
expect(decide(cleared, denyProfile, caps, req).placement).toBe('server-edge');
expect(decide(cleared, denyProfile, caps, req).reason).toBe('denied-by-profile');

// required execution profile absent from allowedExecutionProfiles → refused (FR-011, acceptance #7)
const profile = { ...strictProfile, allowedExecutionProfiles: ['standard'] };
expect(decide(quickjsOutput, profile, caps, req).reason).toBe('profile-not-allowlisted');
```

---

## 9. The ladder never downgrades isolation

If `worker-quickjs` is required but the device can only provide a plain Worker, the decision falls
to `server-edge` — never to a weaker client boundary (FR-015, edge case).

```ts
const caps = { worker: true, /* but WASM cannot instantiate */ ...noWasm };
const decision = decide(quickjsRequiredOutput, strictProfile, caps, req);
expect(decision.placement).toBe('server-edge');       // NOT { placement: 'client', boundary: 'worker' }
expect(decision.reason).toBe('capability-unavailable');
```

---

## 10. The client model path rides the same tier

In-browser Tier-2 template-fill (WebLLM / Prompt API) over a shipped data slice runs in the same
governed client tier under the same gate and boundary; Tier-3 stays on the server (FR-014,
acceptance #11).

```ts
const caps = { worker: true, webgpu: true, webllm: true, promptApi: false, trustedTypesEnforced: true };
const decision = decide(clearedTier2Plan, strictProfile, caps, modelRouteReq);
expect(decision.placement).toBe('client');
// heavy Tier-3 synthesis is NOT eligible for this tier — it is served server-side
```

---

## 11. Invariants that hold across every placement

- **Gate-before-execution (FR-002, NFR-002).** Every placement consumed a `GatePass`; no path runs
  un-cleared output, server or client.
- **No iframe, ever (FR-017, P6).** No placement constructs an `<iframe>` as a human-projection
  isolation boundary; `allowedExecutionProfiles` cannot name an iframe profile.
- **Trusted Types is defense-in-depth (FR-013).** `box.hardening.trustedTypes ===
  'chromium-enforced-only'`; on Firefox/Safari/WebKit the Worker/WASM/SES boundary is still the real
  guard. *(Spec target: when TT is unenforceable, the default is **server-fallback** — see scenario 7b
  and FR-021; the shipped kit-html default is currently PROCEED behind an opt-in flag, and the runtime
  guard is not yet wired — research.md "Known gaps".)*
- **Browser-Babel / runtime-npm / Preact stay rejected (FR-018, CON-002).** `box.execute(cleared)`
  accepts only already-compiled/declarative output; no in-browser transpile or JSPM resolution.
- **Determinism across placement (FR-019, P3).** The same `(intent, data-version, seed)` projects to
  the same output on `server-edge` and `client`.

---

## Done — what you have proven

- Placement is a policy choice over the cleared IR, decided only over a `GatePass` (§1–2).
- Server/edge is the default; the Firecracker microVM handles heavy server runs (§2–3).
- The client tier is opt-in (declarative `ever.yml`) and gated by capability detection (§4–5).
- Untrusted client code runs in QuickJS-WASM with zero host capabilities (§6).
- Disallowed / undetectable client execution falls back to the **server**, with an event — the
  client is never the fallback-of-record (§7–8).
- The ladder only escalates trust or falls to the server; it never downgrades isolation (§9).
- The client model path rides the same gate + boundary; Tier-3 stays server-side (§10).
- No iframe, gate-before-execution, Trusted-Types-is-defense-in-depth, no-browser-transpile, and
  determinism-across-placement all hold (§11).

These collectively satisfy the spec's Review & Acceptance Checklist for
`026-client-execution-tier`.
