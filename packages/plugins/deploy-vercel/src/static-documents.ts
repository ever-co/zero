/** 058 FR-007, FR-022. Static-only Build Output v3 with explicit media types. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { compileAssets, imageProvider, planStaticDocuments, planDiscovery, type DocumentDiscovery, type ImageSettings, type PublicAsset } from "@ever-zero/runtime";
import { writeBuildOutput, type VercelRoute } from "./build-output.js";

export function vercelImages(settings: ImageSettings) {
  return imageProvider(settings, (url, width, quality) =>
    "/_vercel/image?url=" + encodeURIComponent(url) + "&w=" + width + "&q=" + quality);
}

export async function stageStaticDocuments(
  files: Readonly<Record<string, string>>, approved: readonly string[], directory: string,
  media?: { readonly assets?: readonly PublicAsset[]; readonly discovery?: DocumentDiscovery; readonly images?: ImageSettings },
): Promise<string> {
  const plan = planStaticDocuments(files, approved);
  for (const file of media?.discovery ? planDiscovery(media.discovery, approved) : []) {
    plan.push({ ...file, route: "/" + file.path });
  }
  const settings = media?.images && { widths: media.images.widths, quality: media.images.quality };
  const transform = settings && vercelImages(settings);
  const catalog = await compileAssets(media?.assets ?? []);
  const assets = catalog.files().map(({ id, bytes }) => ({ ...catalog.address(id), bytes }));
  const images = assets.filter(item => item.width !== undefined);
  if (transform && !images.length) throw new TypeError("Image provider requires public image inputs");
  const overrides = Object.fromEntries(plan.map(({ path, contentType }) => [path, { contentType }]));
  const routes: VercelRoute[] = plan.filter(file => file.path.endsWith(".html")).map(({ route, path }) => ({
    src: "^" + route + "$", dest: "/" + path, continue: false,
  }));
  const exact = (path: string) => "^" + path.replaceAll(".", "\\.") + "$";
  for (const asset of assets) {
    overrides[asset.url.slice(1)] = { contentType: asset.type };
    routes.push({ src: exact(asset.url), continue: true, headers: {
      "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
    } });
  }
  const root = resolve(directory);
  await mkdir(root);
  const result = await writeBuildOutput({
    config: {
      version: 3, routes, overrides,
      ...(transform && settings ? { images: {
        sizes: transform.widths, qualities: [settings.quality], domains: [], remotePatterns: [],
        localPatterns: images.map(image => ({ pathname: exact(image.url), search: "" })),
      } } : {}),
    },
    staticFiles: plan.map(({ path, body }) => ({ path: "static/" + path, contents: body })),
    functionFiles: [],
  }, root);
  for (const { url, bytes } of assets) {
    const target = join(result.outputDir, "static", url.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx" });
  }
  return result.outputDir;
}
