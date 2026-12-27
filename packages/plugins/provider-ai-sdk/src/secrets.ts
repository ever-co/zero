/**
 * @ever-zero/provider-ai-sdk · secrets.ts — the secrets-by-name boundary (FR-009, NFR-005, §73.2).
 *
 * The gateway credential is referenced BY NAME (`config.secretRef`) and resolved LAZILY through
 * an injected secrets-provider handle — never read from `ever.yml` / `AgentConfig`. The adapter
 * declares a LEAST-PRIVILEGE `needs` descriptor (the gateway network host + the named secret);
 * the kernel grants only those (Constitution Principle 9).
 *
 * This module owns no secrets-provider implementation — that is a host integration (env/vault/
 * KMS). It mirrors the kernel's `SecretHandle` shape structurally so the kernel-supplied handle
 * satisfies it without a runtime import of @ever-zero/kernel.
 */

import type { AgentConfig } from "./config.js";

/** The gateway host the adapter talks to (the only network egress it `needs`). */
export const GATEWAY_HOST = "ai-gateway.vercel.sh";

/**
 * A live, by-name handle to ONE secret. Structurally identical to @ever-zero/kernel's `SecretHandle`
 * — the kernel passes its handle straight in. Resolution is lazy; the value never touches config.
 */
export interface SecretHandle {
  readonly name: string;
  resolve(): Promise<string | undefined>;
}

/**
 * The least-privilege resource needs this plugin declares (FR-009, NFR-005). The kernel reads
 * this off the manifest and grants exactly: egress to the gateway host + the one named secret.
 */
export interface AgentNeeds {
  /** Network hosts the adapter may reach — hosted-first, gateway only. */
  net: readonly string[];
  /** Secret NAMES the adapter may resolve — exactly the configured `secretRef`. */
  secrets: readonly string[];
}

/** Build the least-privilege `needs` descriptor for a given config (gateway host + secretRef). */
export function needsFor(config: AgentConfig): AgentNeeds {
  return { net: [GATEWAY_HOST], secrets: [config.secretRef] };
}

/**
 * Resolve the gateway credential BY NAME through the injected handle. Returns `undefined` when
 * the handle denies it (undeclared / not present) — callers MUST treat a missing credential as a
 * boot/config error, never fabricate one. The value is read here and nowhere else (FR-009).
 *
 * An empty / whitespace-only resolution is treated as ABSENT (returns `undefined`): a blank env var
 * is a misconfiguration, not a usable key — surfacing it as `undefined` lets the gateway fall back
 * to ambient/OIDC resolution rather than sending an empty Bearer token (defense-in-depth, NFR-005).
 */
export async function resolveGatewayKey(handle: SecretHandle): Promise<string | undefined> {
  const value = await handle.resolve();
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Guard: assert no secret VALUE leaked into the config surface. `parseAgentConfig` already
 * rejects an inlined value in `secretRef`; this is a belt-and-braces check usable at boot.
 */
export function assertNoInlineSecret(config: AgentConfig): void {
  // `secretRef` is the ONLY credential field; it is a name (enforced in config.ts). There is no
  // field on AgentConfig that carries a value, so a leaked value is structurally impossible here.
  // Kept as an explicit invariant the conformance suite can assert against (data-model §5 rule).
  if (config.secretRef.length === 0) {
    throw new Error("agent.secretRef is required (the gateway credential NAME) — FR-009");
  }
}
