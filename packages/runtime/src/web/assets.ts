/** 058 FR-019–021. Only reviewed public bytes may enter this build step. */
const root = "/_zero/assets/";
const types = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif", "font/woff2": "woff2",
} as const;
export type PublicMediaType = keyof typeof types;
export interface PublicAsset {
  readonly id: string;
  readonly type: PublicMediaType;
  readonly bytes: Uint8Array;
  readonly width?: number;
  readonly height?: number;
}
export interface AssetAddress extends Omit<PublicAsset, "bytes"> {
  readonly url: string;
  readonly etag: string;
  readonly length: number;
}
export interface ImageProvider {
  readonly widths: readonly number[];
  url(source: AssetAddress, width: number): string;
}
export interface AssetCatalog {
  address(id: string): AssetAddress;
  files(): readonly PublicAsset[];
  /** A non-asset request falls through. A missing asset is terminal. */
  serve(request: Request, credentials?: boolean): Response | undefined;
  image(id: string, alt: string, variants?: readonly string[] | ImageProvider): string;
  preloadFont(id: string): string;
}

export interface ImageSettings {
  readonly widths: readonly number[];
  readonly quality: number;
}

export function imageProvider(settings: ImageSettings, render: (url: string, width: number, quality: number) => string): ImageProvider {
  const { widths, quality } = settings;
  if (!Array.isArray(widths) || !widths.length || widths.length > 16 ||
      Array.from(widths).some(w => !dimension(w)) || new Set(widths).size !== widths.length ||
      !Number.isInteger(quality) || quality < 1 || quality > 100) invalid();
  const allowed = Object.freeze([...widths].sort((a,b) => a - b));
  return Object.freeze({
    widths: allowed,
    url(source: AssetAddress, width: number) {
      if (!source.width || !allowed.includes(width) || width >= source.width ||
          !/^\/_zero\/assets\/[a-f0-9]{64}\/[a-z][a-z0-9-]{0,63}\.(?:jpg|png|avif|webp)$/.test(source.url))
        invalid();
      return render(source.url, width, quality);
    },
  });
}

function invalid(): never { throw new TypeError("Invalid public asset"); }

function signature(type: PublicMediaType, data: Uint8Array) {
  function at(start: number, tag: string) {
    return [...tag].every((c, i) => data[start + i] === c.charCodeAt(0));
  }
  switch (type) {
    case "image/png": return at(0, "\x89PNG\r\n\x1a\n");
    case "image/jpeg": return at(0, "\xff\xd8\xff");
    case "image/webp": return at(0, "RIFF") && at(8, "WEBP");
    case "image/avif": return at(4, "ftypavif");
    case "font/woff2": return at(0, "wOF2");
    default: return false;
  }
}

function dimension(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 16_384;
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function matches(value: string | null, etag: string) {
  if (!value || value.length > 8192) return false;
  return value.trim() === "*" || value.split(",").some(part => {
    const tag = part.trim();
    return tag === etag || tag === "W/" + etag;
  });
}

/** Snapshot before the first await. Inputs remain the caller's property. */
export async function compileAssets(inputs: readonly PublicAsset[]): Promise<AssetCatalog> {
  if (!Array.isArray(inputs) || inputs.length > 256) invalid();
  const sources = new Map<string, PublicAsset & { bytes: Uint8Array<ArrayBuffer> }>();
  let total = 0;
  for (const { id, type, width, height, bytes } of inputs) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || sources.has(id) ||
        !(bytes instanceof Uint8Array) || bytes.byteLength > 8 * 1024 * 1024 ||
        (total += bytes.byteLength) > 64 * 1024 * 1024 ||
        (type === "font/woff2" ? width !== undefined || height !== undefined : !dimension(width) || !dimension(height)))
      invalid();
    const copy = new Uint8Array(bytes);
    if (!signature(type, copy)) invalid();
    sources.set(id, { id, type, width, height, bytes: copy });
  }
  const addresses = new Map<string, AssetAddress>();
  const paths = new Map<string, AssetAddress>();
  for (const { id, type, width, height, bytes } of sources.values()) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
    const url = root + digest + "/" + id + "." + types[type];
    const asset = Object.freeze({ id, type, width, height, url, length: bytes.length, etag: '"' + digest + '"' });
    addresses.set(id, asset);
    paths.set(url, asset);
  }
  function address(id: string) { return addresses.get(id) ?? invalid(); }
  function image(id: string, alt: string, variants: readonly string[] | ImageProvider = []) {
    const source = address(id);
    if (!source.width || !source.height || typeof alt !== "string" ||
        /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(alt) || new TextEncoder().encode(alt).length > 1024) invalid();
    const candidates = new Map<number, string>([[source.width, source.url]]);
    if ("url" in variants) {
      if (variants.widths.length > 16) invalid();
      for (const width of variants.widths) {
        if (!dimension(width)) invalid();
        if (width >= source.width) continue;
        if (candidates.has(width)) invalid();
        const url = variants.url(source, width);
        if (typeof url !== "string" || url.length > 2048 || !/^\/[a-zA-Z0-9_][a-zA-Z0-9_./?&%=,+-]*$/.test(url)) invalid();
        candidates.set(width, url);
      }
    } else {
      if (variants.length > 16) invalid();
      for (const other of variants) {
        const part = address(other);
        if (!part.width || !part.height || part.width >= source.width || candidates.has(part.width) ||
            part.width * source.height !== part.height * source.width) invalid();
        candidates.set(part.width, part.url);
      }
    }
    const sorted = [...candidates].sort(([a],[b]) => a - b);
    const set = sorted.map(([w,u]) => escape(u) + " " + w + "w").join(", ");
    const size = source.width + "px";
    return '<img src="' + source.url + '" width="' + source.width + '" height="' + source.height +
      '" alt="' + escape(alt) + '" loading="lazy" decoding="async"' +
      (sorted.length > 1 ? ' srcset="' + set + '" sizes="(max-width: ' + size + ') 100vw, ' + size + '"' : "") + ">";
  }
  const catalog: AssetCatalog = {
    address, image,
    files: () => Array.from(sources.values(), file => ({ ...file, bytes: file.bytes.slice() })),
    preloadFont(id) {
      const file = address(id);
      if (file.type !== "font/woff2") invalid();
      return '<link rel="preload" href="' + file.url + '" as="font" type="font/woff2" crossorigin>';
    },
    serve(request, credentials = false) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith(root) && url.pathname !== root.slice(0, -1)) return;
      const headers = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
      if (request.method !== "GET" && request.method !== "HEAD") {
        headers.set("allow", "GET, HEAD");
        return new Response(null, { status: 405, headers });
      }
      const file = paths.get(url.pathname);
      if (!file || request.url.includes("?") || request.url.includes("#")) return new Response(null, { status: 404, headers });
      if (!credentials && !request.headers.has("authorization") && !request.headers.has("cookie"))
        headers.set("cache-control", "public, max-age=31536000, immutable");
      headers.set("etag", file.etag);
      headers.set("vary", "Authorization, Cookie");
      if (matches(request.headers.get("if-none-match"), file.etag)) return new Response(null, { status: 304, headers });
      headers.set("content-type", file.type);
      headers.set("content-length", String(file.length));
      const body = request.method === "HEAD" ? null : sources.get(file.id)!.bytes.slice();
      return new Response(body, { headers });
    },
  };
  return Object.freeze(catalog);
}
