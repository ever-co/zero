# Public site files

058 FR-007. Export a reviewed list of public documents as ordinary UTF-8 files from either host. This path is for static hosting with explicit URLs. Use the application handler for negotiation on one URL, authenticated responses, actions and streaming.

## Contract

- Call `app.exportStaticFiles(paths)` or `app.export_static_files(&paths)`. Both return a file table keyed by relative POSIX paths. A direct static host serves `index.html`, `index.json` and `index.md` under each directory. Configure its standard HTML, JSON and Markdown media types. The root is special only because its files have no directory prefix.
- Preflight every path through the public route table before resolving content. Apply the same plan, layout and export checks as a normal document export. Produce a complete result or fail. Never write files while resolving.
- The portable subset admits `/` and lowercase ASCII segments with at most 64 letters, digits, hyphens or underscores. Start each segment with a letter or digit. Refuse device filenames, dots, empty segments, percent escapes, reserved paths, query strings and fragments. Limit the URL path to 1,024 bytes. These restrictions apply to generated file paths only. Other valid routes can still use the HTTP handler.
- Validate a service function entry by loading it as an ES module and invoking its default handler. Keep provider runtime versions and routing rules in the deployment package. Exercise both public and private surfaces before promoting a new application deployment.

## Packaging

Hand the returned map and the approved public paths to an operator-controlled static publisher. The Node directory and Vercel Build Output providers expose `stageStaticDocuments(files, paths, directory)` with the same arguments. Each requires a new directory under a trusted build parent. Check the complete map before creating it. Never ship a partial build after a failed write. Never expose a session database or the facts tree as that directory. A provider with an HTML-only hot set can carry the directory's HTML and serve the JSON and Markdown from a separate static asset directory. Use an HTTP application if the provider cannot serve the required types. No assets, scripts or private routes are implicitly copied.

The optional [Vercel provider](https://vercel.com/docs/build-output-api/v3/configuration) uses the [Node.js 26 runtime family](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) for generated functions. The static files also work with a plain file server. Local packaging does not provision a deployment or configure a CDN.

## Local example

Produce the same library as a file table with either host. These commands print a JSON object with UTF-8 string values. Redirect the output to a private build file when comparing hosts. The example has one public URL.

```sh
cargo run --quiet --locked --manifest-path rust/examples/site-agent/Cargo.toml -- files
pnpm --filter @ever-zero-example/agent-loopback exec tsx src/export.ts
```

Choose one publisher in the trusted build process. The generic directory publisher returns the path of a static document root. The optional Build Output publisher returns its generated output directory. Both reject an existing staging directory. Restrict write access to its parent.

```ts
import { stageStaticDocuments } from "@ever-zero/deploy-node";

const paths = ["/"];
const files = await app.exportStaticFiles(paths);
const root = await stageStaticDocuments(files, paths, "./site-preview");
```

To target Build Output v3, import the same function from `@ever-zero/deploy-vercel`. The provider places the public documents under `static`, sets media types and maps HTML routes explicitly. No catch-all renderer, revalidation service or private function is included. To publish from Rust, parse the file table emitted by the Rust process and pass the resulting object as `files`. Keep the path list in trusted build configuration. The publisher checks names, completeness and text encoding. The application is still responsible for the safety of the content.

Include reviewed [public images and fonts](./assets.md) using the optional fourth argument. Both publishers stage the same content-addressed paths alongside the ordinary public documents.
