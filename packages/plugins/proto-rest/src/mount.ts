/**
 * @ever-zero/proto-rest — the BOOT-MOUNT layer: kernel `ProtocolPoint` → conflict gate → build-all →
 * `server.mounts` (009 FR-008/009/017/021, Acceptance 7/8; 025 FR-009/Acceptance 7).
 *
 * The five protocol plugins each `reg.get(ProtocolPoint).add({ path, build, ...meta })` at register
 * time, but NOTHING materialized those contributions into a running server: the kernel constructs a
 * `Server` with an empty `mounts: []` sink and fires `server:setup`, yet no tap drained the point.
 * Handlers were built + served ONLY inside tests (E-F8 calls `buildRestSurface(...)` directly), never
 * through a real boot. This module closes that seam as a NEW, additive consumer of the SAME
 * `ProtocolPoint` — the five plugins are untouched.
 *
 * It does three things at `server:setup`:
 *   1. reads `server.registry.contributions(ProtocolPoint)` (the REAL accumulated list),
 *   2. runs the deterministic conflict gate ({@link resolveContributions}) over the paths — two
 *      plugins claiming the same `path` is a hard, attributable `ProtocolConflictError`, never a
 *      silent last-write-wins merge (FR-017),
 *   3. calls each survivor's `build(dataSchema)` and pushes `{ path, handler }` into `server.mounts`
 *      (for `llms.txt`, BOTH `/llms.txt` + `/llms-full.txt` resolve to the one handler, FR-006).
 *
 * The Nitro/h3 substrate the runtime owns drains `server.mounts` into mounted endpoints — so this is
 * the missing wire between "a plugin contributed a surface" and "the surface is served at boot".
 */

import { ProtocolPoint, definePlugin } from "@ever-zero/plugin";
import type { EverPlugin } from "@ever-zero/plugin";

import type {
  Capability,
  DataDefinition,
  FetchHandler,
} from "./data-definition.js";
import {
  resolveContributions,
  type NamedContribution,
} from "./conflict.js";

/** The extra stable paths a single contribution serves beyond its canonical `path` (e.g. llms.txt). */
const LLMS_TXT_CANONICAL = "/llms.txt";
const LLMS_FULL_TXT = "/llms-full.txt";

/**
 * The structural read-shape of one accumulated `ProtocolPoint` item. The kernel stores the LOOSE
 * `{ path, build }`; the proto-* plugins ride `capabilities`/`needs` alongside as extra fields (read
 * here, ignored by the kernel accumulator). `build` is the variadic kernel shape — the mount layer
 * invokes it positionally with the resolved data definition (§74.1), exactly as the kernel would.
 */
interface AccumulatedContribution {
  readonly path: string;
  readonly build: (...args: unknown[]) => unknown;
  readonly capabilities?: readonly Capability[];
  readonly needs?: unknown;
}

/** A mounted surface: the stable path + the Fetch handler the h3 server serves it with. */
export interface MountedSurface {
  readonly path: string;
  readonly handler: FetchHandler;
}

/** The minimal `Server`-shaped sink the mount layer drains the point into (kernel `Server` subset). */
export interface MountServerLike {
  /** The bound capability registry (kernel `CapabilityRegistry`) — typed `unknown` on `SetupCtx`. */
  readonly registry: unknown;
  /** The `{ path, handler }` sink the runtime materializes into mounted endpoints. */
  readonly mounts: Array<{ path: string; handler: unknown }>;
}

/** Options for {@link mountProtocolContributions} — all additive; defaults preserve prior behavior. */
export interface MountOptions {
  /**
   * Map a contribution's canonical `path` to the FULL set of paths it serves, so a single handler is
   * mounted under each. Defaults to the llms.txt convention (`/llms.txt` → `[/llms.txt,
   * /llms-full.txt]`); every other path maps to just itself. Additive — override to teach the layer
   * about another multi-path surface without touching the five plugins.
   */
  readonly extraPaths?: (path: string) => readonly string[];
  /**
   * When `true`, narrow a same-path conflict report to the first shared capability for a more precise
   * `ProtocolConflictError` message. Defaults to `false` (path-only report). Additive.
   */
  readonly reportCapability?: boolean;
}

/** The minimal `registry` surface the mount layer reads — only `contributions(point)` is needed. */
interface RegistryLike {
  contributions<T>(point: typeof ProtocolPoint): readonly T[];
}

/** Narrow the `unknown`-typed `server.registry` to the one method we call, or throw a clear error. */
function asRegistry(registry: unknown): RegistryLike {
  if (
    registry !== null &&
    typeof registry === "object" &&
    typeof (registry as { contributions?: unknown }).contributions === "function"
  ) {
    return registry as RegistryLike;
  }
  throw new TypeError(
    "mountProtocolContributions: server.registry does not expose contributions(point); " +
      "the kernel must hand a bound CapabilityRegistry to server:setup.",
  );
}

