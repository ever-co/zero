# Read a conversation from one snapshot

An authenticated application can ask for one private snapshot and reuse it across a page, a channel handler or an evaluation. Selectors read only that snapshot. They do no I/O, never start work and never grant permission to respond. Replace the whole view after any change. Respect the session's retention policy and discard the view on sign-out.

## Requirements

- **FR-009.** Resolve one scoped revision. Provide chronological visible turns, latest completed answer, failed turns, current running or waiting state, lookup by receipt and the next open display prompt. Keep a waiting turn distinct from active generation. A session with no work can still have a completed answer. Exclude cleared turns. A superseded or mismatched policy cannot expose an actionable prompt.
- **FR-010.** Keep display state separate from action ownership. Given the server's admission chain, the latest receipt must identify exactly one turn. That turn can include only this operation's deliveries, or the opening delivery and its exclusive ordered corrections. An edit key alone, a duplicate ID or a batch containing another sender's message grants no control. Never infer ownership from order or a message match.
- **FR-011.** Select a provisional preview only for a running receipt and terminal text only for a completed one. No child activity, hidden reasoning, challenge, sign-in details, attached bytes, keys or provider objects enter a display prompt. Keep receipt IDs private. A rendered application response includes only its public fields. Recheck admission and current state on every mutation.

## TypeScript

```ts
import { conversationView } from "@ever-zero/core"

const snapshot = await controls.inspect?.(signal, { observe: receipt })
if (snapshot) {
  const view = conversationView(snapshot)
  const turn = view.forOperation(admissions)
  const answer = view.latestAnswer
  const prompt = view.nextPrompt
}
```

The optional observation selects one delivery from the same revision. The native and service adapters support this optimization. A service snapshot may take multiple HTTP requests to read its event log. Asking for an observation reuses the same snapshot. Other implementations may omit it. In that case the private web handler checks progress or recovery separately. A present but mismatched observation cannot trigger a fallback read. Retain the original receipt chain on the server. An elapsed session or a foreign scope cannot be reopened by a selector.

## Rust

```rust
let view = runtime.view(&scope, session)?;
let answer = view.latest_answer();
let prompt = view.next_prompt();
let turn = view.by_receipt(receipt);
```

The native host admits one opening delivery plus its optional corrections. The web action can read one operation by its original key in a single storage load. Key hashes and interaction prerequisites stay inside the host. A borrowed turn can outlive changes to storage, so take a fresh view for the next request.

Use the [receipt check](./receipt-check.md) when comparing two authorized snapshots during a release. One view can describe the current owner. It cannot establish whether an externally recorded delivery is missing.

## Verification

Run the [same state sequence](./views-v1.json) with each native host. Query during generation, while waiting for input, after failure and after clearing. Verify that an earlier snapshot is unchanged. Check correction ownership, duplicate admissions and a provider batch independently. Count loads during a browser observation and confirm that a completed plan, a provisional preview and a pending prompt cannot be confused.
