/**
 * Memory — the Agent's per-site durable scratch/recall via the Anthropic Memory-tool interface.
 * @ever-zero/core · packages/core/src/agentic/memory.ts
 *
 * Feature 027-agentic-primitives (§16b.2). The model drives create/read/update/delete over a
 * `/memory` path that persists across sessions. Ever Zero OWNS where the bytes live: it backs the tool
 * with a swappable `unstorage` driver (FS / Redis / KV, §43), so the SAME memory persists across
 * runtimes (FR-007, FR-008). Memory's role is `agent-render-recall` — distinct from `state.json`
 * (machine A/B & promotion outcomes), `journal/` (human-teaching replay), AND grounding (RAG over
 * the data repo). These do not overlap (FR-009, §16b.2).
 *
 * Interface-only. MUST NOT import `unstorage` (or any concrete driver) — the runner wires the
 * driver edge in 007. Every memory access clears the §58 gate; the system MUST NOT execute
 * instructions injected through memory contents (FR-014, Principle 5).
 *
 * GOVERNANCE DEFAULT (re-audit #9, locked): the persistence LAYOUT is FS-backed under
 * `.ever/memory/<scope>/<key>` — matching the provider's `resolveMemoryStore` / `fsMemoryStore`
 * default (007 `memory-tool.ts`, mount root `.ever/memory/`). The default scope is per-site
 * ({@link DEFAULT_MEMORY_SCOPE} = `'site'`, §16b.2 "per-site/versioned"); {@link memoryKeyPath}
 * resolves a `(scope, key)` to the on-disk `.ever/memory/<scope>/<key>` path and HARDENS it against
 * `..` traversal so a model-supplied key can never escape the memory root. Configurable: the scope
 * is overridable to `'route'` / `'tenant'`, and the whole layout swaps when a non-FS
 * {@link MemoryBackend} driver (Redis/KV) is injected (FR-008). Rationale for FS-default: it is the
 * creds-free backend every deployment already runs (no network), and committing vs `.gitignore`-ing
 * `.ever/memory/` stays a repo policy on top of this layout, not a change to the contract.
 */

/**
 * The Memory-tool interface the model drives — model-driven CRUD over a `/memory` path that
 * persists across sessions (§16b.2). The bytes live wherever the injected {@link MemoryBackend}
 * driver puts them, so the contract stays vendor-free.
 */
export interface MemoryStore {
  /** Read a recorded note; `null` when the path does not exist. */
  read(path: string): Promise<string | null>;
  /** Record a durable note (create or overwrite). */
  write(path: string, contents: string): Promise<void>;
  /** Update an existing note. */
  update(path: string, contents: string): Promise<void>;
  /** Delete a recorded note. */
  delete(path: string): Promise<void>;
  /** List recorded notes, optionally under a path prefix. */
  list(prefix?: string): Promise<string[]>;
}

/** The CRUD operations a {@link MemoryStore} exposes — used by the §58 gate's `PrimitiveAccess`. */
export type MemoryOp = "read" | "write" | "update" | "delete";

/** The exhaustive set of {@link MemoryOp} values, for iteration / catalog wiring. */
export const MEMORY_OPS: readonly MemoryOp[] = ["read", "write", "update", "delete"] as const;

/** Narrowing guard that a string is a valid {@link MemoryOp} — for validating gated access input. */
export function isMemoryOp(value: unknown): value is MemoryOp {
  return (
    value === "read" || value === "write" || value === "update" || value === "delete"
  );
}

/**
 * The backend Ever Zero owns — a swappable `unstorage`-style driver (§16b.2, §43). The same memory
 * persists across runtimes because the driver, not the contract, decides where the bytes live
 * (FR-008). The concrete driver instance is injected by the runner (007); core names only the
 * shape.
 */
export interface MemoryBackend {
  /**
   * `unstorage` driver name (FS / Redis / KV, …). Open string union so a custom driver is valid
   * without forking the contract (Principle 8).
   */
  readonly driver: "fs" | "redis" | "kv" | (string & {});
  /** The mount root, e.g. ".ever/memory/". */
  readonly root: string;
}

/**
 * Memory's role, fixed as `agent-render-recall` (§16b.2). Asserted DISTINCT from `state.json`,
 * `journal/`, and grounding (FR-009, NFR-003) — `memoryIsGrounding` is permanently `false`.
 */