/** Default multi-path expansion: llms.txt serves both indexes; everything else serves just itself. */
function defaultExtraPaths(path: string): readonly string[] {
  return path === LLMS_TXT_CANONICAL ? [LLMS_TXT_CANONICAL, LLMS_FULL_TXT] : [path];
}

/**
 * Drain the accumulated `ProtocolPoint` contributions onto `server.mounts` — the boot-mount layer.
 *
 * Reads the REAL accumulated list off the bound registry, runs the deterministic conflict gate over
 * the paths (a duplicate `path` throws `ProtocolConflictError` and `server.mounts` is left UNTOUCHED,
 * FR-017), then builds each survivor's handler from the one data definition and pushes it under every
 * path it serves. Idempotent-safe within a boot: it appends, so a host calls it once per `server:setup`.
 *
 * @param server the kernel `Server` (or any `{ registry, mounts }`-shaped sink).
 * @param dataSchema the one resolved data definition every surface projects from (§74.1).
 * @param opts optional additive tunables ({@link MountOptions}).
 * @returns the surfaces it mounted (also pushed onto `server.mounts`), in registration order.
 * @throws ProtocolConflictError if two contributions claim the same path — nothing is mounted.
 */
export function mountProtocolContributions(
  server: MountServerLike,
  dataSchema: DataDefinition,
  opts: MountOptions = {},
): readonly MountedSurface[] {
  const registry = asRegistry(server.registry);
  const accumulated = registry.contributions<AccumulatedContribution>(ProtocolPoint);

  // (1) Build the NAMED contribution list the conflict gate reads. The kernel stores bare items
  // (no plugin name on the item), so attribution is best-effort: name by `path` (the gate's error
  // names the colliding paths). `capabilities` rides along when the plugin carried it; default to
  // `['read']` so the path-only gate has a stable shape (the report is path-keyed regardless).
  const named: NamedContribution[] = accumulated.map((c) => ({
    plugin: c.path,
    contribution: {
      path: c.path,
      capabilities: c.capabilities ?? (["read"] as readonly Capability[]),
    },
  }));

  // (2) Conflict gate — throws a deterministic ProtocolConflictError BEFORE any handler is built, so
  // a duplicate path can never silently mount one surface and drop the other (FR-017). `server.mounts`
  // is untouched on the throw path (we build into a local list and only commit on success).
  resolveContributions(named, { reportCapability: opts.reportCapability ?? false });

  // (3) Build each survivor's handler from the one data definition and stage the mounts locally.
  const extraPaths = opts.extraPaths ?? defaultExtraPaths;
  const staged: MountedSurface[] = [];
  for (const c of accumulated) {
    const handler = c.build(dataSchema) as FetchHandler;
    for (const path of extraPaths(c.path)) {
      staged.push({ path, handler });
    }
  }

  // Commit: push the staged mounts onto the server sink the runtime drains.
  for (const m of staged) server.mounts.push({ path: m.path, handler: m.handler });
  return staged;
}

/**
 * The default mounting plugin — a NEW, additive consumer of `ProtocolPoint`. It taps `server:setup`
 * and drains every accumulated protocol contribution onto `server.mounts` via
 * {@link mountProtocolContributions}, so a boot with REST + MCP + GraphQL + llms.txt selected serves
 * all four surfaces through ONE boot (009 Acceptance 7; 025 Acceptance 7). Omit a plugin from the
 * boot selection and its surface is simply absent from `mounts` — others unaffected (Acceptance 8).
 *
 * The data definition is INJECTED (the `setupCtx` exposes `repo`/`model` bindings, not yet a resolved
 * render-engine/schema); this is the creds-free default the plugins already project from.
 *
 * @param opts.dataSchema the one resolved data definition to build every surface from (required).
 * @param opts.mount optional additive {@link MountOptions} forwarded to the mounting call.
 * @param opts.name override the plugin name (defaults to `@ever-zero/plugin-protocol-mount`).
 */
export function protocolMountPlugin(opts: {
  readonly dataSchema: DataDefinition;
  readonly mount?: MountOptions;
  readonly name?: string;
}): EverPlugin {
  const { dataSchema, mount, name = "@ever-zero/plugin-protocol-mount" } = opts;
  return definePlugin({
    name,
    hooks: {
      "server:setup": (server): void => {
        // The kernel `Server` is `{ registry, mounts, ... }` — exactly the `MountServerLike` shape.
        mountProtocolContributions(server as unknown as MountServerLike, dataSchema, mount);
      },
    },
  });
}
