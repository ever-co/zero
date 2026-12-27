/**
 * Contract: sandbox-provider-seam · Feature: 054-server-sandbox-providers · Grounding: §58.2 (server-sandbox
 * tier) + Appendix F (no ambient authority) + the EXISTING @ever-zero/core seam `packages/core/src/policy/sandbox.ts`
 * + FR-001/002/003/004/005/006/007/011/012/013 + NFR-001/003/004/005/006/008/009 + Constitution Principles 1,
 * 6, 8, 9.
 *
 * The native, vendor-free seam that formalizes SELECTION + EXPOSURE of the SERVER-SANDBOX backend — making the
 * ACTIVE server-sandbox provider a swappable one-winner-per-ref plugin selectable in `ever.yml`
 * (`sandbox: agentos`) exactly the way the Git host (`git: github`) and the secrets backend
 * (`secrets.provider: doppler`, 051) are selected.
 *
 * IMPORTANT — this contract is STRICTLY ADDITIVE (Constitution Principle 8; project rule "improve additively,
 * never remove"). The server-sandbox seam ALREADY EXISTS in `@ever-zero/core` (`policy/sandbox.ts`):
 *   - `ServerSandbox.run(cleared: GatePass, { egressAllow, hardTimeoutMs, limits })` + optional `setup()`/`teardown()`,
 *   - the `SandboxProvider` FACTORY `{ backend, create(defaultLimits) }`,
 *   - the OPEN `ServerSandboxBackend` union (`node:vm` LOCKED default, `quickjs-wasm`/`ses` OSS opt-ins,
 *     `vercel-sandbox` COMMERCIAL opt-in, `isolated-vm`/`e2b` opt-ins),
 *   - `SandboxLimits`, `ServerSandboxResult`,
 *   - `DEFAULT_SERVER_SANDBOX_BACKEND = 'node:vm'`, `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`,
 *     `isCommercialOptInBackend`,
 * and the OSS `node:vm` default impl + `SandboxNotProvisionedError` live in `policy/sandbox-default.ts`.
 * This file RE-STATES those shapes MINIMALLY as the grounding it EXTENDS (so the contract is self-contained +
 * vendorable) and does NOT redefine them incompatibly. The ONLY NEW core symbols are the `SandboxProviderRef`
 * token (`'ever.sandbox'`) + the `sandbox:` selection + the not-provisioned/degrade behavior. `'agentos'` is
 * added to the union (see ./sandbox-agentos.ts — the ONE file where a backend is named); the CORE seam stays
 * vendor-NEUTRAL (FR-011): no backend name appears below.
 *
 * Grounding precedents: the `@ever-zero/plugin-sandbox-vercel` provider-plugin (per-backend token
 * `ever.sandbox.vercel` + `createVercelServerSandbox` throwing `SandboxNotProvisionedError` when unprovisioned),
 * and the 051 `secrets.provider:` / `git:` one-winner-per-ref selection. The concrete `ProviderRef` machinery
 * lives in `@ever-zero/plugin` (feature 001); declared here as a `unique symbol` so this file stands alone.
 *
 * Self-contained / vendorable (no import from `docs/specs/**`, no runtime dep). The @ever-zero/core/@ever-zero/plugin
 * packages vendor a copy of these shapes; the spec copy is the reference.
 */

// ---------------------------------------------------------------------------
// Minimal self-contained mirror of the EXISTING @ever-zero/core seam (authoritative
// copy: packages/core/src/policy/sandbox.ts + sandbox-default.ts). RE-STATED, not
// redefined: these shapes are REUSED UNCHANGED — this feature only EXTENDS them.
// ---------------------------------------------------------------------------

/**
 * A proof token that the §58 policy gate has ALREADY cleared the input (mirror of `@ever-zero/core`
 * `policy/gate.ts` `GatePass`). EVERY `ServerSandbox.run` consumes one — there is no path that runs raw or
 * rejected output (NFR-001; Principle 6). Opaque here (its real shape lives in `@ever-zero/core`).
 */
export type GatePass = { readonly __gatePass: unique symbol };

/** A network host (mirror of `@ever-zero/core` `policy/gate.ts` `Host`) — an entry in the egress allowlist. */
export type Host = string;

