# Keep private files between turns

Choose `host/sandbox-session/daytona` for a file workspace that can stop between turns. Use the same [placement journal](./journal.md) as the other session drivers. This TypeScript adapter binds the optional [Daytona provider](https://www.daytona.io/docs/en/persistence/) and the installed [SDK](https://www.daytona.io/docs/en/typescript-sdk/sandbox/). Choose the existing single-job provider for gate-cleared JavaScript execution. A private file grant does not include shell access.

## Host contract

- **FR-007.** Select an approved CPU-only Linux template, a dedicated organization and a stable account binding. Require private ports, strict blocked networking, no attached volumes, no linked sandbox, no accelerator and a finite expiry. Check the returned policy and exact owner before admitting a client and again after starting a stopped instance. A mismatched account, template or machine must not receive files or stop requests.
- **FR-008.** Name each placement by its generation. Resolve uncertain creation by that exact name and verify its ownership labels. Resume only by the pinned machine ID. Never allocate a replacement on a failed lookup. Use a disposable build instance for preparing a cold filesystem snapshot. Keep user data out of templates. Stop releases compute. Final release closes the journal entry and stops compute. The provider retains the files until the configured wall-clock expiry. A stop does not reset that timer.
- **FR-009.** Allow bounded workspace file reads and writes. Limit access to the private workspace. Reject shell commands, unrestricted paths and recursive removal. Close the local client on disconnect. Keep authentication data and provider errors out of the application response.

## Bind the adapter

```ts
import { sqlitePlacements } from "@ever-zero/sandbox-hosted/sessions"
import { createDaytonaSessions } from "@ever-zero/plugin-sandbox-daytona/sessions"

const files = createDaytonaSessions(sqlitePlacements(db), {
  account: "editorial",
  organizationId,
  baseTemplate: "approved-reader",
  secrets,
  idleMinutes: 5,
  lifetimeMinutes: 120,
})

const placement = await files.open(owner, { kind: "start" })
try {
  await placement.connection.writeFiles({
    files: [{ path: "note.txt", content: new TextEncoder().encode("private draft") }],
  })
} finally {
  await placement.connection.close()
}
await files.idle(owner, placement.generation)
```

Store the generation with the authenticated session. The first claim records the selected template, including the default. Changing the default affects future placements only. To resume, pass `{ kind: "resume", generation }`. On authorized final release call `files.end(owner, generation)`. Do not reuse session IDs. Bind `DAYTONA_API_KEY` by name. Set `DAYTONA_STRICT_NETWORK` to `true` only after verifying that the account enforces complete egress denial. Bind one account alias to one organization and deployment policy. Changing either requires a different alias. The API key must have access only to that organization.

Select a reviewed template with a private, writable `/workspace` directory and no symlinks, background jobs or credentials. Pass only simple relative names or absolute paths under that root. Limit a write batch to 1,024 files and 8 MiB total. Streaming reads stop at 8 MiB. A multi-file write is not atomic. A timeout does not imply that a remote write failed. Inspect the files before retrying. Treat every file as untrusted data. Do not mix other clients with different privileges in the same machine.

Use `files.prepare(seed)` to create a named filesystem snapshot if your deployment needs one. A seed receives the same file-only connection. A Linux VM stops before the cold snapshot. A container stops after the snapshot. The host allows 90 seconds per lifecycle operation by default. Use a long-running Node server for this adapter because the SDK's streaming file methods require it. Its temporary instance has a short fixed lifetime. Track template retention separately from workspace expiry. Snapshot names must never be reassigned to other images.

## Before live use

The local suite checks the installed SDK interface with a simulated account. Confirm name uniqueness, response fields, cold snapshot compatibility, isolation and expiry against a private test organization before selecting this driver. Exercise an interrupted create, a second worker, a refused network request, restart and final release. Check retained storage costs and confirm expiry separately. A remote control-plane deadline can elapse while the service is still processing the request. Keep the reservation until it can be reconciled.
