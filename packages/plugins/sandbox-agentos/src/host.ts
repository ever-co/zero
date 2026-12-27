/**
 * The AgentOS server host — the in-process VM kernel behind the ServerSandbox seam
 * (054-server-sandbox-providers FR-003/FR-008/FR-009/FR-010, NFR-001/NFR-008/NFR-009; §58.2;
 * Appendix F; contract docs/specs/054-server-sandbox-providers/contracts/sandbox-agentos.ts —
 * vendored here, never imported from docs/specs).
 * @ever-zero/plugin-sandbox-agentos · src/host.ts
 *
 * AgentOS (rivet-dev/agentos, Apache-2.0): an IN-PROCESS VM KERNEL — a virtual filesystem, process
 * table, pipes, PTYs, and network stack, deny-by-default for fs/net/process, with NOTHING running
 * on the host — driven through the `@rivet-dev/agentos-core` SDK (`vm.createSession()` +
 * `session.exec()`). This IMPLEMENTS the `@ever-zero/core` `ServerSandbox` seam (it does NOT redefine
 * it), exactly the `@ever-zero/plugin-sandbox-vercel` shape: the SDK is reached through the NARROW
 * STRUCTURAL {@link AgentosVm} surface so the package typechecks + tests with the SDK ABSENT, and
 * the REAL SDK loads LAZILY only on the first provisioned run (NFR-008).
 *
 * OSS OPT-IN, NEVER A DEFAULT (FR-007, NFR-003): `'agentos'` is in the open `ServerSandboxBackend`
 * union but NOT in `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`; `node:vm` stays the LOCKED default.
 * When the SDK is absent (self-hosted) or the managed host/token is missing (managed), `run()`
 * throws the typed {@link SandboxNotProvisionedError} so the caller degrades to the bounded
 * `node:vm` default — this host NEVER fakes a kernel run and NEVER attempts an install (FR-003,
 * Principle 6). The gate has ALREADY cleared the input — every run consumes a {@link GatePass}.
 */

import type {
  GatePass,
  Host,
  SandboxLimits,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxResult,
} from "@ever-zero/core";
import { SandboxNotProvisionedError } from "@ever-zero/core";
import { toAgentosAllowlist } from "./network-policy.js";
import { toAgentosLimits, type AgentosKernelLimits } from "./limits.js";

/** The backend this host reports through the seam (FR-008). */
export const AGENTOS_SANDBOX_BACKEND = "agentos" as const;

/**
 * How the AgentOS kernel is hosted (FR-017; NFR-002/NFR-003):
 *   - `'self-hosted'` — the in-process VM kernel runs INSIDE the Ever Zero process. CREDS-FREE +
 *     NET-FREE (no managed host, no token, no `needs.net`/`needs.secrets`). The DEFAULT mode
 *     (the OSS-only-defaults posture; clarification FR-008/FR-017 — shipped provisional default,
 *     routed to Governance).
 *   - `'managed'` — the kernel runs on a managed AgentOS/Rivet-Cloud host; needs the host (non-
 *     secret) + a BY-NAME access token resolved through the secrets/env boundary (051) — never a
 *     value in ever.yml/manifest/logs.
 */
export type AgentosMode = "self-hosted" | "managed";

/** A created AgentOS kernel SESSION (`vm.createSession()`) — the subset this host drives. */
export interface AgentosSession {
  /**
   * Execute cleared, already-compiled code in the session's kernel, bounded by the mapped resource
   * limits + the outbound allowlist. Resolves with an exit code; a breach (timeout / limit /
   * egress) surfaces as a THROW this host classifies as a TERMINATION.
   */
  exec(
    code: string,
    opts: { limits: AgentosKernelLimits; allowOutbound: readonly Host[] },
  ): Promise<{ exitCode: number }>;
  /** Dispose the session (free the virtual fs/process-table/pipes/PTYs). Always called after the run. */
  dispose(): Promise<void>;
}

/** The `@rivet-dev/agentos-core` VM surface — narrow + injectable (the vercel `options.api` precedent). */
export interface AgentosVm {
  /** Create a fresh, isolated kernel session (deny-by-default fs/net/process; nothing on host). */
  createSession(): Promise<AgentosSession>;
}

/**
 * The narrow, structural subset of the 051 `SecretsProvider` (`@ever-zero/plugin`) the managed AgentOS
 * host reads its access token through — a single `get(name)` BY NAME (NFR-002). Kept structural (not
 * an imported `SecretsProvider` type) so this OSS plugin has no `@ever-zero/plugin` coupling and every
 * 051 backend (env / vault / write-only-that-also-reads) satisfies it. A blank/whitespace value is
 * treated as ABSENT by the caller (never sent as an empty token).
 */
