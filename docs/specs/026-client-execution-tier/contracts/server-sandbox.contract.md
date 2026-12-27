# Contract: ServerSandbox — the Firecracker microVM for heavy/untrusted server runs

**Feature** `026-client-execution-tier` · **Spec** ../spec.md · **Plan** ../plan.md · **Data model** ../data-model.md

**Design anchors:** §58.2 ("a Vercel Sandbox Firecracker microVM (heavy / untrusted server-side runs — ephemeral, egress-firewalled)"), §58 (the gate also decides placement), Appendix F (generated-code escape: strong isolation for untrusted runs), Appendix L.3 (platform & integrations). Constitution **P8** (swappable behind a typed interface), **P6** (sandboxed execution).

This is the **second** of the three places (`./placement.ts` `ExecutionPlacement = 'server-sandbox'`): where heavy or untrusted code runs **server-side** in the strongest isolation. The default backend is **Vercel Sandbox** (`@vercel/sandbox`), behind a typed `ServerSandbox` seam so the backend is swappable (NFR-005). The seam is vendor-free; the plugin `@ever-zero/plugin-sandbox-vercel` provides the implementation. Anything run here has **already** passed the policy gate (`016`).

> **Shipped status (2026-06):** the `ServerSandbox` *seam* is implemented in `@ever-zero/core` (`packages/core/src/policy/sandbox.ts`) and the decision routes a `job` to `server-sandbox` with reason `heavy-server-run` (`@ever-zero/runtime` `decide()`, `@ever-zero/kit-html`). The concrete backend plugin `@ever-zero/plugin-sandbox-vercel` (the `@vercel/sandbox` Firecracker wiring) is **not yet scaffolded** (task T004/T023); a conforming fake `ServerSandbox` is exercised in `packages/core/test/placement.test.ts`. The `SandboxProvider`-seam-vs-fixed-dependency question remains an open Governance item (NFR-005).

---

## When `server-sandbox` is selected

The placement decision routes to `server-sandbox` (over `server-edge`) for code that must actually **execute** server-side rather than be projected to inert HTML — specifically:

| Job | Example |
|---|---|
| `build-step` | a generated build/transform step (the §F build path) |
| `data-transform` | a generated data transformation over a source |
| `eval-harness` | the eval-harness run (`017-eval-harnesses`) — the recommended host (§58.2) |

For ordinary Tier-3 synthesis output that is compiled by Oxc and shipped as inert HTML, `server-edge` remains the default (FR-004); `server-sandbox` is for genuine server-side **execution** of untrusted code.

---

## Invariants the backend MUST hold

1. **Ephemeral Firecracker microVM (FR-005).** Each run executes in a secure Firecracker microVM with its own filesystem and network, created for the run and **torn down afterward**. State MUST NOT persist across runs.

2. **Egress firewall = the profile allowlist (FR-005).** The microVM's egress firewall MUST be locked to the active `SafetyProfile`'s network allowlist (the same hosts the gate cleared). A connection attempt to any other host MUST be blocked.

3. **Hard timeout (FR-005, edge case).** The run MUST have a hard timeout; on expiry the microVM MUST be killed and torn down, and the run reported as `terminated`. A timed-out or firewall-tripped run MUST be reported as a **failed placement**, never partially trusted.

4. **Gate-before-execution (FR-002, NFR-002).** `run()` accepts only a gate-cleared value (a `GatePass`); there is no path that executes un-cleared code in the microVM.

5. **Swappable seam (NFR-005, P8).** The placement logic depends on the `ServerSandbox` *interface*, not on `@vercel/sandbox`. A different backend (E2B, self-hosted Firecracker, `isolated-vm`) MUST be substitutable without changing the placement decision. *[NEEDS CLARIFICATION: whether a `SandboxProvider` token formalizes this now or Vercel Sandbox is a fixed MVP dependency.]*

---

## Interface (see `./placement.ts` for the authoritative TS)

```ts
interface ServerSandbox {
  readonly backend: 'vercel-sandbox';                 // default; swappable (NFR-005)
  run(
    cleared: GatePass,                                 // gate-cleared only (FR-002)
    opts: { egressAllow: Host[]; hardTimeoutMs: number }, // firewall = profile allowlist; hard timeout
  ): Promise<ServerSandboxResult>;
}

interface ServerSandboxResult {
  ok: boolean;
  terminated: boolean;                                 // true iff timeout/egress-firewall tripped
}
```

---

## Acceptance (maps to spec.md scenarios)

- A `build-step`/`data-transform`/`eval-harness` job runs in a fresh microVM that is torn down afterward — acceptance #2, FR-005.
- A run that attempts egress to a non-allowlisted host is blocked by the firewall — acceptance #2, FR-005.
- A run exceeding `hardTimeoutMs` is killed and returned with `terminated: true` (failed placement) — edge case, FR-005.
- Swapping the backend (Vercel Sandbox → another) requires no change to the placement decision — NFR-005.
