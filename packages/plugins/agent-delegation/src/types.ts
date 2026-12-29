/** 060 · Host-owned admission policy. Only ChildRequest is supplied by the caller. */
import type { TaskMonitor } from "./board.js";
import type { GenOpts, Output, PlanNode, PolicyGateHook, ToolSet, Untrusted } from "@ever-zero/core";

export interface RootIdentity {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
  readonly runId: string;
}

export interface AgentPolicy {
  readonly executor: DelegationExecutor;
  readonly tools: readonly string[];
  /** Allowed direct descendants. A leaf grants no further delegation. */
  readonly delegates?: readonly string[];
  readonly maxSteps: number;
  /** Reviewed upper bound per model step, in the host's integer accounting units. */
  readonly costPerStep: number;
}

export interface RootGrant {
  readonly root: RootIdentity;
  readonly agents: Readonly<Record<string, AgentPolicy>>;
  readonly tools: ToolSet;
  readonly gate: PolicyGateHook;
  readonly steps: number;
  readonly cost: number;
  readonly maxDepth: number;
  /** Absolute Unix time in milliseconds. */
  readonly deadline: number;
  readonly signal?: AbortSignal;
}

export interface ChildRequest {
  readonly agent: string;
  readonly prompt: string;
  readonly tools?: readonly string[];
  readonly steps?: number;
}

export interface ChildGrant {
  readonly root: RootIdentity;
  readonly childId: string;
  readonly agent: string;
  readonly tools: readonly string[];
  readonly depth: number;
  readonly steps: number;
  readonly cost: number;
  readonly deadline: number;
}

export type ChildResult = Untrusted<PlanNode>;

export interface BackgroundChild {
  readonly id?: string;
  readonly result: Promise<ChildResult>;
  cancel(): void;
}

export interface DelegationScope {
  run(request: ChildRequest, signal?: AbortSignal): Promise<ChildResult>;
  start(request: ChildRequest, signal?: AbortSignal): BackgroundChild;
}

export interface Delegation extends DelegationScope {
  remaining(): Readonly<{ steps: number; cost: number }>;
  cancel(): void;
}

export interface SharedDelegation extends Delegation {
  readonly tasks: TaskMonitor;
  /** A host-owned assignment key can be admitted only once per root. */
  assign(key: string, request: ChildRequest, signal?: AbortSignal): BackgroundChild & { readonly id: string };
}

export interface Invocation {
  readonly report?: (percent: number) => void;
  readonly grant: ChildGrant;
  readonly children: DelegationScope;
  readonly prompt: string;
  readonly options: Required<Pick<GenOpts, "signal" | "tools" | "stopWhen">>;
}

/** A trusted executor enforces the full grant and must never add ambient tools or history. */
export type DelegationExecutor = (call: Invocation) => Promise<Output>;

export type Denial = "unauthenticated" | "grant" | "depth" | "budget" | "deadline" |
  "cancelled" | "incompatible" | "duplicate" | "execution" | "output";

export class DelegationError extends Error {
  constructor(readonly code: Denial) {
    super(`Agent delegation failed (${code}).`);
    this.name = "DelegationError";
  }
}
