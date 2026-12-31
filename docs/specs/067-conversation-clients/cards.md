# Private progress cards

**067 FR-008.** A website can show a small status update independently of a conversation. Bind one named [application data](../059-agent-operations/application-data.md) item to a server-selected turn. A reader who can see a progress card need not receive a transcript, a model preview or access to the full feed.

## Server contract

- Opt in per route. Use a same-origin POST to the private action's `/card` child. Require the exact action grant, authenticated identity, origin, CSRF check and a fresh request key. Use private, no-store JSON on every outcome. Never cache observations in the write ledger.
- Accept one field, `operation`, with the same syntax as the view action. Resolve the original question through the host's receipt mapping for that reader and thread. Do not select the newest turn. No client-supplied provider, session, turn, kind, ID, schema or subscription. Check feed permission independently. Treat unknown or forgotten operations and absent cards as `{"status":"missing"}`.
- Return only `{"status":"available","label":"Reviewing","completed":2,"total":3}` for a valid result. Accept a nonblank, single-line UTF-8 label up to 256 bytes without ASCII control characters or DEL. Accept whole numbers with 0 ≤ completed ≤ total and 1 ≤ total ≤ 1,000,000,000. Discard all other item fields. Reject malformed values without reflecting them.
- Use the existing TypeScript action envelope or the Rust direct response. Compile the Rust action independently of browser libraries. Support the same cases in both native hosts and a replaceable service reader.

## Client contract

Select the card explicitly. Request a fresh projection for the original operation and revalidate the body before display. Handle missing separately from access failure. Render labels as text and discard a stale response if the page, reader or operation changes. No background writes, conversation polling, provider import or client persistence is required to read a card.

## Attach the TypeScript action

Use the application's existing `createConversationEndpoint` settings. Keep its authenticated receipt lookup, thread binding and action ledger. Mount the endpoint at the exact action path and its selected children. Authorize `ask.card` separately from `ask` and `ask.view` when the action name is `ask`.

```ts
const endpoint = createConversationEndpoint({
  ...desk,
  card: {
    id: "index",
    async reader(actor, turnId) {
      const session = await deskSession(actor);
      return session.conversation.data({
        records, kind: "report", turnId,
        authorize: mayReadReport, validate: isReport,
      });
    },
  },
});
```

`deskSession` must resolve the same authenticated thread used by the endpoint. Bind a schema for an object with a text `label` and numeric `completed` and `total` fields. The action checks the three display fields again. The selected ID and any other fields stay on the server. An alternative reader can return `runtime.applicationData(session, policy)` from the [service binding](../059-agent-operations/application-data.md#show-progress-from-a-service) with the same retained turn ID.

## Attach the Rust action

Enable `progress-card` on `ever-zero-web`. This includes the web conversation feature and the agent's optional session data feature. Register a POST handler at `/ask/card`. Check the exact route, media type and request size, then build `ActionAuthorization` with the server-selected action `ask.card`. Use the same authenticated scope, runtime, session and records namespace as the publisher.

```rust
use ever_zero_web::conversation::ProgressCard;

let result = ProgressCard {
    scope: &scope, session: "loan", kind: "report", id: "index",
    records: &mut records, authorize: &may_read_report, validate: &is_report,
}.read(&auth, &runtime, body);
```

Return the success value as JSON or use the error status with a generic error body. Always send `Cache-Control: private, no-store`. The server retrieves the opening receipt from the original question's operation. A correction cannot claim its own card.

## Read the result

```ts
import { actionTransport } from "@ever-zero/plugin-conversation-client";

const transport = actionTransport({
  url: "/ask", controls: ["card"], csrf: readFreshCsrf,
});
const result = await transport.card!(operation, signal);
if (!signal.aborted) {
  output.textContent = result.status === "missing" ? ""
    : result.label + " (" + result.completed + "/" + result.total + ")";
}
```

Use a new abort signal for each observation. Clear the display and abort the previous request before switching operations or leaving the page. A failed request must not leave the previous reader's value visible. The client rejects bodies over 65,536 bytes and accepts only the projected fields. Treat the label as text even if it contains markup.

Use `0 integrations plan host/web/progress-card --host rust` or `--host typescript` to locate the server binding. Run `pnpm --filter @ever-zero/plugin-conversation-client run test:browser` with Chromium installed. The five browser fixtures load a private card, display literal text, then restore a newer value after reload with one question submission. The Rust library and browser transport use the same 23 projection cases. The service example exercises a second question while the first answer remains visible.
