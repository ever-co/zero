/** 069 FR-001–004. A bounded private draft. Only the host can review or release it. */
import { z } from "zod";
import type { ToolDef } from "@ever-zero/core";
import { WorkspaceError, entries, matches, revision, snapshot, validPath, validText, version } from "./snapshot.js";
import type { Entry } from "./snapshot.js";

export { readWorkspaceFiles, type Selection, type TextSource } from "./read.js";
export { WorkspaceError, type Entry } from "./snapshot.js";

const path = z.string().max(192).refine(p => validPath(p));
const text = z.string().max(16_384).refine(t => validText(t) && Buffer.byteLength(t) <= 16_384);
const schemas = {
  read_file: z.strictObject({ path }),
  write_file: z.strictObject({ path, text }),
  edit_file: z.strictObject({ path, version: z.string().regex(/^[0-9a-f]{64}$/), find: text.refine(Boolean), replace: text }),
  glob: z.strictObject({ pattern: z.string().max(192).refine(p => validPath(p, true)) }),
  grep: z.strictObject({ query: text.refine(q => !!q && Buffer.byteLength(q) <= 256 && !/[\r\n]/.test(q)) }),
};

export type Operation = keyof typeof schemas;
export interface Options {
  readonly scope: string;
  readonly files: readonly Entry[];
  readonly tools: readonly Operation[];
  readonly calls: number;
  readonly signal: AbortSignal;
  /** Synchronous check on the current reader's complete bound collection. */
  authorize(scope: string, operation: Operation | "review" | "release"): boolean;
}

/** Bind a trusted adapter at the host. A stale base must return false without a write. */
export interface WorkspaceStorage {
  load(scope: string): Promise<readonly Entry[]>;
  compareExchange(scope: string, expected: readonly Entry[], files: readonly Entry[]): Promise<boolean>;
}

export type Approval = Readonly<{ base: string; proposal: string }>;
export type Review = Approval & {
  readonly changes: readonly { path: string; before: string | null; after: string }[];
};

const usage = {
  read_file: 'Read one text and its version with {"path":"notes.txt"}',
  write_file: 'Create a new draft using {"path":"new.txt","text":"Hello"}',
  edit_file: 'Replace one exact match using path, version from read_file, find and replace',
  glob: 'List paths with {"pattern":"**/*.txt"}',
  grep: 'Find lines containing a literal with {"query":"guide"}',
};

export class Workspace {
  readonly #scope: string;
  readonly #original: Map<string, string>;
  readonly #enabled: Set<Operation>;
  readonly #signal: AbortSignal;
  readonly #authorize: Options["authorize"];
  #current: Map<string, string>;
  #calls: number;
  #closed = false;
  #checking = false;

  constructor(options: Options) {
    const { scope, tools, calls, signal, authorize } = options;
    if (!validText(scope) || !scope.length || Buffer.byteLength(scope) > 512 ||
        !Array.isArray(tools) || tools.some(key => !Object.hasOwn(schemas, key)) ||
        !Number.isInteger(calls) || calls < 1 || calls > 64 || typeof authorize !== "function" || !signal) {
      throw new WorkspaceError("invalid");
    }
    this.#scope = scope;
    this.#original = snapshot(options.files);
    this.#current = new Map(this.#original);
    this.#enabled = new Set(tools);
    this.#calls = calls;
    this.#signal = signal;
    this.#authorize = authorize;
    signal.addEventListener("abort", () => this.close(), { once: true });
    if (signal.aborted) this.close();
  }

