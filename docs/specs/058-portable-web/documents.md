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

Rust exposes equivalent matching, layout order and public path selection through
`ever_zero_web::routes::DocumentTable`. Host code must perform authorization and validate
the composed tree. Rendering and artifact production currently run through TypeScript.
