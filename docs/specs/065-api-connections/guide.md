# Give an agent one API operation

The `@ever-zero/proto-rest` package can expose a reviewed GET operation as a tool. Its inbound routes and outbound credentials are independent. Build the tool inside the native turn's resource selector. The application supplies the document, scope, credentials, endpoint and authorization policy.

```ts
import { createReadOperation } from "@ever-zero/proto-rest"

function select({ scope, signal }) {
  const distance = createReadOperation({
    document: reviewedMapsDocument,
    operationId: "getRoute",
    name: "distance",
    description: "Distance by route",
    baseUrl: "https://maps.example.org/api",
    bind: { account: scope.tenant },
    caller: currentVerifiedActor,
    authorize: grant => access.mayRead(grant),
    credential: {
      mode: "caller",
      name: "MAP_AUTH",
      resolve: (name, actor, signal) => broker.resolve(name, actor, signal),
    },
    signal,
  })
  return { catalog: [{
    namespace: "maps",
    tool: distance,
    usage: 'Provide a route ID, for example {"route":"river"}',
  }] }
}
```

This example assumes `getRoute` has the path `/account/{account}/route/{route}`. Both variables are required path strings. The trusted host supplies the account ID. The agent can only supply the route ID. Register the selector and an independent catalog policy using [turn composition](../063-turn-composition/guide.md).

For an application identity use `mode: "application"`. The resolver receives the application and tenant only. The authorization callback still checks the current user. For an explicitly public operation set `credential: { mode: "public" }`. Access checks can repeat and must be read-only. Keep credential names outside the document, and avoid logging the grant target because it contains query data.

## Supported read subset

Use one unambiguous operation ID in a reviewed OpenAPI 3.0, 3.1 or 3.2 JSON document. The compiler accepts simple required path placeholders and form-style query parameters, with plain string, integer and boolean scalar schemas. It rejects unresolved references, constraints it cannot enforce, duplicate names, request bodies and header or cookie arguments. Supply a separate credential policy even if a document specifies security schemes. The document cannot configure live authentication.

The response must be JSON within 16 KiB. No response schema is inferred. Validate any data used to make an application decision. The tool treats all returned data as untrusted. Do not select sensitive endpoints that could return credentials. Use the project-owned service connection for workflows that require other request types.

[Contract](./spec.md) · [Acceptance tasks](./tasks.md)


## Authorize a change

Use `createWriteOperation` for one reviewed POST. Prepare the decision in the authenticated application. Store a short-lived approval of the exact intent after showing the human the account, target and normalized JSON. The digest includes the request key, caller, endpoint, operation, JSON, credential name, mode, account and authorization generation. Use `await reviewWriteOperation(config, input)` in a trusted UI to produce the intent without a credential exchange, reservation or network request. Keep the tool configuration and request key stable. Look up that approved digest again on every call. Returning the incoming digest without a review would silently approve any request.

```ts
import { createWriteOperation } from "@ever-zero/proto-rest"

const add = createWriteOperation({
  document: reviewedLabelsDocument,
  operationId: "addLabel",
  name: "add_label",
  description: "Save the reviewed label",
  baseUrl: "https://issues.example.org/api",
  bind: { project: currentProject.id },
  bindBody: { region: currentProject.region },
  requestKey: action.key,
  ledger: durableReceipts,
  caller: currentVerifiedActor,
  credential: account.write,
  authorize: async intent =>
    await account.current() && await policy.mayWrite(intent),
  confirmation: intent => approvals.lookup(intent.caller, intent.requestKey, intent.digest),
  signal,
})
```

This example expects a reviewed `POST /projects/{project}/labels` with a required JSON object. Set `additionalProperties: false`, declare scalar properties and supply a list of required keys. Use the same scalar subset as for reads. The input is `{ "body": { "label": "trail" } }`. A model cannot supply the project or region. Path and query parameters remain at the top level and cannot be named `body`.

An acknowledgement means the API accepted the request. Completion of a background operation needs separate verification. The tool discards response bytes, including error messages. It sends its digest in `Idempotency-Key`. Confirm that the server supports this convention. Use [durable receipts](../059-agent-operations/durable-ledger.md) and retain them longer than both the approval and retry window. Keep a request key bound to one logical operation. If the server may have received a request, reconcile against that server before issuing another key. Never feed an indeterminate response into an automated retry with a new key.

[Rust and TypeScript approvals](./portable-writes.md) · [Account bindings and signed callbacks](./accounts.md) · [Acceptance tasks](./tasks.md)
