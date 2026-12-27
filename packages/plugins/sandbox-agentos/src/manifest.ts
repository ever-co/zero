/**
 * The static manifest descriptor — readable WITHOUT executing the plugin (054 FR-017, NFR-002/
 * NFR-007; §73.2; contract sandbox-agentos.ts `AgentosSandboxDescriptor`, vendored here).
 * @ever-zero/plugin-sandbox-agentos · src/manifest.ts
 *
 * Mirrors the `ever` block this package ships in its `package.json` (the 053 plugin-management
 * enrichment fields: `category`/`kind`/`selectionKey`), so the kernel / feature 053's
 * `describeProjectPlugins` census / the SaaS can reason about the backend pre-install. The `needs`
 * differ by mode (FR-017): the DEFAULT self-hosted in-process mode is creds-free + net-free (no
 * `net`, no `secrets`); the managed opt-in adds the host + the access token BY NAME ONLY (resolved
 * through the 051 secrets boundary — never a value in ever.yml/manifest/logs/UI, NFR-002). The
 * backend is OSS (`commercial: false` — Apache-2.0; NOT in
 * `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`); `honoredLimits` advertises which `SandboxLimits`
 * caps the kernel actually enforces (the FR-009 partial-honor clarification's shipped provisional
 * default, routed to Governance).
 */

import type { SandboxLimits } from "@ever-zero/core";
import type { AgentosMode } from "./host.js";

/** The per-backend provider token this plugin binds (mirrors `ever.sandbox.vercel`). */
export const SERVER_SANDBOX_AGENTOS_TOKEN_ID = "ever.sandbox.agentos" as const;

/** The `sandbox:` selection id a user writes in `ever.yml` to make AgentOS the active backend. */
export const AGENTOS_SELECTION_ID = "agentos" as const;

/** The BY-NAME managed-mode access-token name (the DEFAULT name; a value NEVER appears anywhere). */
export const AGENTOS_MANAGED_TOKEN_NAME = "AGENTOS_TOKEN" as const;

/**
 * The static descriptor `@ever-zero/plugin-sandbox-agentos` exposes (NFR-007) — every field readable
 * from static data, no plugin execution (§73.2).
 */
export interface AgentosSandboxDescriptor {
  /** The `sandbox:` selection value — `'agentos'`. */
  readonly selectionId: "agentos";
  /** The active-provider token id it binds — always `'ever.sandbox'`. */
  readonly providesToken: "ever.sandbox";
  /** The per-backend token id — `'ever.sandbox.agentos'`. */
  readonly backendToken: "ever.sandbox.agentos";
  /** The reported `ServerSandboxBackend` — `'agentos'`. */
  readonly backend: "agentos";
  /** OSS (Apache-2.0): `false`. AgentOS is NOT a commercial opt-in (FR-007, NFR-003). */
  readonly commercial: false;
  /** 053 enumeration metadata: the sandbox IS a plugin (FR-017). */
  readonly category: "sandbox";
  readonly kind: "provider";
  readonly selectionKey: "sandbox";
  /** The supported modes; the DEFAULT is `'self-hosted'` (creds-free, net-free). */
  readonly modes: readonly AgentosMode[];
  /** Per-mode least-privilege needs (BY NAME; self-hosted = none). */
  readonly needs: {
    readonly selfHosted: { readonly net?: readonly never[]; readonly secrets?: readonly never[] };
    readonly managed: { readonly net: readonly string[]; readonly secrets: readonly string[] };
  };
  /** Which {@link SandboxLimits} caps the AgentOS kernel actually honors (FR-009 clarification). */
  readonly honoredLimits: ReadonlyArray<keyof SandboxLimits>;
}

/** The concrete descriptor for `@ever-zero/plugin-sandbox-agentos` (NFR-007). */
export const AGENTOS_SANDBOX_DESCRIPTOR: AgentosSandboxDescriptor = Object.freeze({
  selectionId: AGENTOS_SELECTION_ID,
  providesToken: "ever.sandbox",
  backendToken: SERVER_SANDBOX_AGENTOS_TOKEN_ID,
  backend: "agentos",
  commercial: false,
  category: "sandbox",
  kind: "provider",
  selectionKey: "sandbox",
  modes: Object.freeze(["self-hosted", "managed"] as const),
  needs: Object.freeze({
    // Self-hosted DEFAULT: the in-process kernel needs NOTHING — no net, no secrets (NFR-003).
    selfHosted: Object.freeze({}),
    // Managed opt-in: the (non-secret) host + the access token BY NAME ONLY (NFR-002). The host
    // placeholder is replaced by the deployment's configured managed host.
    managed: Object.freeze({
      net: Object.freeze(["<agentos-managed-host>"]),
      secrets: Object.freeze([AGENTOS_MANAGED_TOKEN_NAME]),
    }),
  }),
  // The AgentOS VM kernel bounds wall-clock, memory, cpu AND output — more than the in-process
  // node:vm substrate (timeoutMs + maxOutputBytes only). Advertised so a host sees which caps a
  // supplied SandboxLimits will actually be enforced by (FR-009).
  honoredLimits: Object.freeze(["timeoutMs", "memoryMb", "cpuMs", "maxOutputBytes"] as const),
}) as AgentosSandboxDescriptor;

/**
 * The `ever` manifest block this package ships in `package.json` (FR-017; the 053 enrichment
 * fields). Exported as data so tests + hosts can assert the STATIC manifest matches the
 * descriptor without re-reading package.json. The DEFAULT self-hosted mode carries NO
 * `net`/`secrets` (creds-free, net-free); the managed opt-in documents them BY NAME on the
 * descriptor above — never in this default block.
 */
export const AGENTOS_MANIFEST = Object.freeze({
  name: "@ever-zero/plugin-sandbox-agentos",
  provides: Object.freeze(["ever.sandbox"] as const),
  category: "sandbox",
  kind: "provider",
  selectionKey: "sandbox",
  needs: Object.freeze({}),
} as const);