export interface AgentosSecretsResolver {
  /** Resolve a secret BY NAME through the 051 boundary. Returns undefined when absent. */
  get(name: string): Promise<string | undefined> | string | undefined;
}

/** Options for {@link createAgentosServerSandbox} / {@link createAgentosSandboxProvider}. */
export interface AgentosSandboxOptions {
  /** Self-hosted in-process (DEFAULT, creds-free) vs managed. */
  readonly mode?: AgentosMode;
  /**
   * How to obtain the runnable code for a {@link GatePass}. DEFAULT: an empty program (a
   * liveness/teardown probe). In production the boot resolver threads the heal loop's cleared-
   * artifact accessor here (the contract-I12 `clearedJs` threading — see the provider's
   * `withClearedJs`). The GatePass proves the §58 gate ran first (NFR-001).
   */
  readonly codeFor?: (cleared: GatePass) => string;
  /**
   * The `@rivet-dev/agentos-core` VM. DEFAULT: the real SDK, loaded LAZILY on the first
   * provisioned run (NFR-008). A test injects a fake to drive the seam logic (egress/limit
   * mapping, teardown, termination classification) creds-free without standing up a real kernel.
   */
  readonly vm?: AgentosVm;
  /** Managed-mode host (non-secret) + the BY-NAME access token (resolved via env/secrets, 051). */
  readonly managed?: { readonly host: string; readonly tokenName: string };
  /**
   * The 051 `SecretsProvider` the managed access token resolves THROUGH — BY NAME (NFR-002; FR-017).
   * When present, managed-mode reads `managed.tokenName` via `secrets.get(name)` rather than a raw env
   * lookup, so the token flows through the SAME 051 boundary every other Ever Zero credential does (a
   * vault-backed deployment never puts the value in the env). When absent, the host falls back to the
   * {@link AgentosSandboxOptions.env} map (the creds-free default). Either way the token is by NAME —
   * no value appears in ever.yml/manifest/logs. */
  readonly secrets?: AgentosSecretsResolver;
  /** Override the env managed creds are read from (tests). DEFAULT `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Host-level default {@link SandboxLimits} seeded by `SandboxProvider.create(defaultLimits)`. */
  readonly defaultLimits?: SandboxLimits;
}

/** The optional-peer SDK specifier — resolved through a VARIABLE so the package typechecks absent it. */
const AGENTOS_SDK = "@rivet-dev/agentos-core";

/* v8 ignore start -- SDK-gated: this dynamically imports the real `@rivet-dev/agentos-core` SDK,
   an OPTIONAL peer that is absent in the creds-free suite. Every test injects a fake `vm` via
   `options.vm`, so the real loader is never invoked in-process (FR-003, NFR-008). */
/** Lazily load the real `@rivet-dev/agentos-core` VM, adapted to {@link AgentosVm}; undefined when absent. */
async function loadRealVm(): Promise<AgentosVm | undefined> {
  try {
    const specifier: string = AGENTOS_SDK;
    const mod = (await import(specifier)) as { vm?: unknown; default?: { vm?: unknown } };
    const candidate = (mod.vm ?? mod.default?.vm ?? mod) as Partial<AgentosVm> | undefined;
    if (candidate && typeof candidate.createSession === "function") return candidate as AgentosVm;
    return undefined;
  } catch {
    // SDK not installed — the typed not-provisioned path (NEVER an install attempt).
    return undefined;
  }
}
/* v8 ignore stop */

/**
 * Resolve the managed access token BY NAME (NFR-002; FR-017): prefer the 051 `SecretsProvider`
 * (`secrets.get(name)`) when one is injected, else the `env` map (the creds-free fallback). A
 * blank/whitespace value is treated as ABSENT (never an empty token). Returns the resolved value or
 * undefined — the NAME is all the caller ever reports; a value never leaves this boundary.
 */
async function resolveManagedToken(
  tokenName: string,
  secrets: AgentosSecretsResolver | undefined,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  const raw = secrets ? await secrets.get(tokenName) : env[tokenName];
  const value = typeof raw === "string" ? raw.trim() : undefined;
  return value && value.length > 0 ? value : undefined;
}