/**
 * OPTIONAL resource limits a backend MAY honor (RE-STATED from `@ever-zero/core` `SandboxLimits`). EVERY field is
 * optional; a backend honors as many as its substrate supports and IGNORES the rest. A run that BREACHES a
 * honored limit is reported as `terminated` ({@link ServerSandboxResult}) — reported, never trusted (§58.2).
 */
export interface SandboxLimits {
  readonly memoryMb?: number;
  readonly cpuMs?: number;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
}

/** The result of a server-sandbox run (RE-STATED from `@ever-zero/core`). `terminated` is reported, never trusted. */
export interface ServerSandboxResult {
  readonly ok: boolean;
  /** `true` iff the run hit the hard timeout, a honored {@link SandboxLimits} cap, or the egress firewall — REPORTED, NEVER TRUSTED (NFR-009). */
  readonly terminated: boolean;
}

/**
 * The OPEN union of named server-sandbox backends (RE-STATED from `@ever-zero/core` `ServerSandboxBackend`). EXTENDED
 * by this feature with `'agentos'` (an OSS opt-in — see ./sandbox-agentos.ts). `'node:vm'` is the LOCKED
 * creds-free OSS default; the others are opted into when their dependency is installed + provisioned. Open
 * string union so a custom backend is valid without forking the contract (Principle 8). The CORE seam names a
 * backend ONLY in this RE-STATED union for parity; the SELECTION + PAGE logic below stays generic over it.
 */
export type ServerSandboxBackend =
  | 'node:vm' // LOCKED OSS default — Node built-in bounded isolate, no creds, always available
  | 'quickjs-wasm' // OSS opt-in
  | 'ses' // OSS opt-in
  | 'vercel-sandbox' // COMMERCIAL opt-in ONLY — never a default
  | 'isolated-vm' // OSS opt-in
  | 'e2b' // opt-in
  | 'agentos' // OSS opt-in (Apache-2.0) — ADDED by feature 054; NOT a commercial opt-in (see ./sandbox-agentos.ts)
  | (string & {});

/**
 * The LOCKED default server-sandbox backend (RE-STATED from `@ever-zero/core`): `'node:vm'`. The OSS-only-defaults
 * rule: the default never widens off `node:vm`; adding `'agentos'` to the union does NOT change this (NFR-003).
 */
export const DEFAULT_SERVER_SANDBOX_BACKEND: ServerSandboxBackend = 'node:vm';

/**
 * The backends that are OPT-IN ONLY because they are COMMERCIAL / non-OSS (RE-STATED from `@ever-zero/core`). A
 * member MUST NOT be auto-selected as a default. `'agentos'` is Apache-2.0 (OSS) and is therefore NOT a member
 * (FR-007, NFR-003). Surfaced as data so a resolver/test can assert the default is never a member.
 */
export const COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS: readonly ServerSandboxBackend[] = Object.freeze([
  'vercel-sandbox',
]);

/**
 * Whether `backend` is a COMMERCIAL opt-in-only backend (RE-STATED from `@ever-zero/core`). `true` ⇒ it may be
 * selected ONLY when explicitly installed + provisioned, NEVER as a default. Returns `false` for `'node:vm'`
 * (OSS default) AND for `'agentos'` (OSS opt-in) (FR-007).
 *
 * The authoritative CONCRETE function lives in `@ever-zero/core` (`policy/sandbox.ts`); the trivial body is mirrored
 * here so this vendorable copy satisfies the RUNTIME assertions in I5 (`=== false`/`=== true`) without a
 * `declare`-only stub. The impl just tests membership of {@link COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS}.
 */
export function isCommercialOptInBackend(backend: ServerSandboxBackend): boolean {
  return COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS.includes(backend);
}

/**
 * The server-sandbox host for heavy/untrusted server-side runs (RE-STATED from `@ever-zero/core` `ServerSandbox`;
 * §58.2). Egress-firewalled to the profile allowlist, resource-bounded, hard-timed-out, torn down after the
 * run. Swappable. EVERY method consumes a {@link GatePass} (gate-before-execution; NFR-001). This feature
 * REUSES the shape UNCHANGED — the AgentOS provider (./sandbox-agentos.ts) satisfies it.
 */
