/**
 * @ever-zero/runtime — the data-repo watch PROVISIONER (spec 031, §62 / Table 33; FR-018, FR-025).
 *
 * The operation `0 watch` / `0 link --watch-data-repo` invokes to WIRE the transport so the operator
 * never hand-plumbs it (FR-018). For a self-hosted Vercel / VPS target it:
 *   1. REGISTERS the data-repo GitHub `push` webhook via the resolved `GitProvider.manageWebhook`
 *      (§35 / §72.1) — pointed at the target's own revalidation route (FR-010/FR-011);
 *   2. WIRES the revalidation route path the runtime already owns (the deploy-* plugin's
 *      `*_REVALIDATE_ROUTE` constant — Ever Zero's own BO-API ISR endpoint on Vercel, §62 / FR-012);
 *   3. records whether a host **Deploy Hook** is registered for the structural (re-bake) path (FR-006).
 *
 * On **ever.co** this is satisfied NATIVELY by the GitHub App (zero-config, in
 * the hosted platform); `provision()` short-circuits to `nativeGithubApp: true`, registering
 * NO webhook and wiring NO Deploy-Hook URL by hand (FR-009, FR-025).
 *
 * CREDS-FREE DEGRADATION (Principle 8): with NO webhook manager resolvable (no Git control-plane creds)
 * the provisioner returns a `planned: true` result that DESCRIBES what it WOULD register — a plan, not
 * a silent fake (CLAUDE.md "never silently fake a live capability"). It never crashes and never invents
 * a webhook id.
 *
 * The DECISION layer is untouched: this module only wires the TRANSPORT the shared `decide()` later
 * drives. It consumes the GitProvider `webhooks` capability (§35) and the target's revalidation-route
 * constant; it defines no new vendor edge (CON-001).
 *
 * Consumed (types only) — NEVER redefined here:
 *   - GitProvider.manageWebhook  (008-git-providers §35, §72.1) — registers the `push` webhook
 *   - WebhookInput / WebhookRef   (@ever-zero/core `git`) — the manageWebhook I/O shapes
 *   - WatchSecrets                (`./decision.ts`) — the two secrets guarded BY NAME (FR-014)
 *   - WatchTarget                 (`./watcher.ts`) — vercel | ever.co | cloudflare | node
 */

import type { WatchSecrets } from "./decision.js";
import type { WatchTarget } from "./watcher.js";

// ---------------------------------------------------------------------------
// Consumed seams (minimal structural subsets until @ever-zero/core widens its exports)
// ---------------------------------------------------------------------------

/**
 * The `manageWebhook` I/O the provisioner needs — the shapes `@ever-zero/core`'s `git` module owns
 * (`WebhookInput { url, events, secretEnv }` / `WebhookRef { id }`). Restated as minimal structural
 * subsets so the runtime carries NO dependency on a Git-host adapter; any real `GitProvider`
 * (`@ever-zero/git-github` `GitProviderContract.manageWebhook`) binds structurally without adaptation.
 */
export interface WebhookRegistration {
  /** The receiver URL the host POSTs the `push` payload to (the target's revalidation route). */
  readonly url: string;
  /** The event names to subscribe — `["push"]` for the data-repo watch (FR-003). */
  readonly events: readonly string[];
  /** The HMAC secret REF (BY NAME, never the value — FR-014/NFR-005) the host signs deliveries with. */
  readonly secretEnv: string;
}

/** The registered webhook handle a host returns (`WebhookRef { id }`). */
export interface WebhookHandle {
  readonly id: string;
}

/**
 * The minimal GitProvider subset the provisioner depends on — the `webhooks` capability's
 * `manageWebhook` (§35). Structurally assignable from the full provider, so a real
 * `@ever-zero/git-github` provider binds directly. Kept a minimal subset for the same reason the watcher's
 * `WebhookVerifier` is (see `./watcher.ts`): there is no host-level `GitProvider` interface in
 * `@ever-zero/core` to tighten onto, and a real provider satisfies this structurally.
 */
export interface WebhookManager {
  /**
   * Register (or update) the data-repo `push` webhook. MUST throw `UnsupportedCapability` if the
   * provider lacks the `webhooks` capability (the generic floor does — §35); the provisioner reports
   * that as a plan rather than crashing (creds-free degradation).
   */
  manageWebhook(input: WebhookRegistration): Promise<WebhookHandle>;
}

// ---------------------------------------------------------------------------
// The provisioning request + result
// ---------------------------------------------------------------------------

/**
 * The inputs to a self-hosted watch provisioning. `manager` is OPTIONAL: absent (no Git control-plane
 * creds) ⇒ the provisioner returns a PLAN instead of registering (creds-free degradation, Principle 8).
 */
export interface WatchProvisionRequest {
  /** The deploy target being wired (§15.3 a–d). `ever.co` short-circuits to native (FR-009). */
  readonly target: WatchTarget;
  /** The base URL of the deployed project that hosts the revalidation route (e.g. `https://x.vercel.app`). */
  readonly deploymentBaseUrl: string;
  /** The revalidation route path the target already owns (the deploy-* `*_REVALIDATE_ROUTE` const). */
  readonly revalidationRoutePath: string;
  /** The two watch secrets referenced BY NAME (FR-014/NFR-005). The `bypassTokenRef` signs the webhook. */
  readonly secrets: WatchSecrets;
  /**
   * The resolved GitProvider webhook manager (§35). OPTIONAL — absent ⇒ a plan is returned (no creds).
   */
  readonly manager?: WebhookManager;
  /**
   * Whether a host **Deploy Hook** for the structural (re-bake) path is configured (FR-006). Recorded
   * on the result so the caller knows the re-bake leg is wired. Defaults to derived-from-secret:
   * a `deployHookUrlRef` present in `secrets` ⇒ the re-bake transport can resolve it.
   */
  readonly deployHookConfigured?: boolean;
  /** The `push` event names to register. Defaults to `["push"]` (FR-003). */
  readonly events?: readonly string[];
}

