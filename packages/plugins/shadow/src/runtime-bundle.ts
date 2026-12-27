/**
 * @ever-zero/shadow · runtime-bundle.ts — the token-resolvable shadow runtime bundle (014; T044/T043 seam).
 *
 * §24.6 / NFR-002 / NFR-008 / FR-018. The `0 shadow` CLI verbs (`promote` / `progress` / `demote`) read
 * the SAME durable corpus + parity series the proxy/observe loop persisted to. The kernel boot binds
 * this bundle behind {@link ShadowRuntimeRef} (a `definePlugin` `provides` entry) so a verb can resolve
 * the booted plugin's `ShadowStorage` + a tenant-scoped `CutoverController` factory from the registry
 * via the `shadow` token — TOKEN-RESOLVED, NO direct vendor wiring at the call site (NFR-008).
 *
 * The bundle is a thin, dependency-light assembly over the plugin's own building blocks
 * ({@link createShadowStorage} + {@link createCutoverController}). It binds ONE storage per
 * `(tenantId, driver)` so the proxy/observe loop and the CLI verbs share a single corpus/route catalog
 * (NFR-002 — unstorage, never the data repo). The default driver is in-process memory (creds-free); a
 * deployment threads a durable unstorage driver (FS/Redis/CF-KV) via {@link ShadowRuntimeOptions.driver}.
 */

import { createStorage, type Storage } from "unstorage";
import memoryDriver from "unstorage/drivers/memory";
import { defineToken, type ProviderRef } from "@ever-zero/plugin";
import { CUTOVER_BAR_DEFAULT, type CutoverBar, type CutoverController } from "@ever-zero/core/shadow";
import { createShadowStorage, type ShadowStorage } from "./storage.js";
import { createCutoverController } from "./cutover-controller.js";

/**
 * The shadow runtime bundle resolved behind {@link ShadowRuntimeRef}. Carries the durable per-tenant
 * `ShadowStorage` (the corpus + parity series + route catalog + last-good renders) and a tenant-scoped
 * `CutoverController` factory (so a verb can promote/demote/progress against the SAME store). It is the
 * minimal seam the `0 shadow` verbs need — it deliberately does NOT expose the proxy/learner/renderer
 * (those sit on the runtime hot path, not the CLI path).
 */
export interface ShadowRuntime {
  /** The tenant this bundle is scoped to (the store's isolation boundary, FR-015). */
  readonly tenantId: string;
  /** The durable runtime store the corpus + parity series + route catalog persist through (NFR-002). */
  readonly storage: ShadowStorage;
  /** The owner-configured cut-over bar a route must clear to be eligible (R2/R3). */
  readonly bar: CutoverBar;
  /**
   * Build a `CutoverController` over this bundle's store + tenant (the eligibility / promote / demote /
   * R4 surface). DEFAULT bar = {@link ShadowRuntime.bar}; pass an override to tighten/loosen per call.
   */
  cutoverController(bar?: CutoverBar): CutoverController;
}

/** Options for {@link createShadowRuntime}. All optional — the defaults are creds-free + in-memory. */
export interface ShadowRuntimeOptions {
  /** The tenant the bundle scopes to. DEFAULT `"default"` (the single-tenant CLI/dev case). */
  readonly tenantId?: string;
  /**
   * The unstorage driver the corpus + parity series persist through. DEFAULT = an in-process memory
   * store (creds-free). A deployment threads a DURABLE driver (FS/Redis/CF-KV) so the `0 shadow` verbs
   * read the SAME observed traffic the runtime proxy/observe loop persisted (NFR-002). Passing the SAME
   * driver instance to both the runtime loop and this bundle is what makes them share one corpus.
   */
  readonly driver?: Storage;
  /** The owner-configured cut-over bar. DEFAULT {@link CUTOVER_BAR_DEFAULT} (a conservative R2 floor). */
  readonly bar?: CutoverBar;
}

/** The default tenant when a deployment does not scope one (the single-tenant CLI/dev case). */
export const DEFAULT_SHADOW_TENANT = "default";

/**
 * Assemble the token-resolvable shadow runtime bundle (the `0 shadow` verbs' durable seam). Binds ONE
 * `ShadowStorage` over the supplied (or default memory) driver so the proxy/observe loop and the CLI
 * verbs share a single corpus + route catalog; the `cutoverController` factory builds promote/demote
 * controllers over that same store. Creds-free by default.
 */
export function createShadowRuntime(opts: ShadowRuntimeOptions = {}): ShadowRuntime {
  const tenantId = opts.tenantId && opts.tenantId.length > 0 ? opts.tenantId : DEFAULT_SHADOW_TENANT;
  const driver: Storage = opts.driver ?? createStorage({ driver: memoryDriver() });
  const bar: CutoverBar = opts.bar ?? CUTOVER_BAR_DEFAULT;
  // ONE store over the shared driver — the corpus/route catalog the proxy/observe loop wrote to is the
  // SAME one the CLI verbs read (when the deployment threads a durable driver to both). NFR-002.
  const storage = createShadowStorage({ tenantId, driver });

  return {
    tenantId,
    storage,
    bar,
    cutoverController(barOverride?: CutoverBar): CutoverController {
      return createCutoverController({ storage, tenantId, bar: barOverride ?? bar });
    },
  };
}

/**
 * The provider token the `@ever-zero/shadow` plugin binds the {@link ShadowRuntime} bundle behind (the
 * kernel resolves it ONCE at boot, §75.3). The `0 shadow` verbs resolve THIS ref from `ctx.resolved`'s
 * registry to reach the booted plugin's durable store — token-resolved, never a string, never a direct
 * vendor wire (NFR-008, FR-002). Distinct from the `shadow` capability TOKEN (the ever.yml selector):
 * this is the in-process bundle handle the booted plugin publishes for the CLI surface.
 */
export const ShadowRuntimeRef: ProviderRef<ShadowRuntime> = defineToken<ShadowRuntime>(
  "ever.shadow.runtime",
);