export interface ServerSandbox {
  /** The active backend (RE-STATED). LOCKED OSS default `'node:vm'`. */
  readonly backend: ServerSandboxBackend;
  /** OPTIONAL default limits this host applies when a run does not override them (RE-STATED). */
  readonly limits?: SandboxLimits;
  /**
   * Run CLEARED code in the sandbox with the egress firewall locked to `egressAllow` and a hard timeout, torn
   * down after the run. Accepts ONLY a {@link GatePass} (NFR-001). `opts.limits` is OPTIONAL: the backend
   * honors as many {@link SandboxLimits} as its substrate supports (RE-STATED; FR-009).
   */
  run(
    cleared: GatePass,
    opts: { egressAllow: readonly Host[]; hardTimeoutMs: number; limits?: SandboxLimits },
  ): Promise<ServerSandboxResult>;
  /** OPTIONAL one-time warm hook (RE-STATED) — idempotent + safe to omit; the `node:vm` default needs none. */
  setup?(): Promise<void>;
  /** OPTIONAL dispose hook (RE-STATED) — idempotent + safe to omit; the `node:vm` default needs none. */
  teardown?(): Promise<void>;
}

/**
 * The FACTORY seam that constructs a {@link ServerSandbox} for a deployment (RE-STATED from `@ever-zero/core`
 * `SandboxProvider`). The swap point where a deployment selects WHICH backend implements the server-sandbox
 * tier. The DEFAULT provider yields the OSS `node:vm` bounded sandbox; a plugin provider yields its own
 * backend ONLY when selected + provisioned. REUSED UNCHANGED — the new {@link SandboxProviderRef} selects WHICH
 * `SandboxProvider` wins.
 */
export interface SandboxProvider {
  /** The backend this provider constructs (RE-STATED). The DEFAULT provider's is `'node:vm'` (OSS). */
  readonly backend: ServerSandboxBackend;
  /** Construct the {@link ServerSandbox}, optionally seeding its default {@link SandboxLimits} (RE-STATED). */
  create(defaultLimits?: SandboxLimits): ServerSandbox;
}

/**
 * Raised when NO execution backend is available for a SELECTED backend (RE-STATED from `@ever-zero/core`
 * `SandboxNotProvisionedError`, `policy/sandbox-default.ts`). The seam NEVER silently no-ops a run: the caller
 * gets this typed error to DEGRADE on (degrade to `node:vm` or surface honestly) — it never fakes a run
 * (Principle 6; FR-003). The vercel host throws the SAME error when its creds are absent; the AgentOS host
 * throws it when its SDK/host is absent.
 */
export interface SandboxNotProvisionedError extends Error {
  readonly code: 'sandbox-not-provisioned';
}

// ===========================================================================
// NEW — the active-provider selection token (the heart of feature 054).
// ===========================================================================

