# @ever-zero/plugin-sandbox-e2b

Optional E2B backend for the Ever Zero server sandbox (054, 057 FR-005). The plugin registers `ever.sandbox` and `ever.sandbox.e2b`. Its SDK loads on the first provisioned run.

## Use

Install the plugin in the host, enable it in the project and provide `E2B_API_KEY` by name. Keep the key outside the data repo.

```yaml
plugins:
  - "@ever-zero/plugin-sandbox-e2b"
sandbox: e2b
```

The host supplies the compiled JavaScript accessor for a cleared artifact at boot. An embedding can also supply it directly.

```ts
import { createE2BSandboxProvider } from "@ever-zero/plugin-sandbox-e2b";

const sandbox = createE2BSandboxProvider({ secrets }).withClearedJs(clearedJs).create();
const outcome = await sandbox.run(pass, { egressAllow: [], hardTimeoutMs: 60_000 });
```

`secrets.get(name)` is authoritative when supplied. Without an injected resolver the adapter reads environment variables. A missing key raises `SandboxNotProvisionedError`. A missing accessor, invalid egress grant or unsupported CPU, memory or output limit fails before provisioning. The code is uploaded as a file, and the runner receives only a fixed Node command. The returned status contains no command output.

## Network policy

The adapter denies all outbound traffic, then grants only the literal names selected by the host. A grant never enables the public port proxy or adds a DNS server. `dnsServers: []` avoids implicitly allowing every port on the provider's default resolver. Named destinations need a local resolution mechanism in the sandbox, such as a hosts entry. See the [provider SDK](https://github.com/e2b-dev/E2B/tree/main/packages/js-sdk).

A local deadline covers provisioning and execution. A remote instance TTL and per-command timeout provide additional bounds. The adapter kills its own instance on success, failure and timeout.

## Verify

```sh
pnpm --filter @ever-zero/plugin-sandbox-e2b... build
pnpm --filter @ever-zero/plugin-sandbox-e2b test
```

The offline tests exercise the SDK boundary and fail-closed paths. The live test uses the credentials above when present, including credentials loaded from the folder named by `EVER_TEST_CONFIG_DIR`. It provisions a billable ephemeral instance.

## Persistent workspaces

Import `createE2BSessions` from `@ever-zero/plugin-sandbox-e2b/sessions` on an authorized server. See the [host guide](../../../docs/specs/072-sandbox-sessions/guide.md) for finite retention, required account settings and file limits. This API grants a trusted host access to a private guest. Keep the existing single-job entry point for gate-cleared JavaScript.
