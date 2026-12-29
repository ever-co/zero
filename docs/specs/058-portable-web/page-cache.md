# Publishing a public page

Spec 058 FR-013 through FR-016 · Contract v1

A publisher prepares HTML, JSON and Markdown for one **concrete public route** in the background. Readers see the last complete publication. An explicit withdrawal removes it from the origin immediately. The cache is optional and sits outside the request pipeline. Sites that require fresh or individualized rendering keep their existing document handler.

## Admission

- **FR-013.** Bind the application, tenant and release to immutable host configuration. Limit each identifier to 1–64 ASCII letters, digits, hyphens or underscores. Use portable static paths from FR-007. Resolve against the live public route table before reading or writing a page. An operator can still withdraw a formerly public path after removing its route.
- Require the host to confirm anonymous, non-preview access on each lookup. Pass through other identities, queries, credential headers, role overrides, preview flags, conditions, ranges, cache bypass directives and methods other than GET or HEAD. The host still authenticates dynamic requests. Cache misses never grant access.
- HTML, JSON and Markdown use the normal Accept policy. Keep negotiated responses out of shared HTTP caches. Return only known metadata and an empty body on HEAD. Do not copy origin cookies, diagnostic headers or per-request policy into the published record.

## Storage

- **FR-014.** Use `ezp1-` plus lowercase SHA-256 of UTF-8 bytes for the four fields application, tenant, release and path joined by a single LF with no trailing newline. The tag is an opaque identifier, never a permission or a secret. Revisions start at zero for absent rows. Each successful publication or withdrawal increments the integer by one. Do not discard tombstones or recycle revisions.
- Capture the revision *before* starting work. Export all three files from a public application bound to a single immutable data snapshot. Change release when the layout, routing, policy or rendering code changes. Advance the data version on source edits to prevent stale plan reuse. Reject partial artifacts and payloads over 4 MiB in aggregate. Commit the complete triple only if the expected revision still holds. A crash or failed export leaves the preceding publication untouched. No write lock spans rendering. Report a lost race to the publisher. A retry must start with a fresh source.
- **FR-015.** Use identical records and atomic conditional writes across processes. Test two hosts opening one SQLite database in both orders. Exercise interruption, a late publisher after withdrawal, a failed export, simultaneous publishers, tenant and release isolation, credentialed requests and machine representations. SQLite is for workers on the same host with appropriate file locking. A distributed deployment supplies a transactional store.

## Edge delivery

- **FR-016.** Opt in only on public files at `/_ever/pages/{tag}/{revision}/index.{html,json,md}`. The generation and representation are part of the URL. No shared cache key can conflate two formats or two applications. Check the current revision at the origin. Reserve this namespace exclusively for material safe to publish to everyone.
- Bind provider cache headers and a purge operation to one tag. Expose a retryable purge separate from the durable commit. A failed edge operation must never silently claim a rollback or rerun a render. A CDN can still serve withdrawn public bytes until propagation or expiry. Do not use this mechanism for revocable access. Exercise live cache rules, private bypass and purge propagation on each isolated deployment before rollout.

## Use the page cache

Pin the publisher to a fresh facts snapshot for the duration of a refresh. Allocate a different scope for each application, tenant and release. A separate public hostname or a verified routing table must select the tenant before lookup. Never take that decision from a query parameter or an unverified forwarding header.

### TypeScript

Here `app` is the [document application](./application.md). The host supplies a private SQLite filename outside the served tree. Use `createMemoryPageStore()` for a single process.

```ts
import { createSqlitePageStore, openPublicPage } from "@ever-zero/runtime"

const store = await createSqlitePageStore(filename)
const home = await openPublicPage(app, {
  application: "library", tenant: "blue", release: "r1", path: "/"
}, store)

// A publisher job with a pinned data version
const result = await home.refresh()
if (result.status === "conflict") {
  // Another publication or withdrawal won. Review the current source before retrying.
}
if (result.status === "purge-pending") {
  // Persist the failed purge in the host's queue. Retry only home.retryPurge().
}

async function serve(request: Request, publicReader: boolean) {
  const page = await home.serve(request, publicReader ? "public" : "isolated")
  if (page) return page
  if (new URL(request.url).pathname.startsWith("/_ever/pages/")) {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } })
  }
  return app.handle(request)
}
```

