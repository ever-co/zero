# Public discovery for readers and agents

A host can publish a reviewed subset of its documents at a stable HTTPS origin. Search crawlers get a [sitemap](https://www.sitemaps.org/protocol.html). Reading agents get a concise [Markdown index](https://llmstxt.org/) with direct links to Markdown representations. The [crawler rules](https://www.rfc-editor.org/rfc/rfc9309) describe the public subset. Authentication and access checks still apply to every protected endpoint.

## FR-030. Select public documents

- Require an explicit origin, site title and summary and a nonempty list of concrete public paths with reviewed titles and descriptions. Optional last modification dates must be real calendar dates. Do not generate dates during a build.
- Accept only canonical HTTPS origins with lowercase DNS labels and no credentials, port, path, query or fragment. Never use request headers to construct outbound links. Require portable document paths and reject private, missing or duplicate selections. A route parameter must be resolved to a concrete value before publication.
- Reject conflicts with document routes or redirects, including parameter patterns that cover a discovery file. Do all checks before the first document lookup, model call or file write. Keep the approved settings independent from later mutations of host configuration.
- Generate deterministic UTF-8 bytes in ascending path order. Emit exactly `robots.txt`, `sitemap.xml` and `llms.txt`. Do not enumerate private paths, aliases or unlisted pages. The concise site index complements the independent data repository and full-text providers.

## FR-031. Serve the reviewed views

- Serve only GET and HEAD on these paths. Reject query variants. Publish no request data. Use explicit media types, byte lengths and MIME sniffing protection. Requests carrying credentials use private cache policy. Do not load page content or run inference to answer an index request.
- Map each reviewed Markdown link to the public document's ordinary Markdown projection, preserving credential isolation. Serve the same links in exported trees and add discovery relations to successful public document responses. Unsupported methods may never run an application action through this alias.
- The ordinary host remains unchanged when discovery is disabled. A site may instead use a different discovery provider.

## FR-032. Stage a public tree

Keep a separate, validated set of discovery files. The existing public HTML, JSON and Markdown file contract stays unchanged. Publishers can opt in with the same configuration. Reconcile all listed URLs with the approved export before touching the destination. Generate the same bytes in both runtimes and on independent directory and Build Output publishers. No account or network is required to stage the files.

## Configure a site

Use public editorial copy. The site in this example has a public route at `/`, a public route at `/articles/:slug` and a private workspace. Only two concrete pages appear in the indexes.

```json
{
  "origin": "https://library.example",
  "title": "West Library",
  "description": "Public guides for readers.",
  "pages": [
    { "path": "/", "title": "Library", "description": "Start here." },
    { "path": "/articles/press_1-a", "title": "News", "description": "Library updates.", "modified": "2026-09-10" }
  ]
}
```

Include 1 to 1,000 pages. Use a lowercase ASCII DNS name with at least two labels and an alphabetic suffix. IP addresses and encoded internationalized labels are unsupported. Each path segment starts with a lowercase ASCII letter or digit and may also contain hyphens or underscores. Use plain, single-line titles up to 256 UTF-8 bytes and summaries up to 1,024 bytes. Supply a reviewed `YYYY-MM-DD` date or omit it. The crawler rules must fit in 500 KiB.

In TypeScript, pass this object as `discovery` when constructing the application. The publisher checks the approved paths again. Choose a directory or Build Output adapter for `stageStaticDocuments`.

```ts
const app = createDocumentApplication(providers, { routes, site, discovery })
const approved = discovery.pages.map(page => page.path)
const files = await app.exportStaticFiles(approved)
await stageStaticDocuments(files, approved, outputDirectory, { discovery })
```

In Rust, deserialize the same JSON as `ever_zero_web::discovery::DocumentDiscovery` and attach it before listening.

```rust
let app = DocumentApplication::new(routes, source)
    .with_site(site)?
    .with_discovery(discovery)?;
let indexes = app.discovery_files();
let documents = app.export_static_files(&["/", "/articles/press_1-a"])?;
```

Use `app.handle` for HTTP delivery. A reader can request `/llms.txt` and then `/articles/press_1-a/index.md` without setting an Accept header. Reading the Markdown document follows the ordinary rendering path. Reading an index uses only approved metadata.

Custom publishers can read the three files through `app.discoveryFiles()` or `app.discovery_files()`. Keep a single approved set for the exported pages and the indexes. In TypeScript, `planDiscovery(discovery, approved)` also returns explicit media types. With discovery disabled, both applications return an empty file map and register no discovery paths.

Crawler directives are advisory. A public page excluded from the index is still public. Keep restricted pages behind authorization and out of the static tree.

## Acceptance

Share byte fixtures and negative cases across both languages. Include a parameterized route, a private route, a public page excluded from the index, Markdown punctuation, UTF-8 text, invalid dates, malicious origins, path collisions, GET, HEAD, credentials, query and method handling. Verify the Markdown URL returns the original projection and a publisher cannot advertise an unapproved path.
