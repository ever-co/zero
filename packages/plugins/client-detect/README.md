# @ever-zero/plugin-client-detect

The creds-free **browser capability probe** for Ever Zero's governed client-execution tier
(`026-client-execution-tier`, **FR-007**/FR-024). It is the `ClientRuntimeDetector` backend the
placement decision consults to mark a request **client-eligible** — or, absent a runtime, to fall back
to the server (FR-006).

> **One plugin, one swappable host.** The detector *seam* lives in `@ever-zero/core`
> (`policy/runtime-capabilities.ts` — `ClientRuntimeDetector` / `ClientRuntimeCapabilities`). This
> package **implements** that seam; it does not redefine it (Constitution **P8**, NFR-005). Swap it for
> any other `ClientRuntimeDetector` without touching the placement logic.

## What it reports

The probe derives a per-request `ClientRuntimeCapabilities` from a **mockable `EnvironmentView`**:

| capability            | source (presence-only)                          | gates                                   |
| --------------------- | ----------------------------------------------- | --------------------------------------- |
| `worker`              | a `Worker` constructor exists                   | the execution boundary (FR-007/008)     |
| `wasm` (optional)     | `WebAssembly.instantiate` exists                | the QuickJS-WASM path (FR-024)          |
| `webgpu`              | `navigator.gpu` exists                          | the client model path (§12.1, §34)      |
| `webllm`              | a page-set WebLLM-loadable marker is truthy     | the client model path (§12.1, §34)      |
| `promptApi`           | `LanguageModel` / `ai.languageModel` exists     | the browser built-in model path (§12.1) |
| `trustedTypesEnforced`| a `trustedTypes` factory exists                 | hardening **defense-in-depth** (FR-013) |

It is **pure + deterministic**: same `EnvironmentView` ⇒ same capabilities. **No credentials, no
network, no vendor, no DOM-lib dependency** — it reads a passed-in view (the real `globalThis` in a
browser Worker/window via `readEnvironment()`, an explicit fixture in tests).

## Why a view, not `globalThis`

Reading an injected `EnvironmentView` instead of the ambient `globalThis` is what makes the probe
unit-testable under Node with no jsdom: a test passes an explicit Chromium-like / Firefox-like /
server view; production passes `readEnvironment()`. On a server (no `Worker`/`navigator.gpu`/`window`)
every field is `false`, so an un-wired deployment is **server-side by default** (FR-006).

## Usage

```ts
import {
  createClientRuntimeDetector,
  deriveCapabilities,
  classifyEligibility,
  readEnvironment,
} from "@ever-zero/plugin-client-detect";

// Production: read the live host (all-false in Node).
const detector = createClientRuntimeDetector();
const caps = detector.detect({ routeId: "/r", clientId: "c", optIn: { placement: "auto", profile: "balanced" } });

// SSR pre-flight / test: derive from an explicit view.
const chromium = deriveCapabilities({ hasWorker: true, hasWebAssembly: true, hasWebGpu: true, trustedTypesEnforced: true });
classifyEligibility(chromium); // { executionEligible: true, modelEligible: false, caps }
```

Selected by **token** in `ever.yml` (`ever.client-detect`) — never build-wired (P8/P9). The plugin's
`provides` binds the detector behind `ClientRuntimeDetectorRef`; the kernel constructs it once at boot.

## Eligibility

`classifyEligibility(caps)` reuses `@ever-zero/core`'s own `supportsClientExecution` / `supportsClientModel`
predicates (single source of truth):

- **execution path** needs `worker`.
- **client model path** needs `(webgpu && webllm) || promptApi`.

## Test

```bash
pnpm --filter @ever-zero/plugin-client-detect... build
pnpm --filter @ever-zero/plugin-client-detect test
```

The suite drives the **real** probe creds-free over explicit environment fixtures and asserts the
derived capabilities + eligibility exactly — no mock of the probe itself.
