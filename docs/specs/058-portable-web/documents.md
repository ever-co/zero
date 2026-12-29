# Document applications

Use `createDocumentApplication` to serve a website and private application from one ordered
route table. It returns the existing runtime with `resolve(path)` and `exportStatic(paths)`.
The host owns the table and authorization. A project data repo still contains facts only.

```ts
import { createDocumentApplication } from "@ever-zero/runtime";

const app = createDocumentApplication(providers, {
  version: "site-2",
  routes: [
    { pattern: "/", access: "public" },
    { pattern: "/jobs/:id", access: "public", layouts: ["Site", "Jobs"] },
    { pattern: "/jobs/new", access: "private", layouts: ["Workspace"] },
    { pattern: "/team/:team", access: "private", layouts: ["Workspace", "Team"] },
  ],
  async authorize(request, match) {
    const actor = await sessions.identity(request);
    if (!actor) return false;
    if (match.pattern === "/team/:team") {
      return teams.canRead(actor, match.params.team);
    }
    return match.pattern === "/jobs/new" && actor.grants.includes("jobs.create");
  },
});

const response = await app.handle(request);
```

The example names services and components supplied by the host. A private path needs a positive
authorization decision, even if a public parameter route also matches. A request to `/jobs/new`
reaches the private page. `/jobs/42` is public. A signed-in visitor or a request with cookies
still gets an isolated render. Mount [POST handlers](./actions.md) separately.

## Resolution rules

- Select literals before parameters at the first differing segment. A parameter occupies
  one complete segment and begins with a colon. Names use ASCII letters, digits and underscores
  and cannot start with a digit. Each pattern supplies its own access rule and ordered layouts.
- Compile the manifest once. Refuse ambiguous shapes such as `/jobs/:a` and `/jobs/:b`.
  Unmatched paths return 404. No general renderer receives them.
- Use a canonical pathname with up to 2,048 characters. Literal segments use ASCII letters,
  digits, dots, hyphens, underscores and tildes. Parameters can also contain non-ASCII text
  encoded with uppercase UTF-8 percent escapes. Reject empty, dot and parent segments,
  encoded ASCII, malformed escapes and controls.
- `resolve` accepts a pathname without query or fragment. If the HTTP server exposes a raw
  request target, check its pathname before constructing a Fetch Request. The URL parser
  can normalize dot segments before the runtime sees them. Authorize the matched target.
- Keep layout names in outer-to-inner order. The host wraps the validated child in kit
  components, checks the composed tree against the kit schema and projects it for the requested
  audience. A repeated request starts from the original cached plan.

## Export public paths

```ts
const artifact = await app.exportStatic(["/", "/jobs/42", "/jobs/91"]);
```

Pass a finite list of concrete public paths from your data snapshot. The exporter checks
the entire list before rendering, removes duplicates and sorts paths. It calls the same
host for HTML, JSON and Markdown, with anonymous GET requests and no session credentials.
Private, failed or degraded responses abort the operation. The result has the existing
`tier0Routes`, `surfaces` and `routeAudiences` fields. Provide the remaining bundle and
version metadata at the deployment boundary. The export only returns data in memory.

Use a pinned data version, deterministic providers and a consistent cache policy for
reproducible bytes. The table owns link resolution. Do not mix it with a second manifest,
the older exact-path `webRoutes` option or shadow dispatch.

## Run the Rust application

The [Rust example](../../../rust/web/examples/documents.rs) mounts a home page and a
parameterized note under a shared `Main` layout. It uses a local content source. Run these
commands from the repository root in separate terminals.

```sh
cargo run --locked --manifest-path rust/web/Cargo.toml --example documents
curl -i http://127.0.0.1:8080/notes/coast
curl -i -H "Accept: text/markdown" http://127.0.0.1:8080/notes/coast
curl -I -H "Accept: application/json" http://127.0.0.1:8080/
```

Print the deployment fields as JSON without starting a server.

```sh
cargo run --locked --manifest-path rust/web/Cargo.toml --example documents -- export
```

Use `DocumentApplication::new(table, source)` with a compiled `DocumentTable` and a host
implementation of `DocumentSource`. The table's route declarations also deserialize from the
same `pattern`, `access` and optional `layouts` fields as TypeScript. Keep these declarations
under host control. The handler takes a borrowed `http::Request<B>` and returns an
`http::Response<String>`. Pass the original URI and all headers, including repeated Accept
fields. Preserve response headers when integrating a transport.

1. Authenticate outside the application. Pass a verified principal to `handle`, or `None`
   for anonymous traffic. A cookie alone never admits a caller. The default `authorize`
   denies all private routes. Override it to check the principal against the exact resource
   in the matched parameters.
2. Resolve facts in `load` only after admission. `LoadContext::Public` may use a shared
   snapshot. `LoadContext::Isolated` carries a possible verified principal and must bypass
   shared cache reads, writes and in-flight work. The application stores no request cache.
3. Return a complete grounded `Document` or a typed `DocumentError`. A missing resource
   returns 404. Bad input plans return 502. Unsupported composed layouts and unavailable
   sources return 500. Failure responses never include input text or host diagnostics.
4. Call `export_static` with public paths. It loads a single document per unique path in
   the public context. The same validated tree supplies all three projections. Serialize
   the returned `DocumentArtifact` with `serde_json` at the deployment boundary.

### Supported Rust plans

`Document::article` builds an article from a title and plain paragraphs. For structured
input, `Document::from_json` accepts this [UIPlan](../004-render-ir/data-model.md) subset.

```json
{
  "catalogId": "ever-zero.web",
  "catalogVersion": "1.0.0",
  "root": {
    "component": "Article",
    "props": { "text": "Coast & estuary" },
    "children": [
      { "component": "Paragraph", "props": { "text": "Herons at low tide." } }
    ]
  }
}
```

The catalog supports `Main`, `Aside`, `Footer`, `Header`, `Heading`, `Hero`, `Article`,
`Section`, `Panel`, `Card`, `Paragraph` and `Text`. Only the optional string prop `text`
is accepted. Omitted children become an empty array. Paragraph and Text are leaves.
The decoder accepts up to 256 KiB of input JSON. The composed tree including layouts
may contain up to 512 nodes, 32 levels and 64 KiB of UTF-8 text. Unknown fields, links,
interactivity, partial nodes and custom templates are unsupported.

HTML uses the kit's escaped attribute and element text with stable node IDs. The JSON
surface carries the plan with sorted keys. Markdown is the kit's machine-readable outline.
Treat it as data and disable raw HTML if displaying it through a Markdown processor.
The Rust host is synchronous. Agent execution, session storage, persistent caching,
deployment and other rendering modes stay outside this handler.

The two runtimes share [request cases](../../../packages/runtime/test/web/rendered-v1.json)
and a [complete example artifact](../../../packages/runtime/test/web/rendered-artifact-v1.json).
They check the HTML kit's actual rendered bytes, response status, content type, caching,
method rejection and empty HEAD bodies.