/**
 * The provider token under which the ACTIVE SERVER-SANDBOX provider is resolved by the kernel. EXACTLY ONE
 * provider wins per environment (a "provider", §32) — selected by `ever.yml` `sandbox: <id>` (or by the Agent),
 * exactly like `GitProviderRef` (`ever.git`) and `SecretsProviderRef` (`ever.secrets`, 051). Add it in
 * `packages/plugin/src/tokens.ts` ALONGSIDE `AuthProviderRef`, minted identically:
 *
 *   export const SandboxProviderRef: ProviderRef<SandboxProvider> =
 *     defineToken<SandboxProvider>('ever.sandbox');
 *
 * Resolution at BOOT mirrors `lifecycle/resolve-runtime.ts` / 051's `resolve-secrets.ts` with a strict
 * fallback chain (FR-002):
 *   1. the plugin that wins `SandboxProviderRef`     (a `sandbox:` selection), else
 *   2. the existing policy/placement-resolved default (today's implicit selection), else
 *   3. `createDefaultSandboxProvider(clearedJs)`     (the OSS `node:vm` provider — UNCHANGED, the floor).
 *
 * NOTE — the real floor factory is `createDefaultSandboxProvider(clearedJs: (cleared: GatePass) => string = () => '')`
 * (`packages/core/src/policy/sandbox-default.ts`), and its `create()` builds the host via
 * `createDefaultServerSandbox(clearedJs, defaultLimits)`. `clearedJs` is the GatePass→compiled-JS accessor: the
 * GatePass carries the pinned SRI manifest, NOT the source, so the boot resolver MUST thread the heal loop's
 * cleared-artifact JS accessor into `createDefaultSandboxProvider(clearedJs)`; the param DEFAULTS to `() => ''`
 * (a no-op liveness/teardown probe), so an unthreaded floor would execute an EMPTY program rather than the
 * cleared artifact. See {@link SandboxProviderResolver} for the resolver option that carries it.
 *
 * ADDITIVE (FR-004): the EXISTING per-backend tokens (e.g. `ever.sandbox.vercel`, and the new
 * `ever.sandbox.agentos`) KEEP resolving; this ref selects the ACTIVE provider, it does NOT replace them.
 * With no selection + no plugin bound, the resolved provider's `backend` is `'node:vm'` — today's behavior
 * byte-for-byte (FR-001). (Illustrative — the concrete `ProviderRef` machinery lives in `@ever-zero/plugin`.
 * Declared as a `unique symbol` so this contract is self-contained + vendorable.)
 */
export declare const SandboxProviderRef: unique symbol;

/** The stable string id of {@link SandboxProviderRef} — the `sandbox:` selection key. */
export const SANDBOX_PROVIDER_TOKEN_ID = 'ever.sandbox' as const;

/** The `ever.yml` selection LAYER key a project writes to choose the active server-sandbox backend. */
export const SANDBOX_SELECTION_KEY = 'sandbox' as const;

// ---------------------------------------------------------------------------
// The declarative `ever.yml` selection shape — facts-not-code (Principle 1).
// ---------------------------------------------------------------------------

/**
 * The shape of the `ever.yml` `sandbox:` selection (NFR-006: declarative YAML; only the provider NAME +
 * non-secret config — NEVER a secret value, NEVER executable code). The simple form is a bare selection id
 * (`sandbox: agentos`); the object form carries non-secret per-backend host config (e.g. a managed host) +
 * an OPTIONAL `tokenName` (a BY-NAME reference, resolved through the secrets provider — never the value).
 *
 * [NEEDS CLARIFICATION — FR-005: whether `sandbox:` is selectable PER-ENVIRONMENT (production/preview/
 *  development) or only per-project. Shipped provisional default: per-environment (the key participates in the
 *  §62 environment layering); a single value is the degenerate per-project case; routed to Governance.]
 */
export type SandboxSelection =
  | ServerSandboxBackend
  | {
      /** The active backend selection id (the `SandboxProviderRef` winner). */
      readonly provider: ServerSandboxBackend;
      /** Non-secret per-backend host config (e.g. a managed AgentOS host URL). NEVER a secret value. */
      readonly config?: Readonly<Record<string, string>>;
      /** A BY-NAME reference to the managed-mode access token (resolved through the secrets provider). */
      readonly tokenName?: string;
    };

// ---------------------------------------------------------------------------
// Boot resolution + the not-provisioned/degrade behavior.
// ---------------------------------------------------------------------------

/**
 * Raised at BOOT when a `sandbox: <id>` selection names a backend whose plugin is NOT installed (FR-006) —
 * DISTINCT from the run-time {@link SandboxNotProvisionedError}. Names the missing plugin so the user can
 * `0 add` it.
 *
 * [NEEDS CLARIFICATION — FR-006: hard-fail at boot vs. resolve to `node:vm` with a warning. Shipped provisional
 *  default: a hard, typed selection error naming the missing plugin (mirroring 051 FR-018); routed to
 *  Governance.]
 */
export interface SandboxSelectionError {
  readonly reason: 'sandbox-plugin-not-installed';
  readonly selection: string;
  readonly message: string;
}

