/**
 * Memory — the Anthropic Memory-tool interface backed by Ever Zero's unstorage driver (027, §16b.2).
 *
 * Ever Zero owns where the bytes live: the model-driven CRUD-over-files of `.ever/memory/` is backed by
 * an `unstorage` driver (FS / Redis / KV, §43), so the same memory persists across runtimes
 * (FR-007/FR-008). This module exposes a runtime `MemoryStore` over an unstorage-like handle and
 * gates every access through §58 (FR-014). Memory is the Agent's render-time RECALL — distinct from
 * `state.json` (machine A/B & promotion), `journal/` (human-teaching replay), AND grounding (RAG
 * over the data repo stays a separate GroundingProvider — FR-009). The system MUST NOT execute
 * instructions injected through memory contents (Principle 5).
 *
 * PERSISTENCE: agent working memory persists to the DATA
 * REPO as versioned, auditable files — a memory write lands as a normal reviewable commit through
 * the EXISTING git data-plane seam, exactly like the self-improvement loop's commits. This aligns
 * with Constitution P10 (self-improvement lands as reviewable, reversible Git history) and keeps the
 * model's recall an auditable, per-site, revertible record. The previous FS-backed-and-gitignored
 * behavior is RETAINED as `"fs-gitignored"` (offline/local use) — nothing removed; the default flips
 * to `"data-repo"`. Memory stays DATA, never code: the commit carries facts files under the per-site
 * memory root, never anything on the code surface (Principle 1 — the repo holds facts, not code;
 * agent memory is versioned state, written as data).
 *
 * Grounding: §16b.2 (memory-tool interface, unstorage backend, role delineation), FR-007/8/9/14;
 * Constitution P1 (facts not code), P10 (reviewable, reversible Git history).
 */

import { clearGate } from './gate.js';
import type { MemoryBackend, MemoryStore, PolicyGate } from './contracts.js';
import type { CommitFile, CommitInput, CommitPort, CommitResult } from '../traffic/write-back.js';
// Type-only import of the 036 layout view — no runtime dependency, no cycle (@ever-zero/core is IO-free).
import type { ProjectLayout } from '@ever-zero/core';

/** Memory's role — render-time recall, NOT grounding, NOT state.json/journal (FR-009). */
export const MEMORY_ROLE = 'agent-render-recall' as const;
/** Memory is the Agent's recall — explicitly NOT a grounding source (FR-009, NFR-003). */
export const memoryIsGrounding = false;

/**
 * Where agent working memory PERSISTS:
 *   - `"data-repo"`  — the RATIFIED DEFAULT. Memory is written as versioned files into the data repo
 *     and committed through the git data-plane seam, so every change is reviewable, reversible Git
 *     history (Constitution P10). Per-site, auditable.
 *   - `"fs-gitignored"` — the PREVIOUS behavior, retained for offline/local use: memory lives in the
 *     unstorage driver (FS / Redis / KV) and is NOT versioned in the data repo.
 * Default is `"data-repo"`; both modes remain available (additive — nothing removed).
 */
export type MemoryPersistence = 'data-repo' | 'fs-gitignored';

/** The ratified default persistence mode: versioned, auditable, per-site. */
export const DEFAULT_MEMORY_PERSISTENCE: MemoryPersistence = 'data-repo';

/** The minimal unstorage-driver surface memory needs (the runtime's CacheProvider uses the same). */
export interface UnstorageLike {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
  getKeys(base?: string): Promise<string[]> | string[];
}

/** The default backend: the FS unstorage driver rooted at .ever/memory/ (§16b.2). */
export const DEFAULT_MEMORY_BACKEND: MemoryBackend = { driver: 'fs', root: '.ever/memory/' };

/** The default committer identity for a versioned agent-memory commit (overridable per store). */
export const DEFAULT_MEMORY_AUTHOR = { name: 'ever', email: 'ever@localhost' } as const;

/**
 * The committed, versioned memory root in the data repo (`data-repo` mode). Memory is FACTS-adjacent
 * (Principle 1) — never on the code surface — so it lands under `.ever/memory/`, the SAME per-site
 * location the FS driver uses, but as reviewable Git history. Scoped per-site by {@link DataRepoMemoryOptions.siteId}.
 */
export const DEFAULT_MEMORY_DATA_ROOT = '.ever/memory/';

// ---------------------------------------------------------------------------
// 036 read-side consumer (ADDITIVE, behavior-neutral) — a ProjectLayout `memory`
// binding CAN supply the memory root; DEFAULT_MEMORY_DATA_ROOT stays the fallback.
// ---------------------------------------------------------------------------

