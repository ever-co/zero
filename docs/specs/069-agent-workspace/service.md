# Service sandbox bindings

069 FR-006 and FR-007 · D06

A service project can choose its own isolated environment. This choice is independent of the model, document renderer, application host, native execution engine and reviewed text store. A remote session belongs to its owning service. A client cannot move that session to another sandbox by changing a local preference.

## FR-006 · Select one environment at build time

Provide a separate adapter entry point for the optional Eve provider. Export the selected environment to the service builder and its matching selector for session opening. Support local trusted development, a host-provisioned Docker image, an optional Vercel Sandbox and application-supplied providers built on the public provider interface. Refuse missing bindings or unknown hosts. Never widen a network policy or fall back on a failed open. Keep the provider's session handle, deployment state, credentials and client library out of the core tool contract.

- Use the local JavaScript environment only with an explicit acknowledgement of unrestricted networking. Turn off package auto-install. It provides no network boundary.
- Require a pinned, preinstalled Docker image for the container profile. Prevent pulls and deny outbound traffic on open.
- Apply deny-all on both preparation and live sessions for the managed profile. Bound the runtime and optionally bind an existing snapshot. Never infer this profile from the deployment environment.
- Require an explicit factory for other environments. The factory owns provisioning, policy enforcement, suspension, reconnection, cleanup and tool-session support. Validate the selector and its environment together. A boot preference cannot authorize execution.

## FR-007 · Import selected evidence

A host supplies approved virtual names. Validate every name and reject duplicates, ambiguous paths and missing files. Require an affirmative authorization for the entire snapshot before opening a stream and after reading it. Read at most 16 KiB per file and 256 KiB combined. Enforce UTF-8, strict cancellation and complete results. Return ordinary text entries for [workspace review](./spec.md). The storage provider enforces actual object access, link boundaries and upstream limits. Do not mount the checkout or grant a model a shell. Never write reviewed changes back through the read adapter.

## Choose the project binding

Import the optional subpath in your service's sandbox definition. Export both values so the build and every session use the same environment. The local example deliberately registers a fixed lookup. It never gives the model a command field.

```ts
import { bindServiceSandbox } from "@ever-zero/plugin-runtime-eve/sandbox"

const binding = bindServiceSandbox({
  backend: "just-bash", development: true, network: "unrestricted",
})

export const environment = binding.environment
export default binding.select
```

For Docker, set `backend: "docker"` and supply `image` as a local reference pinned by SHA-256 digest. The image must already exist. A failed open stops the operation. For the optional Vercel Sandbox profile, supply `backend: "vercel"`, a `timeoutMs` between 1,000 and 3,600,000 and optionally a previously authorized `snapshotId`. Both profiles accept `idleTimeoutMs` in the same range. The default idle timeout is five minutes. Enforce total lifetime and resource limits separately in the host. An idle timeout alone cannot stop a busy session.

Use `backend: "custom"` to supply a `provision` function. It receives the fixed deny-all policy and returns a configured environment from an installed [sandbox provider](https://eve.dev/docs/sandbox/custom-providers). It must enforce this policy during setup and on every start and resume. Custom providers must also scope and release their own resources. Selecting `"microsandbox"` requires an explicitly supplied environment with that provider name. Treat this as a host contract. There is no bundled microVM driver. The adapter can pass a policy to an implementation but cannot certify its enforcement.

## Read a fixed selection

```ts
import { readWorkspaceFiles } from "@ever-zero/plugin-agent-workspace"

const files = await readWorkspaceFiles(await ctx.getSandbox(), {
  paths: ["library/hours.txt"],
  signal: ctx.abortSignal,
  authorize: names => policy.allowsAll(currentReader(), names),
})
```

For another backend, supply an object with `readFile({ path, signal })` returning a byte stream or null. Use the same [workspace operations](./guide.md) on the returned entries. Verify the backend confines each read, including link resolution, to the authorized objects. Set an upstream deadline and bind cancellation. Providers that buffer files before opening a stream need their own size limit. Only the application chooses the files. A temporary file upload, shell command or model-generated path never extends the selection.

Rust hosts use `ever_zero_agent::workspace::read_workspace_files`. Supply approved names, a callback that checks the complete selection and a source that opens one `std::io::Read` handle for an approved identifier. The importer checks access before opening a file, between reads and before returning the collection. Return `Error::Closed` from the check when the operation is cancelled. Apply an I/O deadline in the source because cancellation cannot interrupt a blocking read on its own.

The [local service tool](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/examples/agent-loopback/agent/tools/shelf.ts) writes one public fixture, reads it back and finds a line. Its only model input is an empty object. The authenticated protocol channel has its own narrower tool allow list.

## Acceptance

- [x] S01 Configure local, container, managed and custom options through installed public provider interfaces. Prove the incompatible network and missing binding cases fail locally.
- [x] S02 Exercise stream overflow, cancellation, invalid text, revocation and missing sources. Preserve international text and the full file version when accepted.
- [x] S03 Invoke an authored tool through a real local service. Import selected evidence through the chosen sandbox and find a matching line with the independent workspace.
- [ ] S04 Verify managed and container provisioning, egress denial, teardown and reconnection on isolated infrastructure before activation.
