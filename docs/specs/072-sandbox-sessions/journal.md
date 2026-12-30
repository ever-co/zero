# Session placement journal v1

The slot is the lowercase SHA-256 digest of the UTF-8 bytes of `zero-sandbox-v1`, installation, tenant, principal and session, in order. Prefix each field with its four-byte unsigned big-endian byte length. Each scope field holds 1–512 bytes of nonblank text without ASCII controls. The installation includes the project, deployment environment and account namespace. Keep the same installation across upgrades. Do not mix provider accounts.

Use one private SQLite database shared by the workers and protected by the host. Store one row per slot in `zero_sandbox_v1`. The row contains the backend, a random generation, the prepared template, the opaque machine ID when known, the phase and a short exclusive lease with an independent random claim. Only the matching claim may commit before its deadline. Store no raw scope, file data, process output or credentials.

| Request | Valid state | Work |
|---|---|---|
| Start | Missing, ended or confirmed gone | Reserve a new generation and create from the selected template. |
| Start | Opening | Reconcile the original reservation with the provider. Never blindly issue a second create. |
| Start or resume | Ready or paused | Attach the exact machine. Resume requires the generation saved by the session. |
| Idle | Ready | Pause if running. An absent, paused or finished machine requires no wakeup. |
| End | Opening, ready, paused or ending | Mark ending before the remote request. Resolve any unknown allocation by generation. Keep ending on uncertainty. |
| End | Absent or terminal | Finish without provisioning. |

An attach marks a paused instance ready before the remote request. This lets a subsequent idle pass ask the driver to check whether the instance is running after an interrupted wake. A driver must never wake a machine just to pause it.

Repeated starts and recovery use the original generation while the workspace exists. A mismatch with the saved generation is stale. An unreachable provider leaves the durable placement intact. A confirmed missing machine is recorded as gone. Lost or incomplete state is a host failure, even if a service has a saved receipt. Never use a receipt alone as a provider credential.

Use a 1–120 second lease, with a remote operation deadline shorter than the lease. Interruption after a remote create requires discovery by generation. If the driver cannot prove whether creation was accepted, an operator must reconcile it. A terminated worker can leave an outstanding reservation. The backing service must enforce its own lifecycle limits and stop accepting stale commands.