Derive `publicReader` from host authentication and preview policy. The handler also rejects credential headers even if the host incorrectly admits a cookie. Keep the dynamic handler's own authorization and privacy checks. Call `store.close()` after the last in-flight operation. For multiple pages choose the approved binding by document path or tag before calling `serve`.

### Rust

The `page` feature supports memory and custom stores. The `sqlite` feature also provides `SqlitePageStore`. This example shares a database and tag with the TypeScript application above. The Rust host can publish, serve and withdraw independently.

```rust
use ever_zero_web::page::{PageAccess, PageAddress, PublicPage, SqlitePageStore};

let store = SqlitePageStore::open(&filename)?;
let address = PageAddress {
    application: "library", tenant: "blue", release: "r1", path: "/",
};
let home = PublicPage::open(&app, address, &store, None)?;
let outcome = home.refresh()?;
let access = if public_reader { PageAccess::Public } else { PageAccess::Isolated };
let hit = home.serve(&request, access)?;
```

Handle `Publication::Conflict` and `Publication::PurgePending` just as in TypeScript. On a miss, return a private 404 for the reserved namespace and delegate ordinary paths to the authenticated application. The optional fourth argument implements `PageEdge`. The two deployment SDK bindings below run in TypeScript. A Rust host supplies its own header and purge transport or sends tag invalidations to a trusted deployment worker.

### Optional edge adapters

Pass one adapter as the fourth argument of `openPublicPage`. Only exact versioned file responses carry its headers. To get an HTML path after a committed refresh, call `home.file(result.revision, "html")`. A withdrawal calls `home.withdraw()`, advances the revision and triggers the same purge. Withdrawal affects the published copy. Change or remove the source route as well if the dynamic handler must stop serving the document.

| Adapter | Scope and failure handling |
|---|---|
| `createVercelPageEdge(60)` from `@ever-zero/deploy-vercel` | [Cache tags](https://vercel.com/docs/caching/cdn-cache) and the [Functions SDK](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package) use the current project's request context. The adapter checks for a purge bridge before calling the foreground tag deletion API. A missing bridge leaves the purge pending. Run retries inside the same project's function. |
| `createCloudflarePageEdge({ zoneId, token })` from `@ever-zero/deploy-cloudflare` | [Cache tags](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-tags/) and a zone-scoped [purge request](https://developers.cloudflare.com/api/resources/cache/methods/purge/) require a configured cache rule and a server-only token supplier. The adapter rejects redirects, transport errors and unsuccessful provider responses. |
| No edge adapter | The origin reads the latest revision from the selected store. No deployment credentials are required. |

The default adapter lifetime is 60 seconds. Limit it to 1–86,400 seconds. Configure edge bypass for credentials and previews before routing to the origin. Do not apply a blanket cache rule to application URLs. If a process fails between commit and purge, reconcile the tag from the publication job. A successful provider call acknowledges the request only. Check propagation from another location.

## Verification

Run the runtime build from the workspace root before the cross-process test.

```sh
pnpm --filter '@ever-zero/runtime...' build
pnpm --filter @ever-zero/runtime exec vitest run test/web/page.test.ts test/web/rendered.test.ts
pnpm --filter @ever-zero/deploy-vercel --filter @ever-zero/deploy-cloudflare exec vitest run src/page-edge.test.ts
cargo test --locked --manifest-path rust/web/Cargo.toml --all-features --test page -- --include-ignored
```

The two hosts share 30 admission cases in `packages/runtime/test/web/pages-v1.json`. A Node process writes a page, the Rust process replaces it, a new Node process exits mid-refresh and another verifies the Rust files and withdraws them. The original process then attempts a stale write. Local tests use the installed SDK with a request bridge and a simulated zone API. Hosted cache hits, rule precedence and purge latency require separate checks.
