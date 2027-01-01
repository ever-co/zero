/**
 * Document routing (§11, 058 FR-005). Compile the existing manifest in specificity order.
 * Only opt-in applications use this closed table. The legacy resolver retains its ordering.
 */
import { ManifestResolver } from "../links/manifest.js";

type ParameterNames<Path extends string> =
  Path extends `${infer Segment}/${infer Tail}` ? ParameterNames<Segment> | ParameterNames<Tail>
  : Path extends `:${infer Name}` ? Name : never;

export type DocumentParameters<Path extends string> =
  Readonly<Record<string extends Path ? string : ParameterNames<Path>, string>>;

export interface DocumentRoute<Path extends string = string> {
  readonly pattern: Path;
  readonly access: "public" | "private";
  /** Kit component names from outermost to innermost. No arbitrary markup or attributes. */
  readonly layouts?: readonly string[];
}

export type DocumentMatch<Path extends string = string> = Path extends string ? {
  readonly status: 200;
  readonly pattern: Path;
  readonly access: "public" | "private";
  readonly layouts: readonly string[];
  readonly params: DocumentParameters<Path>;
} : never;

export type DocumentResolution<Path extends string = string> =
  DocumentMatch<Path> | { readonly status: 400 | 404 };

export interface DocumentTable<Path extends string = string> {
  readonly manifest: ManifestResolver;
  resolve(path: string): DocumentResolution<Path>;
}

export interface DocumentHost {
  readonly table: DocumentTable;
  readonly authorize?: (request: Request, match: DocumentMatch) => boolean | Promise<boolean>;
}

const LITERAL = /^[a-zA-Z0-9._~-]+$/;
const PARAM = /^:[a-zA-Z_][a-zA-Z0-9_]*$/;
const LAYOUT = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

function parts(path: string): string[] {
  return path === "/" ? [] : path.slice(1).split("/");
}

/** Each spelling identifies just one cache key. Accept UTF-8 percent escapes in parameters only. */
function decodePath(path: string): string[] | undefined {
  if (path.length > 2048 || !path.startsWith("/")) return undefined;
  const decoded: string[] = [];
  for (const part of parts(path)) {
    if (!part || part === "." || part === "..") return undefined;
    if (LITERAL.test(part)) {
      decoded.push(part);
      continue;
    }
    try {
      const value = decodeURIComponent(part);
      if (encodeURIComponent(value) !== part || !/^[a-zA-Z0-9._~\u00a0-\u{10ffff}-]+$/u.test(value)) {
        return undefined;
      }
      decoded.push(value);
    } catch {
      return undefined;
    }
  }
  return decoded;
}

export function compileDocumentRoutes<const Path extends string>(
  routes: readonly DocumentRoute<Path>[],
  version = "1",
): DocumentTable<Path> {
  const shapes = new Set<string>();
  const entries = routes.map(({ pattern, access, layouts = [] }) => {
    const segments = parts(pattern);
    const names = new Set<string>();
    if (!pattern.startsWith("/") || pattern.length > 2048 || !["public", "private"].includes(access) ||
        layouts.length > 16 || layouts.some((name) => typeof name !== "string" || !LAYOUT.test(name))) {
      throw new TypeError("Invalid document route");
    }
    for (const segment of segments) {
      if (PARAM.test(segment)) {
        if (names.has(segment)) throw new TypeError("Duplicate document parameter");
        names.add(segment);
      } else if (!LITERAL.test(segment) || segment === "." || segment === "..") {
        throw new TypeError("Invalid document segment");
      }
    }
    const shape = segments.map((segment) => names.has(segment) ? ":" : segment).join("/");
    if (shapes.has(shape)) throw new TypeError("Ambiguous document route");
    shapes.add(shape);
    return {
      pattern, access, layouts: Object.freeze([...layouts]), segments,
      rank: segments.map((segment) => names.has(segment) ? "1" : "0").join(""),
    };
  });
  entries.sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0);
  const manifest = new ManifestResolver({
    version,
    routes: entries.map(({ pattern, rank }) => Object.freeze({ pattern, parameterized: rank.includes("1") })),
  });
  const definitions = new Map<string, (typeof entries)[number]>(entries.map((entry) => [entry.pattern, entry]));
  return Object.freeze({
    manifest,
    resolve(path: string): DocumentResolution<Path> {
      const values = decodePath(path);
      if (!values) return { status: 400 };
      const entry = manifest.match(path);
      const route = entry && definitions.get(entry.pattern);
      if (!route) return { status: 404 };
      const params: Record<string, string> = Object.create(null);
      route.segments.forEach((segment, i) => {
        if (segment.startsWith(":")) params[segment.slice(1)] = values[i]!;
      });
      return Object.freeze({
        status: 200, pattern: route.pattern, access: route.access, layouts: route.layouts,
        params: Object.freeze(params),
      }) as DocumentMatch<Path>;
    },
  });
}

export function portablePath(path: string) {
  return path === "/" || (path.length <= 1024 && path.startsWith("/") &&
    path.slice(1).split("/").every(part =>
      /^[a-z0-9][a-z0-9_-]{0,63}$/.test(part) &&
      !/^(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$/.test(part)));
}
