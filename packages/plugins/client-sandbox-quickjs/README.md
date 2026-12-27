# @ever-zero/plugin-client-sandbox-quickjs

The **highest-assurance** client execution host for Ever Zero's governed client-execution tier — a
**QuickJS-in-WASM** interpreter behind the `@ever-zero/core` `ClientSandbox` seam (`016-policy-gate`
**FR-015/016/018**; `026-client-execution-tier` **FR-008/009/016**).

> **One plugin, one swappable host.** The `ClientSandbox` *seam* lives in `@ever-zero/core`
> (`policy/sandbox.ts`). This package **implements** it by wrapping
> [`quickjs-emscripten`](https://github.com/justjake/quickjs-emscripten); it does not redefine it
> (Constitution **P8**, NFR-005). Swap it for the lighter `@ever-zero/plugin-client-sandbox-ses` without
> touching the placement logic.

## What it guarantees (and why it's real)

It runs a **`GatePass`-cleared, already-compiled** artifact in a **fresh, ephemeral QuickJS realm**
running as a WebAssembly module. The boundary it reports is `worker-quickjs`.

- **Zero injected host capabilities (FR-009).** The guest realm is a fresh ECMAScript realm with
  **only the standard intrinsics**. There is **no `fetch`, no `XMLHttpRequest`, no `process`, no
  `require`, no `document`/`window`, no `localStorage`, no host `globalThis`** reachable from inside —
  unless a capability is explicitly bridged in, and **this host bridges nothing**. So host cookies /
  network / secrets cannot leak.
- **Bounded execution (§58.2).** CPU is bounded by an **interrupt deadline** (`setInterruptHandler` +
  `shouldInterruptAfterDeadline`), memory by `setMemoryLimit`, and recursion by `setMaxStackSize`. An
  infinite loop, an allocation bomb, or runaway recursion is **terminated**, reported but never trusted.
- **Ephemeral realm.** Each run gets its own runtime + context, **disposed after the run** — nothing
  carries between runs.
- **Never an iframe (FR-017).** The boundary is a WASM VM; an iframe is unrepresentable here.

The gate has **already cleared** the input — every entry consumes a `GatePass` (FR-002); there is no
path that runs raw or rejected output. **Creds-free**: the WASM runs locally (no network, no secrets).

## Usage

```ts
import { createQuickJsClientSandbox, runInQuickJs } from "@ever-zero/plugin-client-sandbox-quickjs";

// Low-level: run compiled JS directly, bounded.
const r = await runInQuickJs("1 + 2 * 3", { hardTimeoutMs: 1000, memoryLimitBytes: 16 * 1024 * 1024 });
// → { outcome: "ok", value: 7, boundary: "worker-quickjs" }

await runInQuickJs("while (true) {}", { hardTimeoutMs: 200 });
// → { outcome: "terminated", ... }   (the interrupt deadline aborts it)

// Seam: a ClientSandbox whose execute(GatePass) runs the cleared artifact in the bounded realm.
const sandbox = createQuickJsClientSandbox({
  clearedJs: (pass) => /* the projection layer's compiled JS for this pass */ "40 + 2",
  onRun: (res) => trace(res), // FR-016 — observe terminations/throws, never silent
});
await sandbox.execute(gatePass); // contained: never throws into the caller (FR-012)
```

Selected by **token** in `ever.yml` (`ever.client-sandbox.quickjs`) — never build-wired (P8/P9). The
plugin's `provides` binds the sandbox behind `ClientSandboxQuickJsRef`; the kernel constructs the
adapter once at boot, and the ~1 MB WASM module loads lazily on the first run (never at import).

## Outcomes

`runInQuickJs` / `sandbox.run` return `{ outcome, value?, error?, boundary }`:

| `outcome`    | meaning                                                               |
| ------------ | -------------------------------------------------------------------- |
| `ok`         | ran to completion within the bounds; `value` is the dumped result    |
| `terminated` | hit the interrupt deadline or the memory limit — aborted (§58.2)     |
| `threw`      | the guest threw an ordinary error (e.g. an absent global) — contained |

## Test

```bash
pnpm --filter @ever-zero/plugin-client-sandbox-quickjs... build
pnpm --filter @ever-zero/plugin-client-sandbox-quickjs test
```

The suite drives the **real** QuickJS-WASM VM (no mock): a benign script returns its result; hostile
scripts are terminated/contained; the guest is proven to have **zero ambient authority** (including no
cross-realm `process.env` leak); each run is an isolated realm. Creds-free, runs in Node.