export interface MemoryRole {
  readonly role: "agent-render-recall";
  /** Memory is recall, NOT grounding (RAG over the data repo stays a separate contract). */
  readonly memoryIsGrounding: false;
  /** Memory is written by the Agent (model-driven), distinct from `state.json` (machine). */
  readonly writtenBy: "agent";
}

/** The canonical {@link MemoryRole} value (§16b.2 "Memory vs. state.json vs. journal"). */
export const MEMORY_ROLE: MemoryRole = {
  role: "agent-render-recall",
  memoryIsGrounding: false,
  writtenBy: "agent",
};

// ---- persistence layout (LOCKED governance default) -------------------------

/**
 * The LOCKED memory mount root (re-audit #9): `.ever/memory/` — the SAME root the provider's
 * `fsMemoryStore` / `resolveMemoryStore` default mounts (007 `memory-tool.ts`). A note resolves to
 * `<root>/<scope>/<key>` on disk so the layout matches the FS-backed default end-to-end.
 */
export const MEMORY_ROOT = ".ever/memory/";

/**
 * The scope a memory note is partitioned under within {@link MEMORY_ROOT} (§16b.2 "per-site/
 * versioned"). The DEFAULT is `'site'` ({@link DEFAULT_MEMORY_SCOPE}); `'route'` and `'tenant'`
 * narrow it without changing the layout. Open string union so a custom scope is valid without
 * forking the contract (Principle 8).
 */
export type MemoryScope = "site" | "route" | "tenant" | (string & {});

/**
 * The LOCKED default {@link MemoryScope}: `'site'`. Rationale: §16b.2 fixes memory as per-site
 * durable recall, so a per-site partition is the default; a deployment narrows to `'route'`/`'tenant'`
 * deliberately. Configurable per call via {@link memoryKeyPath}'s `scope` argument.
 */
export const DEFAULT_MEMORY_SCOPE: MemoryScope = "site";

/**
 * Resolve a `(scope, key)` to the on-disk memory path under the LOCKED layout:
 * `.ever/memory/<scope>/<key>`. HARDENS the inputs (defense-in-depth for the FS-backed default,
 * matching the provider's `normalizeMemoryPath`): a leading `/memory/` or `/` prefix on the key is
 * stripped, and `.`/`..`/empty segments are dropped so a model-supplied key can NEVER traverse OUT
 * of the memory root. Returns a forward-slash POSIX path (the unstorage/`fs` driver maps separators
 * to nested directories). Deterministic and I/O-free.
 *
 * @param key the model-driven note key (`/memory/ab-verdict.md`, `ab-verdict.md`, `notes/x.md`, …)
 * @param scope the partition (default {@link DEFAULT_MEMORY_SCOPE} = `'site'`)
 * @param root the mount root (default {@link MEMORY_ROOT})
 */
export function memoryKeyPath(
  key: string,
  scope: MemoryScope = DEFAULT_MEMORY_SCOPE,
  root: string = MEMORY_ROOT,
): string {
  const cleanKey = key.replace(/^\/+/, "").replace(/^memory\//, "");
  const segments = `${root.replace(/\/+$/, "")}/${scope}/${cleanKey}`
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");
  return segments.join("/");
}

/**
 * The canonical FS-backed layout descriptor (re-audit #9 locked default). Lets a runner/test assert
 * the agreed layout without re-deriving the strings. `driver: 'fs'` matches the provider default;
 * `pattern` documents the `<scope>/<key>` shape under {@link MEMORY_ROOT}.
 */
export interface MemoryLayout {
  readonly driver: "fs";
  readonly root: typeof MEMORY_ROOT;
  readonly defaultScope: MemoryScope;
  readonly pattern: ".ever/memory/<scope>/<key>";
}

/** The canonical {@link MemoryLayout} value — the LOCKED FS-backed default (matches the provider). */
export const DEFAULT_MEMORY_LAYOUT: MemoryLayout = {
  driver: "fs",
  root: MEMORY_ROOT,
  defaultScope: DEFAULT_MEMORY_SCOPE,
  pattern: ".ever/memory/<scope>/<key>",
};
