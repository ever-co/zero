# Check existing receipts across a release

Use this check on the server when a new worker takes over a session, when testing a backup or when upgrading a service adapter. Keep the original application, tenant, principal, deployment binding and session ID together. Authorize both reads against that binding. Keep a private list of accepted receipt IDs independently of the session. A conversation snapshot alone cannot tell you what disappeared.

## Requirements

- **FR-012.** Compare two private [views](./views.md) against the original ordered list of receipts. Do no I/O, issue no controls and return one label per position. Keep text, IDs, file data, prompts, keys, timestamps and provider details out of the report.
- **FR-013.** Require unique receipt ownership in each view. Detect a changed turn ID, delivery group or terminal result. Report unresolved work separately from new settlements. Never use a matching message as proof of delivery. Supply the same cases to Rust and TypeScript.

| Label | Meaning |
|---|---|
| `stable` | Same terminal status, membership and displayed answer. This includes stable failures and cancellations. |
| `settled` | A formerly open turn now has a terminal result. Verify it against the application ledger. |
| `open` | The turn is running or waiting for input. Inspect its current owner and policy. |
| `changed` | Turn identity, ordered delivery group or a terminal status changed, or a displayed terminal answer differs. A legitimate correction also warrants review. |
| `ambiguous` | A receipt was repeated in the expected list, or a member of its group does not have a unique owner. |
| `missing` | The original receipt was visible and now has no owner. Check clearing, expiry and retention. |
| `unverified` | No reliable baseline, no displayable completed answer, an invalid identifier or an inconsistent ended session. |

A native host can finish a waiting turn using the same receipt. An optional service adapter can add a second receipt for the answer. In that case expect `changed` for the opening receipt and `unverified` for the new one. Check the original turn ID and both receipts against the authorized response before recording a new baseline. A subsequent read should then return `stable` for each.

A denied or failed read stops the drill. Do not manufacture an empty view. A stable display cannot establish that an external action completed, that a queued callback was delivered or that a model charged only once. The check never approves another send. Reconcile the provider's receipts separately and follow [release maintenance](./maintenance.md) before resuming work.

## What the tests cover

The [25 shared cases](./receipt-check-v1.json) cover retention, duplicate owners, group changes, refusals, empty results and failures. Both native libraries run the same cases. A worker exit and a subsequent cancellation exercise the Rust check on a real TypeScript admission. The local service example verifies a restored question with a second receipt, a stable completed delivery and absence after clearing.

## Run the check

```ts
import { compareReceipts } from "@ever-zero/core"

const outcomes = compareReceipts(previous, restored, accepted)
```

```rust
use ever_zero_agent::compare_receipts;

let outcomes = compare_receipts(&previous, &restored, &accepted);
```

Use a private pre-release snapshot and a fresh authorized read. Keep snapshots in memory only for this check, or protect them as carefully as the original journal. Rust accepts a slice of borrowed receipt strings. TypeScript accepts snapshots from native and service adapters. Both return labels in input order. Correlate by position inside the authorized application only. Telemetry may use aggregate counts, subject to the application's consent policy.
