# Web application and Rust conformance

A publisher serves HTML and structured agent data at a stable URL. A private application built on the same facts must not leak its responses into a public cache.

- FR-001. Define versioned, language-neutral request and response policy vectors for content negotiation, allowed methods and cache privacy. Include browser and machine Accept values, quality factors, rejection, HEAD, authentication and cookies. Preserve existing behavior for unmapped routes.
- FR-002. Implement the contract in TypeScript and Rust from shared fixtures. Run both test commands in CI. Document unsupported features. The Rust host must not introduce another facts format.
- FR-003. Connect the policy to a working host path. Demonstrate public and private requests with the same route and data. A private response must bypass public cache reads and writes. Respect Vary and return no body on HEAD.
- FR-004. Evolve toward host-owned server actions. Enforce identity, CSRF, explicit action grants, schema checks, idempotency, invalidation and audit before accepting a mutation. Generated markup cannot register handlers.
- FR-005. Add nested routing, typed parameters, redirects, not-found/error boundaries, metadata, form enhancement, stream cancellation, asset handling, incremental regeneration and deployment adapters in independent conformance cases.
- FR-006. Run the document application in Rust as an HTTP handler and a public static exporter.
  Compare the rendered bytes with the TypeScript runtime and HTML kit for a bounded, inert
  subset of [the existing render plan](../004-render-ir/data-model.md).

- FR-007. Export [public site files](./static-files.md) on both hosts. Stage HTML, JSON and Markdown with two deployment providers. Reject unapproved, incomplete or ambiguous output before creating a build directory.

- FR-008. Support [complete site pages](./site.md), host-owned redirect rules and private error pages in both languages. Preserve machine representations and static HTML equivalence.

## Web contract v1

The host maps an exact URL pathname to public or private cache handling. It authenticates and
authorizes callers independently. The decision inputs contain only the method, Accept field,
credential presence and route isolation flag. Never pass credential values to the policy.

1. Reject methods other than GET and HEAD with 405 and `Allow: GET, HEAD`. A successful HEAD
   has the headers a GET would produce and no response body.
2. Choose HTML, JSON or Markdown using [HTTP media precedence](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.1).
   Each candidate uses its most specific range, then its greatest weight at that specificity.
   Compare positive weights across candidates. Break ties by specificity, then in the order
   HTML, JSON, Markdown. Only UTF-8 is supported. Ignore malformed ranges and unknown parameters.
   A missing Accept field allows all three. No match gives 406 before grounding.
3. Use isolated dispatch for authenticated sessions, requests with Authorization or Cookie,
   and every private path. Set `Cache-Control: private, no-store` on these responses and on
   errors. The anonymous path may share plans across projections. Its default `no-cache`
   asks HTTP caches to revalidate before reuse. Vary HTTP responses on representation
   and identity inputs.

The TypeScript host runs this policy inside `Runtime.handle`. The Rust library exposes the same
decision and dispatches to host-supplied handlers. Host code must perform login, authorization,
validation and credential handling outside the data repo. The web conformance job exercises
both hosts with the same tab-separated fixture file.

## Mutation admission v1

The host registers [server actions](./actions.md) separately from document handling. Both
languages check method, same-origin policy, verified identity, explicit grants, CSRF and
idempotency key shape. The TypeScript handler additionally validates the JSON body, audits
the operation, deduplicates concurrent requests and invalidates affected public views.
Host-owned authentication, business authorization and durable effect storage remain required.

## Document routes v1

See [Document applications](./documents.md) for a working host configuration and export instructions.

1. A host may opt into a closed table of public and private URL patterns. Compile the table
   once with the existing route manifest. A literal segment outranks a parameter at the first
   differing position. Reject ambiguous shapes and duplicate parameter names at boot.
2. Resolve a canonical pathname to a typed parameter map and an ordered list of layout
   components. Reject malformed escapes, traversal, encoded separators and ambiguous aliases.
   Return 400 for malformed paths and 404 for unmapped paths before invoking the agent.
3. Require an explicit host grant for private routes before grounding. Isolate the render
   even when the caller uses a session mechanism outside HTTP credentials.
4. Wrap the validated document with the declared layout components from inner to outer.
   Validate the composed plan and keep the original plan in the cache so a hit never nests
   the same layout twice. All negotiated representations consume the same layout structure.
5. Export only an explicit finite list of public paths. Produce stable ordering and the
   existing tier-zero route and audience tables. Rejection, private responses, redirects,
   missing representations or failed rendering must stop the export without returning a
   partially publishable artifact. Export never writes to the data repo.

## Document responses v1

1. Reuse the compiled route table and web policy. Resolve and negotiate before reading content.
   The host authenticates the request and explicitly grants a private match before loading
   a plan. Isolate credentials, session identities, private paths and errors.
2. Keep the existing UIPlan shape and HTML kit component vocabulary. Accept only complete
   plans with a supported catalog, known components and plain text props. Reject unknown
   fields, unsupported components, invalid layouts and excessive depth, nodes or text.
   Never interpret plan contents as code, markup, handlers or resource URLs.
3. Compose the declared layouts once. Return inert HTML, canonical JSON or a Markdown
   outline from the validated tree. Escape text and attributes. Send no body on HEAD.
   Return stable error codes without leaking rejected content or host diagnostics.
4. Preflight all static targets before loading plans. Use an anonymous public context,
   load once per unique path and produce all three representations from the same plan.
   A failed projection or load aborts the artifact. Match the TypeScript export fields,
   route ordering, surface names and content types.
5. Exercise the host over loopback HTTP. Compare TypeScript and Rust responses and
   artifacts against shared fixtures, including non-ASCII text, nested layouts and
   markup-like input, plus denied, malformed and failed requests.

[Turn stream contract](./turn-stream.md) · [Delivery plan](../056-portable-agent-runtime/plan.md) · [Acceptance tasks](./tasks.md)

The [trail guide](./application.md) exercises the TypeScript application host. The [reading desk](../062-rust-agent/site.md) uses the Rust web and conversation crates.

## Public regeneration v1

The [page cache contract](./page-cache.md) covers admission (FR-013), conditional publication (FR-014), shared storage (FR-015) and optional edge delivery (FR-016).

## Optional navigation and incremental HTML

The [progressive page contract](./progressive.md) covers a site-owned menu (FR-017) and private, demand-driven additions to a grounded document (FR-018).

## Optional public media

The [public media contract](./assets.md) covers a reviewed asset list (FR-019), conditional delivery (FR-020), responsive images and font preloads (FR-021), and staging on selected targets (FR-022).

## Optional HTTP streaming

The [HTTP delivery contract](./http-stream.md) covers response delivery and termination (FR-023) and asynchronous section readers in Rust (FR-024).

- FR-025. Allow a trusted host to [package a dynamic application](./http-stream.md#fr-025-package-a-dynamic-application) with the standalone Node deployment provider. Verify the built output in a separate process.

## Optional grounded planning

[Grounded pages](./grounded-pages.md) cover a private input snapshot (FR-026), complete layout decisions (FR-027), projection in both languages (FR-028) and independent planners (FR-029).

## Optional document discovery

[Public discovery](./discovery.md) covers reviewed document selection (FR-030), site and agent discovery over HTTP (FR-031) and independent static publishing (FR-032).
