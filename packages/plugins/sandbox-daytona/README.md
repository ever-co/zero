# @ever-zero/plugin-sandbox-daytona

Optional Daytona backend for the Ever Zero server sandbox (054, 057 FR-005). The plugin registers `ever.sandbox` and `ever.sandbox.daytona`. Its SDK loads on the first provisioned run.

## Persistent files

Import `createDaytonaSessions` from the separate [file-only entry](../../../docs/specs/072-sandbox-sessions/daytona.md) at `@ever-zero/plugin-sandbox-daytona/sessions`. It loads the SDK on import and opens a client only for an authorized operation. It can stop compute and resume access to the same private files. It grants no command execution. A stopped workspace is retained until its fixed expiry. Verify the account policy with an isolated deployment first.

## Use

Install the plugin in the host, enable it in the project and provide `DAYTONA_API_KEY` by name. Keep the key outside the data repo.

```yaml
plugins:
  - "@ever-zero/plugin-sandbox-daytona"
sandbox: daytona
```

The host supplies the compiled JavaScript accessor for a cleared artifact at boot. An embedding can also supply it directly.

```ts
import { createDaytonaSandboxProvider } from "@ever-zero/plugin-sandbox-daytona";

const sandbox = createDaytonaSandboxProvider({ secrets }).withClearedJs(clearedJs).create();
const outcome = await sandbox.run(pass, { egressAllow: [], hardTimeoutMs: 60_000 });
```

`secrets.get(name)` is authoritative when supplied. Without an injected resolver the adapter reads environment variables. A missing key raises `SandboxNotProvisionedError`. A missing accessor, invalid egress grant or unsupported CPU, memory or output limit fails before provisioning. The code is uploaded as a file, and the runner receives only a fixed Node command. The returned status contains no command output.

## Network requirement

Confirm the organization enforces strict per-instance network rules before setting `DAYTONA_STRICT_NETWORK=true` through the same secrets provider. Tier 1 and Tier 2 allow essential destinations independently of sandbox grants. Keep the setting unset on those tiers. See the [provider's network limits](https://www.daytona.io/docs/en/network-limits/).

The adapter creates a private, ephemeral instance with either `networkBlockAll` or `domainAllowList`. It checks the returned settings before uploading any bytes. Tier confirmation is an operator assertion. A matching API response alone cannot establish the billing tier.

A local millisecond deadline covers provisioning and execution. The remote API accepts whole seconds. A one-minute idle stop protects against an abandoned worker. The adapter force-stops its own instance, disposes the client and attempts to reclaim a known instance on a create timeout.

## Verify

```sh
pnpm --filter @ever-zero/plugin-sandbox-daytona... build
pnpm --filter @ever-zero/plugin-sandbox-daytona test
```

The offline tests exercise the SDK boundary and fail-closed paths. The live test uses the credentials above when present, including credentials loaded from the folder named by `EVER_TEST_CONFIG_DIR`. It provisions a billable ephemeral instance.
