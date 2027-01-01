# @ever-zero/plugin-agent-delegation

A host library for a private tree of subagents. A child receives one text prompt and an explicit set of tools. The parent decides whether to use the result. Creating a dispatcher registers no public endpoints or global state.

## Open one dispatcher per authenticated run

Install this optional package in the host. Resolve the root from the trusted request context and reuse the same dispatcher throughout the run. The example uses host-owned authentication, tools, policy and an isolated `AgentProvider` factory.

```ts
import { createDelegation, localExecutor } from "@ever-zero/plugin-agent-delegation";

const tree = await createDelegation(async () => {
  const identity = await authenticateRun(request);
  if (!identity) return undefined;
  return {
    root: identity, // application, tenant, principal, runId
    signal: request.signal,
    steps: 12, cost: 120, maxDepth: 2, deadline: Date.now() + 30_000,
    tools: { search: tenantSearch(identity) },
    gate: policyGateFor(identity),
    agents: {
      reviewer: {
        executor: localExecutor((grant, children) => privateAgent(grant, children)),
        tools: ["search"], delegates: ["summarizer"],
        maxSteps: 4, costPerStep: 10,
      },
      summarizer: {
        executor: localExecutor(grant => privateAgent(grant)),
        tools: [], maxSteps: 2, costPerStep: 5,
      },
    },
  };
});

try {
  const draft = tree.start({ agent: "summarizer", prompt: excerpt });
  const review = await tree.run({ agent: "reviewer", prompt: question, tools: ["search"] });
  const summary = await draft.result;
  // Both are Untrusted<PlanNode>. Validate against the host schema and clear §58 before use.
  await validateForParent(review, summary);
} finally {
  tree.cancel();
}
```

All names in the roster are available to the root. A local child factory can bind `children.run` or `children.start` to an approved operation. Only names allowed by the parent and the current agent's `delegates` list are available. A missing list means a leaf. Tools are also intersected at every level. Omitting `tools` from a request gives the child no tools. Executable tools recheck the authenticated root's live policy gate before each call. Normal input validation and effect-specific checks still belong to the host tool.

Use a fresh agent with isolated instructions and no ambient history, tools or memory. Only the explicit text is passed as a prompt. Identity and grant data are private control inputs to the trusted factory. Never serialize the grant, execution handle or dispatcher into model input. The output contains only a detached copy of the plan. No schema, transcript or error details are published.

## Use a service runtime

Change only the executor. The existing `RuntimeProvider` must be booted and attached by the host. Supply an authenticated binding for each private child session.

```ts
import { serviceExecutor } from "@ever-zero/plugin-agent-delegation";

const executeReview = serviceExecutor(runtime, async (grant, signal) => {
  // Host code verifies the service and current session policy out of band.
  const session = await trustedSessions.openAndVerify(grant, signal);
  if (!session) return undefined;
  return {
    handle: session.runtimeHandle,
    accepted: session.confirmedGrant,
    enforces: session.verifiedControls,
  };
});
```

The service session must confirm the exact application, tenant, principal, root run, child ID, agent, depth, ordered tool list, step and cost ceilings and absolute deadline. An ordinary service handle alone conveys no grant. The adapter checks every field and requires all six controls to be true before resolving the request facet.

| Control | Required behavior |
|---|---|
| `privateSession` | Bind the returned handle to this invocation and isolate history and output. |
| `gatedTools` | Expose only the granted tool names. Route calls through the supplied gated functions. Deny ambient and direct tools. |
| `stepLimit` | Enforce the supplied `stepCount` stop condition in the actual loop. |
| `costLimit` | Enforce the reserved maximum for all model, tool and retry charges. |
| `deadline` | Enforce the absolute cutoff even if a transport disconnects. |
| `cancellation` | Relay aborts to remote work and release the session when the signal ends. |

