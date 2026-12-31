# Managed calendar delivery

Keep a separate schedule provider for deployments where an external service supplies the timer. Local hosts can choose the [native scheduler](../059-agent-operations/schedules.md). The common boundary is delivery of a scoped queue job. A successful schedule mutation confirms a provider decision. It does not confirm that an agent ran or a page changed.

## Contract

- Resolve a verified application, tenant, principal and queue. Select a dedicated provider namespace for that scope and one host-selected destination. Use separate deployments for production and preview. Never accept a project, authentication token or network destination from a job.
- Bind edits to the saved provider ID and name. Require current authority for the exact change. Verify the provider still reports that identity and target before acting. Recheck current permissions after asynchronous lookups. Keep the target fixed across updates.
- Expose calendar and one-time timing, a bounded list and explicit read, update, pause, resume, invoke and retirement operations. The caller sees only validated metadata. Credentials, provider diagnostics and arbitrary payloads stay private. Use an opaque binding as the provider payload and resolve the real job from host state.
- Treat creation, update, invocation and removal as remote effects. A connection failure can leave the outcome unknown. Never retry a mutation automatically. Check the provider and the original approval before issuing a new request.
- A trusted queue adapter verifies delivery. Match namespace, source, ID, name and binding. Revalidate the original creator. Derive the operation from the saved schedule and execution ID. Keep the job kind and resource reference fixed in the host. A retry must reuse the operation ID. The destination queue and the ultimate effect still need their own receipts.

## Acceptance

Use an installed SDK with no deployment credentials and an isolated transport. Verify that a revoked caller cannot read or change schedules. Exercise a changed resource, wrong project, wrong queue, disabled schedule and uncertain mutation. Deliver the same accepted occurrence twice to a real local queue and observe a single effect. Repeat the lifecycle with a dedicated live project before activation.

## Bind a schedule and a consumer

A host can implement `ScheduleProvider` from `@ever-zero/queue/schedules` and deliver an authenticated `VerifiedOccurrence` to `bindScheduledRoute`. Implement `ScopedJobQueue.matchesScope` against the immutable scope of your queue. The SQLite and managed polling queues already implement it.

The optional [Vercel Schedules SDK](https://vercel.com/docs/schedules/sdk) provider uses the `/schedules` export of `@ever-zero/plugin-queue-vercel`. Install `@vercel/schedules` in that host. Supply an authorization function that can be called several times per operation, including just before each request. Resolve the token for the exact deployment. Network access to the management API is separate from queue access.

```ts
import { vercelSchedules, vercelScheduledRoute } from "@ever-zero/plugin-queue-vercel/schedules";
import { sqliteQueue } from "@ever-zero/queue/sqlite";

const queue = sqliteQueue(db, { scope, allow: authorizeQueue });
const calendar = vercelSchedules({
  scope, projectId, ownerId, topic: "calendar",
  allow: authorizeChange, secret: resolveDeploymentSecret,
});
const saved = await calendar.create({
  name: "opening", binding: "rev1",
  when: { kind: "cron", cron: "0 9 * * 1-5", timezone: "America/New_York" },
});
const route = { id: saved.id, name: saved.name, binding: "rev1", scope,
  job: { kind: "rebake" as const, ref: "page:home" } };
await storeApprovedRoute(route);
const admit = vercelScheduledRoute(route, queue, routeIsStillCurrent);
```

Persist the intent before creation and reconcile the ID with the stored route. The provider can start delivering immediately. Retry an authenticated occurrence if the route is still being saved. Rebuild the handler from the saved route when the worker restarts. Call `await admit(message)` inside an authenticated consumer on the dedicated topic. Verify the account, environment and topic in the consumer before passing the decoded message. Restrict publish access to the trusted producer. A matching message shape alone proves no identity. Acknowledge only after the application queue has accepted the handoff. Recheck access to the article or conversation in the final worker.

Use `list(limit, cursor)` for one page of metadata and `inspect(saved)` for the current state. Resolve the binding separately through `binding(saved)`. A calendar has five numeric fields with sets, ranges and steps. Leave either day of month or day of week unrestricted. Supply a local minute and named zone for a single occurrence, for example `{ kind: "once", at: "2028-02-29T09:00", timezone: "Europe/Paris" }`. The provider applies its own frequency and jitter limits.

Call `update(saved, patch)` to change the timing within its existing kind, rotate the binding or change jitter. Use `null` to remove jitter. Pause before changing a permanent activation to a temporary window. Use `resume(saved, until)` with a future Unix timestamp in milliseconds. Use `invoke(saved)` for an immediate occurrence. Keep route revisions unique. Revoke the local route before calling `retire(saved)` to prevent queued or delayed work from being admitted.

The hosted API addresses mutations by name. Identity checks before a write cannot atomically exclude a concurrent replacement. Serialize management by deployment, namespace and name across all writers. Avoid reusing names. On an `indeterminate` response, reconcile before another mutation. A missing invocation response alone cannot establish whether an occurrence ran.