/**
 * Pick the memory STORE root from the always-on `ProjectLayout` (036), with {@link DEFAULT_MEMORY_DATA_ROOT}
 * as the unchanged fallback.
 *
 * ADDITIVE + BEHAVIOR-NEUTRAL (036 read-side consumer, T042): the memory store is the OWNER of where the
 * bytes live; spec 036's layout resolver merely surfaces a per-concept LOCATION. This helper reads the
 * `memory` {@link import('@ever-zero/core').LayoutBinding} from a frozen `ProjectLayout` and returns its primary
 * path as the root — re-implementing nothing the resolver does (CON-002). For an existing `.ever/`-convention
 * repo the `memory` binding's path IS `.ever/memory/`, so the returned root is BYTE-IDENTICAL to the legacy
 * default and nothing changes. ONLY a non-`.ever/` override (a `repo-root` `memory/`, a custom path) or a
 * dual root changes the result. When no layout is supplied (legacy / pre-036 callers), no `memory` binding
 * exists, or the binding has no paths, the `fallback` ({@link DEFAULT_MEMORY_DATA_ROOT} by default) is used —
 * a pure auto-detect no-op. Type-only consumer of `ProjectLayout`; never opens the filesystem here.
 */
export function memoryRootFromLayout(
  layout: ProjectLayout | undefined,
  fallback: string = DEFAULT_MEMORY_DATA_ROOT,
): string {
  const roots = memoryRootsFromLayout(layout, fallback);
  return roots[0] ?? fallback;
}

/**
 * Every recognized memory root from the `ProjectLayout` (036), preserving dual recognition (a `paths`
 * array of length > 1 means the same memory is bound to more than one root, e.g. `.ever/memory/` AND
 * `memory/` — "nearly free" dual memory). The first element is the primary root {@link memoryRootFromLayout}
 * returns. ADDITIVE + behavior-neutral: with no layout / no `memory` binding the single-element list
 * `[fallback]` ({@link DEFAULT_MEMORY_DATA_ROOT} by default) is returned, so existing repos are unchanged.
 */
export function memoryRootsFromLayout(
  layout: ProjectLayout | undefined,
  fallback: string = DEFAULT_MEMORY_DATA_ROOT,
): string[] {
  if (!layout) return [fallback];
  const binding = layout.resolve('memory');
  const paths = binding?.paths ?? [];
  return paths.length > 0 ? [...paths] : [fallback];
}

/**
 * Thread the `ProjectLayout`-chosen memory root into a {@link MemoryBackend}, changing ONLY the root and
 * keeping every other field of the base backend ({@link DEFAULT_MEMORY_BACKEND} by default — the `fs`
 * driver). ADDITIVE + behavior-neutral: for a `.ever/`-convention repo (or no layout) the returned backend
 * is byte-identical to the base; a non-`.ever/` layout override swaps only the root. The caller passes the
 * result straight to {@link createMemoryStore} / {@link createMemoryStoreForPersistence} with no other change.
 */
export function memoryBackendFromLayout(
  layout: ProjectLayout | undefined,
  base: MemoryBackend = DEFAULT_MEMORY_BACKEND,
): MemoryBackend {
  return { ...base, root: memoryRootFromLayout(layout, base.root) };
}

/**
 * Thread the `ProjectLayout`-chosen memory root into {@link DataRepoMemoryOptions} (the `data-repo`
 * persistence mode), changing ONLY the `root` and preserving every other field of the supplied base
 * options (siteId, gate, author, branch, the committed-read/list seams, the message override).
 *
 * ADDITIVE + behavior-neutral (036 read-side consumer, T042): for a `.ever/`-convention repo (or no
 * layout) the resolved root is {@link DEFAULT_MEMORY_DATA_ROOT} (`.ever/memory/`), byte-identical to
 * the default {@link DataRepoMemoryOptions.root}; only a non-`.ever/` layout override swaps the root.
 * The caller passes the result straight to {@link createDataRepoMemoryStore} /
 * {@link createMemoryStoreForPersistence} with no other change. When `base.root` is explicitly set it
 * is used as the fallback the layout's `memory` binding overrides. Type-only consumer of `ProjectLayout`;
 * never opens the filesystem here.
 */
export function dataRepoMemoryOptionsForLayout(
  layout: ProjectLayout | undefined,
  base: DataRepoMemoryOptions = {},
): DataRepoMemoryOptions {
  return { ...base, root: memoryRootFromLayout(layout, base.root ?? DEFAULT_MEMORY_DATA_ROOT) };
}

