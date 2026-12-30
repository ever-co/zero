# Host a persistent workspace

Use this lifecycle for a private workspace that survives multiple turns. A build artifact seeds a new workspace. A placement represents a single live generation, including time spent suspended. A connection belongs to just one client. Use the existing [single-job adapters](../057-optional-integrations/guide.md) for a disposable checked artifact.

Use the optional [Daytona file workspace](./daytona.md) for private files across a stop and restart without granting shell access. Choose the E2B driver below when the application separately authorizes process execution.

## Independent TypeScript host

Install the shared journal and your chosen driver. The following example uses the optional E2B provider. The host supplies a private SQLite connection, a secret resolver and a scope from its authorization layer.

```ts
import type { DatabaseSync } from "node:sqlite";
import { sqlitePlacements, type SandboxOwner } from "@ever-zero/sandbox-hosted/sessions";
import { createE2BSessions, type E2BSessionsOptions } from "@ever-zero/plugin-sandbox-e2b/sessions";

export function workspaces(db: DatabaseSync, secrets: NonNullable<E2BSessionsOptions["secrets"]>) {
  return createE2BSessions(sqlitePlacements(db), {
    account: "editorial",
    secrets,
    timeoutMs: 300_000,
    pausedRetentionMs: 86_400_000,
  });
}

export async function inspect(
  host: ReturnType<typeof workspaces>, owner: SandboxOwner, generation: string,
) {
  const { connection } = await host.open(owner, { kind: "resume", generation });
  try {
    return await connection.readFile({ path: "notes.txt" });
  } finally {
    await connection.close();
  }
}
```

Open with `{ kind: "start" }` for a new owner. Save the returned generation privately before returning control to the caller. A concurrent native start can receive `busy`. Wait and retry against the same journal. Use `host.idle(owner, generation)` after the last client leaves and `host.end(owner, generation)` at authorized final release. An administrator can use a verified owner for recovery when the generation was never saved. Never reuse that installation and session identity for an unrelated user.

The provider uses its account's `E2B_API_KEY` on the host. A deployment must bind one account to each local key and isolate secrets from commands. The provider creates secure instances with denied traffic, private ports, a finite running timeout and paused retention. The control plane must confirm the required settings and ownership before a connection is exposed. Discrepancies block attachment. Suspension and final cleanup still check ownership. A prepared filesystem snapshot has its own lifecycle. Track it in the deployment and retire it under the project's artifact policy.

The adapter expects a Linux template with home directory `/home/user`. File operations support the workspace and the user's skill directory. A transfer is limited to 8 MiB and a write batch to 1,024 entries. Commands have 30 seconds, 1 MiB of standard input and 1 MiB of combined UTF-8 output. The file API checks paths lexically. A shell or a symbolic link can access other paths inside the guest. The VM provides isolation. Grant shell access only to authorized tools. Path validation alone cannot isolate mutually untrusted workloads inside a VM.

To change providers implement `SessionDriver` and pass it to `sandboxSessions(journal, driver)`. The driver must enforce denied egress, match ownership during lookup, attach and cleanup, apply independent remote deadlines and expire abandoned resources. Keep existing generations on their selected account until final release.

## Independent Rust host

Implement `ever_zero_agent::sandboxes::Driver` with the host's own client. Use a blocking worker whose transport enforces `Target::deadline`. Each connection must drop its handles without destroying stored files. The native coordinator checks the deadline before attaching and before committing. A blocked transport needs its own timeout. No JavaScript or managed account is required by the coordinator.

```rust
use ever_zero_agent::sandboxes::{manage, Driver, Failure, Journal, Owner, Request, Session};

fn reconnect<J: Journal, D: Driver>(
    db: &mut J, pool: &mut D, owner: &Owner<'_>, generation: &str,
) -> Result<Option<Session<D::Connection>>, Failure> {
    manage(db, pool, owner, Request::Resume(generation), 30_000)
}
```

Use `Request::Start(template)`, `Request::Idle(Some(generation))` and `Request::End(Some(generation))` with the same owner. With the optional `sqlite` feature, `SqlitePlacements::new(connection)` uses the [same rows](./journal.md) as TypeScript. Both workers need the same backend identity and compatible drivers to access the same physical instance. The Rust package ships the driver contract and coordinator. Its tests use an in-process fleet.

## Optional service binding

The Eve provider's [custom environment](https://eve.dev/docs/sandbox/custom-providers) uses the same TypeScript host. In a trusted service project, supply the already provisioned `sessions` and a host function that resolves the installation, tenant and principal for the owning session, including idle and end callbacks.

```ts
import { bindServiceSandbox } from "@ever-zero/plugin-runtime-eve/sandbox";
import { sessionEnvironment, type SessionHost } from "@ever-zero/plugin-runtime-eve/sessions";

export function bind(host: SessionHost) {
  const environment = sessionEnvironment(host, 300_000);
  return bindServiceSandbox({ backend: "custom", provision: () => environment });
}
```

Export the environment and selector as described in the [service guide](../069-agent-workspace/service.md). The selector requests denied networking. A nonempty build invokes the provider's resource callback on a separate guest before snapshotting. A shared child uses its parent's session ID. The service stores only the generation. A fresh template applies on the next new placement. Closing releases the client, stopping suspends compute and ending reclaims the owned guest. Enable `toolSessions: true` only with finite provider retention because keyed calls can close without a final end callback.

## Verify the installation

1. Build the selected packages and run the [local checks](./tasks.md). Use one private, lock-capable database for the installation. Separate ephemeral files on serverless workers cannot arbitrate a shared allocation.
2. In an approved temporary project, verify the provider's network policy, account identity and retention limits. Provision a disposable build and a session, write an innocuous marker, suspend, reconnect from another worker and check the marker.
3. Revoke the grant, confirm the guest is released and account for any retained snapshots. Verify the provider's usage record before allowing private workloads. Local fixtures do not establish remote isolation, billing behavior or retention.
