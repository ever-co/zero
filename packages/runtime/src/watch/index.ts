/**
 * @ever-zero/runtime — the data-repo WATCH surface (spec 031-remote-watch-deploy, §15.4).
 *
 * Barrel for the end-to-end data-repo watch: the ONE shared host-independent decision
 * (`decision.ts` — classify → decideAction → decide; P1-3, NFR-001), the runtime watcher that
 * enforces verify-FIRST then acts (`watcher.ts`; P1-2, FR-015), and the reconciler that self-heals a
 * missed webhook by reconciling HEAD-vs-last-rendered drift (`reconciler.ts`; P1-4, FR-016/FR-017).
 * The deploy-* plugins import the shared decision from here (their `WatchEdge.decide()` delegates to
 * `decide()`); only the transport differs per target (§15.3/§15.4, FR-008).
 */

// --- The ONE shared host-independent decision (P1-3, NFR-001) ---
export {
  classify,
  decideAction,
  decide,
  isRevalidate,
  isRebake,
  DEFAULT_STRUCTURAL_PATHS,
} from "./decision.js";
export type {
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchSecrets,
  RouteDependencyGraph,
  ClassifyOptions,
  DecideActionOptions,
  StructuralPathRule,
} from "./decision.js";

// --- The runtime watcher: verify-FIRST → decide → act (P1-2, FR-015) ---
export { RuntimeWatcher, createRuntimeWatcher } from "./watcher.js";
export type {
  WatchTarget,
  WatchTransport,
  WatchEdge,
  WebhookVerifier,
  WebhookDelivery,
  WatchOutcome,
  RuntimeWatcherDeps,
  LastRenderedSha,
  CacheDriverChoice,
} from "./watcher.js";

// --- The reconciler: HEAD-vs-last-rendered drift self-heal (P1-4, FR-016/FR-017) ---
export { Reconciler, createReconciler, InMemoryLastRenderedSha } from "./reconciler.js";
export type {
  HeadPoller,
  DiffResolver,
  ReconcilerDeps,
  ReconcileResult,
} from "./reconciler.js";

// --- The provisioner: wire the `push` webhook + revalidation route on a target (FR-018/FR-025) ---
export { WatchProvisioner, createWatchProvisioner } from "./provisioner.js";
export type {
  WebhookManager,
  WebhookRegistration,
  WebhookHandle,
  WatchProvisionRequest,
  WatchProvisionResult,
} from "./provisioner.js";
