# Site pages, redirects and recovery

A site host owns the page title and description, the language of the document and the destination of every redirect. A renderer supplies a validated HTML fragment. An application can publish a complete HTML page while continuing to expose JSON and Markdown on the same route.

## Contract

- Enable site presentation explicitly. Configure one title and description per route pattern and separate text for missing pages and failures. Both text fields must be nonempty and free of ASCII control characters. Titles allow 256 UTF-8 bytes and descriptions allow 1,024. Choose a language with a two or three letter primary subtag and an optional two letter region.
- Escape page text in the host. Include a viewport and UTF-8 declaration. A private page gets a noindex directive and keeps its private cache headers. Titles and descriptions are fixed site copy. Keep names, identifiers and query strings out of metadata.
- Map an exact, otherwise unclaimed route to one canonical public path with status 307 or 308. Reject duplicate sources, unresolved targets, private targets, chains, external destinations and routes that would mask a declared page. Never reflect a query string. GET and HEAD return an empty redirect response. Other methods receive 405 and cannot trigger an action through an alias.
- Reserve a short, accessible HTML page for missing routes and failed renders. Use only configured headings and explanations. Retain the original HTTP status. Never include a path, exception or provider response. Preserve the standard machine-readable failure response for other negotiated representations. Authentication failures stay empty.
- Serve static HTML with the same metadata as a successful public request. A redirect is a deployment rule and cannot be exported as a document. JSON and Markdown bodies retain their original bytes. Existing hosts can continue serving fragments.
- Stream the HTML prefix, validated fragment and suffix in order on the TypeScript host. Consumer cancellation must reach the fragment reader. A failure after headers commit terminates the stream. The Rust host renders a bounded document in memory.

## Acceptance

Run a single set of routes and response fixtures in both languages. Include public and private pages, parameter routes, cookies, HEAD, disabled methods, local aliases, invalid settings, escaped text, failed rendering and non-HTML requests. Compare the public static files from the reading desk. Verify that redirect and missing-page requests never perform inference.

## Use the same settings on both hosts

The [library settings](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/058-portable-web/library-site-v1.json) are a working example. The root page is public, the reading desk requires an authenticated principal and `/library` is a permanent alias for the root. Both hosts use the same presentation settings with their own route tables and identity checks.

In TypeScript pass `site` alongside `routes` to `createDocumentApplication`. TypeScript validates the keys of `site.pages` against the inferred route patterns. The host checks settings at startup. Use fragment projectors with UTF-8 output. Keep complete documents such as build skeletons separate. The host frames each normal HTML response after projection, so cached plans stay independent of metadata.

In Rust, deserialize the settings as `ever_zero_web::site::DocumentSite`. Call `DocumentApplication::new(routes, source).with_site(site)?` before listening. The same call supplies static export. It requires no additional features or runtime dependencies.

The shared site fixture contains 24 HTTP cases and twelve invalid redirect configurations. It checks full pages, including private noindex directives, fallback content, cache policy, machine formats, redirect destinations and rejected methods. A separate TypeScript test disconnects while a read is pending. The example compares all three exported files byte for byte.

For a reviewed sitemap, crawler rules and a Markdown index, enable [public discovery](./discovery.md). This is optional for both dynamic sites and static publishing.

For ordinary public links and a slow secondary source, use [progressive page delivery](./progressive.md). The regular handler and static exporter still produce the complete base article in one representation.