  #check(op: Parameters<Options["authorize"]>[1]) {
    if (this.#closed || this.#signal.aborted) throw new WorkspaceError("closed");
    if (this.#checking) throw new WorkspaceError("denied");
    if (op !== "review" && op !== "release") {
      if (this.#calls <= 0) throw new WorkspaceError("limit");
      this.#calls--;
      if (!this.#enabled.has(op)) throw new WorkspaceError("denied");
    }
    this.#checking = true;
    try {
      if (this.#authorize(this.#scope, op) !== true) throw new WorkspaceError("denied");
    } catch { throw new WorkspaceError("denied"); }
    finally { this.#checking = false; }
    if (this.#closed || this.#signal.aborted) throw new WorkspaceError("closed");
  }

  /** Only the five model tools are ever published. Hosts select and gate this catalog. */
  catalog(turn: AbortSignal) {
    return [...this.#enabled].map(name => {
      const tool: ToolDef = {
        name, source: "plugin", description: usage[name], inputSchema: schemas[name],
        execute: input => turn.aborted ? { error: "closed" } : this.call(name, input),
      };
      return { namespace: "workspace", tool, usage: usage[name] };
    });
  }

  call(name: Operation, input: unknown) {
    try {
      this.#check(name);
      if (name === "glob" || name === "grep") return this.#search(schemas[name].parse(input));
      if (name === "write_file") {
        const { path, text } = schemas.write_file.parse(input);
        if (this.#current.has(path)) throw new WorkspaceError("conflict");
        return this.#put(path, text);
      }
      if (name === "read_file") {
        const { path } = schemas.read_file.parse(input);
        const text = this.#current.get(path);
        if (text === undefined) throw new WorkspaceError("invalid");
        return { version: version(text), text };
      }
      if (name !== "edit_file") throw new WorkspaceError("invalid");
      const value = schemas.edit_file.parse(input);
      const previous = this.#current.get(value.path);
      if (previous === undefined) throw new WorkspaceError("invalid");
      const index = previous.indexOf(value.find);
      if (version(previous) !== value.version || index < 0 || previous.indexOf(value.find, index + 1) >= 0) {
        throw new WorkspaceError("conflict");
      }
      return this.#put(value.path, previous.slice(0, index) + value.replace + previous.slice(index + value.find.length));
    } catch (e) {
      return { error: e instanceof WorkspaceError ? e.code : "invalid" };
    }
  }

  #put(path: string, text: string) {
    const next = new Map(this.#current);
    next.set(path, text);
    this.#current = snapshot(entries(next));
    return { version: version(text) };
  }

  #search(value: { pattern: string } | { query: string }) {
    const paths: string[] = [];
    const lines: { path: string; line: number; text: string }[] = [];
    let left = 16_384;
    for (const [path, content] of this.#current) {
      if ("pattern" in value) {
        if (!matches(value.pattern, path)) continue;
        paths.push(path);
        left -= path.length;
      } else {
        const parts = content.split("\n");
        for (const [i, raw] of parts.entries()) {
          if (!raw.includes(value.query)) continue;
          const text = raw.replace(/\r$/, "");
          lines.push({ path, line: i + 1, text });
          left -= path.length + Buffer.byteLength(text);
          if (left < 0 || lines.length > 64) throw new WorkspaceError("limit");
        }
      }
      if (left < 0 || paths.length > 64) throw new WorkspaceError("limit");
    }
    return "pattern" in value ? { paths } : { lines };
  }

  review(): Review {
    this.#check("review");
    const changes = [];
    for (const [path, after] of this.#current) {
      const before = this.#original.get(path) ?? null;
      if (before !== after) changes.push({ path, before, after });
    }
    return { base: revision(this.#scope, this.#original), proposal: revision(this.#scope, this.#current), changes };
  }

  release(live: readonly Entry[], { base, proposal }: Approval) {
    const now = snapshot(live);
    this.#check("release");
    if (base !== revision(this.#scope, this.#original) || base !== revision(this.#scope, now) ||
        proposal !== revision(this.#scope, this.#current)) throw new WorkspaceError("conflict");
    const files = entries(this.#current);
    this.close();
    return files;
  }

  async publish(storage: WorkspaceStorage, approval: Approval) {
    const { base, proposal } = approval;
    this.#check("release");
    let live: readonly Entry[];
    try {
      live = entries(snapshot(await storage.load(this.#scope)));
    } catch { throw new WorkspaceError("storage"); }
    const files = this.release(live, { base, proposal });
    let outcome: boolean;
    try {
      outcome = await storage.compareExchange(this.#scope, live, files);
    } catch { throw new WorkspaceError("indeterminate"); }
    if (outcome === false) throw new WorkspaceError("conflict");
    if (outcome !== true) throw new WorkspaceError("indeterminate");
  }

  close() {
    this.#closed = true;
    this.#current.clear();
    this.#original.clear();
  }
}