/**
 * The GatePass → compiled-JS accessor the resolver threads into whichever provider wins (FR-002). The GatePass
 * proves the §58 gate ran first and carries the pinned SRI manifest, NOT the source — so the host needs this
 * function to obtain the cleared artifact's post-transpile JS (the heal loop already holds it). It is the SAME
 * accessor the real floor factory takes as `createDefaultSandboxProvider(clearedJs)` and that the AgentOS
 * provider takes as its `codeFor` option ({@link '../contracts/sandbox-agentos'.AgentosSandboxOptions}).
 * Defaults to `() => ''` (a no-op liveness/teardown probe) — a resolver that does NOT supply it makes the
 * `node:vm` floor execute an EMPTY program instead of the cleared artifact.
 */
export type ClearedArtifactJs = (cleared: GatePass) => string;

/**
 * Resolve the ACTIVE server-sandbox {@link SandboxProvider} ONCE at boot with the chain winner > placement
 * default > `createDefaultSandboxProvider(clearedJs)` (FR-002). Pure selection — no execution, no SDK load (the
 * chosen provider's `create()` constructs the host; the SDK loads lazily on the first provisioned run, NFR-008).
 * Throws {@link SandboxSelectionError} when a `sandbox:` selection names an uninstalled plugin (FR-006).
 *
 * THREADING THE CLEARED-ARTIFACT JS ACCESSOR (the heal-loop GatePass→JS function): the resolver is constructed
 * with a {@link ClearedArtifactJs} ({@link SandboxResolverOptions.clearedJs}) and MUST hand it to the winning
 * provider so the run actually executes the cleared artifact — never an empty program:
 *   - floor (no selection / no plugin): pass it as `createDefaultSandboxProvider(clearedJs)`, which forwards it
 *     to `createDefaultServerSandbox(clearedJs, defaultLimits)` so the `node:vm` default runs the cleared JS;
 *   - a winning plugin provider: supply it through the provider's own construction option — for the AgentOS
 *     provider that is `createAgentosSandboxProvider({ codeFor: clearedJs })` (its `codeFor` is the same shape,
 *     and likewise defaults to an empty program when omitted).
 * Threading it in EXACTLY ONE place at boot keeps the request path free of re-resolution (NFR-008).
 */
export interface SandboxResolverOptions {
  /**
   * The heal-loop GatePass→compiled-JS accessor, forwarded to the winning provider (the floor factory's
   * `clearedJs` and the AgentOS provider's `codeFor`). Omitting it leaves the floor running `() => ''`.
   */
  readonly clearedJs?: ClearedArtifactJs;
}

export interface SandboxProviderResolver {
  /** Resolve the active provider for the current environment. NEVER re-resolved on the request path (NFR-008). */
  resolve(selection?: SandboxSelection): SandboxProvider;
}

/**
 * The DEGRADE policy applied when the SELECTED provider's `run` throws {@link SandboxNotProvisionedError} at
 * run time (FR-003) — the input was gate-cleared but the selected backend is not provisioned. The seam NEVER
 * fakes a `{ ok: true }`; it degrades to the OSS `node:vm` default AND surfaces the typed error to the caller
 * so the run is honest about which backend executed.
 *
 * [NEEDS CLARIFICATION — FR-003: degrade silently to `node:vm` vs. an honest error when an EXPLICIT `sandbox:`
 *  selection is unprovisioned. Shipped provisional default: degrade to `node:vm` AND surface the typed error
 *  (mirroring the vercel host); a strict "explicit selection ⇒ honest error, no degrade" mode is revisable
 *  behind this seam; routed to Governance.]
 */
export interface SandboxDegradePolicy {
  /**
   * Run on the resolved provider; on {@link SandboxNotProvisionedError}, fall back to the `node:vm` default and
   * mark the result so the caller can see the selected backend was not provisioned (NEVER a faked run).
   */
  runWithDegrade(
    provider: SandboxProvider,
    cleared: GatePass,
    opts: { egressAllow: readonly Host[]; hardTimeoutMs: number; limits?: SandboxLimits },
  ): Promise<ServerSandboxResult & { readonly degradedTo?: ServerSandboxBackend }>;
}

