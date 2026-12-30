# Routing a private assignment

060 FR-011–013

A support application can give each approved specialist a separate model, tool grant and price ceiling. The host resolves a roster per request from the authenticated account and its current release settings. A route can narrow that roster. It cannot grant an agent, an endpoint or a credential. A session configured for one deployment never opens another deployment's board.

## Admission

- **FR-011** Accept one to 64 distinct named candidates with nonempty, host-authored descriptions. The selector only receives these descriptions and the private question. The host decides whether it may disclose either to a model. Select the sole candidate directly. When several are available, require an explicit choice from this set. A changed roster, missing selection, denial or selector failure never falls through to another model. The board remains authoritative for admission, cost, depth and tools.
- **FR-012** Resolve an authenticated assignment key before invoking a selector. A key represents exactly one immutable work item in that root. Read its prior placement only if the caller still has access to that agent. Return progress or the terminal status without issuing another prompt or charging another reservation. Never retain the prompt, private answer or selector output in the routing table. An abandoned, failed, cancelled or expired task stays terminal. Multiple workers can race a choice. Only one reservation is allowed. A selector with external effects needs its own idempotency key and budget.
- **FR-013** An optional service project can bind its own resumable delegation tool dynamically, scoped to a verified root session. It can expose a copy of the active agent, an explicit model menu, or a router for an entirely approved roster. Use a fresh policy check for each offer. Keep the provider's control of follow-up task IDs and cancellation. The current model must be approved even when offering a model menu because the provider permits omission of the model argument.

## Host boundaries

The service's built-in root copy can inherit the root's tools, connections, sandbox and instructions. Only use it when the whole inherited environment is safe for the child. Use the private dispatcher and its [narrowed tool grants](./spec.md) for a smaller authority. Do not equate the service's durable tasks with [board](./board.md) reservations. A selector is separate from billing and execution.

On a rolling service upgrade, keep the same agent identities, callback paths and workflow storage while older jobs drain. A version guard may leave old runs parked. Do not resubmit a pending effect or use a clean startup as evidence that the earlier run was delivered. Verify its stored receipt and terminal status with the owning service before admitting follow-up work.

## Run a routed assignment

Use `routeAssignment(board, key, targets, request, select)` from `@ever-zero/plugin-agent-delegation`. Pass a fresh host-approved list of `{ agent, description }` values and a request with `prompt`, optional `tools` and optional `steps`. A successful reservation returns `{ kind: "started", child }`. Inspect the untrusted plan through `child.result`. A replay returns `{ kind: "existing", task }` and no private result. The host can look up an approved receipt separately. A concurrent selector can still run, so bill separately and bound the selector at the caller.

Use `ever_zero_agent::tasks::route_assignment` in Rust. Bind a journal, roster, `Assignment`, selector and executor. Only the executor receives a `Work` grant. Check it before an effect and after a blocking operation. Existing tasks return `AssignmentRoute::Existing`. An executor error marks the task failed without returning an untrusted diagnostic.

### Service project

The optional [Eve adapter](https://github.com/vercel/eve/releases/tag/eve%401.31.0) exports `defineServiceDelegation` from `@ever-zero/plugin-runtime-eve/delegation` for service projects running 1.31 or later. A host callback returns `null` to omit the offer or one of `current`, `models` and `router`. The latter permits the provider's router to select any eligible specialist in that project. Only enable it for an entirely approved roster. Use `models` to supply named, described model objects. Set `modelContextWindowTokens` explicitly when using a custom model absent from the provider catalog. Never take that limit from a message.

The local example in `examples/agent-loopback/agent/tools/agent.ts` runs a guest and a reader on separate sessions. A deterministic parent waits for a lookup on a second local model only for the reader. Both verify the original answer by receipt. Use `pnpm --filter @ever-zero-example/agent-loopback start` after building the example's dependencies.
