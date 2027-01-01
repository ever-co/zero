# Operational telemetry

Attach the [measurement contract](../../../docs/specs/071-operational-telemetry/spec.md) to a page runtime or a private conversation. The default import has no runtime dependencies. The host can keep its local trace store regardless of where it sends operational metrics.

```ts
import { createTelemetry } from "@ever-zero/plugin-telemetry";
import { traceConversation } from "@ever-zero/runtime";

const telemetry = createTelemetry({ write: event => counters.increment(event.operation, event.outcome) });
const measured = traceConversation(controls, telemetry);
const result = await measured.send(message);
const health = await telemetry.flush(250);
```

Only [known operations](../../../docs/specs/071-operational-telemetry/events.json) create observations. The only other fields are the outcome and a latency bucket. Ignore SDK-specific attributes. Map a provider's lifecycle names to the three fixed runtime names at the host boundary. See [the server example](../../../examples/agent-loopback/src/run.ts).

The optional writer may be asynchronous. It has at most 32 outstanding deliveries by default. Excess events are dropped. A failed submission increments a counter and never retries the business action. `flush` waits up to the supplied milliseconds for already scheduled work. It returns counts of pending, dropped and failed operations. A pending transfer still occupies a slot until it settles. Configure exporter transport timeouts and shutdown separately. An SDK can also buffer or drop records internally.

## Select one tracing host

- Pass `openTelemetry(tracer)` from `/otel` as `trace` to time an operation with a host-selected [OpenTelemetry tracer](https://opentelemetry.io/docs/languages/js/instrumentation/). The adapter starts a root span without an incoming parent and never submits the exception object. The tracer itself sees actual timing. Keep its process resources, exporters, propagation and sampling consistent with the site's data policy.
- Call `registerServerTracing()` from `/vercel-otel` once during startup in an isolated server process to register [Vercel OpenTelemetry](https://vercel.com/docs/tracing/instrumentation). It returns the same trace adapter. This changes the process tracing provider. Pass explicit span processors for a custom destination. Do not initialize a second global SDK. Install the selected SDK's peer packages in the host. The fixture uses API 1.9.1 because the 2.12 trace SDK requires an API below 1.10.

## Optional statistics workers

Send only approved operational records to a dedicated worker with no active user, request, platform callback or identity enrichment. Validate records at the worker boundary. Have the worker choose its own SDK destination. An application can use the local writer alone.

- `serverAnalytics` from `/analytics` calls [Vercel Web Analytics](https://vercel.com/docs/analytics/custom-events) through its server entry. It requires the worker's configured endpoint or deployment URL and rejects processes with the managed request context installed. A provider may add transport metadata and the origin of its configured endpoint. Do not use a custom URL containing private data.
- `postHogAnalytics(client)` from `/posthog` calls a dedicated [PostHog client](https://posthog.com/docs/libraries/node) with a single service identity, person profiles off and geolocation disabled. Do not use a client with implicit user context or shared super-properties. Configure its retry policy explicitly.

Install only the selected entry's peers. An accepted write reports the SDK call only. Confirm remote ingestion and actual record contents before enabling external delivery. Keep account identity, retention policy, deletion and consent separate from this package.
