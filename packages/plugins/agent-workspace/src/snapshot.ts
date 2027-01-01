/** 069 FR-003/004. All file identifiers stay in this in-memory namespace. */
import { createHash } from "node:crypto";

export type Entry = Readonly<{ path: string; text: string }>;
export type Code = "invalid" | "denied" | "conflict" | "limit" | "closed" | "storage" | "indeterminate";
export class WorkspaceError extends Error {
  constructor(readonly code: Code) { super(code); }
}

export function validText(value: string) {
  return typeof value === "string" && !/[\0\ud800-\udfff]/u.test(value);
}

export function validPath(path: string, wildcard = false) {
  const parts = path.split("/");
  return path.length <= 192 && parts.length <= 8 && parts.every(p =>
    !p.includes("..") && !p.endsWith(".") && (
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(p) ||
      wildcard && (p === "**" || !p.includes("**") && /^[a-zA-Z0-9*][a-zA-Z0-9_*.-]*$/.test(p))
    ));
}

// Iterative matching avoids compiling a regular expression from untrusted input.
function match<T>(pattern: T[], target: T[], star: T, same: (a: T, b: T) => boolean) {
  let prev = target.map(() => false);
  prev.unshift(true);
  for (const token of pattern) {
    const next = [token === star && prev[0]!];
    for (let i = 0; i < target.length; i++) {
      next.push(token === star ? prev[i + 1]! || next[i]! : prev[i]! && same(token, target[i]!));
    }
    prev = next;
  }
  return prev[target.length]!;
}

export const matches = (pattern: string, path: string) =>
  match(pattern.split("/"), path.split("/"), "**", (p, t) =>
    match([...p], [...t], "*", (a, b) => a === b));

export const version = (text: string) => createHash("sha256").update(text).digest("hex");

export function snapshot(input: readonly Entry[]) {
  if (!Array.isArray(input)) throw new WorkspaceError("invalid");
  if (input.length > 128) throw new WorkspaceError("limit");
  let remaining = 262_144;
  const files = new Map<string, string>();
  for (const entry of input) {
    const { path, text } = entry ?? {};
    if (typeof path !== "string" || !validPath(path) || !validText(text) || files.has(path)) throw new WorkspaceError("invalid");
    const length = Buffer.byteLength(text);
    remaining -= length;
    if (length > 16_384 || remaining < 0) throw new WorkspaceError("limit");
    files.set(path, text);
  }
  const sorted = [...files.keys()].sort();
  for (const path of sorted) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      if (files.has(path.slice(0, i))) throw new WorkspaceError("conflict");
    }
  }
  return new Map(sorted.map(path => [path, files.get(path)!] as const));
}

export function entries(files: ReadonlyMap<string, string>): Entry[] {
  return Array.from(files, ([path, text]) => ({ path, text }));
}

export function revision(scope: string, files: ReadonlyMap<string, string>) {
  const hash = createHash("sha256");
  function add(text: string) {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(Buffer.byteLength(text));
    hash.update(size).update(text);
  }
  add("workspace.v1");
  add(scope);
  for (const [path, text] of files) { add(path); add(text); }
  return hash.digest("hex");
}
