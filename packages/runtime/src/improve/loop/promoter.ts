/**
 * @ever-zero/runtime · improve/loop — Promoter.promote()/rollback(): land a versioned commit + re-point.
 *
 * The loop's terminal stage for an admitted, gated-pass proposal (FR-024/025/026, §76.4). It does the
 * SAME thing the deploy lifecycle (010-deploy-targets) does — re-point an alias at an EXISTING
 * immutable artifact, with NO rebuild/re-render — re-stated for the delivery loop because the runtime
 * cannot import the CLI's `DeployTargetOps`. The two injected seams mirror that contract exactly:
 *   - {@link CommitSeam} lands the proposal's eval-justified delivery diff as ONE reviewable, versioned
 *     commit (the artifact + the justification ride a real commit — FR-024). The CLI binds the LOCAL
 *     isomorphic-git data-plane here; a host GitProvider swaps in with no change.
 *   - {@link AliasRepointSeam} re-points the production alias at an existing artifact (`repointTo`,
 *     §62/FR-002) — there is NO rebuild entry point on this path. The CLI binds the resolved
 *     `DeployTargetOps.promote/rollback` here.
 *
 * ROLLBACK is one command (FR-026): pin the PRIOR {@link DataModelKitTriple} (content via Git, model/
 * kit via config) and re-point — `rebuilt` is ALWAYS `false` (a rollback NEVER rebuilds; it restores
 * an existing artifact). The Promoter records each promoted triple so a bare rollback can pin the
 * immediately-prior one.
 *
 * Creds-free + deterministic with the default in-memory seams (no model, no network, no real git) so
 * the promote/rollback semantics are unit-testable; the CLI binds the real git + deploy seams.
 */

import type {
  DataModelKitTriple,
  ImprovementProposal,
  Promoter,
} from './contracts.js';

/** Land the proposal's delivery diff as ONE reviewable, versioned commit → the real commit ref (FR-024). */
export interface CommitSeam {
  /**
   * Commit the proposal (its write-set + the eval justification) as one reviewable unit and return
   * the landed commit ref + the data/model/kit triple it pins. NO rebuild — it records the artifact.
   */
  land(proposal: ImprovementProposal): Promise<{ commit: string; triple: DataModelKitTriple }>;
}

/** Re-point the production alias at an EXISTING artifact — NO rebuild (010 `repointTo`, §62/FR-002). */
export interface AliasRepointSeam {
  /** Re-point production at the artifact the triple identifies (promote OR rollback target). */
  repointTo(triple: DataModelKitTriple): Promise<void>;
}

/** A record of one landed promotion (the triple + the commit) — the rollback history (FR-026). */
export interface PromotionRecord {
  proposalRef: string;
  commit: string;
  triple: DataModelKitTriple;
  at: string;
}

export interface AliasPromoterDeps {
  commit: CommitSeam;
  alias: AliasRepointSeam;
  /** clock seam for the record timestamp (default: wall clock) — overridable for deterministic tests. */
  now?: () => string;
}

/**
 * The alias-re-point Promoter (FR-024/025/026). `promote` lands a versioned commit then re-points the
 * production alias at the just-landed triple (no rebuild). `rollback` re-points at a PRIOR triple and
 * reports `rebuilt:false`. It keeps an ordered {@link PromotionRecord} history so a bare rollback can
 * pin the immediately-prior triple.
 */
export class AliasPromoter implements Promoter {
  private readonly commit: CommitSeam;
  private readonly alias: AliasRepointSeam;
  private readonly now: () => string;
  /** the ordered promotion history (oldest → newest); the rollback target is the previous entry. */
  readonly history: PromotionRecord[] = [];

  constructor(deps: AliasPromoterDeps) {
    this.commit = deps.commit;
    this.alias = deps.alias;
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  /**
   * Land the proposal as a versioned commit, then re-point production at the landed triple — NO
   * rebuild (FR-024/025). Records the promotion in {@link history} (so a later bare rollback can pin
   * the prior triple) and returns the landed commit + the triple.
   */
  async promote(
    proposal: ImprovementProposal,
  ): Promise<{ landedCommit: string; triple: DataModelKitTriple }> {
    // 1 · LAND the eval-justified delivery diff as ONE reviewable, versioned commit (FR-024).
    const { commit, triple } = await this.commit.land(proposal);
    // 2 · RE-POINT the production alias at the landed artifact — no rebuild (FR-025, §62 `repointTo`).
    await this.alias.repointTo(triple);
    this.history.push({ proposalRef: proposal.prRef, commit, triple, at: this.now() });
    return { landedCommit: commit, triple };
  }

  /**
   * Roll back by PINNING the given prior triple + re-pointing production at it — content via Git,
   * model/kit via config (FR-026). NO rebuild: `rebuilt` is always `false` (a rollback restores an
   * existing artifact). Records the rollback as a new history entry pinning the prior triple.
   */
  async rollback(toTriple: DataModelKitTriple): Promise<{ rebuilt: false }> {
    await this.alias.repointTo(toTriple);
    this.history.push({ proposalRef: 'rollback', commit: '', triple: toTriple, at: this.now() });
    return { rebuilt: false };
  }

  /** The triple to pin for a BARE rollback: the one promoted immediately before the latest (or null). */
  previousTriple(): DataModelKitTriple | null {
    // The last entry is the current production triple; the one before it is the bare-rollback target.
    return this.history.length >= 2 ? this.history[this.history.length - 2]!.triple : null;
  }
}

/**
 * A creds-free in-memory {@link CommitSeam} + {@link AliasRepointSeam} pair for tests + the offline
 * floor: `land` mints a deterministic commit ref from the proposal + a triple from its write-set;
 * `repointTo` records the pointer. No git, no network — the promote/rollback SEMANTICS without I/O.
 * The CLI replaces these with the LOCAL git data-plane + the resolved deploy target.
 */
export function inMemoryPromoterSeams(seed: { dataVersion?: string; modelVersion?: string; kitVersion?: string } = {}): {
  commit: CommitSeam;
  alias: AliasRepointSeam;
  /** the alias pointer history the in-memory repoint recorded (for assertions). */
  pointers: DataModelKitTriple[];
} {
  const pointers: DataModelKitTriple[] = [];
  let counter = 0;
  const commit: CommitSeam = {
    async land(proposal) {
      counter += 1;
      // A deterministic 40-hex-ish ref derived from the proposal ref + the landing ordinal.
      const commitRef = hash40(`${proposal.prRef}#${counter}`);
      const triple: DataModelKitTriple = {
        dataVersion: seed.dataVersion ?? `d-${counter}`,
        modelVersion: seed.modelVersion ?? 'model@offline',
        kitVersion: seed.kitVersion ?? 'kit@offline',
      };
      return { commit: commitRef, triple };
    },
  };
  const alias: AliasRepointSeam = {
    async repointTo(triple) {
      pointers.push(triple);
    },
  };
  return { commit, alias, pointers };
}

/** A deterministic 40-char hex string from a seed (FNV-1a expanded) — a stand-in commit ref for tests. */
function hash40(seed: string): string {
  let h = 0x811c9dc5;
  let out = '';
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i) + round;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, 40);
}
