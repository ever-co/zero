/**
 * The STRUCTURAL RivetKit surface — the minimal actor-model subset the provider drives.
 * @ever-zero/plugin-runner-rivet · packages/plugins/runner-rivet/src/rivet-surface.ts
 *
 * Feature 055-durable-execution-providers (contracts/runner-rivet.ts — the ONE feature scope where
 * naming the Rivet backend is permitted; the core seam stays vendor-neutral). FR-007, NFR-005.
 *
 * STRUCTURAL, not imported (the package-presence half of the provisioning gate, mirroring the
 * platform hosted runner's structural SDK surface and the sandbox plugins' structural hosts): this
 * package carries NO `rivetkit` dependency, so it typechecks + tests with the SDK ABSENT. The real
 * RivetKit client is loaded lazily at runtime ONLY when the plugin is installed + selected
 * (`runner: rivet`); a fake surface drives every test.
 */

import type { DurableEndedReason, DurableMessage } from "@ever-zero/core";

/**
 * The minimal actor surface (→ the seam's `start`): get-or-create a durable actor keyed by the
 * job id. Rivet's actor is workflow/queue-backed — the durable unit hosting the job body.
 */
export interface RivetActorSurface {
  getOrCreate(key: string, opts?: Readonly<Record<string, unknown>>): Promise<RivetActorHandle>;
}

/** A durable actor handle (→ `status` / `attach` / `end`). */
export interface RivetActorHandle {
  /** Open the actor's bidirectional WebSocket event stream (→ `attach`, adapted to a channel). */
  connect(): Promise<RivetActorConnection>;
  /** The actor / workflow run state (→ `status`). */
  state(): Promise<{ readonly status?: string }>;
  /** Terminate / complete the actor + its workflow (→ `end`). */
  terminate(reason: DurableEndedReason): Promise<void>;
}

/** The actor's live bidirectional WS event stream (→ the seam's `DurableChannel`). */
export interface RivetActorConnection {
  /** Send an uplink event/byte chunk to the actor (← `DurableChannel.send`). */
  send(data: DurableMessage): void;
  /** Subscribe to downlink events/byte chunks from the actor (→ `DurableChannel.onMessage`). */
  onMessage(listener: (msg: DurableMessage) => void): () => void;
  /** Fires once when the actor stream closes (→ `DurableChannel.onClose`). */
  onClose(listener: (reason: DurableEndedReason) => void): () => void;
}

/**
 * The lazy SDK loader port. The default loader dynamic-imports `rivetkit` at FIRST USE and adapts
 * it to {@link RivetActorSurface}; tests inject a fake. Returning `undefined` means the SDK is
 * ABSENT — the provider reports the typed not-provisioned state (never a hard import crash).
 */
export type RivetSurfaceLoader = (endpoint: string, token: string) => Promise<RivetActorSurface | undefined>;

/**
 * The default lazy loader: import `rivetkit` if (and only if) it is installed. Structural adapt —
 * the SDK's client shape is narrowed at the boundary, never depended on at compile time.
 */
export const lazyRivetSurfaceLoader: RivetSurfaceLoader = async (endpoint, token) => {
  try {
    // The specifier is computed so bundlers/typecheckers never demand the SDK at build time.
    const specifier = "rivetkit";
    const mod = (await import(/* @vite-ignore */ specifier)) as Record<string, unknown>;
    const createClient = mod["createClient"];
    if (typeof createClient !== "function") return undefined;
    const client = createClient({ endpoint, token }) as Record<string, unknown>;
    const getOrCreate = client["getOrCreate"];
    if (typeof getOrCreate !== "function") return undefined;
    return { getOrCreate: getOrCreate.bind(client) } as RivetActorSurface;
  } catch {
    return undefined; // SDK absent ⇒ not-provisioned, reported by the provider (NFR-006 sibling)
  }
};