The binding is trusted host code. Verify it against an authenticated, operator-approved deployment and a session-specific policy receipt. Never echo requested permissions or accept capability assertions from an unverified endpoint. A generic JSON bridge that silently drops functions, stop conditions or cancellation cannot satisfy this contract. The service adapter is a leaf. It never sends a child dispatcher to the service.

## Limits and failure behavior

- Choose a conservative integer `costPerStep` that covers the most expensive allowed step. Admission consumes `steps × costPerStep` and the selected step count before any asynchronous dispatch. `steps` defaults to the agent's maximum. There are no refunds. `tree.remaining()` returns a snapshot. These are reservations, not provider billing telemetry.
- By default a root is one in-memory authority. Use a shared journal for multi-process coordination. Local executors must enforce their actual provider ceilings and honor the abort signal. Cancellation cannot reverse an effect already committed.
- The first child has depth one. All branches inherit the same deadline, up to 2,147,483,647 ms ahead. A caller signal can cancel an individual `run` or `start`. A background handle also has `cancel()`. Parent exit closes nested branches. End the root when the authenticated operation ends.
- `start` throws admission failures synchronously. `run` and `result` reject with a typed `DelegationError`. A background result can be joined later. Only the private handle delivers the generated plan.

## Use multiple workers

All workers need the same authenticated root, absolute deadline, limits and policy version. Update the version whenever the meaning of any grant, executor or price changes. An existing run rejects a changed version. Use identifiers supplied by the host. A task identifier never grants access by itself.

```ts
import { DatabaseSync } from "node:sqlite";
import { createDelegation, sqliteTaskJournal } from "@ever-zero/plugin-agent-delegation";

using db = new DatabaseSync(privateDatabasePath, { timeout: 5000 });
const dispatch = await createDelegation(resolveTrustedRun, sqliteTaskJournal(db, "review-v1"));
const job = dispatch.assign(assignmentId, { agent: "reviewer", prompt: excerpt, tools: ["search"] });
await validateForParent(await job.result);
```

A duplicate assignment throws before invoking the executor. Read `dispatch.tasks.assignment(assignmentId)` or `dispatch.tasks.inspect(job.id)` for the private status. Each trusted executor can call `invocation.report?.(percent)` from 0 to 99. Successful completion sets 100. Use `dispatch.tasks.cancel(id)` for a subtree or `dispatch.cancel()` for all workers. The executor receives a local abort signal when the worker observes remote cancellation. A synchronous status check fences each tool and result. Keep the connection open until the worker has joined all its children.

A separate authenticated relay may drain terminal notices. Obtain the same immutable limits from the host. The journal's `open` method also permits inspection and settlement after expiry. Only trusted operators should have this handle. A run deadline blocks new work.

```ts
const monitor = sqliteTaskJournal(db, "review-v1").open(limits);
const delivered = await monitor.publishOne(async ({ key, childId }) => {
  await queue.publish({ kind: "task", ref: childId, key });
});
```

Each call claims at most one notice for 30 seconds. A failed or expired publication can be retried with the same key. Require the destination to deduplicate. Check authorization at publication and consumption. A crashed worker may have committed an effect. Use `monitor.abandon(id)` to mark uncertain work indeterminate after operator review. Never refund a reservation or resend that assignment automatically. Store all database files in private local storage with working SQLite locks. Use a different `TaskJournal` implementation when workers cannot share local storage.

## Verify

```sh
pnpm --filter @ever-zero/plugin-agent-delegation... build
pnpm --filter @ever-zero/plugin-agent-delegation typecheck
pnpm --filter @ever-zero/plugin-agent-delegation test
```

The offline suite uses real core types and injected agent and service facets. Deployment-specific session authentication and control enforcement require a separate host integration test. [Spec 060](../../../docs/specs/060-agent-delegation/spec.md)

Use [routeAssignment](../../../docs/specs/060-agent-delegation/routing.md) to choose among approved agents and recover the original assignment without executing it again. A repeated key can only return task metadata. The host reauthorizes the menu before each request.
