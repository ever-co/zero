/**
 * Contract: sandbox-agentos · Feature: 054-server-sandbox-providers · Grounding: §58.2 (server-sandbox tier) +
 * Appendix F (no ambient authority) + the EXISTING @ever-zero/core seam `packages/core/src/policy/sandbox.ts` + the
 * `@ever-zero/plugin-sandbox-vercel` provider-plugin precedent (`packages/plugins/sandbox-vercel/src/{index,host}.ts`)
 * + FR-007/008/009/010/011/017 + NFR-001/002/003/007/008/009 + Constitution Principles 6, 8, 9.
 *
 * The AgentOS provider INTEGRATION contract — the ONE file in this feature where naming the integration target
 * is permitted (exactly the deploy-vercel / git-gitlab / sandbox-vercel precedent: a NAMED integration file MAY
 * name its target; the native/core seam stays vendor-neutral — see ./sandbox-provider-seam.ts). It maps the
 * EXISTING `ServerSandbox` seam onto the AgentOS in-process VM kernel; it does NOT redefine the seam.
 *
 * AgentOS (rivet-dev/agentos, Apache-2.0): an IN-PROCESS VM KERNEL — a virtual filesystem, process table,
 * pipes, PTYs, and network stack, deny-by-default for fs/net/process, with NOTHING running on the host — driven
 * through the `@rivet-dev/agentos-core` SDK (`vm.createSession()` + `vm.exec()`), with a ~6ms cold start. It is
 * an OSS OPT-IN backend (Apache-2.0): `'agentos'` is ADDED to `ServerSandboxBackend` but NOT to
 * `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` — `node:vm` stays the LOCKED default; AgentOS is selected ONLY
 * when `@ever-zero/plugin-sandbox-agentos` is installed + `sandbox: agentos` is set (FR-007, NFR-003).
 *
 * Shipped as `@ever-zero/plugin-sandbox-agentos`, following the `@ever-zero/plugin-sandbox-vercel` shape EXACTLY:
 * `definePlugin({ provides:[{ ref: SandboxProviderRef, impl }] })` (work-free at import); the SDK loads LAZILY
 * on the first provisioned run; `run` throws `SandboxNotProvisionedError` when the SDK/host is absent so the
 * caller degrades to `node:vm` (NEVER a faked run, FR-003).
 *
 * Self-contained / vendorable. The seam shapes below are MINIMALLY re-declared (authoritative copy:
 * ./sandbox-provider-seam.ts + `@ever-zero/core` `policy/sandbox.ts`); this provider structurally satisfies them.
 */

import type {
  GatePass,
  Host,
  SandboxLimits,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxResult,
} from './sandbox-provider-seam.js';

/** The backend this provider reports through the seam (FR-008). */
export const AGENTOS_SANDBOX_BACKEND = 'agentos' as const;

/**
 * The per-backend provider token this plugin binds (mirrors `ever.sandbox.vercel`) — distinct from the
 * active-provider `ever.sandbox` ref. TYPE-ACCURATE MIRROR of the vercel precedent: the per-backend token is a
 * `ProviderRef<ServerSandbox>` (it binds the constructed HOST directly, exactly like
 * `ServerSandboxVercelRef: ProviderRef<ServerSandbox>` in `@ever-zero/plugin-sandbox-vercel`), NOT a
 * `ProviderRef<SandboxProvider>`. The NEW active-provider ref {@link
 * '../contracts/sandbox-provider-seam'.SandboxProviderRef} is the `ProviderRef<SandboxProvider>` (it selects the
 * winning FACTORY) — the two coexist (FR-004). Minted identically to vercel's:
 *
 *   export const ServerSandboxAgentosRef: ProviderRef<ServerSandbox> =
 *     defineToken<ServerSandbox>('ever.sandbox.agentos');
 */
export const SERVER_SANDBOX_AGENTOS_TOKEN_ID = 'ever.sandbox.agentos' as const;

/** The `sandbox:` selection id a user writes in `ever.yml` to make AgentOS the active backend. */
export const AGENTOS_SELECTION_ID = 'agentos' as const;

// ---------------------------------------------------------------------------
// The execution mode — self-hosted in-process (DEFAULT, creds-free) vs managed.
// ---------------------------------------------------------------------------

