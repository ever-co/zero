/**
 * The STRUCTURAL @temporalio/client surface — the minimal workflow subset the provider drives.
 * @ever-zero/plugin-runner-temporal · packages/plugins/runner-temporal/src/temporal-surface.ts
 *
 * Feature 055-durable-execution-providers (contracts/runner-temporal.ts — one of the two feature
 * scopes where naming the Temporal backend is permitted; the core seam stays vendor-neutral).
 * FR-007a, NFR-005.
 *
 * STRUCTURAL, not imported (the package-presence half of the provisioning gate, mirroring the
 * sibling `runner-rivet` structural `RivetActorSurface`): this package carries NO `@temporalio/*`
 * dependency, so it typechecks + tests with the SDK ABSENT (T5's structural-surface-without-SDK
 * check). The real `WorkflowClient` is loaded lazily at runtime ONLY when the plugin is installed
 * + selected (`runner: temporal`); a fake surface drives every test.
 */

/** The minimal client surface (→ the seam's `start` / re-attach by id). */
export interface TemporalClientSurface {
  /** The workflow namespace surface — starts a durable Workflow Execution (→ `start`). */
  readonly workflow: {
    /** Start a durable Workflow keyed by `workflowId` on a `taskQueue` (→ `start`). */
    start(
      workflowType: string,
      opts: {
        readonly taskQueue: string;
        readonly workflowId: string;
        readonly args?: readonly unknown[];
      },
    ): Promise<TemporalWorkflowHandle>;
    /** Re-attach a handle to an already-running Workflow Execution by id (→ `attach`/`status`/`end`). */
    getHandle(workflowId: string): TemporalWorkflowHandle;
  };
}

/** A durable Workflow Execution handle (→ `status` / `attach` / `end`). */
export interface TemporalWorkflowHandle {
  /** The Workflow Execution id (the durable job id). */
  readonly workflowId: string;
  /** Describe the Workflow Execution → its `WorkflowExecutionStatus` (→ `status`). */
  describe(): Promise<{ readonly status?: { readonly name?: string } }>;
  /**
   * Send an inbound Signal to the running Workflow Execution (← `DurableChannel.send`):
   * stdin/control rides Temporal SIGNALS — the KEY NUANCE, Temporal is not a native byte stream.
   */
  signal(signalName: string, ...args: readonly unknown[]): Promise<void>;
  /** Read execution state via a Query (outbound non-stream state for `status`/the status page). */
  query<T = unknown>(queryName: string, ...args: readonly unknown[]): Promise<T>;
  /** Terminate the Workflow Execution (→ `end`, hard). */
  terminate(reason?: string): Promise<void>;
  /** Cancel the Workflow Execution (→ `end`, graceful). */
  cancel(): Promise<void>;
}

/**
 * The lazy SDK loader port. The default loader dynamic-imports `@temporalio/client` at FIRST USE
 * and adapts it to {@link TemporalClientSurface}; tests inject a fake. Returning `undefined` means
 * the SDK is ABSENT — the provider reports the typed not-provisioned state (never an import crash).
 */
export type TemporalClientLoader = (opts: {
  readonly address: string;
  readonly namespace: string;
  /** The credential VALUE resolved by name (undefined ⇒ a local no-TLS dev server, no secret). */
  readonly apiKey?: string;
}) => Promise<TemporalClientSurface | undefined>;

/**
 * The default lazy loader: import `@temporalio/client` if (and only if) it is installed. The
 * credential rides `Connection.connect({ apiKey })` ONLY when present — a blank credential was
 * already rejected as ABSENT upstream, so an empty token never reaches the wire (NFR-006, T5).
 */
export const lazyTemporalClientLoader: TemporalClientLoader = async ({ address, namespace, apiKey }) => {
  try {
    // Computed specifier so bundlers/typecheckers never demand the SDK at build time.
    const specifier = "@temporalio/client";
    const mod = (await import(/* @vite-ignore */ specifier)) as Record<string, unknown>;
    const Connection = mod["Connection"] as { connect?: (o: Record<string, unknown>) => Promise<unknown> };
    const Client = mod["Client"] as new (o: Record<string, unknown>) => Record<string, unknown>;
    if (typeof Connection?.connect !== "function" || typeof Client !== "function") return undefined;
    const connection = await Connection.connect({
      address,
      ...(apiKey !== undefined ? { apiKey, tls: true } : {}),
    });
    const client = new Client({ connection, namespace });
    const workflow = client["workflow"];
    return workflow !== undefined ? ({ workflow } as TemporalClientSurface) : undefined;
  } catch {
    return undefined; // SDK absent ⇒ not-provisioned, reported by the provider
  }
};
