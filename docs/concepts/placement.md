---
title: "Placement: Where Rendered Code Runs"
sidebar_position: 9
---

# Placement: Where Rendered Code Runs

Once the [policy gate](./policy-gate-and-sandbox.md) has cleared an output, one question remains: *where* does it run? Ever Zero answers it with a single decision — **placement** — made over the same artifact the gate cleared, never a separate authoring path or fork. The Agent emits one IR plan (or, on the rare Tier-3 path, compiled source); the gate decides *whether* it may execute; placement decides *where*. The answer is **server-first by default**, and the client tier is reached only on an explicit opt-in, an allowlisted profile, and a detected runtime.

This is design-doc §58.2 ("execution placement & the client tier") made concrete, and it extends the gate of spec 016-policy-gate with one axis — it does **not** fork it (CON-001). The decision lives in spec 026-client-execution-tier.

## Three places, most-trusted-first

There are exactly three policy-selected places, ordered as a **ladder** — most-trusted boundary first:

| Placement | Where it runs | When | Default? |
|-----------|---------------|------|----------|
| **`server-edge`** | the trusted server (Nitro / Oxc) → inert HTML + serialized state + signal islands | always available | **yes** |
| **`server-sandbox`** | a Vercel Sandbox Firecracker microVM — egress-firewalled, hard-timed-out, torn down after the run | a heavy/untrusted server-side job (build step, data transform, eval harness) | no |
| **`client`** | a capability-stripped Web Worker → QuickJS-WASM / SES, on the visitor's own device | the profile allows it **and** the route opted in **and** a runtime is detected | no — *never the fallback-of-record* |

On the default path, generated code **never reaches the client as script** — the server runs the output and ships inert HTML (FR-004). The two non-default tiers are earned: `server-sandbox` is the recommended host for code that genuinely must *execute* server-side, and `client` moves projection onto the device only where it is provably safe.

## The placement decision after the policy gate

Placement is the final stage after the policy gate clears output. The gate enforces profiles, banned-pattern analysis, module and network allowlists, budgets, and SRI hashes; placement then asks one further question: *which trust boundary hosts execution?* The two decisions are strictly sequential — placement never receives un-cleared output (§58.2, FR-002 via the branded `GatePass` type).

The **default path** (§9.4) executes the Agent's output on the trusted server and sends the browser already-rendered markup plus serialized state. With Solid's fine-grained signals, most interactivity — toggles, filters, tabs, derived state — is *reactive data flow*, not arbitrary code, so the surface for "model code in the browser" shrinks to near-zero. The concrete three-tier sequence is:

1. **Server/edge (default).** The trusted server (Nitro / Oxc) runs the Agent's output and ships **inert HTML + serialized state + signal islands** — generated code never reaches the client as script.
2. **Vercel Sandbox microVM (opt-in for heavy server work).** A Firecracker microVM — ephemeral, egress-firewalled, torn down after the run — hosts code that must genuinely execute server-side (build steps, data transforms, eval harnesses) without placing that load on the trusted server.
3. **Governed client tier (explicit opt-in only).** A capability-stripped Web Worker → QuickJS-WASM / SES, activated only when the route opts in, the security profile permits it, and a client runtime is detected. This is never the fallback-of-record for anything the gate has not cleared (§58.2, NFR-004).

:::note
The client tier is reached through a gate, a profile, and a runtime check — never by default. Every refusal or downgrade routes through `fallbackToServer` (resolving to `server-edge`) and emits a `PlacementEvent` so no downgrade is ever silent (FR-016).
:::

## The trust axis

Placement is a decision about a **trust boundary**, and the ladder only ever moves in one direction. The most-trusted place is the framework's own trusted server; the least-trusted is an arbitrary visitor's browser. So the rule (FR-015) is: the ladder **escalates to a more-trusted boundary or falls back to the server — it never downgrades isolation to keep execution on the client.** If a route requires the QuickJS-WASM boundary but the device can only offer a plain Worker, the decision falls to the server; it does *not* quietly run untrusted code on the weaker boundary.