/**
 * How the AgentOS kernel is hosted (FR-017; NFR-002/NFR-003):
 *   - `'self-hosted'` — the in-process VM kernel runs INSIDE the Ever Zero process via `@rivet-dev/agentos-core`.
 *     CREDS-FREE + NET-FREE: no managed host, no access token, no `needs.net`/`needs.secrets`. This is the
 *     DEFAULT mode (the OSS-only-defaults posture).
 *   - `'managed'` — the kernel runs on a managed AgentOS / Rivet-Cloud host; needs `net: [<host>]` and a
 *     BY-NAME access token (`needs.secrets`), resolved through the secrets provider (051), NEVER a value.
 *
 * [NEEDS CLARIFICATION — FR-008/FR-017: the default mode when `sandbox: agentos` is selected with no host
 *  config. Shipped provisional default: `'self-hosted'` in-process (creds-free, net-free); managed is opt-in
 *  via non-secret host config + a by-name token; routed to Governance.]
 */
export type AgentosMode = 'self-hosted' | 'managed';

// ---------------------------------------------------------------------------
// The minimal `@rivet-dev/agentos-core` surface this host depends on (kept
// narrow + injectable so tests drive the seam logic creds-free, exactly the
// way the vercel host injects `options.api`).
// ---------------------------------------------------------------------------

/** A created AgentOS kernel SESSION (`vm.createSession()`) — the subset this host drives. */
export interface AgentosSession {
  /**
   * Execute cleared, already-compiled code in the session's kernel (`vm.exec()`), bounded by the mapped
   * resource limits + the outbound allowlist. Resolves with an exit code; a breach (timeout / limit / egress)
   * surfaces as a non-zero exit OR a throw the host classifies as a TERMINATION.
   */
  exec(code: string, opts: { limits: AgentosKernelLimits; allowOutbound: readonly Host[] }): Promise<{ exitCode: number }>;
  /** Dispose the session (free the virtual fs/process-table/pipes/PTYs). Always called after the run. */
  dispose(): Promise<void>;
}

/** The `@rivet-dev/agentos-core` VM surface (`vm.createSession()`) — narrow + injectable. */
export interface AgentosVm {
  /** Create a fresh, isolated kernel session (deny-by-default fs/net/process; nothing on host). */
  createSession(): Promise<AgentosSession>;
}

/** The AgentOS resource limits this host maps `hardTimeoutMs` + {@link SandboxLimits} onto (FR-009). */
export interface AgentosKernelLimits {
  /** Hard WALL-CLOCK deadline (ms) — from `limits.timeoutMs ?? hardTimeoutMs`. */
  readonly wallMs: number;
  /** Memory ceiling (MiB) — from `limits.memoryMb` (honored by the kernel; the `node:vm` default cannot). */
  readonly memoryMb?: number;
  /** CPU-time ceiling (ms) — from `limits.cpuMs` (honored where the kernel substrate exposes it). */
  readonly cpuMs?: number;
  /** Output byte cap — from `limits.maxOutputBytes`; a run that emits more is `terminated`. */
  readonly maxOutputBytes?: number;
}