/**
 * The managed-mode credentials that are missing (BY NAME diagnostics only, NFR-002). The token is
 * resolved through the injected 051 `SecretsProvider` when present, else the `env` map — either way by
 * NAME. Returns the missing descriptor list (`managed host` / `managed token name` / the token NAME).
 */
async function missingManagedProvisioning(
  managed: { host: string; tokenName: string } | undefined,
  secrets: AgentosSecretsResolver | undefined,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string[]> {
  const missing: string[] = [];
  if (!managed || managed.host.trim().length === 0) missing.push("managed host");
  const tokenName = managed?.tokenName?.trim();
  if (!tokenName) {
    missing.push("managed token name");
  } else {
    const token = await resolveManagedToken(tokenName, secrets, env);
    // The NAME of the token is reported, never a value (NFR-002).
    if (!token) missing.push(tokenName);
  }
  return missing;
}

/**
 * Construct the AgentOS {@link ServerSandbox} (the §58.2 server tier). It satisfies the EXISTING
 * `@ever-zero/core` contract: runs ONLY a {@link GatePass}, inside an AgentOS in-process VM kernel
 * (deny-by-default fs/net/process; nothing on host), egress-firewalled to `egressAllow`
 * (→ {@link toAgentosAllowlist}, fail-closed deny-all when empty), resource-bounded
 * (→ {@link toAgentosLimits}), and TORN DOWN after the run (`session.dispose()` in a `finally`).
 * The `backend` is `'agentos'` (FR-008).
 *
 * A breach (timeout / honored-limit cap / egress-firewall block) is classified as `terminated` —
 * reported, never trusted (FR-010, NFR-009). The OPTIONAL `setup()`/`teardown()` warm/dispose the
 * lazily-loaded kernel surface; both are idempotent + safe to omit.
 *
 * When NOT provisioned — the `@rivet-dev/agentos-core` SDK absent in self-hosted mode, or the
 * managed host/token missing in managed mode — `run()` throws the typed
 * {@link SandboxNotProvisionedError} so the caller degrades to the bounded `node:vm` default;
 * this host NEVER fakes a kernel run and NEVER attempts an install (FR-003; Principle 6).
 */
export function createAgentosServerSandbox(options: AgentosSandboxOptions = {}): ServerSandbox {
  const mode: AgentosMode = options.mode ?? "self-hosted";
  const codeFor = options.codeFor ?? (() => "");
  const env = options.env ?? process.env;
  const secrets = options.secrets;
  const defaultLimits = options.defaultLimits;

  // The lazily-resolved kernel surface: the injected fake (tests) or the real SDK (production).
  // Memoized so setup() can warm it once and every run reuses it (NFR-008).
  let vmSurface: AgentosVm | undefined = options.vm;
  const resolveVm = async (): Promise<AgentosVm | undefined> => {
    if (vmSurface !== undefined) return vmSurface;
    vmSurface = await loadRealVm();
    return vmSurface;
  };

  return {
    backend: AGENTOS_SANDBOX_BACKEND,
    // Expose the host default limits only when supplied (keeps the field genuinely optional).
    ...(defaultLimits ? { limits: defaultLimits } : {}),

    async run(
      cleared: GatePass,
      opts: { egressAllow: readonly Host[]; hardTimeoutMs: number; limits?: SandboxLimits },
    ): Promise<ServerSandboxResult> {
      if (mode === "managed") {
        // The managed access token resolves BY NAME through the 051 SecretsProvider when injected,
        // else the env map (the creds-free fallback) — never a raw value in ever.yml/manifest/logs.
        const missing = await missingManagedProvisioning(options.managed, secrets, env);
        if (missing.length > 0) {
          // Typed-pending, BY NAME only (NFR-002): the caller degrades to node:vm — never a faked run.
          throw new SandboxNotProvisionedError(
            `@ever-zero/plugin-sandbox-agentos: managed AgentOS host not provisioned (missing ${missing.join(", ")}). ` +
              `Falling back to the bounded node:vm default.`,
          );
        }
      }
      const vm = await resolveVm();
      if (!vm) {
        // Self-hosted with the SDK absent (or an SDK that lacks the kernel surface): typed-pending —
        // the caller degrades to the bounded default; NEVER an install attempt (FR-003).
        throw new SandboxNotProvisionedError(
          `@ever-zero/plugin-sandbox-agentos: the ${AGENTOS_SDK} SDK is not installed, so the AgentOS ` +
            `in-process kernel is not provisioned. Falling back to the bounded node:vm default.`,
        );
      }

      // Per-run limits override the host default (the @ever-zero/core seam rule).
      const limits = opts.limits ?? defaultLimits;
      const kernelLimits = toAgentosLimits(opts.hardTimeoutMs, limits);
      const allowOutbound = toAgentosAllowlist(opts.egressAllow); // FR-009 — deny-by-default egress.

      // A fresh, isolated kernel session per run; ALWAYS disposed after it (contract I8).
      const session = await vm.createSession();
      try {
        const finished = await session.exec(codeFor(cleared), { limits: kernelLimits, allowOutbound });
        // A non-zero exit is a failed (but completed) run; the result is reported, never trusted (§58.2).
        return { ok: finished.exitCode === 0, terminated: false };
      } catch (err) {
        // A wall/cpu/memory/output-cap breach or an egress-firewall block surfaces as a throw.
        // Classify it as a TERMINATION — reported, never trusted (FR-010, NFR-009).
        return { ok: false, terminated: isTerminationError(err) };
      } finally {
        // ALWAYS tear the session down after the run. A dispose failure is swallowed — the run's
        // result already stands and the in-process session is unreachable afterwards regardless.
        try {
          await session.dispose();
        } catch {
          /* the session may already be gone (breached / killed) — ignore */
        }
      }
    },

    /** OPTIONAL warm hook: pre-resolve the kernel surface (lazy SDK load). Idempotent, fail-soft. */
    async setup(): Promise<void> {
      await resolveVm().catch(() => undefined);
    },

    /** OPTIONAL dispose hook: drop the memoized kernel surface so a later run re-resolves. Idempotent. */
    async teardown(): Promise<void> {
      // Only a lazily-loaded surface is dropped — an INJECTED vm (tests / a host-managed kernel)
      // is retained, since its lifecycle is owned by the injector.
      if (options.vm === undefined) vmSurface = undefined;
    },
  };
}

/**
 * The AgentOS {@link SandboxProvider} — the FACTORY the kernel resolves behind the ACTIVE-provider
 * ref (`ever.sandbox`) when `sandbox: agentos` wins (contract sandbox-provider-seam). It also
 * implements the kernel resolver's OPTIONAL structural `withClearedJs` threading seam (contract
 * I12): the boot resolver hands the heal loop's GatePass→compiled-JS accessor through it onto this
 * provider's `codeFor`, so a provisioned run executes the CLEARED artifact — never an empty program.
 */
export interface AgentosSandboxProvider extends SandboxProvider {
  /** Return a provider whose hosts run `clearedJs(cleared)` — the boot resolver's threading seam. */
  withClearedJs(clearedJs: (cleared: GatePass) => string): AgentosSandboxProvider;
}

/**
 * Construct the AgentOS {@link SandboxProvider} (FR-008). `create(defaultLimits?)` yields the
 * {@link createAgentosServerSandbox} host, seeding its default {@link SandboxLimits}; `backend` is
 * `'agentos'`. Mirrors `createDefaultSandboxProvider()` / the sandbox-vercel provider shape.
 */
export function createAgentosSandboxProvider(
  options: AgentosSandboxOptions = {},
): AgentosSandboxProvider {
  return {
    backend: AGENTOS_SANDBOX_BACKEND,
    create(defaultLimits?: SandboxLimits): ServerSandbox {
      return createAgentosServerSandbox({
        ...options,
        ...(defaultLimits ? { defaultLimits } : {}),
      });
    },
    withClearedJs(clearedJs): AgentosSandboxProvider {
      return createAgentosSandboxProvider({ ...options, codeFor: clearedJs });
    },
  };
}

/**
 * Whether a thrown value is a kernel-limit / egress-firewall termination (vs an ordinary error).
 * Classification is by message (mirroring the sandbox-vercel `isTerminationError` + the node:vm
 * default's cross-realm duck-typing — never the prototype chain). Conservative: anything
 * mentioning a timeout / kill / resource cap / egress block is a termination; everything else is
 * a non-terminated failure.
 */
function isTerminationError(err: unknown): boolean {
  const message =
    err !== null && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err);
  const m = message.toLowerCase();
  return (
    m.includes("timeout") ||
    m.includes("timed out") ||
    m.includes("deadline") ||
    m.includes("killed") ||
    m.includes("sigkill") ||
    m.includes("limit") ||
    m.includes("memory") ||
    m.includes("cpu") ||
    m.includes("output cap") ||
    m.includes("egress") ||
    m.includes("network") ||
    m.includes("firewall") ||
    m.includes("denied") ||
    m.includes("blocked")
  );
}
