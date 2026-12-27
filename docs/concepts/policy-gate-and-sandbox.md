---
title: The §58 Policy Gate & Bounded Sandbox
sidebar_position: 8
---

# The §58 Policy Gate & Bounded Sandbox

Ever Zero's safety model is **policy before execution** (design-doc §58, Constitution [Principle 6](./the-constitution.md)). Before anything runs — a [tool call](./agentic-primitives.md), a skill's bundled script, a memory read/write, or [generated component code](./self-healing-codegen.md) — it must clear a **policy gate**. Only gate-cleared code is then handed to a **bounded sandbox** that strips ambient authority and enforces a hard timeout. There are **no iframes**, ever.

## The gate

The gate seam lives in `@ever-zero/core` (`packages/core/src/agentic/gate.ts`). It is intentionally tiny: the runtime only requires that the gate is *called*; the concrete policy is a plugin (the 016 policy-gate). A gate implements the `PolicyGateHook` interface — `check(access): Promise<GateDecision>` — returning `{ allow: true }` or `{ allow: false, reason }`.

Three behaviors make it trustworthy:

- **Deny is a degrade, not a crash.** `gate.check(access)` returns the decision and the caller proceeds without that capability. A denial is **attributable** (`reason`) but never throws.
- **Fail-closed.** A gate that itself *throws* is treated as a **DENY** — a misbehaving policy can never become an accidental allow. The original error is summarised into `reason` for attribution.
- **Two explicit poles for tests and kill-switches.** `ALLOW_ALL_GATE` is the dev/no-policy default (allows every access, never production); a kill-switch gate that denies everything can be trivially constructed with `{ check: () => Promise.resolve(deny(reason)) }`, forcing every access to degrade with the same reason.

Every primitive access funnels through the same `PrimitiveAccess` shape — `{ kind: 'tool', tool }`, `{ kind: 'memory', op, path }`, and so on — so one gate covers tools, skills, memory, and codegen uniformly.

## The bounded sandbox

Anything that clears the gate runs inside a sandbox seam (`@ever-zero/core`, `packages/core/src/policy/sandbox.ts`). The seam is vendor-free; the backend is swappable:

| Backend | When | Notes |
|---------|------|-------|
| **`node:vm`** | the **locked creds-free default** | bounded in-process isolate, no provisioning, always available |
| `vercel-sandbox` | provisioned | Vercel Sandbox Firecracker microVM (heavier) |
| `isolated-vm` / `e2b` | provisioned | swapped in when the native/host dep is installed |

`DEFAULT_SERVER_SANDBOX_BACKEND` is `'node:vm'`. A heavier microVM backend slots in behind the same seam **only** when its dependency is installed and provisioned — the contract never forks ([Principle 8](./the-constitution.md)).

### The `node:vm` default {#the-bounded-sandbox}

The real default every deployment runs creds-free is implemented in `packages/core/src/policy/sandbox-default.ts`. It runs already-cleared, already-compiled JS in a Node `vm` context with **zero ambient host authority**:

- **No host globals.** The guest sees a deliberately minimal context — `Math`, `JSON`, and a `module`/`exports` slot only. **No `process`, no `require`, no `fetch`, no `setTimeout`, no `console`, no `global`** (the §9.4 / Appendix-F "generated code gains no ambient authority" rule, *enforced*, not merely typed).
- **Controlled module access.** A `require` is injected only when explicit, gate-cleared `moduleShims` are supplied; it returns those inert stand-ins (so a legit `require("react/jsx-runtime")` resolves) and **throws for any other specifier** — never the host's real loader.
- **No wasm.** `codeGeneration.wasm` is `false` — a wasm module is an out-of-band capability the gate did not clear.
- **Hard timeout.** A run is given a hard timeout; on hitting it the result is `{ ok: false, terminated: true }`. The timeout Error is minted in the vm's own realm (cross-realm), so it is classified by **duck-typing the message**, never the prototype chain. `terminated` is *reported, never trusted*.
- **Never silently no-ops.** If no backend exists at all (e.g. a pure-browser build with no `node:vm`), construction throws a typed `SandboxNotProvisionedError` so the caller degrades — a non-run is never treated as a success.

The seam only ever accepts a `GatePass` — proof the §58 gate already ran. There is no code path that runs raw or rejected output.

> The `vm` boundary is a **soft isolate** (same OS process, shared event loop) — it is not a security boundary against a determined attacker the way a microVM is. It *is* a real, bounded, capability-stripped execution guard and the creds-free default; a deployment that needs a hard boundary provisions the Firecracker / `isolated-vm` backend behind the same seam.

## The client boundary

For code that runs in the browser, the client sandbox (`ClientSandbox`) is a **Web Worker → QuickJS-WASM / SES**, never an iframe ([Principle 6](./the-constitution.md)). The Worker has a separate global, no DOM, no cookies, and a CSP-locked `connect-src`; the QuickJS guest gets **zero injected capabilities** (no host `fetch`); SES applies `lockdown()` before any guest runs. Trusted Types is Chromium-enforced **defense-in-depth on top** — not the sandbox itself. The client boundary **never** transpiles in-browser, resolves runtime-npm, or hydrates a framework.

## Related

- [Agentic Primitives](./agentic-primitives.md) — the tools, skills, and memory whose every access clears this gate.
- [Self-Healing Codegen](./self-healing-codegen.md) — generated code clears this gate (under an immutable profile) and loads into this sandbox.
- [The Constitution](./the-constitution.md) — Principle 6 (sandboxed execution, no iframes) and Principle 8 (swappable backends).
