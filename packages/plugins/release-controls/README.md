# Server release controls

Use a [declared value domain](../../../docs/specs/070-release-controls/spec.md) to choose between approved settings in a server request or background task. The default entry has no SDK dependencies.

```ts
import { evaluateRelease, localValues } from "@ever-zero/plugin-release-controls";

const settings = await evaluateRelease([
  { key: "layout", source: "site", kind: "variant", variants: ["classic", "compact"], fallback: "classic" },
  { key: "rounds", source: "site", kind: "integer", min: 1, max: 4, fallback: 2 },
], { application: "desk", tenant: "library", environment: "preview" },
{ site: localValues({ layout: "compact", rounds: 3 }) }, { timeoutMs: 200 });

const layout = settings.layout.value; // "classic" | "compact"
```

Supply one source per name. The host can replace a local source with a dedicated SDK client. Initialize and close clients at the appropriate server lifecycle boundary. Keep the client's deployment and tenant consistent with the authorized request.

- The `/openfeature` entry accepts `openFeature(client)` with the three typed details methods of the [OpenFeature API](https://openfeature.dev/docs/reference/concepts/evaluation-api/). Use an isolated domain and keep global, client and hook context free of private fields. The [loopback app](../../../examples/agent-loopback/src/release.ts) runs a local provider.
- The `/vercel` entry accepts `vercelFlags(client)` for `@vercel/flags-core` and `vercelConfig(client)` for [Global Config](https://vercel.com/docs/global-config/global-config-sdk). Flag rules can inspect the `release` entity. The configuration adapter reads the declared key from the selected store. For freshness-sensitive reads set `staleIfError: false` and `disableDevelopmentCache: true` on that SDK. A deployment may instead use an [OpenFeature provider](https://vercel.com/docs/flags/vercel-flags/sdks/openfeature).
- A custom `ReleaseSource` returns the scalar, returns `undefined` on a miss, or throws on a provider failure. Respect the passed abort signal. A timeout ends the caller's wait. A client without cancellation may finish its read later.

Snapshots record only the setting key, value and reason. A resolved value is what the client returned. A provider may serve a cached result. For consistency across related keys use a versioned source or load one immutable map before evaluation. Discard the snapshot after use. Limit telemetry to fixed names and reasons. A targeted page must stay private.

Use the same [cases](../../../docs/specs/070-release-controls/decisions.json) with Rust's `ever_zero_agent::controls`. Run `pnpm --filter @ever-zero/plugin-release-controls test` from the workspace. The SDK test uses an offline datafile and a test transport.
