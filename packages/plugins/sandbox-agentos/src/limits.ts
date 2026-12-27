/**
 * Resource-limit mapping — `hardTimeoutMs` + the OPTIONAL @ever-zero/core `SandboxLimits` → the AgentOS
 * kernel's per-session limits (054-server-sandbox-providers FR-009/FR-010, NFR-009).
 * @ever-zero/plugin-sandbox-agentos · src/limits.ts
 *
 * The existing `SandboxLimits` contract rule (`@ever-zero/core` `policy/sandbox.ts`): a backend honors
 * as many caps as its substrate supports and IGNORES the rest; a run that BREACHES a honored cap
 * is reported `terminated` — reported, never trusted (§58.2). The AgentOS VM kernel honors MORE of
 * them than the in-process `node:vm` substrate can (memory/cpu on top of wall-clock/output); which
 * caps are honored is advertised on the manifest descriptor's `honoredLimits`
 * (`AGENTOS_SANDBOX_DESCRIPTOR`, ./manifest.ts — the FR-009 partial-honor clarification's shipped
 * provisional default). Pure + unit-testable without any SDK.
 */

import type { SandboxLimits } from "@ever-zero/core";

/** The AgentOS per-session resource limits this host maps the seam inputs onto (FR-009). */
export interface AgentosKernelLimits {
  /** Hard WALL-CLOCK deadline (ms) — from `limits.timeoutMs ?? hardTimeoutMs`, floored at 1ms. */
  readonly wallMs: number;
  /** Memory ceiling (MiB) — from `limits.memoryMb` (the kernel can bound memory; `node:vm` cannot). */
  readonly memoryMb?: number;
  /** CPU-time ceiling (ms) — from `limits.cpuMs` (honored where the kernel substrate exposes it). */
  readonly cpuMs?: number;
  /** Output byte cap — from `limits.maxOutputBytes`; a run that emits more is `terminated`. */
  readonly maxOutputBytes?: number;
}

/**
 * Map `hardTimeoutMs` + the OPTIONAL {@link SandboxLimits} onto {@link AgentosKernelLimits}
 * (FR-009). The effective wall deadline is `limits.timeoutMs ?? hardTimeoutMs` — `timeoutMs`, when
 * set, OVERRIDES the seam's `hardTimeoutMs` (mirroring the `node:vm` default's
 * `effectiveTimeoutMs`), floored at 1ms so the kernel always gets a positive deadline. The
 * memory/cpu/output caps pass through ONLY when present, so an existing caller that supplies no
 * `limits` gets byte-for-byte the prior hard-timeout-only behavior (additive).
 */
export function toAgentosLimits(hardTimeoutMs: number, limits?: SandboxLimits): AgentosKernelLimits {
  const raw = limits?.timeoutMs ?? hardTimeoutMs;
  return {
    wallMs: Math.max(1, Math.floor(raw)),
    ...(limits?.memoryMb !== undefined ? { memoryMb: limits.memoryMb } : {}),
    ...(limits?.cpuMs !== undefined ? { cpuMs: limits.cpuMs } : {}),
    ...(limits?.maxOutputBytes !== undefined ? { maxOutputBytes: limits.maxOutputBytes } : {}),
  };
}