/**
 * Normalize a model-driven memory path to a root-relative, traversal-safe segment.
 *
 * The model drives paths (e.g. "/memory/notes.md") and is UNTRUSTED input (Principle 5): a path must
 * never escape the per-site `/memory` scope. We strip a leading "/memory" or "/", collapse "."/"."
 * and empty segments against a virtual root (so `../../etc` can never climb above it), and rejoin —
 * yielding a clean, root-relative key the backend root is prefixed onto. Mirrors how a POSIX path
 * resolves against "/" but without touching the filesystem.
 */
export function normalizeMemoryPath(path: string): string {
  const withoutPrefix = String(path).replace(/^\/?memory\/?/i, '').replace(/^\/+/, '');
  const out: string[] = [];
  for (const segment of withoutPrefix.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      out.pop(); // climb stays bounded at the virtual root — never escapes /memory
      continue;
    }
    out.push(segment);
  }
  return out.join('/');
}

/**
 * Build a gated `MemoryStore` over an unstorage-like handle (the `fs-gitignored` persistence mode).
 * Every read/write/update/delete/list clears the §58 gate first (FR-014); on deny the operation is a
 * no-op degrade (read → null, list → []), never a crash. Paths are normalized under the backend root
 * so a model-driven path stays inside `/memory` and never escapes the per-site scope (traversal-safe,
 * Principle 5).
 *
 * A storage driver that THROWS degrades the operation (read/list → empty, write/update/delete →
 * no-op) rather than crashing the render — recall is best-effort, never a hard dependency (FR-021).
 *
 * GOVERNANCE (resolved): the previous open question — committed vs `.gitignore`'d, and
 * the scope — is RATIFIED. The default is now `"data-repo"` (versioned, auditable, per-site —
 * Constitution P10) via {@link createDataRepoMemoryStore} / {@link createMemoryStoreForPersistence};
 * THIS function is the retained `"fs-gitignored"` mode (offline/local; not versioned). §16b.2's
 * "per-site/versioned" is honored by the data-repo mode.
 */
export function createMemoryStore(
  storage: UnstorageLike,
  opts: { backend?: MemoryBackend; gate?: PolicyGate } = {},
): MemoryStore {
  const root = (opts.backend ?? DEFAULT_MEMORY_BACKEND).root.replace(/\/+$/, '');
  const gate = opts.gate;

  const keyFor = (path: string): string => {
    const clean = normalizeMemoryPath(path);
    return clean ? `${root}/${clean}` : root;
  };

  return {
    async read(path: string): Promise<string | null> {
      const d = await clearGate(gate, { kind: 'memory', op: 'read', path });
      if (!d.allow) return null; // degrade
      try {
        return (await storage.getItem(keyFor(path))) ?? null;
      } catch {
        return null; // a driver failure degrades to "not found", never a crash (FR-021)
      }
    },
    async write(path: string, contents: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'write', path });
      if (!d.allow) return; // degrade — write not performed
      try {
        await storage.setItem(keyFor(path), contents);
      } catch {
        /* degrade — write not persisted, never a crash (FR-021) */
      }
    },
    async update(path: string, contents: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'update', path });
      if (!d.allow) return;
      try {
        await storage.setItem(keyFor(path), contents);
      } catch {
        /* degrade */
      }
    },
    async delete(path: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'delete', path });
      if (!d.allow) return;
      try {
        await storage.removeItem(keyFor(path));
      } catch {
        /* degrade */
      }
    },
    async list(prefix?: string): Promise<string[]> {
      // list reads keys — guard as a read at the prefix path.
      const d = await clearGate(gate, { kind: 'memory', op: 'read', path: prefix ?? '/' });
      if (!d.allow) return [];
      const base = prefix ? keyFor(prefix) : root;
      let keys: string[];
      try {
        keys = await storage.getKeys(base);
      } catch {
        return []; // a driver failure degrades to "no keys", never a crash (FR-021)
      }
      // return model-facing /memory-relative paths, not the storage-internal keys.
      const rootPrefix = `${root}/`;
      return keys.map((k) => (k.startsWith(rootPrefix) ? k.slice(rootPrefix.length) : k));
    },
  };
}

// ---------------------------------------------------------------------------
// `data-repo` mode — versioned, auditable, per-site memory (governance, P10).
// ---------------------------------------------------------------------------

/**
 * Read the committed bytes/contents of one versioned memory file back (the data-repo READ leg). The
 * host binds this to a git `readBlob` (or a working-tree read); it is OPTIONAL — when absent, reads
 * degrade to `null` (recall is best-effort, never a hard dependency, FR-021). Returns `null` for an
 * absent file. The `path` is the repo-relative committed path (already per-site, traversal-safe).
 */