// INVARIANTS (covered by contract tests):
// I1. ADDITIVE-ONLY: the EXISTING `ServerSandbox`/`SandboxProvider`/`ServerSandboxBackend`/`SandboxLimits`/
//     `DEFAULT_SERVER_SANDBOX_BACKEND`/`COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`/`isCommercialOptInBackend`
//     shapes are REUSED UNCHANGED; `createDefaultSandboxProvider()`/`createVercelServerSandbox()` stay valid
//     with no edit (Principle 8; "improve additively"). (FR-013, NFR-005.)
// I2. DEFAULT PRESERVED: with no `sandbox:` selection and no plugin bound to `SandboxProviderRef`, the resolved
//     provider's `backend === 'node:vm'` (`createDefaultSandboxProvider()`) — today's behavior byte-for-byte.
//     (FR-001.)
// I3. ONE-WINNER: exactly one provider wins `SandboxProviderRef`; resolution is `winner > placement default >
//     createDefaultSandboxProvider()` and happens ONCE at boot (the request path never re-resolves). (FR-002,
//     FR-005, NFR-008.)
// I4. PER-BACKEND TOKENS COEXIST: the existing `ever.sandbox.vercel` (and `ever.sandbox.agentos`) per-backend
//     tokens KEEP resolving alongside the active-provider ref; the new ref does not remove them. (FR-004.)
// I5. OSS-ONLY-DEFAULTS: `DEFAULT_SERVER_SANDBOX_BACKEND === 'node:vm'`; `isCommercialOptInBackend('node:vm')`
//     and `isCommercialOptInBackend('agentos')` are BOTH `false`; `isCommercialOptInBackend('vercel-sandbox')`
//     is `true`; a commercial backend is NEVER auto-selected as a default. (FR-007, NFR-003.)
// I6. GATE-BEFORE-EXECUTION: every `ServerSandbox.run` accepts ONLY a `GatePass`; no path runs raw/rejected
//     output. (NFR-001; Principle 6.)
// I7. NOT-PROVISIONED IS TYPED, NEVER FAKED: a selected-but-unprovisioned backend throws
//     `SandboxNotProvisionedError`; `runWithDegrade` falls back to `node:vm` and marks `degradedTo`, NEVER a
//     faked `{ ok: true }`. (FR-003, NFR-009.)
// I8. MISSING-PLUGIN BOOT ERROR: a `sandbox: <id>` naming an uninstalled plugin throws the typed
//     `SandboxSelectionError` at boot — distinct from the run-time `SandboxNotProvisionedError`. (FR-006.)
// I9. REPORTED-NEVER-TRUSTED: `terminated` is set on a timeout / honored-limit breach / egress-firewall hit and
//     is REPORTED, never trusted as a security boundary. (NFR-009; §58.2.)
// I10. VENDOR-NEUTRAL CORE: this file names NO backend in the SELECTION / DEGRADE / PAGE *types or logic* — those
//      stay generic over `ServerSandboxBackend`. Illustrative JSDoc MAY cite an example selection id (e.g.
//      `sandbox: agentos`, `ever.sandbox.agentos`), matching the `@ever-zero/core` house style that already names
//      `vercel-sandbox` in the RE-STATED union + `isCommercialOptInBackend` examples; the load-bearing surface
//      stays vendor-neutral, and a backend is INTRODUCED (defined as a provider/host) ONLY in ./sandbox-agentos.ts.
//      (FR-011.)
// I11. FACTS-NOT-CODE: the `sandbox:` selection is declarative YAML (provider NAME + non-secret config + a
//      by-name token reference); never a secret value, never executable code in the repo. (NFR-002, NFR-006.)
// I12. CLEARED-ARTIFACT THREADED, NOT A NO-OP FLOOR: the resolver forwards its `clearedJs` ({@link
//      ClearedArtifactJs}) to the winning provider — `createDefaultSandboxProvider(clearedJs)` for the `node:vm`
//      floor (→ `createDefaultServerSandbox(clearedJs, …)`) and `createAgentosSandboxProvider({ codeFor: clearedJs })`
//      for the AgentOS provider — so a provisioned run executes the CLEARED artifact's compiled JS, not the
//      `() => ''` empty-program default. Threaded ONCE at boot; never re-resolved on the request path. (FR-002, NFR-008.)
