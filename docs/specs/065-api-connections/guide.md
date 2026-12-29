# Give an agent one API read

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

## Supported document subset

Use one unambiguous operation ID in a reviewed OpenAPI 3.0, 3.1 or 3.2 JSON document. The compiler accepts simple required path placeholders and form-style query parameters, with plain string, integer and boolean scalar schemas. It rejects unresolved references, constraints it cannot enforce, duplicate names, request bodies and header or cookie arguments. Supply a separate credential policy even if a document specifies security schemes. The document cannot configure live authentication.

The response must be JSON within 16 KiB. No response schema is inferred. Validate any data used to make an application decision. The tool treats all returned data as untrusted. Do not select sensitive endpoints that could return credentials. Use the project-owned service connection for workflows that require other request types.

[Contract](./spec.md) · [Acceptance tasks](./tasks.md)