export type MemoryBlobReader = (path: string) => Promise<Uint8Array | string | null> | Uint8Array | string | null;

/**
 * List the repo-relative committed memory paths under a prefix (the data-repo LIST leg). The host
 * binds this to a git tree-listing; OPTIONAL — when absent, `list()` degrades to `[]` (FR-021). The
 * returned paths are repo-relative committed paths; the store strips the per-site root back to the
 * model-facing `/memory`-relative form.
 */
export type MemoryBlobLister = (prefix: string) => Promise<string[]> | string[];

/** Options for {@link createDataRepoMemoryStore} — the per-site, git-data-plane-backed memory store. */
export interface DataRepoMemoryOptions {
  /**
   * The per-site scope key (Principle: per-site memory, §16b.2). Memory files land under
   * `<root>/sites/<siteId>/…` so one site's recall never bleeds into another's. Defaults to `"default"`.
   */
  siteId?: string;
  /** The committed memory root in the data repo. Defaults to {@link DEFAULT_MEMORY_DATA_ROOT} (`.ever/memory/`). */
  root?: string;
  /** The §58 gate every primitive access clears (FR-014). */
  gate?: PolicyGate;
  /** The commit author for a versioned memory commit. Defaults to {@link DEFAULT_MEMORY_AUTHOR}. */
  author?: { name: string; email: string };
  /** The data-repo branch a memory commit targets (when the data-plane is branch-scoped). Omitted by default. */
  branch?: string;
  /** OPTIONAL committed-read seam (git `readBlob`); when absent, reads degrade to `null` (FR-021). */
  readBlob?: MemoryBlobReader;
  /** OPTIONAL committed-list seam (git tree listing); when absent, `list()` degrades to `[]` (FR-021). */
  listBlobs?: MemoryBlobLister;
  /** Override the commit message for a memory change (default cites the op + per-site model-facing path). */
  message?: (change: MemoryCommitChange) => string;
}

/** A single versioned memory change lowered for a commit — its op, the model-facing path, the per-site committed path. */
export interface MemoryCommitChange {
  op: 'write' | 'update' | 'delete';
  /** the model-driven, `/memory`-relative path (already normalized, traversal-safe). */
  memoryPath: string;
  /** the per-site, repo-relative committed path the data-plane writes/deletes. */
  committedPath: string;
}

/** Join the committed per-site memory path: `<root>/sites/<siteId>/<clean>` — forward-slashed, normalized. */
function joinMemoryRepoPath(root: string, siteId: string, clean: string): string {
  const base = `${root.replace(/\/+$/, '')}/sites/${siteId}`;
  return clean ? `${base}/${clean}` : base;
}

/** The default reproducible commit message for a memory change (facts-only, per-site, auditable). */
export function memoryCommitMessage(change: MemoryCommitChange): string {
  const verb = change.op === 'delete' ? 'remove' : 'update';
  return `chore(memory): ${verb} ${change.memoryPath}`;
}

/**
 * Build a `data-repo` {@link MemoryStore}: the RATIFIED-DEFAULT persistence.
 *
 * A model-driven write/update/delete lands as ONE reviewable, versioned commit through the EXISTING
 * git data-plane seam ({@link CommitPort}, structurally byte-compatible with any `git-*` adapter — the
 * runtime never names a vendor, Constitution P8), so agent memory is auditable, reversible Git history
 * (Constitution P10) — exactly like the self-improvement loop's commits. The commit is FACTS-ONLY: a
 * single file under the per-site memory root (`<root>/sites/<siteId>/…`), never anything on the code
 * surface (Principle 1 — the repo holds facts, not code; agent memory is versioned state, written as
 * data). Scoped PER-SITE by {@link DataRepoMemoryOptions.siteId} (§16b.2).
 *
 * Reads/list go through the OPTIONAL committed-read seams ({@link DataRepoMemoryOptions.readBlob} /
 * `listBlobs`); when unbound they degrade to `null` / `[]` — recall is best-effort, never a hard
 * dependency (FR-021). Every op clears the §58 gate first (FR-014); on deny the op is a no-op degrade
 * (read → null, list → [], write/update/delete → not committed). Paths are normalized so a model-driven
 * path stays inside the per-site scope and never escapes it (traversal-safe, Principle 5). A commit
 * port that THROWS degrades the write to a no-op rather than crashing the render (FR-021).
 *
 * Creds-free + deterministic: the caller injects the {@link CommitPort} (a fake in tests, the LOCAL
 * isomorphic-git data-plane / a host `GitProvider` in production) — no git, no network here.
 */
