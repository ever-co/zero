# Library site and reading desk

This loopback application serves a public article, a personal reading desk and
a question endpoint from the local Rust web and agent crates. It answers by
finding the most relevant sentence in the article. Conversations reset when
the process exits. No account or model download is needed.

Run from this directory with stable Rust.

```sh
cargo test --locked
cargo run --locked -- export
cargo run --locked
```

The server listens only on `http://127.0.0.1:8081`. Open the home page to see
the article. The export command writes a public artifact to stdout and opens
no listener. The test suite also exercises private requests with temporary
reader identities on a loopback port.

## Try a private conversation

The optional `SITE_AGENT_ALICE` and `SITE_AGENT_BOB` environment variables
enable two local readers. Set distinct, random values of 32 to 128 ASCII
letters or digits in the server and corresponding client environments before
starting the example. Unconfigured readers stay disabled. Use fresh demo
values only. Keep the listener local and avoid logging credentials or private
responses.

In a PowerShell client with `SITE_AGENT_ALICE` set, run the following.

```powershell
$origin = 'http://127.0.0.1:8081'
$auth = @{ Authorization = "Bearer $env:SITE_AGENT_ALICE" }
$desk = Invoke-WebRequest "$origin/desk" -Headers $auth
$headers = $auth.Clone()
$headers['Origin'] = $origin
$headers['X-CSRF-Token'] = @($desk.Headers['X-CSRF-Token'])[0]
$headers['Idempotency-Key'] = [guid]::NewGuid().ToString()
$question = @{ message = 'When does the reading room open?' } | ConvertTo-Json
Invoke-RestMethod "$origin/ask" -Method Post -Headers $headers -ContentType 'application/json' -Body $question
(Invoke-WebRequest "$origin/desk" -Headers $auth).Content
```

Use the same key for an identical retry. Start a new question with a new key.
The request body never selects a reader, tenant, provider or session. Authentication,
origin, grants and CSRF are checked before every delivery, including a retry.
Only the answer or a private prompt view returns to the client. The private desk shows the latest exchange
and the number of submitted questions.

The [reading desk scenario](../../../docs/specs/059-agent-operations/reading-desk.md) shares 17 public and private requests with the two TypeScript runtime paths.

See [the acceptance contract](../../../docs/specs/062-rust-agent/site.md) for the
scope and deployment boundaries.

Run `cargo run --quiet --locked -- files` to print the public site as a file table. The [static publishing guide](../../../docs/specs/058-portable-web/static-files.md) explains how to stage this output.

The [library site settings](../../../docs/specs/058-portable-web/library-site-v1.json) supply the page metadata, private noindex policy, missing and error text. Visit `/library` to follow the local redirect to `/`.

After building `@ever-zero/plugin-conversation-client`, run `cargo test --locked -- --ignored` here to check private question delivery through the JavaScript action transport over loopback HTTP. The server uses an ephemeral address and a disposable reader. The test verifies replay and changed-input conflict.

The server also mounts `/ask/view`, `/ask/respond` and `/ask/cancel`. Try a message beginning with `Review first: ` to request confirmation before answering. This is a practice interaction and grants no new access. The HTTP test restores a pending prompt in a new store, accepts the answer and recovers it. The listener processes one request at a time. Test interruption with concurrent workers using the [Rust web crate](../../web/README.md).

## Use the HTML desk

The private `/questions` page accepts the same local authorization header as `/desk`. An authenticated host must supply it on each request. The page never asks a reader to paste a credential. It displays the latest eight exchanges, handles ordinary HTML form posts and redirects to a fresh GET after each accepted change. Start a question with `Review first: ` to practice approving or declining it. Questions submitted by another client remain bound to that client for approval.

To check the real forms with two temporary readers, build the TypeScript dependencies of `@ever-zero-example/portable-app` and install the browser used by the conversation client tests. Run these commands from the repository root.

```sh
pnpm --filter '@ever-zero-example/portable-app^...' build
pnpm --filter @ever-zero/plugin-conversation-client exec playwright install chromium --only-shell
cargo test --locked --manifest-path rust/examples/site-agent/Cargo.toml chromium_private_forms -- --ignored
```

[Form admission and privacy](../../../docs/specs/058-portable-web/forms.md)

Attach [private reading notes](../../../docs/specs/058-portable-web/uploads.md) to search up to eight plain text files with a combined limit of 64 KiB. Try a note containing “The garden hosts Cedar Gate readings.” and ask “Review first: What does the garden host?” Reload the desk before approving. A later question without a file searches the public library articles.
