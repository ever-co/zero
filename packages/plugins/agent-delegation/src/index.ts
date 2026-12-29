/** 060 · Private subagents share one root's tools, budget and lifetime. */
import { isOutputPayload, mapUntrusted, stepCountIs } from "@ever-zero/core";
import { names, narrowTools, positive, snapshot } from "./policy.js";
import {
  DelegationError, type BackgroundChild, type ChildGrant, type ChildRequest, type ChildResult,
  type Delegation, type DelegationScope, type RootGrant,
} from "./types.js";

export * from "./types.js";
export { localExecutor, serviceExecutor, type ServiceBinding } from "./executors.js";

/** Even a non-cooperative executor must not keep the caller waiting or publish a late result. */
async function interruptible<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  let interrupt!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    interrupt = () => reject(new DelegationError("cancelled"));
    signal.addEventListener("abort", interrupt, { once: true });
  });
  try {
    return await Promise.race([aborted, work()]);
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
}

/** Open once at a trusted run boundary. Never derive the resolver from a child request. */
export async function createDelegation(
  authenticate: () => Promise<RootGrant | undefined>,
): Promise<Delegation> {
  const grant = await Promise.resolve().then(authenticate).catch(() => undefined);
  if (!grant) throw new DelegationError("unauthenticated");
  const { root, roster, approved, deadline, maxDepth, signal, gate, remaining } = snapshot(grant);
  const owner = new AbortController();
  const rootSignal = signal ? AbortSignal.any([owner.signal, signal]) : owner.signal;
  const check = (s: AbortSignal) => {
    if (Date.now() >= deadline) throw new DelegationError("deadline");
    if (s.aborted) throw new DelegationError("cancelled");
  };
  check(rootSignal);
  // A larger delay would overflow the platform timer and fire immediately.
  if (deadline - Date.now() > 2_147_483_647) throw new DelegationError("deadline");

  function scope(
    parent: AbortSignal, depth: number, agents: Set<string>, tools: Set<string>,
  ): DelegationScope {
    function start(request: ChildRequest, caller?: AbortSignal): BackgroundChild {
      check(parent);
      if (caller) check(caller);
      const { agent, prompt } = request;
      const policy = roster.get(agent);
      if (!policy || !agents.has(agent) || typeof prompt !== "string") throw new DelegationError("grant");
      if (depth > maxDepth) throw new DelegationError("depth");
      const executor = policy.executor;
      const selected = names(request.tools ?? []);
      if (selected.some(key => !tools.has(key) || !policy.tools.includes(key))) {
        throw new DelegationError("grant");
      }
      const steps = request.steps ?? policy.maxSteps;
      const cost = steps * policy.costPerStep;
      if (!positive(steps) || steps > policy.maxSteps || !positive(cost) ||
          steps > remaining.steps || cost > remaining.cost) throw new DelegationError("budget");
      const controller = new AbortController();
      const active = AbortSignal.any(caller ? [parent, controller.signal, caller] : [parent, controller.signal]);
      check(active);
      const child: ChildGrant = Object.freeze({
        root, childId: crypto.randomUUID(), agent, tools: selected, depth, steps, cost, deadline,
      });
      // One synchronous reservation across siblings and descendants. A failed or cancelled
      // attempt can still incur charges, so only rejected admissions avoid the reservation.
      remaining.steps -= steps;
      remaining.cost -= cost;
      const children = scope(active, depth + 1,
        new Set(policy.delegates?.filter(id => agents.has(id))), new Set(selected));
      const cancel = () => controller.abort();
      const timer = setTimeout(cancel, deadline - Date.now());
      timer.unref?.();

      async function invoke(): Promise<ChildResult> {
        try {
          const output = await interruptible(active, () => {
            check(active);
            return executor({
              grant: child, prompt, children,
              options: Object.freeze({
                signal: active,
                tools: narrowTools(approved, selected, gate, () => check(active)),
                stopWhen: Object.freeze(stepCountIs(steps)),
              }),
            });
          });
          check(active);
          if (!isOutputPayload(output)) throw new DelegationError("output");
          const result = mapUntrusted(output, value => structuredClone(value.plan));
          check(active);
          return result;
        } catch (error) {
          check(active);
          if (error instanceof DelegationError) throw error;
          throw new DelegationError("execution");
        } finally {
          clearTimeout(timer);
          cancel(); // Revoke retained tools and cancel any descendants on every exit.
        }
      }

      const result = invoke();
      // Background failure remains observable by its owner, even if they join later.
      void result.catch(() => undefined);
      return Object.freeze({ result, cancel });
    }
    return Object.freeze({
      start,
      async run(request: ChildRequest, caller?: AbortSignal) {
        return start(request, caller).result;
      },
    });
  }

  return Object.freeze({
    ...scope(rootSignal, 1, new Set(roster.keys()), new Set(Object.keys(approved))),
    remaining: () => ({ ...remaining }),
    cancel: () => owner.abort(),
  });
}
