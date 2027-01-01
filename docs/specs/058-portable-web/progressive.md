# Navigating and reading a page while it loads

A public article can display a table of contents before a slow bibliography is ready. A private application can load additional read-only status sections after the main response. A browser without scripts gets the same document. All links remain usable if a later read fails.

## FR-017. Navigation

Opt into a host-owned navigation landmark with a short accessible label and one to sixteen distinct concrete public paths. Validate against the same compiled page table as static export. Refuse aliases, unresolved paths, cross-origin targets, duplicates and private destinations. Escape the label and each link title as text. Use ordinary anchors. Mark the exact current path with `aria-current="page"`. Omit navigation on failures, redirects and non-HTML requests. Export with the same links.

## FR-018. Progressive delivery

A host can opt into additional sections for an individual request. Run normal method, negotiation, route and access checks first. Preserve the regular route response for non-HTML, redirects and failures. Require a configured site. HEAD never evaluates a section. Keep successful progressive HTML private with no storage, including a public route with user-specific additions. Never include additions in a shared page, static export or machine representation.

Emit the document opening and original validated article before asking for the next section. Use a pull-based source and start at most one read at a time. Stop on disconnect. The TypeScript source receives an abort signal. Rust hosts drop the iterator when the response is abandoned. Sources must enforce their own I/O deadline and recheck access for delayed private reads.

Accept up to sixteen additional sections with one heading of up to 256 UTF-8 bytes and one to sixteen paragraphs of up to 4096 bytes each. Escape all text and reject empty strings, ASCII controls and malformed Unicode. Cap the total section input at 64 KiB. Stop with the site's fixed failure copy on an invalid section or a source failure, then close the document once. Never expose a provider error, create another generation attempt or change the status after the first byte. A failing original article stream is a transport error.

## Acceptance

- T013. Compare both hosts against the same navigation, section and failure output. Check public path admission and static export. Read through the first article before producing a delayed section. Exercise cancellation, failure, method and credential boundaries.
- T014. Check navigation and delayed sections in a browser with scripts disabled. Run the same check through the [packaged Node application](./http-stream.md#fr-025-package-a-dynamic-application). Verify buffering separately before promising first-byte timing.

## Host integration

In TypeScript, pass `navigation` in the site settings. In Rust, install a site and then call `with_navigation`. Both accept the [same menu data](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/packages/runtime/test/web/progressive-v1.json).

```ts
// The application has already registered the page and its authorization handler.
const list = ["Nearby branches", "Special collections"];
return app.handleProgressive(request, async signal => {
  const title = list.shift();
  if (!title) return;
  const paragraphs = await directory.readForCurrentReader(title, signal);
  return { heading: title, paragraphs };
});
```

Create a new source for each response. Never share a cursor between users. Return `undefined` when done. A failed read renders fixed error copy. Always pass the signal into any slow operation.

In Rust, `handle_progressive(&request, actor, sections)` takes an iterator of `Result<PageSection, DocumentError>`. Write each item of the response body as a separate UTF-8 chunk. Stop polling and drop the body when the connection closes. A blocking reader belongs on a worker with a deadline. See [the executable example](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/rust/web/tests/rendered.rs). The [HTTP adapters](./http-stream.md) let Node and Rust stream through an accepted connection. Check buffering separately at every intermediary.
