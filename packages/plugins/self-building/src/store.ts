/**
 * @ever-zero/plugin-self-building — the committed `.ever/` store seam + an in-memory default.
 *
 * The pipeline reads/writes the route manifest, the demand ledger, and content-gap logs as
 * `.ever/` DATA (Principle 1, FR-014). A real deploy backs `EverStore` with the git data-plane
 * (`@ever-zero/git-*` over `.ever/routes/`, `.ever/demand/`, `.ever/gaps/`) so a bad batch is a revert,
 * not a forensic exercise (FR-014). For tests and the offline pass before the data-plane is wired
 * we ship a pure in-memory implementation with the same contract.
 *
 * NFR-006: these are OFFLINE reads/writes of committed data — never a production DB.
 */

import type {
  EverStore,
  ContentGap,
  DemandLedger,
  RouteManifest,
} from './contracts.js';

/**
 * The DURABLE, creds-free filesystem-backed `EverStore` lives in `@ever-zero/runtime` (it owns the §14
 * `.ever/` shapes). Re-exported here so a host can wire the persistent store from the SAME module that
 * ships the in-memory default — `new FsEverStore({ everDir })` lays the route manifest / demand ledger
 * / gap log out on disk so a committed batch survives the process and is a reviewable, reversible diff
 * (FR-010/FR-014). The in-memory {@link InMemoryEverStore} below remains the convenient test/offline
 * default; both satisfy the same {@link EverStore} seam.
 */
export { FsEverStore, nodeFsEverStore } from '@ever-zero/runtime';
export type { FsEverStoreFs, FsEverStoreOptions } from '@ever-zero/runtime';

/**
 * An in-memory `EverStore`. Holds the latest manifest + ledger and an append-only gap log.
 *
 * TODO(M2): a git-data-plane-backed store (clone → write `.ever/routes|demand|gaps` → commit) so
 *   every change is a reviewable Git diff (FR-010, FR-014) — deferred: it needs the resolved live
 *   `@ever-zero/git-*` data-plane + creds, which this package consumes rather than vendors (CON-001). The
 *   creds-free {@link FsEverStore} (re-exported above) already persists a reviewable, reversible
 *   on-disk diff until then; the seam (this interface) does not change when the git store lands.
 */
export class InMemoryEverStore implements EverStore {
  private manifest: RouteManifest | undefined;
  private ledger: DemandLedger | undefined;
  private readonly gaps: ContentGap[] = [];

  constructor(seed?: { manifest?: RouteManifest; ledger?: DemandLedger }) {
    this.manifest = seed?.manifest;
    this.ledger = seed?.ledger;
  }

  async readManifest(): Promise<RouteManifest | undefined> {
    return this.manifest;
  }

  async writeManifest(manifest: RouteManifest): Promise<void> {
    this.manifest = manifest;
  }

  async readLedger(): Promise<DemandLedger | undefined> {
    return this.ledger;
  }

  async writeLedger(ledger: DemandLedger): Promise<void> {
    this.ledger = ledger;
  }

  async appendGap(gap: ContentGap): Promise<void> {
    this.gaps.push(gap);
  }

  /**
   * Read the logged content gaps (for tests / the operator's gap surface). Not part of the seam.
   * Returns a defensive COPY so a caller can never mutate the store's append-only gap log in place.
   */
  listGaps(): readonly ContentGap[] {
    return [...this.gaps];
  }
}
