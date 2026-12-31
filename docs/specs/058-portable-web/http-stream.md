# Deliver a document while its next section is loading

A reader can follow a link or leave a page while the host is still fetching more information. Keep request admission, document rendering and the final network write separate. Both hosts can serve the [same progressive document](./progressive.md). The application chooses how to authenticate the reader and where the additional paragraphs come from.

## FR-023. Delivery to an HTTP client

- Pass the original status and representation headers to the HTTP server. Let that server frame the message. Keep multiple cookies distinct. Preserve a private response's cache controls. Do not collect a whole response before sending the first bytes.
- HEAD and responses without a body must not trigger delayed work. Authentication failures, redirects, missing pages and machine-readable requests keep their original response. Authorize delayed private reads independently of the original request.
- Respect network backpressure. Do not send a replacement error page after a response starts. A failed transport must stop consuming the document. Signal cancellation to the handler and the current source, including a disconnect before headers arrive.
- Keep the transport replaceable. The Node adapter is a separate package entry. Rust offers an optional asynchronous HTTP body usable by different servers. A separate opt-in HTTP/1 adapter handles one accepted connection. A host that needs only the synchronous iterator can keep using it without an asynchronous executor.

## FR-024. An asynchronous Rust source

Deliver the original validated article on the first body poll. Begin a section only on demand. Retain one pending future across polls. Reuse the synchronous section bounds, escaping, fixed failure message and closing markup. Release the reader after exhaustion, on failure or when the body is discarded. Drop pending work on disconnect. The application must supply a deadline and arrange for any detached work to stop as well.

## Release checks

1. Start each application on a private operating-system assigned port. Use an HTTP connection and a fresh Chromium page with scripts disabled at narrow and wide viewport widths.
2. Hold back the next section until the browser has found the article and navigation and confirmed the section is absent. A concurrent HEAD request releases the delayed read. The page must finish once, display escaped content and navigate to the correct non-ASCII path by keyboard. A buffered host cannot pass this check.
3. Exercise a dropped connection, a rejected read, method and credential checks, non-HTML requests and a section failure. No new read can start after cancellation. Check streaming with each actual proxy or CDN before making claims about that path.

## Select a host

Run `0 integrations plan host/web/http1 --host typescript` or change the language to `rust`. This checks the binding without opening a socket. The host still owns TLS, request admission, concurrency, identity and time limits. A server may use the underlying Fetch response or HTTP body directly.

### TypeScript

Build the request from an approved origin and the validated request target. Forward only the headers the application accepts. In this example the host has already checked the method and resolved the route. The source returns a section or `undefined` when finished.

```ts
import { writeNodeResponse } from "@ever-zero/runtime/node";

await writeNodeResponse(output, signal => {
  const request = new Request(url, { method, headers, signal });
  return app.handleProgressive(request, stop => source.next(stop));
});
```

The promise resolves after the response finishes or the reader leaves. If it rejects, send an error response only if `!output.headersSent && !output.destroyed`. The adapter keeps repeated cookies separate and drops hop-by-hop fields. Pass a stream that observes cancellation. An abandoned handler still needs a deadline if its provider ignores the signal.

### Rust

Enable `stream` for `http_body::Body` without a server or `http1` for the Tokio adapter. Call this inside a Tokio runtime with I/O and time enabled, once per accepted socket. This public route uses a finite list for illustration. A database cursor can supply a future instead.

```rust
use ever_zero_web::http1::serve_http1;
use std::future::ready;

serve_http1(socket, move |request| {
    let mut sections = approved_sections.clone().into_iter();
    let response = app
        .handle_stream(&request, None, move || ready(sections.next().map(Ok)))
        .expect("site validated when the host started");
    ready(response)
}).await?;
```

The HTTP/1 adapter allows ten seconds for request headers and bounds the connection read buffer at 64 KiB. The host must enforce a separate body limit, total request deadline and admission policy. Document loading is synchronous. Move blocking work off the executor. A disconnected reader drops the pending section future. Use a cancellation handle for work spawned outside it.

## Reproduce the checks

After installing workspace dependencies, building the portable application's dependencies and installing Playwright Chromium, run these commands from the repository root.

```sh
pnpm --filter '@ever-zero-example/portable-app^...' build
pnpm --filter @ever-zero/plugin-conversation-client exec playwright install chromium --only-shell
pnpm --filter @ever-zero/runtime exec vitest run test/web/node.test.ts
cargo test --locked --manifest-path rust/web/Cargo.toml --features stream --test http_stream
cargo test --locked --manifest-path rust/web/Cargo.toml --all-features --test http_stream -- --include-ignored
```

The last command starts Rust and Node on separate loopback ports. Both serve the same route table, typed article, metadata and additional section. Chromium runs with JavaScript disabled at 390 and 1180 pixels. The harness also compares HTML, failure markup, Markdown and JSON bytes, and waits for each host to observe a dropped client. These checks cover direct HTTP delivery. A public deployment can still buffer the response at an ingress, compression layer or cache.

On Windows with the GNU Rust toolchain, if the default linker produces a test binary that exits with `0xc0000005` before the tests run, use Rust's bundled LLD for this shell. The following settings apply only to the 64-bit Windows GNU target.

```powershell
$sysroot = rustc --print sysroot
$env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER = Join-Path $sysroot "lib\rustlib\x86_64-pc-windows-gnu\bin\rust-lld.exe"
$env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS = "-C linker-flavor=ld.lld"
```

## FR-025. Package a dynamic application

The standalone Node deployment provider accepts an optional `nodeApplication` build setting from trusted deployment code. The setting names a reviewed application module by absolute path. Its default export receives a Node request and an abort signal and returns a Fetch response. Keep authentication, request validation, content limits and routes in application code. The deployment provider adapts the result to the HTTP server and handles pre-header failures with a private generic response.

A dynamic build owns all request paths. Reject a mixed static file table, reused source scaffold, another server preset or a missing module. Never select executable code from document content, an incoming request or artifact metadata. The ordinary static build retains its existing entry and file table.

The release check builds the application, launches the produced server on loopback and repeats the paused-section browser and disconnect contract against the deployed URL. It must serve the public root, nested routes and private denials through the same application.

The deployment module can use the exported `NodeApplication` type. The host checks the original request, enforces byte limits and passes the supplied `signal` into the Fetch request. Place the application and its dependencies in the trusted code repository. Use a separate output directory reserved for build products.

```ts
import { bakeNitroBundle, startLocalNitroServer } from "@ever-zero/deploy-node";

const bundle = await bakeNitroBundle(artifact, { nodeApplication: reviewedEntryPath });
const deployment = await startLocalNitroServer(bundle.runtimeBundleRef);
try {
  await checkApplication(deployment.url);
} finally {
  await deployment.close();
}
```

The same setting is available under `createNodeDeployTarget({ bake: { nodeApplication } })`. Build the adapter and run the complete browser check against a fresh server with the following commands.

```sh
pnpm --filter '@ever-zero/deploy-node...' build
node --import tsx packages/plugins/conversation-client/test/browser/stream-http.mjs --packaged
```
