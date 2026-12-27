# @ever-zero/plugin-client-sandbox-ses

The **lighter** untrusted-client execution host for Ever Zero's governed client-execution tier — an
**SES `lockdown()` + `Compartment`** with an endowment allow-list, behind the `@ever-zero/core`
`ClientSandbox` seam (`026-client-execution-tier` **FR-009**; **NFR-006**).

> **One plugin, one swappable host.** The `ClientSandbox` *seam* lives in `@ever-zero/core`
> (`policy/sandbox.ts`). This package **implements** it by wrapping [`ses`](https://github.com/endojs/endo/tree/master/packages/ses);
> it does not redefine it (Constitution **P8**, NFR-005). It is the in-realm OCap option **"where a WASM
> hop is too heavy and `ShadowRealm` is unavailable"** (§9.4) — swap it for the stricter
> `@ever-zero/plugin-client-sandbox-quickjs` (the WASM boundary) per the profile.

## What it guarantees (and why it's real)

It runs a **`GatePass`-cleared, already-compiled** artifact in a **hardened SES `Compartment`**. The
boundary it reports is `worker-ses`.

- **`lockdown()` before any guest runs (FR-009).** `lockdown()` freezes the realm's shared intrinsics
  (powerless, tamper-proof). Applied **lazily on the first run** (or eagerly via an option) and
  idempotently.
- **No ambient authority by default (FR-009).** A fresh `Compartment.globalThis` exposes **only** the
  shared powerless intrinsics — **no `fetch`, no `process`, no `require`, no `document`/`window`, no
  `localStorage`, no host `globalThis`**. The guest cannot reach host cookies / network / secrets.
- **The endowment allow-list is the OCap model.** The **only** way a host value crosses the boundary is
  by being explicitly endowed; every endowment is `harden()`ed (deeply frozen) first, so the guest
  cannot tamper with a shared host object. The default endowment set is **empty**.
- **Lighter than WASM (NFR-006).** No ~1 MB WASM module to ship — SES is the cheaper first-load default;
  QuickJS-WASM is reserved for the stricter profile.
- **Never an iframe (FR-017).** The boundary is a Compartment.

### Honest boundary note (§9.4)

SES denies **authority**, but — unlike the QuickJS-WASM interpreter — it does **not bound CPU**: a SES
Compartment shares the host's single thread, so an infinite loop is **not interruptible from inside
SES**. In the client tier the **Worker shell** provides the hard CPU bound via `worker.terminate()`
(this host runs *inside* that Worker). We surface a `hardTimeoutMs` and record a wall-clock overrun as
`terminated`, but the in-process call cannot pre-empt a tight loop — which is exactly why the stricter
profile uses QuickJS-WASM (which *can* interrupt). This is documented, not faked.

The gate has **already cleared** the input — every entry consumes a `GatePass` (FR-002). **Creds-free.**

## Usage

```ts
import { createSesClientSandbox, runInSes } from "@ever-zero/plugin-client-sandbox-ses";

// No ambient authority by default:
runInSes(`typeof fetch`);            // → { outcome: "ok", value: "undefined", boundary: "worker-ses" }
runInSes(`fetch("https://x")`);      // → { outcome: "threw", error: /fetch is not defined/ }

// The endowment allow-list is the ONLY way a host value crosses the boundary (hardened first):
runInSes(`greet("world")`, { endowments: { greet: (w) => `hello, ${w}` } });
// → { outcome: "ok", value: "hello, world" }

// Seam: a ClientSandbox whose execute(GatePass) runs the cleared artifact in the hardened Compartment.
const sandbox = createSesClientSandbox({
  clearedJs: (pass) => /* the projection layer's compiled JS for this pass */ "40 + 2",
  onRun: (res) => trace(res),
});
await sandbox.execute(gatePass); // contained: never throws into the caller (FR-012)
```

Selected by **token** in `ever.yml` (`ever.client-sandbox.ses`) — never build-wired (P8/P9). The
plugin's `provides` binds the sandbox behind `ClientSandboxSesRef`; the kernel constructs the adapter
once at boot, and `lockdown()` applies lazily on the first run (never at import).

## Test

```bash
pnpm --filter @ever-zero/plugin-client-sandbox-ses... build
pnpm --filter @ever-zero/plugin-client-sandbox-ses test
```

The suite drives the **real** SES sandbox (no mock): it calls the actual `lockdown()`, runs benign +
hostile scripts in real hardened `Compartment`s, proves **zero ambient authority** by default
(including no cross-realm `process.env` leak), proves the **endowment allow-list** is the only crossing
and that endowments are **hardened**. Because `lockdown()` is irreversible + process-global, the suite
runs in a **forked, isolated** Vitest worker so the hardening is contained. Creds-free.