export function createDataRepoMemoryStore(
  commit: CommitPort,
  opts: DataRepoMemoryOptions = {},
): MemoryStore {
  const root = (opts.root ?? DEFAULT_MEMORY_DATA_ROOT).replace(/\/+$/, '');
  const siteId = opts.siteId && opts.siteId.length > 0 ? opts.siteId : 'default';
  const gate = opts.gate;
  const author = opts.author ?? { ...DEFAULT_MEMORY_AUTHOR };
  const message = opts.message ?? memoryCommitMessage;

  const committedPathFor = (path: string): string =>
    joinMemoryRepoPath(root, siteId, normalizeMemoryPath(path));

  /** Lower a change to a facts-only {@link CommitInput} and land it as one reviewable commit. */
  const land = async (
    op: MemoryCommitChange['op'],
    path: string,
    file: CommitFile,
  ): Promise<CommitResult | null> => {
    const change: MemoryCommitChange = { op, memoryPath: normalizeMemoryPath(path), committedPath: file.path };
    const input: CommitInput = {
      files: [file],
      message: message(change),
      author,
      ...(opts.branch !== undefined ? { branch: opts.branch } : {}),
    };
    try {
      return await commit(input);
    } catch {
      return null; // a data-plane failure degrades the write to a no-op, never a crash (FR-021)
    }
  };

  return {
    async read(path: string): Promise<string | null> {
      const d = await clearGate(gate, { kind: 'memory', op: 'read', path });
      if (!d.allow) return null; // degrade
      if (!opts.readBlob) return null; // no committed-read seam bound → best-effort recall is empty
      try {
        const raw = await opts.readBlob(committedPathFor(path));
        if (raw == null) return null;
        return typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
      } catch {
        return null; // a read-seam failure degrades to "not found", never a crash (FR-021)
      }
    },
    async write(path: string, contents: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'write', path });
      if (!d.allow) return; // degrade — not committed
      await land('write', path, { path: committedPathFor(path), bytes: new TextEncoder().encode(contents) });
    },
    async update(path: string, contents: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'update', path });
      if (!d.allow) return;
      await land('update', path, { path: committedPathFor(path), bytes: new TextEncoder().encode(contents) });
    },
    async delete(path: string): Promise<void> {
      const d = await clearGate(gate, { kind: 'memory', op: 'delete', path });
      if (!d.allow) return;
      await land('delete', path, { path: committedPathFor(path), delete: true });
    },
    async list(prefix?: string): Promise<string[]> {
      // list reads keys — guard as a read at the prefix path.
      const d = await clearGate(gate, { kind: 'memory', op: 'read', path: prefix ?? '/' });
      if (!d.allow) return [];
      if (!opts.listBlobs) return []; // no committed-list seam bound → best-effort recall is empty
      const base = prefix ? committedPathFor(prefix) : joinMemoryRepoPath(root, siteId, '');
      let keys: string[];
      try {
        keys = await opts.listBlobs(base);
      } catch {
        return []; // a list-seam failure degrades to "no keys", never a crash (FR-021)
      }
      // return model-facing /memory-relative paths, not the per-site committed paths.
      const siteRoot = `${joinMemoryRepoPath(root, siteId, '')}/`;
      return keys.map((k) => (k.startsWith(siteRoot) ? k.slice(siteRoot.length) : k));
    },
  };
}

/**
 * Resolve a {@link MemoryStore} for the configured {@link MemoryPersistence} mode. The DEFAULT is `"data-repo"` (versioned, auditable, per-site — Constitution P10); pass
 * `"fs-gitignored"` to retain the previous offline/local FS behavior (additive — nothing removed). The
 * caller supplies the matching backend: a {@link CommitPort} for `data-repo`, an {@link UnstorageLike}
 * handle for `fs-gitignored`. This is the single seam the runtime/CLI calls so flipping the mode never
 * touches the call sites.
 */
export function createMemoryStoreForPersistence(
  args:
    | { persistence?: 'data-repo'; commit: CommitPort; dataRepo?: DataRepoMemoryOptions }
    | { persistence: 'fs-gitignored'; storage: UnstorageLike; backend?: MemoryBackend; gate?: PolicyGate },
): MemoryStore {
  const mode = args.persistence ?? DEFAULT_MEMORY_PERSISTENCE;
  if (mode === 'fs-gitignored') {
    const fs = args as { storage: UnstorageLike; backend?: MemoryBackend; gate?: PolicyGate };
    return createMemoryStore(fs.storage, { backend: fs.backend, gate: fs.gate });
  }
  const dr = args as { commit: CommitPort; dataRepo?: DataRepoMemoryOptions };
  return createDataRepoMemoryStore(dr.commit, dr.dataRepo ?? {});
}