Why server-first? Constitution [Principle 6](./the-constitution.md) — sandboxed execution, **no iframes, ever**. The server is the boundary the framework controls completely; moving execution off it is always a relaxation, so the safe direction is always *toward* the server. Server rendering is the standing guarantee: whenever anything about the client placement is in doubt — no opt-in, a `deny` profile, a non-allowlisted profile, no runtime, a missing boundary — the request resolves to `server-edge` and the visitor still receives a usable page. The client is an option, never the fallback for anything the gate has not cleared (NFR-004).

## `decidePlacement`: the ladder in code

The decision function is exported from `@ever-zero/runtime` as **`decidePlacement`** (the `decide` function re-exported under that name), alongside the **`createPlacementDecider`** factory that binds the runtime detector and the `PlacementEvent` sink. It lives in `packages/runtime/src/placement/decide.ts` and accepts **only a `GatePass`** — a value branded as gate-cleared (via `asGatePass`, which the gate calls in production). There is no overload over a rejected or raw output, so by the type system alone there is no path that places un-cleared code (FR-002).

`decide(cleared, profile, caps, req)` runs a short, most-trusted-first ladder:

1. **A heavy server job → `server-sandbox`.** If `req.job` is a `build-step`, `data-transform`, or `eval-harness`, it runs in the Firecracker microVM (reason `heavy-server-run`) — never on the client.
2. **No opt-in → `server-edge`.** If the route did not opt into `client` or `auto`, the default is the server (reason `default-server`). This is the path the overwhelming majority of traffic takes.
3. **A `deny` profile → fall back.** Default and built-in profiles set `clientExecution: 'deny'` (FR-010), so the client tier is refused (reason `denied-by-profile`) and resolved to the server.
4. **A non-allowlisted profile → fall back.** The cleared output's `requiredProfile` must be in the profile's `allowedExecutionProfiles`; otherwise it is refused (reason `profile-not-allowlisted`).
5. **No detected runtime → fall back.** Capability detection must report a Web Worker for the execution path; absent it, the request falls back (reason `no-runtime-detected`).
6. **Resolve the boundary up the ladder.** The boundary is chosen from `clientExecution`; if the required boundary can't be instantiated, the decision falls to the server (reason `capability-unavailable`) — *never* a weaker client boundary.
7. **Trusted Types unenforceable → fall back (default).** If the runtime cannot enforce Trusted Types, the decision falls to the server by default (reason `trusted-types-unenforceable`) unless the route opted into `proceed` — see [Trusted Types: server-fallback by default](#trusted-types-server-fallback-by-default).
8. **Otherwise → `client`.** With every check passed, the output is placed on the client tier at the resolved boundary (reason `client-eligible`).

Every refusal or downgrade routes through `fallbackToServer`, which resolves to `server-edge` **and emits a `PlacementEvent`** so the downgrade is observable, never silent (FR-016). A *refusal* (the profile never permitted the client tier — `deny` or not-allowlisted) is recorded as `placement-refused`; a runtime shortfall is a `placement-downgrade`. Either way `resolvedTo` is `server-edge`.

## The client tier: opt-in, profile, and a Worker

The client tier (`packages/runtime/src/placement/ladder.ts`) is the governed escalation, and it requires three independent things to all be true:

- **An opt-in.** The route/output-mode opts in declaratively in `ever.yml` (`placement: client` or `auto`) — placement is never wired in code (Constitution [Principle 1](./the-constitution.md); FR-020). The exact `ever.yml` key is still an open clarification in spec 026-client-execution-tier.
- **A profile that permits it.** The active profile's `clientExecution` is the gate on *how far* the client tier may go:

  | `clientExecution` | Required client boundary |
  |-------------------|--------------------------|
  | `deny` *(default)* | none — the client tier is refused |
  | `allow-worker` | `worker` — a capability-stripped Web Worker |
  | `allow-worker-quickjs` | `worker-quickjs` — QuickJS-in-WASM inside the Worker (zero injected host capabilities) |

  and the cleared output's required execution profile must be in `allowedExecutionProfiles`. That allowlist deliberately has **no iframe profile** — `sandbox-iframe` is not even representable in the `ExecutionProfileName` type (FR-017).
- **A detected runtime.** Capability detection (`detect.ts`) marks a request *client-eligible* only when the runtime is actually present — a Web Worker for the execution path, and (for the in-browser model path) WebGPU + WebLLM or the browser Prompt API. Detection is re-run per render, because a runtime can disappear mid-session (a lost GPU, a terminated Worker). With no detector wired, `NO_CLIENT_RUNTIME` makes every capability false, so the request falls back to the server.

When all three hold, execution runs inside a Web Worker — a separate global with **no DOM, no cookies**, a CSP-locked `connect-src`, and a `postMessage` allow-list — escalating to a **QuickJS-WASM** interpreter or an **SES Compartment** for untrusted code. This is the same boundary described in the [policy gate & sandbox](./policy-gate-and-sandbox.md#the-client-boundary) page; CSP nonces, Trusted Types, and Shadow DOM are *defense-in-depth on top*, not the sandbox. The concrete Worker / QuickJS / Vercel-Sandbox backends are plugins behind the placement seam (Constitution [Principle 8](./the-constitution.md)) — the decision logic in `@ever-zero/runtime` carries no vendor.

Determinism is preserved across all of this: placement changes *where* projection runs, never *what* it produces. The same `(intent, data-version, seed)` projects identically on the server and on the client (Constitution [Principle 3](./the-constitution.md); FR-019), so a golden snapshot pinned on the server reproduces on the device.

## Interactivity without iframes (§9.4)

Zero renders interactive output but **never uses an iframe** for the human projection. Safety comes from a layered stack that covers both the server-default path and the governed client tier (§9.4):

- **Run generated code server/edge-side; ship inert HTML.** The default path executes the Agent's output on the trusted server (Nitro / Oxc) and sends the browser already-rendered markup plus serialized state — the generated code never reaches the client as script.
- **Hydrate as declarative signal islands.** With Solid's fine-grained signals, most interactivity (toggles, filters, tabs, derived state) is *reactive data flow, not arbitrary code* — so the surface for "model code in the browser" shrinks to near-zero.
- **Harden every response with layered defense-in-depth.** Strict CSP with nonces + `require-trusted-types-for 'script'` neutralize DOM-XSS sinks; Shadow DOM encapsulates styles and markup. These are defense-in-depth *on top of* the Worker → QuickJS-WASM / SES boundary — not the sandbox itself.
- **The client boundary is a Web Worker, not an iframe.** When execution runs client-side, it runs in a Web Worker (separate global, **no DOM, no cookies**, CSP-locked `connect-src`, `postMessage` allow-list); for untrusted generated code, a QuickJS-in-WASM interpreter inside that Worker (the guest gets no injected host capabilities — no host `fetch`), or an SES Compartment / `lockdown()` for in-realm OCap isolation.

:::note Why no iframe
An iframe is the easy sandbox but a heavy, awkward boundary for embedded UI — and it is banned here by Constitution [Principle 6](./the-constitution.md). Moving execution to the server and shipping declarative, signal-hydrated HTML, with CSP + Trusted Types + Shadow DOM as portable defense-in-depth and a Worker as the only client-eval path, gives the same safety with none of the iframe baggage.
:::

**Scope: the MCP-Apps exception.** This no-iframe rule governs the *human* projection — the markup Zero renders into a browser it controls. The agent-targeted MCP-Apps projection (§36) is different: Zero emits a self-contained `ui://` HTML resource that a foreign agent host (Claude, ChatGPT, Goose) frames in its own sandboxed iframe per SEP-1865. There Zero honors the host's iframe-sandbox contract; the no-iframe stack above (server-side execution, signal islands, CSP + Trusted Types) is precisely what keeps that emitted bundle inert and safe to hand off.

## The placement floor

Some guarantees no profile may ever relax — not even a `trusted` one. They are carried on every profile as the frozen `PLACEMENT_FLOOR`:

- **`noIframeEver`** — an iframe is never an isolation boundary for the human projection.
- **`gateBeforeExecution`** — the policy gate is the precondition for execution regardless of tier *or* placement.
- **`noClientExecOfUnclearedOutput`** — the client is never the fallback-of-record for anything the gate has not cleared.
- **`ladderNeverDowngradesIsolation`** — the ladder escalates trust or falls to the server, never onto a weaker boundary.

`trusted` relaxes *checks*; it never lowers the floor.

## Trusted Types: server-fallback by default

Trusted Types is Chromium-enforced only (FR-013) — on Firefox and Safari today, `require-trusted-types-for 'script'` cannot be enforced. The decided governance (FR-021) is: when a route is otherwise client-eligible but Trusted Types **cannot** be enforced, the placement **falls back to the server by default** — Zero never runs governed client code without the enforcement guarantee. The `'trusted-types-unenforceable'` reason is emitted as a `PlacementEvent` *downgrade* (the profile permitted the client tier; the runtime shortfall, not policy, withheld it) and the request resolves to `server-edge`, so the visitor still receives a usable page.

This is **configurable per route**. A route declares its policy in `ever.yml` under `placement.onUnenforceableTrustedTypes`:

| `placement.onUnenforceableTrustedTypes` | Behavior when Trusted Types is unenforceable |
|-----------------------------------------|----------------------------------------------|
| `server-fallback` *(default)* | resolve to `server-edge` and emit the `'trusted-types-unenforceable'` downgrade — never run on the client without the guarantee |
| `proceed` | keep execution on the Worker / QuickJS-WASM / SES boundary anyway, since Trusted Types is defense-in-depth *on top of* that boundary (§9.4), not the sandbox itself |

The default lives next to the decision: `@ever-zero/runtime` exports `DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES = 'server-fallback'`, and `decide()` reads the per-route opt-in (`req.optIn.onUnenforceableTrustedTypes`), applying that default when the route is silent. `@ever-zero/kit-html` mirrors the same default and per-route opt-in, and additionally exposes a decider-level `fallbackWhenTrustedTypesUnenforceable` flag a host can set to *pin* the policy (server-fallback or proceed) across every route a decider serves. Either way the Worker/WASM/SES boundary and the gate-before-execution floor still hold; the choice is only about whether to *also* require Trusted Types before placing on the client.

:::note FR-021 status: Implemented
The governance above is **shipped**. `@ever-zero/runtime`'s `decide()` evaluates `!detected.caps.trustedTypesEnforced` and falls back to the server when Trusted Types is unenforceable (`packages/runtime/src/placement/decide.ts`), with no outstanding `TODO(NEEDS-CLARIFICATION)`. The `server-fallback` default is the exported `DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES` in both `@ever-zero/runtime` (`placement/contracts.ts`) and `@ever-zero/kit-html` (`policy/placement.ts`). The optional decider-level `fallbackWhenTrustedTypesUnenforceable` PIN, when set, wins over the global and per-route policy; when unset it follows the effective policy (i.e. `server-fallback` by default). See spec 026-client-execution-tier for the full contract.
:::

## Related

- [The §58 Policy Gate & Bounded Sandbox](./policy-gate-and-sandbox.md) — the gate that clears output *before* placement decides where it runs, and the Worker → QuickJS-WASM / SES client boundary.
- [The Constitution](./the-constitution.md) — Principle 6 (no iframes), Principle 3 (deterministic across placement), Principle 8 (swappable backends).
- [Render Tiers & the Promotion Loop](./render-tiers.md) — the *what tier* decision (cost), distinct from this *where* decision (trust).

## Learn more

- [Part XV · The Render Layer — §58.2 Execution placement & the client tier](../design/15-render-layer.md) — the design-doc section that defines the three placement tiers, the policy gate → placement sequence, and the Trusted Types server-fallback governance.
- [Part III · Architecture From First Principles — §9.4 Interactivity without iframes](../design/03-architecture.md) — the full §9.4 treatment: server/edge default, signal islands, the CSP + Trusted Types + Shadow DOM defense-in-depth stack, the Worker → QuickJS-WASM / SES boundary, and the MCP-Apps iframe-scope exception.