/** Options for {@link createAgentosServerSandbox} / {@link createAgentosSandboxProvider}. */
export interface AgentosSandboxOptions {
  /** Self-hosted (DEFAULT) vs managed. */
  readonly mode?: AgentosMode;
  /**
   * How to obtain the runnable code for a {@link GatePass}. DEFAULT: an empty program (a liveness/teardown
   * probe). In production this returns the cleared artifact's compiled JS (the heal loop already holds it). The
   * GatePass proves the §58 gate ran first (NFR-001).
   */
  readonly codeFor?: (cleared: GatePass) => string;
  /**
   * The `@rivet-dev/agentos-core` VM. DEFAULT: the real `vm` from `@rivet-dev/agentos-core` (loaded LAZILY,
   * NFR-008). A test injects a fake to drive the seam logic (egress/limit mapping, teardown, termination
   * classification) creds-free without standing up a real kernel.
   */
  readonly vm?: AgentosVm;
  /** Managed-mode host (non-secret) + the BY-NAME access token (resolved through the secrets provider). */
  readonly managed?: { readonly host: string; readonly tokenName: string };
  /** Override the env creds/host are read from (tests). DEFAULT `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

// ---------------------------------------------------------------------------
// The egress + limit mapping (FR-009) — vendor-neutral input, kernel-shaped output.
// ---------------------------------------------------------------------------

/**
 * Map the profile `egressAllow` onto the AgentOS kernel's OUTBOUND network allowlist (FR-009; §58.2 egress
 * firewall). DENY-BY-DEFAULT: an EMPTY `egressAllow` MUST produce a fail-closed deny-all (mirrors the vercel
 * host's `toNetworkPolicy`). The kernel permits ONLY the listed hosts; everything else is blocked, and a
 * blocked attempt is a TERMINATION (reported, never trusted).
 */
export declare function toAgentosAllowlist(egressAllow: readonly Host[]): readonly Host[];

/**
 * Map `hardTimeoutMs` + the OPTIONAL {@link SandboxLimits} onto {@link AgentosKernelLimits} (FR-009). The
 * effective wall deadline is `limits.timeoutMs ?? hardTimeoutMs` (floored at 1ms, mirroring the `node:vm`
 * default's `effectiveTimeoutMs`). `memoryMb`/`cpuMs`/`maxOutputBytes` are passed through when present — the
 * AgentOS kernel honors MORE of them than the in-process `node:vm` substrate can; a limit the kernel cannot
 * enforce is IGNORED (the existing `SandboxLimits` contract rule), and which caps are honored is advertised on
 * the manifest's `honoredLimits` ({@link AgentosSandboxDescriptor}).
 */
export declare function toAgentosLimits(hardTimeoutMs: number, limits?: SandboxLimits): AgentosKernelLimits;

// ---------------------------------------------------------------------------
// The provider + host factories (the `@ever-zero/plugin-sandbox-vercel` shape).
// ---------------------------------------------------------------------------

/**
 * Construct the AgentOS {@link ServerSandbox} (the §58.2 server tier). It satisfies the EXISTING contract: runs
 * ONLY a {@link GatePass}, inside an AgentOS in-process VM kernel (deny-by-default fs/net/process; nothing on
 * host), egress-firewalled to `egressAllow` (→ {@link toAgentosAllowlist}, fail-closed deny-all when empty),
 * resource-bounded (→ {@link toAgentosLimits}), and TORN DOWN after the run (`session.dispose()` in a
 * `finally`). The `backend` is `'agentos'` (FR-008).
 *
 * A breach (timeout / honored-limit cap / egress-firewall block) is classified as `terminated` — reported,
 * never trusted (FR-010, NFR-009). The OPTIONAL `setup()`/`teardown()` MAY warm/dispose the kernel (a session
 * pool); both are idempotent + safe to omit.
 *
 * When the SDK/host is NOT provisioned (the `@rivet-dev/agentos-core` SDK is absent in self-hosted mode, or the
 * managed host/token is missing in managed mode), `run()` throws `SandboxNotProvisionedError` (typed-pending) —
 * the caller degrades to the bounded `node:vm` default; this host NEVER fakes a kernel run (FR-003; Principle 6).
 */
export declare function createAgentosServerSandbox(options?: AgentosSandboxOptions): ServerSandbox;

/**
 * The AgentOS {@link SandboxProvider} (the FACTORY the kernel resolves behind {@link
 * '../contracts/sandbox-provider-seam'.SandboxProviderRef} when `sandbox: agentos` wins). `create(defaultLimits?)`
 * yields the {@link createAgentosServerSandbox} host, seeding its default {@link SandboxLimits}. `backend` is
 * `'agentos'`. Mirrors `createDefaultSandboxProvider()` / the vercel provider's `provides` binding.
 */
export declare function createAgentosSandboxProvider(options?: AgentosSandboxOptions): SandboxProvider;

// ---------------------------------------------------------------------------
// The static manifest descriptor — readable WITHOUT executing the plugin (§73.2).
// ---------------------------------------------------------------------------

/**
 * The static descriptor `@ever-zero/plugin-sandbox-agentos` exposes (mirrored in its `ever` manifest) so the kernel /
 * feature 053 / the SaaS can reason about it pre-install WITHOUT executing it (NFR-007, §73.2). The `needs`
 * differ by mode (FR-017): self-hosted = no `net`/`secrets`; managed = `net: [<host>]` + `secrets: [<tokenName>]`
 * (BY NAME). The backend is OSS (`commercial: false`); `honoredLimits` advertises which {@link SandboxLimits}
 * caps the kernel actually enforces (FR-009 clarification).
 */
export interface AgentosSandboxDescriptor {
  /** The `sandbox:` selection value — `'agentos'`. */
  readonly selectionId: 'agentos';
  /** The active-provider token id it binds — always `'ever.sandbox'`. */
  readonly providesToken: 'ever.sandbox';
  /** The per-backend token id — `'ever.sandbox.agentos'`. */
  readonly backendToken: 'ever.sandbox.agentos';
  /** The reported `ServerSandboxBackend` — `'agentos'`. */
  readonly backend: 'agentos';
  /** OSS (Apache-2.0): `false`. Asserts AgentOS is NOT in `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` (FR-007). */
  readonly commercial: false;
  /** 053 enumeration metadata: the sandbox IS a plugin (FR-017). */
  readonly category: 'sandbox';
  readonly kind: 'provider';
  readonly selectionKey: 'sandbox';
  /** The supported modes; the DEFAULT is `'self-hosted'` (creds-free, net-free). */
  readonly modes: readonly AgentosMode[];
  /** Per-mode least-privilege needs (BY NAME; self-hosted = none). */
  readonly needs: {
    readonly selfHosted: { readonly net?: readonly never[]; readonly secrets?: readonly never[] };
    readonly managed: { readonly net: readonly Host[]; readonly secrets: readonly string[] };
  };
  /** Which {@link SandboxLimits} caps the AgentOS kernel actually honors (the in-process `node:vm` honors fewer). */
  readonly honoredLimits: ReadonlyArray<keyof SandboxLimits>;
}

/** The concrete descriptor for `@ever-zero/plugin-sandbox-agentos` (NFR-007). */
export declare const AGENTOS_SANDBOX_DESCRIPTOR: AgentosSandboxDescriptor;

/**
 * The `ever` manifest block `@ever-zero/plugin-sandbox-agentos` ships in its `package.json` (FR-017). In the DEFAULT
 * self-hosted mode there is NO `net`/`secrets` (creds-free, net-free); the managed mode adds them BY NAME:
 *
 *   "ever": {
 *     "provides": ["ever.sandbox"],
 *     "category": "sandbox",
 *     "kind": "provider",
 *     "selectionKey": "sandbox",
 *     "needs": {}                                  // self-hosted DEFAULT — no net, no secrets
 *     // managed opt-in: "needs": { "net": ["<agentos/rivet-cloud host>"], "secrets": ["<AGENTOS_TOKEN name>"] }
 *   }
 *
 * NFR-002: the managed access token is referenced BY NAME ONLY (resolved through the secrets provider, 051) —
 * never its value, never in `ever.yml`/manifest/logs/UI.
 */

// INVARIANTS (covered by contract tests):
// I1. SEAM SATISFIED, NOT REDEFINED: `createAgentosServerSandbox` returns a value structurally assignable to the
//     EXISTING `@ever-zero/core` `ServerSandbox`; `createAgentosSandboxProvider` to `SandboxProvider`; `backend ===
//     'agentos'`. No `@ever-zero/core` seam shape is redefined. (FR-008, FR-013.)
// I2. GATE-BEFORE-EXECUTION: `run` accepts ONLY a `GatePass`; no path runs raw/rejected output in the kernel.
//     (NFR-001; Principle 6.)
// I3. IN-PROCESS KERNEL, NO HOST AUTHORITY: code runs inside the AgentOS VM kernel (virtual fs/process-table/
//     pipes/PTYs/network stack), deny-by-default fs/net/process, with NOTHING on the host (Appendix F). (FR-008.)
// I4. EGRESS DENY-BY-DEFAULT: `toAgentosAllowlist([])` is a fail-closed deny-all; only listed hosts are
//     permitted; a blocked attempt is a TERMINATION. (FR-009; NFR-009.)
// I5. LIMIT MAPPING + HONOR-WHAT-YOU-CAN: `toAgentosLimits` maps `limits.timeoutMs ?? hardTimeoutMs` onto the
//     wall deadline and passes memory/cpu/output caps through; the kernel honors what it can and IGNORES the
//     rest (the existing `SandboxLimits` rule); `honoredLimits` advertises which. (FR-009.)
// I6. BREACH → TERMINATED: a timeout / honored-limit breach / egress block sets `terminated: true`, `ok: false`
//     — reported, never trusted. (FR-010, NFR-009.)
// I7. NOT-PROVISIONED, NEVER FAKED: with the SDK absent (self-hosted) or the managed host/token missing, `run`
//     throws `SandboxNotProvisionedError`; the caller degrades to `node:vm` — never a faked `{ ok: true }`.
//     (FR-003; Principle 6.)
// I8. TEARDOWN ALWAYS: `session.dispose()` runs in a `finally` after every run (the kernel session is torn
//     down); `setup()`/`teardown()` are idempotent + safe to omit. (FR-010.)
// I9. OSS OPT-IN, NEVER A DEFAULT: `'agentos'` is in `ServerSandboxBackend` but NOT in
//     `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`; `commercial: false`; `DEFAULT_SERVER_SANDBOX_BACKEND` stays
//     `'node:vm'`; AgentOS is selected ONLY when installed + `sandbox: agentos`. (FR-007, NFR-003.)
// I10. WORK-FREE ENTRY + LAZY SDK: `definePlugin` keeps the plugin entry work-free at import; the
//      `@rivet-dev/agentos-core` SDK loads LAZILY on the first provisioned run (mirrors the vercel host). (NFR-008.)
// I11. MANIFEST-READABLE, SECRETS BY NAME: `provides`/`needs`/`category`/`kind`/`selectionKey`/`commercial`/
//      `honoredLimits` are readable from the static manifest without executing the plugin; the managed token is
//      BY NAME only. (FR-017, NFR-002, NFR-007.)
