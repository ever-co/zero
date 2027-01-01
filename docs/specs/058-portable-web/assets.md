# Public images and fonts

## FR-019. Public build inputs

Both document hosts accept a trusted build list of public raster images and WOFF2 fonts. Keep private uploads, generated model output, local paths and arbitrary URLs outside this list. Each item has a unique lowercase identifier, declared media type and immutable byte content. Supply pixel dimensions for an image. Inputs are decoded and approved by the host's media pipeline before registration. The framework checks bounds and file signatures, then snapshots the bytes. A signature check alone cannot establish that a file decodes or is safe to publish.

Use 1–64 lowercase letters, digits and hyphens starting with a letter. Allow PNG, JPEG, WebP, AVIF and WOFF2. Each image dimension is 1–16,384 pixels. Admit up to 256 assets with a maximum of 8 MiB each and 64 MiB total. Reject the entire build on invalid input. Use a URL of the form `/_zero/assets/<sha256>/<id>.<extension>` with a lowercase hexadecimal SHA-256 digest of the bytes. Changing a file changes its address. Never accept a path or a digest in place of the bytes.

## FR-020. Delivery and caching

Mount the reserved prefix before document dispatch. Read only the registered bytes. GET returns the content, media type, length, strong ETag and nosniff. HEAD retains the response headers without a body. Honor a matching If-None-Match validator on GET and HEAD, including weak validators and lists. Serve immutable public responses for one year when anonymous. Credentialed requests use private no-store. Reject unregistered names, query strings and unsupported methods. Never render an HTML error or an agent response for a missing asset. The catalog does no filesystem or network I/O during a request.

## FR-021. Responsive media

A trusted page can render a responsive image from a source and smaller approved variants of the same aspect ratio. Sort by width, reject duplicate widths and include the source. Fix the declared dimensions to reserve space, escape the text alternative and use lazy loading. A font preload includes the font media type and anonymous cross-origin mode. These helpers emit no scripts. Neither helper lets generated text supply an asset URL. Each host may use a custom adapter to produce local transformation URLs instead of prebuilt variants. Bound the candidate count, dimensions and quality. Keep the approved original as a fallback.

## FR-022. Publishing

The local directory and optional Build Output publishers stage the same immutable bytes with public documents in a new directory. Validate the entire input before creating the directory. Only an explicitly configured provider may add image transformation rules. Restrict its allowed inputs to the registered local images and its widths and quality to selected values. Never enable remote fetching. Verify delivery headers, transformation quality and cache behavior on each live target before release.

## Use the public catalog

In TypeScript pass `assets` to `createDocumentApplication(providers, { routes, assets })`. Mounting the catalog reserves the public media path even for missing names. A host with an additional source of authentication can call `assets.serve(request, true)` first to enforce private caching.

```ts
import { compileAssets } from "@ever-zero/runtime";

const assets = await compileAssets([
  { id: "cover", type: "image/png", bytes: full, width: 800, height: 400 },
  { id: "thumb", type: "image/webp", bytes: small, width: 320, height: 160 },
  { id: "body", type: "font/woff2", bytes: font },
]);
const picture = assets.image("cover", "A guide to the reading rooms", ["thumb"]);
const preload = assets.preloadFont("body");
```

Here `full`, `small` and `font` are already approved byte arrays. Use the picture in a trusted renderer, the hint in the document head and `assets.address("body").url` in the matching font declaration. Keep the list fixed for the lifetime of a release. Retain the versions referenced by older cached pages during a rolling release.

In Rust, enable the `page` feature, collect the same inputs as `ever_zero_web::assets::PublicAsset` values and call `AssetCatalog::compile(inputs)`. Use `app.handle_with_assets(&request, actor, &catalog)` for a single binary response path. To compose middleware yourself, try `catalog.serve(&request, has_credentials)` before invoking the document handler. A returned response, including a 404, is final. Use `catalog.image("cover", alt, &["thumb"])`, `catalog.preload_font("body")` and `catalog.files()` for server rendering and static publishing. An `ImageProvider` can also supply relative URLs to `catalog.transformed`.

## Choose a publisher

Both [static publishers](./static-files.md) accept `{ assets: assets.files() }` as a fourth argument to `stageStaticDocuments`. The directory publisher writes the immutable files. Configure a static server to preserve the media types and public cache behavior. Keep the static tree free of authenticated content. A host that needs private cache handling on credentialed requests must serve those requests through the application or a configured edge rule.

The optional [Vercel Build Output provider](https://vercel.com/docs/build-output-api/configuration) accepts an additional `images` setting. Pass the same settings to the image helper and the publisher.

```ts
import { stageStaticDocuments, vercelImages } from "@ever-zero/deploy-vercel";

const images = { widths: [320, 640], quality: 80 };
const picture = assets.image("cover", "Reading rooms", vercelImages(images));
// Render picture into the approved documents before staging.
await stageStaticDocuments(pages, paths, output, { assets: assets.files(), images });
```

The optional [Cloudflare provider](https://developers.cloudflare.com/images/transform-images/transform-via-url/) exports `cloudflareImages(images)` for a zone configured for same-site transformations. Use either provider in place of the local variant list. The original registered image remains the fallback. No optimization service is enabled by registering a file. Check transformed responses and costs in the target deployment.
