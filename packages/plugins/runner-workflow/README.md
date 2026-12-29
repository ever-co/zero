# @ever-zero/plugin-runner-workflow

An optional durable runner for `task` and `rebake` jobs (§69, 055). It wraps the Workflow SDK's public server API. The host chooses the execution world and owns the reviewed workflow. The native `process` runner remains the default.

## Bind a host

Install the plugin in a service with a Workflow SDK build integration and working queue routes. Compile the workflow with the service. In the **host**, pass the plugin returned here to the kernel.

```ts
import { createWorkflowRunnerPlugin } from "@ever-zero/plugin-runner-workflow";
import { runJob } from "./workflows/job.js";

const runner = createWorkflowRunnerPlugin({
  entry: runJob,
  canAccess: (runId, operation) => grants.allows(currentPrincipal(), runId, operation),
});
```

The entry can also be the SDK's compiled `{ workflowId }` metadata supplied by the host. A reviewed function takes a single `DurableJobSpec`. Resolve the data repo by reference. Allow only content-free parameters and secret names in job payloads. Validate input, authorize all effects and make retries safe in the worker. The data repo only selects the token.

```yaml
runner: workflow
```

An installed plugin without a bound entry reports `DurableNotProvisionedError` on start. Neither a module path nor code in project data can bind an entry. Use one deployment and world per host process. The SDK owns world initialization and authentication.

| Host setting for `WORKFLOW_TARGET_WORLD` | Operator setup |
|---|---|
| `local` | Set `WORKFLOW_LOCAL_DATA_DIR` to a persistent directory outside facts. Run the application queue routes. Keep queue authentication enabled. |
| `@workflow/world-postgres` | Install the world in the host, configure `WORKFLOW_POSTGRES_URL` by name and provision the schema separately. Grant access only to the configured database and worker routes. |
| `vercel` | Use the managed world in a deployment with its runtime identity, `VERCEL_DEPLOYMENT_ID` and project scope. |

The default adapter rejects unspecified or arbitrary module targets. An embedding can inject a `WorkflowApi` for another host-configured world. See [Local World](https://workflow-sdk.dev/worlds/local), [Postgres World](https://workflow-sdk.dev/worlds/postgres) and [deployment](https://workflow-sdk.dev/docs/deploying).

## Ownership and lifecycle

A start receipt contains only the run ID and initial state. Record that ID under the authorized tenant and principal before sharing it. Supply `canAccess` to authorize every status, attach and end operation, including after a worker restart. Without this callback a provider instance only recognizes jobs it started. That fallback is for a single trust domain. A run ID alone is never authorization for a network request.

Poll status before attaching. Pending and unfamiliar states are unready. Running jobs can be attached. Completed, failed and cancelled jobs report completed, crashed and closed respectively. Explicit end asks the SDK to cancel active work. A requested reason cannot manufacture a successful result. A transport failure or viewer disconnect leaves the job running.

## Message contract

- A worker step publishes `DurableMessage` frames on the `ever-zero.output.v1` namespace through `getWritable` from `workflow`. Only the worker should close the stream. Release a writer after each append.
- Viewer input goes to `ever-zero.input.v1`. A worker step that consumes input reads `getRun(runId).getReadable({ namespace: "ever-zero.input.v1", startIndex })` from `workflow/api`. Read one bounded batch, cancel the reader and persist the next absolute index. Do not keep a step blocked for human feedback. Use a workflow hook for a long wait.
- Frames carry `Uint8Array` bytes or named events. Keep payloads untrusted through the policy gate. The adapter does not host a PTY or execute output.
- The provider's `attach(id, startIndex)` starts at zero by default. Subscribe with `onMessage` and `onClose`. Save `channel.cursor` for reconnect and call `dispose()` on viewer disconnect. Use `sendAsync` when the caller needs an append acknowledgement. Writes are serialized per viewer. Ambiguous writes are never replayed automatically.
- End of the output stream does not prove a job ended. The channel checks durable status and drains available chunks at termination. A broken transport closes the viewer and reports the operation through optional `channel.onTransportError`. Recheck job status independently.

[Stream lifecycle](https://workflow-sdk.dev/docs/foundations/streaming) · [Run API](https://workflow-sdk.dev/docs/api-reference/workflow-api/get-run)

## Verification

```sh
pnpm --filter @ever-zero/plugin-runner-workflow... build
pnpm --filter @ever-zero/plugin-runner-workflow typecheck
pnpm --filter @ever-zero/plugin-runner-workflow test
```

The tests cover kernel selection, ownership, cancellation and reconnection. The isolated Local World test uses the installed SDK without a remote account. Queue dispatch alone is intercepted. The test persists and transitions a run, exchanges typed messages and cancels it. A deployed worker and external queue delivery require a separate host smoke test.
