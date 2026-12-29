# Lake field guide

A local website and a private agent can share the same route table and source data. This
example serves two fictional walks, exports public pages and opens a guest notebook for
questions about each route. It needs no credentials, model service or browser scripts.

## Run locally

Use the repository's Node and pnpm versions. From the repository root, install the example
and build its workspace dependencies.

```sh
pnpm --filter '@ever-zero-example/portable-app...' install --frozen-lockfile
pnpm --filter '@ever-zero-example/portable-app^...' build
pnpm --filter @ever-zero-example/portable-app start
```

Open [the guide](http://127.0.0.1:4173/), choose **Ask the guide**, then **Start as a guest**.
Ask “Which walk is shorter?” and follow up with “How high is the ridge?” The offline
adapter selects from the two walks using keywords. It shows both summaries for an
unrecognized question. The notebook keeps your exchanges until sign-out, expiry after
15 minutes or process shutdown.

Request a machine-readable projection directly or write a public artifact to stdout.

```sh
curl -H "Accept: text/markdown" http://127.0.0.1:4173/walks/juniper
pnpm --silent --filter @ever-zero-example/portable-app export
```

The artifact contains three HTML routes, the JSON and Markdown surfaces for each route,
an audience map and the stylesheet. The notebook still needs its live server.

## Verify the example

```sh
pnpm --filter @ever-zero-example/portable-app typecheck
pnpm --filter @ever-zero-example/portable-app smoke
```

The smoke script opens an ephemeral loopback port and closes it on completion. It checks
rendered output against the export, verifies guest forms over HTTP and exercises two
concurrent visitors, repeated sends, changed messages under a reused key and sign-out.

## How it works

- [Guide](./src/guide.ts) binds the route table and nested layouts to the HTML kit.
  The same [walks](./src/walks.ts) supply the page facts and deterministic conversation
  replies. The host adds [HTML controls](./src/view.ts) only to the appropriate pages.
- [Application](./src/app.ts) owns the guest-admission challenge, identity lookup and
  short-lived opaque cookies. A request-local context supplies a notebook only on
  authorized private requests. The static exporter has no such context.
- [Guest](./src/guest.ts) opens one native conversation and one action ledger per visit.
  The form carries only a message, a session-bound CSRF token and a retry key. The server
  selects the conversation, action grant and scope. Audit and receipt records stay in memory.
- [HTTP adapter](./src/server.ts) binds to IPv4 loopback, checks the Host against the
  actual listener and limits request size. A strict content policy disables scripts.

This is a local demo on plain loopback HTTP. A guest cookie grants access to a temporary
notebook on this machine. Do not enter sensitive data or expose the listener through a
proxy. For a deployed service supply verified identities, TLS, secure cookies, a durable
scoped session store, a shared action ledger and a private audit sink.

[Application contract](../../docs/specs/058-portable-web/application.md) ·
[Document routes](../../docs/specs/058-portable-web/documents.md) ·
[Server actions](../../docs/specs/058-portable-web/actions.md)

The application uses the same [bounded form parser](../../docs/specs/058-portable-web/forms.md) as the Rust reading desk. The [browser checks](../../rust/examples/site-agent/README.md#use-the-html-desk) exercise both live applications using temporary local identities.

Attach [private trail notes](../../docs/specs/058-portable-web/uploads.md) to ask about a line from a .txt file. The offline guide finds a matching word in the current notes and quotes a short excerpt. Try “Where is the bird hide?” with a line containing “The bird hide is near the weir.” The form accepts up to eight files and 64 KiB in total.