/**
 * The provisioning result — the FR-025 contract shape: `{ webhookId, nativeGithubApp, revalidationRoutePath }`
 * plus additive fields recording the plan/wired state and the Deploy-Hook leg.
 */
export interface WatchProvisionResult {
  /** The registered webhook id — `null` on ever.co (native) or when only a plan was produced. */
  readonly webhookId: string | null;
  /** `true` ONLY on ever.co — the GitHub App watches natively, no webhook to register (FR-009). */
  readonly nativeGithubApp: boolean;
  /** The revalidation route path wired on the target (Ever Zero's own BO-API ISR endpoint on Vercel). */
  readonly revalidationRoutePath: string;
  /** Whether the Deploy-Hook (structural re-bake) transport is configured for this target (FR-006). */
  readonly deployHookRegistered: boolean;
  /**
   * `true` when NO webhook was registered because no manager was resolvable (creds-free) — the result
   * is a PLAN describing what WOULD be wired, not a live registration. `false` when a webhook id was
   * actually returned by the host (or when ever.co made it moot).
   */
  readonly planned: boolean;
  /** The receiver URL the `push` webhook targets (the deployment base + revalidation route). */
  readonly receiverUrl: string;
}

// ---------------------------------------------------------------------------
// The provisioner
// ---------------------------------------------------------------------------

/**
 * Provisions the data-repo watch transport for a self-hosted target (FR-018/FR-025). One `provision()`
 * per target: ever.co short-circuits to native; Vercel/VPS register the `push` webhook via
 * `manageWebhook` (when a manager is resolvable) or emit a plan (creds-free).
 */
export class WatchProvisioner {
  /**
   * Register the data-repo `push` webhook + wire the revalidation route (+ record the Deploy-Hook leg)
   * on the chosen target — so the operator hand-wires none of it (FR-018).
   *
   * - **ever.co** ⇒ native GitHub App: NO webhook registered, `nativeGithubApp: true` (FR-009).
   * - **vercel / cloudflare / node** with a resolvable `manager` ⇒ `manageWebhook` registers the
   *   `push` webhook pointed at the revalidation route, signed by the `bypassTokenRef` (FR-010/FR-011).
   * - **no `manager`** (creds-free) ⇒ a PLAN: `planned: true`, `webhookId: null`, describing what would
   *   be wired — never a silent fake (Principle 8).
   */
  async provision(req: WatchProvisionRequest): Promise<WatchProvisionResult> {
    const receiverUrl = joinUrl(req.deploymentBaseUrl, req.revalidationRoutePath);
    const deployHookRegistered = req.deployHookConfigured ?? hasDeployHookRef(req.secrets);

    // ever.co is zero-config: the platform IS the GitHub App and watches natively (FR-009/FR-025).
    // Register NO webhook and wire NO Deploy-Hook URL by hand — a commit re-renders automatically.
    if (req.target === "ever.co") {
      return {
        webhookId: null,
        nativeGithubApp: true,
        revalidationRoutePath: req.revalidationRoutePath,
        deployHookRegistered: false, // ever.co re-bakes via its OWN internal build trigger, not a hook
        planned: false,
        receiverUrl,
      };
    }

    // Creds-free degradation: with no webhook manager resolvable we cannot register a real webhook.
    // Return a PLAN (what WOULD be wired) rather than crashing or inventing an id (Principle 8).
    if (!req.manager) {
      return {
        webhookId: null,
        nativeGithubApp: false,
        revalidationRoutePath: req.revalidationRoutePath,
        deployHookRegistered,
        planned: true,
        receiverUrl,
      };
    }

    // Self-hosted live path: register the data-repo `push` webhook via the GitProvider's `webhooks`
    // capability, pointed at the target's revalidation route, signed by the BYPASS_TOKEN ref (BY NAME).
    // If the provider lacks the capability (the generic floor throws UnsupportedCapability), degrade to
    // a plan rather than propagating — the operator can still see what needs wiring.
    let handle: WebhookHandle;
    try {
      handle = await req.manager.manageWebhook({
        url: receiverUrl,
        events: req.events ?? ["push"],
        secretEnv: req.secrets.bypassTokenRef,
      });
    } catch {
      return {
        webhookId: null,
        nativeGithubApp: false,
        revalidationRoutePath: req.revalidationRoutePath,
        deployHookRegistered,
        planned: true,
        receiverUrl,
      };
    }

    return {
      webhookId: handle.id,
      nativeGithubApp: false,
      revalidationRoutePath: req.revalidationRoutePath,
      deployHookRegistered,
      planned: false,
      receiverUrl,
    };
  }
}

/** A Deploy-Hook is wired for the re-bake path iff its secret REF is present (FR-006/FR-014). */
function hasDeployHookRef(secrets: WatchSecrets): boolean {
  return typeof secrets.deployHookUrlRef === "string" && secrets.deployHookUrlRef.length > 0;
}

function joinUrl(base: string, path: string): string {
  const trimmedBase = base.replace(/\/+$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${trimmedBase}${p}`;
}

/** Convenience factory mirroring the runtime's `create*` convention (e.g. `createRuntimeWatcher`). */
export function createWatchProvisioner(): WatchProvisioner {
  return new WatchProvisioner();
}
