# Operational telemetry

Host applications need to measure failures without exporting conversations or coupling a page to an analytics account. Use the existing runtime telemetry and session interfaces. Preserve the local log store and its retention rules.

## Contract

- **FR-001.** Project only a closed set of operation names, outcomes and elapsed-time buckets. Ignore unknown operations. Discard attributes, errors, inputs, outputs, credentials, labels, request URLs, IDs, token counts and costs. Preserve the same wire format in Rust and TypeScript. Never use these events as audit receipts or billing records.
- **FR-002.** Keep observation opt-in. End each span at most once. Errors from an observer cannot cause retries or change a business outcome. Keep queue capacity bounded, report lost observations locally and give the operator a finite drain interval. A stalled transport must not create unbounded work.
- **FR-003.** Allow a local observer, a host-selected OpenTelemetry tracer, a managed tracing bootstrap and two independent server event providers. Import SDKs through separate entries. Keep trace parentage, header copying and automatic instrumentation off by default for these private operations.
- **FR-004.** Restrict analytics delivery to approved aggregate reporting contexts. A server SDK may inspect its ambient request independently of any attributes. Run the managed event adapter in a dedicated off-request worker and refuse active request contexts. Never forward a user cookie, user agent, IP address or URL. Use no user profile for operational events. Never equate SDK acceptance with remote ingestion.
- **FR-005.** Treat hosted deployment, data residency, explicit consent, retention, deletion and actual trace receipt as separate release gates. Local fixtures must run without a network or a platform identity.

See [acceptance tasks](./tasks.md) and [operating priorities](../056-portable-agent-runtime/delivery.md).

## Provider selection

Start with the [server package guide](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/packages/plugins/telemetry/README.md) and [native example](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/rust/agent/tests/telemetry.rs). The [wire fixtures](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/071-operational-telemetry/events.json) cover every permitted operation. The `ms` field supplies elapsed time to each test. Only the resulting bucket is portable.

Run `pnpm --filter @ever-zero/plugin-telemetry test` and `cargo test --manifest-path rust/agent/Cargo.toml --test telemetry`. The [loopback app](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/examples/agent-loopback/src/run.ts) records service startup, a page request, native and service conversations and shutdown without a remote exporter.
