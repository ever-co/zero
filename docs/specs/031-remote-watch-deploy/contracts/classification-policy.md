# Contract: the diff-classification policy (Table 39 as a policy)

**Feature**: `031-remote-watch-deploy` · **Design**: §15.4 Table 39 (the watcher decision table),
§8.1 (hot-set shift in the committed traffic summary), §10 (cache key / data-version) · **Spec FRs**:
FR-004, FR-005, FR-006, FR-007, FR-020 · **Research**: D2, D4

This is the **host-independent** policy `WatchEdge.decide()` applies after a push is verified
(FR-015). It maps a push's changed-file list to exactly one `DiffClass` and the tier-aware
`ReRenderAction`. The policy is **identical on every deploy target** (§15.3, FR-008); only the
transport that applies the action differs. The policy realizes §15.4 Table 39 verbatim and makes the
open thresholds explicit `[NEEDS CLARIFICATION]` markers, not silent defaults.

---

## Policy shape

```ts
interface ClassificationPolicy {
  /** Returns the class + the action it implies. Pure; no I/O; host-independent (FR-008, NFR-001). */
  classify(push: PushEvent, deps: RouteDependencyGraph): DiffClassification;
  decide(classification: DiffClassification, secrets: WatchSecrets): ReRenderAction;
}
```

## Decision table (§15.4 Table 39)

| # | Input (changed files) | Class | Action | Tier | Build? |
|---|---|---|---|---|---|
| 1 | Only **content** files under **existing** routes | `content` | `revalidate` — `revalidateTag` by data key / `revalidatePath` by route | Tier-1 / ISR (default, common case) | **no build, no redeploy** |
| 2 | A **new route**, OR `ever.yml`, OR a kit asset, OR `.ever/` instructions/skills, OR a **hot-set shift** in the committed traffic summary | `structural` | `rebake` — fire a Deploy Hook (`POST`) to re-run the build and re-bake the Tier-0 head | Tier-0 (reserved) | **build re-runs** |
| 3 | **Both** content and structural in one push | `mixed` → escalate to `structural` | `rebake` (FR-020) | Tier-0 | **build re-runs** |

> Caption (§15.4): "Invalidation keys off the data version already in the cache key (§10), so a stale
> tag is precise, not a blanket purge." Action #1 MUST derive its tags/paths from the **changed data
> keys** (via the route→data-key dependency graph) and MUST be keyed off `dataVersion` (FR-007).

## Path → signal mapping (the structural triggers)

| Path glob | Signal | Class contribution |
|---|---|---|
| `ever.yml` | configuration change | **structural** (`ever.yml`) |
| `.ever/kit/**` | kit asset change | **structural** (`kit-asset`) |
| `.ever/instructions/**` | how routes render changes | **structural** (`instructions`) — safety default* |
| `.ever/skills/**` | how routes render changes | **structural** (`skills`) — safety default* |
| `.ever/traffic/**` (committed demand summary) | hot-set shift | **structural** (`hot-set-shift`, §8.1) |
| a content file under a route that **does not yet exist** | new route | **structural** (`new-route`) |
| a content file under an **existing** route (e.g. `content/about.md`) | content edit | **content** |

\* `*` The `.ever/instructions/**` and `.ever/skills/**` rows default to **structural** because such a
change alters *how* existing routes render and a Tier-0 head baked under the old instructions would be
stale — re-bake is the safe choice. **[NEEDS CLARIFICATION: the exact `.ever/` threshold** — some
instruction edits may be safely handled as content-affecting revalidation; research D2.]**

## Mapping a content change to routes (granularity — FR-007, research D4)

```ts
interface RouteDependencyGraph {
  /** Routes grounded on a given data key, recorded at render time (§10). */
  routesForDataKey(dataKey: string): readonly string[];
  /** True when the graph is known/fresh for this dataVersion; false → use the coarse fallback. */
  isKnownFor(dataVersion: string): boolean;
}
```

- **Known graph →** invalidate by **data tag**: for each changed data key, revalidate every route
  `routesForDataKey(key)` returns (precise). Tags: `data:<dataKey>`.
- **Unknown/stale graph →** **coarse fallback**: revalidate by path/section for the changed files'
  nearest route prefix. The fallback MUST **over-invalidate, never under-invalidate** — correctness
  beats precision. **[NEEDS CLARIFICATION: which is the MVP default** — research D4.]**

## Escalation & ambiguity rules

- **Mixed escalation (FR-020):** if a single push contains *any* structural signal, the class is
  `structural` and the action is `rebake`, regardless of how many content files also changed. The
  highest-cost action the diff requires always wins; a cheap path is never silently chosen.
  **[NEEDS CLARIFICATION: whether per-route revalidation also fires alongside the rebuild** for the
  content portion of a mixed commit — research D2.]**
- **Unverified push:** never classified — rejected upstream by `verifyWebhook` (FR-015); the policy is
  pure and assumes a verified `PushEvent`.

## Invariants

1. **Cheap common path (NFR-002):** a `content` diff yields `revalidate` — never a build/redeploy.
2. **Precise invalidation (FR-007):** `revalidate` tags/paths derive from changed data keys / touched
   routes, keyed off `dataVersion`; never a blanket purge.
3. **Deterministic outcome (FR-021):** the policy decides *when/how* to re-render; it never changes
   *what* a route renders — the re-render for `(intent, data-version, seed)` equals the original.
4. **Host-independent (FR-008, NFR-001):** `classify`/`decide` are pure and identical on every target;
   only the transport that applies the action differs.
5. **Secrets by reference (FR-014):** `decide` emits a `deployHookRef` (a name), never the Deploy-Hook
   URL itself.

## As-shipped alignment note (additive; verified against the `ever` monorepo — research D10/D11)

This policy is implemented VERBATIM as the ONE shared decision in
`packages/runtime/src/watch/decision.ts` (`classify` / `decideAction` / `decide`), consumed — never
forked — by every `deploy-*` adapter (referential identity asserted by
`deploy-vercel/src/no-fork.test.ts`) and by the ever.co edge
(in the hosted platform). Shipped refinements, all additive:

- The path→signal table is the exported, frozen **`DEFAULT_STRUCTURAL_PATHS`** (rows for `ever.yml`,
  `ever.yaml`, `.ever/kit/`, `.ever/instructions/`, `.ever/skills/`, `.ever/traffic/`); adapters may
  pass an additive **`ClassifyOptions`** (`contentRoot` / `structuralPaths`) to *extend* it without
  forking the logic (FR-023, NFR-001). `classify(push, deps, options?)` defaults to the established
  behavior, so the single-table signature above is honored for every existing caller.
- The `ClassificationPolicy` interface shape above is realized as **standalone pure functions**
  (`classify` + `decideAction`/`decide`) rather than a single object with two methods — same contract.
- `classify` performs **fail-fast** structural validation of the push first (`assertValidPush`,
  FR-024). It is PURE and assumes an already-verified push (FR-015).
