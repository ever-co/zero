/** 060 · Both executors use the agent seam. A service adds an explicit grant handshake. */
import type { AgentProvider, RuntimeHandle, RuntimeProvider } from "@ever-zero/core";
import { DelegationError, type ChildGrant, type DelegationExecutor, type DelegationScope } from "./types.js";

// Timer delivery may lag while a provider prepares its agent or authenticates a session.
function ensureActive(grant: ChildGrant, signal: AbortSignal): void {
  signal.throwIfAborted();
  if (Date.now() >= grant.deadline) throw new DelegationError("deadline");
}

/** Prepare a private agent for this invocation. Its only delegation capability is children. */
export function localExecutor(
  prepare: (grant: ChildGrant, children: DelegationScope) => AgentProvider,
): DelegationExecutor {
  return ({ grant, children, prompt, options }) => {
    const agent = prepare(grant, children);
    ensureActive(grant, options.signal);
    return agent.generate(prompt, options);
  };
}

export interface ServiceBinding {
  readonly handle: RuntimeHandle;
  /** The session's authenticated grant, confirmed by a trusted host adapter. */
  readonly accepted: ChildGrant;
  readonly enforces: {
    readonly privateSession: boolean;
    readonly gatedTools: boolean;
    readonly stepLimit: boolean;
    readonly costLimit: boolean;
    readonly deadline: boolean;
    readonly cancellation: boolean;
  };
}

function matches(expected: ChildGrant, bound: ChildGrant): boolean {
  const { application, tenant, principal, runId } = expected.root;
  return bound?.root?.application === application && bound.root.tenant === tenant &&
    bound.root.principal === principal && bound.root.runId === runId &&
    bound.childId === expected.childId && bound.agent === expected.agent &&
    bound.depth === expected.depth && bound.steps === expected.steps &&
    bound.cost === expected.cost && bound.deadline === expected.deadline &&
    Array.isArray(bound.tools) && bound.tools.length === expected.tools.length &&
    expected.tools.every((name, i) => bound.tools[i] === name);
}

/**
 * Use an already booted 035 service. The trusted binding verifies a specific session's
 * controls before its request facet sees any prompt. An ordinary runtime advertises
 * only request support, which is insufficient to delegate.
 */
export function serviceExecutor(
  runtime: Pick<RuntimeProvider, "requestFacet">,
  bind: (grant: ChildGrant, signal: AbortSignal) => Promise<ServiceBinding | undefined>,
): DelegationExecutor {
  return async ({ grant, prompt, options }) => {
    const session = await bind(grant, options.signal);
    ensureActive(grant, options.signal);
    const controls = session?.enforces;
    if (session?.handle?.kind !== "service" || !matches(grant, session.accepted) ||
        controls?.privateSession !== true || controls.gatedTools !== true ||
        controls.stepLimit !== true || controls.costLimit !== true ||
        controls.deadline !== true || controls.cancellation !== true) {
      throw new DelegationError("incompatible");
    }
    const agent = runtime.requestFacet(session.handle);
    ensureActive(grant, options.signal);
    return agent.generate(prompt, options);
  };
}
