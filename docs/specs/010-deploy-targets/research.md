# Phase 0 — Research: Deploy targets (Nitro presets)

Every decision below is grounded in the design doc (§15.3, §37/Table 19, §72.6/DeployTargetRef
table, §65.3/Listing 15, §32/Table 15, §31/Listing 14, §8.1, §N.2, Appendix L.1/L.4/L.5,
References 11/22/23). Nothing is invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — DeployTarget is a Nitro v3 preset, not a bespoke packager

- **Decision:** The `DeployTarget` provider is implemented as a **Nitro v3 deploy preset** that
  maps the build-output contract onto one host's primitives, plus a tier mapping and a cache
  driver choice. "Deploy anywhere" is **inherited from Nitro, not rebuilt."**
- **Rationale:** §N.2: "The DeployTarget provider is a Nitro v3 preset that maps the
  build-output contract onto one host's primitives." §37: "those adapters are Nitro deploy
  presets and the cache layer is unstorage … so 'deploy anywhere' is inherited, not rebuilt."
  Appendix L.1 Table 34: Server/deploy = Nitro v3 ("web-standard, deploy-agnostic substrate;
  Node/Bun/Deno/edge presets + unstorage"). Deploy is "the least interesting of the three
  times" (§15.3, §N.2) — packaging, nothing architectural.
- **Alternatives considered:** Hand-rolled per-host bundler (rejected: reinvents what Nitro
  presets already give, contradicts §37 "inherited, not rebuilt"). Hono on raw runtimes
  (Appendix L.1's stated alternative to Nitro — rejected for the same substrate reasons that
  fixed Nitro as one of the three substrate parts, Constitution Principle 8).

## D2 — Tier-0 / Tier-1 → host-primitive mapping (per target)

- **Decision:** Each target supplies a declarative `TierMapping`:
  - **Vercel:** Tier-0 → **static output**; Tier-1 (+ data cache) → **ISR / data cache**;
    request pipeline → **Fluid Compute (Vercel Functions)**.
  - **Cloudflare:** Tier-0 → **Static Assets**; Tier-1 **+ semantic cache** → **Workers KV**;
    request pipeline → **Worker**.
  - **Node:** Tier-0 → static directory served by the standalone server; Tier-1/semantic →
    **Redis / disk**; request pipeline → **long-running h3 process** behind any reverse proxy.
- **Rationale:** §37 Table 19 and §15.3 b/c/d give these mappings verbatim; §N.2 restates them:
  "Tier-0 to Vercel static output or Cloudflare Static Assets, Tier-1's two-layer cache to
  ISR / Workers KV / Redis / disk via the CacheProvider's unstorage driver, and the request
  pipeline to Functions / Workers / a long-running process."
- **Alternatives considered:** A single uniform cache primitive across hosts (rejected: throws
  away each host's fast path and violates NFR-004 cache-first performance posture).

## D3 — Bun & Deno are presets, not packages

- **Decision:** Bun and Deno ship via the **stock Nitro `bun`, `deno-server`, and `deno-deploy`
  presets**, surfaced by a `runtime:` preset selector — **no `deploy-bun` / `deploy-deno`
  package** is installed. Dev and build still run on **Node 24**.
- **Rationale:** §72.6 table: "deploy-bun / deploy-deno → DeployTargetRef → provider → Nitro
  presets (not separate pkgs, §65.3)." §65.3 Listing 15: "deploy-node · deploy-vercel ·
  deploy-cloudflare (Bun/Deno are Nitro presets)." Appendix L.5 / §43: "Deploy on Bun and Deno
  is first-class now (Nitro bun, deno-server, and deno-deploy presets) … The dev server and
  build run best on Node 24 … Develop on Node, ship on any of the three." FR-007, FR-008.
- **Alternatives considered:** Dedicated `deploy-bun` / `deploy-deno` packages (rejected
  explicitly by the doc — they are presets of the same web-standard artifact, every Ever Zero
  dependency being runtime-agnostic).
- **Open:** `[NEEDS CLARIFICATION: whether the Bun/Deno preset is keyed under deploy-node or as
  a top-level ever.yml `runtime:` field — the doc fixes "preset, not package" but not which
  plugin owns the switch.]`

## D4 — The cache store is an orthogonal provider, chosen per deploy

- **Decision:** The DeployTarget **selects** an unstorage driver (memory / FS / Redis / CF-KV)
  per deploy but does **not** own cache logic. The two-layer exact+semantic cache stays the
  orthogonal `CacheProvider`, portable across all targets unchanged.
- **Rationale:** §72.6: "The CacheProvider is an orthogonal provider — unstorage drivers
  (memory / FS / Redis / KV) chosen per deploy (§10) — so the two-layer exact+semantic cache
  is portable across all targets." Appendix L.4 Table 37: unstorage = "one KV API across
  memory / FS / Redis / CF-KV; already in Nitro." NFR-003.
- **Alternatives considered:** Folding cache into each DeployTarget (rejected: would make
  swapping target change cache semantics, violating NFR-003 cache portability).

## D5 — The traffic signal & prebake decision live in the runtime, not the host

- **Decision:** The **in-repo committed traffic summary** under `.ever/` is the **default
  source on every target**. A host's native analytics (Vercel analytics; Cloudflare **zone
  analytics at deploy**) are an **optional enrichment**, normalised into the **same in-repo
  summary**. The **prebake decision stays in `packages/runtime`**; a target may only provide a
  `TrafficIngestAdapter`.
- **Rationale:** §8.1: "The runtime's own request log is the default source, but Ever Zero can also
  ingest a host's native analytics where they are richer … normalised into the same in-repo
  summary, so the prebake logic is identical on every target." §15.3: "the traffic signal and
  the prebake decision belong to the runtime, not the platform — they travel with the repo …
  not a Cloudflare feature you forfeit when you leave." §N.2 restates it. FR-010, FR-011,
  NFR-001.
- **Edge case:** On `*.workers.dev` there is **no zone analytics** (a custom domain + a
  Zone-Analytics token are required); the in-repo log MUST keep prebake working (§15.3 c, §8.1).
- **Alternatives considered:** Letting the host own the prebake signal (rejected: would forfeit
  traffic-aware prebake when leaving the host, the exact anti-pattern §15.3 calls out).

## D6 — Vercel: Build Output API + Fluid Compute + ISR

- **Decision:** `deploy-vercel` **emits a Vercel Build Output API bundle** (`.vercel/output/*`:
  config + static + functions): prebaked **Tier-0 routes ship as static output**, the **request
  pipeline runs on Fluid Compute**, and **Tier-1 maps to ISR / the data cache**.
- **Rationale:** §15.3 b verbatim; §37 Table 19 ("Build Output API · Fluid Compute → static
  output + ISR / data cache"); §72.6 ("Build Output API + Fluid Compute + ISR"); Reference 23
  (Vercel Build Output API — deploy-adapter contract). FR-004.
- **Alternatives considered:** Deploying through a generic Node function without the Build
  Output API (rejected: forfeits static Tier-0 + ISR mapping the doc requires).
- **Guard:** Never use the Nitro `bun` preset on Vercel — "use Vercel's own path" (Appendix
  L.5, NFR-008). Enforced as a hard deploy-time error.

## D7 — Cloudflare: Workers + Static Assets + Workers KV (OpenNext/Workers)

- **Decision:** `deploy-cloudflare` **packages the app as a Worker** (the OpenNext/Workers
  approach), serves **Tier-0 from Static Assets**, and holds **Tier-1 + the semantic cache in
  Workers KV**. Any NAPI dependency that would reach the Workers runtime uses its **WASM
  fallback**.
- **Rationale:** §15.3 c verbatim; §37 Table 19 ("OpenNext · Workers → Static Assets (Tier-0) +
  KV (Tier-1 / semantic cache)"); §72.6 ("OpenNext / Workers; Static Assets + KV"); References
  11 (ISR on CF Workers — KV cache + Static Assets) and 22 (OpenNext Cloudflare). Appendix L.5:
  "bundle its WASM build as the fallback for edge / Workers and non-NAPI targets." FR-005,
  NFR-008.
- **Alternatives considered:** Failing the deploy when a native binary cannot load (rejected by
  the spec edge case: a Workers target "MUST be served by the WASM fallback … rather than
  failing the deploy").

## D8 — Node: standalone long-running web-standard server

- **Decision:** `deploy-node` produces a **standalone, long-running web-standard h3 server**
  (via the Nitro node-server preset) runnable behind **any reverse proxy**, with the cache on a
  **disk or Redis** driver.
- **Rationale:** §37 Table 19 ("standalone server (web-standard h3 via Nitro); disk / Redis
  cache"); §15.3 d ("a plain long-running process — the Nginx/Apache analogy … behind any
  reverse proxy … cache in Redis / SQLite / disk … No vendor required: the OSS escape hatch");
  §72.6. FR-006.
- **Alternatives considered:** Shipping a container image as the Node MVP target (rejected:
  Docker/k8s is a separate, later `deploy-docker` package per §65.3 / Out of Scope).

## D9 — Determinism across hosts (cross-target golden-snapshot harness)

- **Decision:** A **cross-target determinism harness** pins a golden snapshot for a fixed
  `(intent, data-version, seed)` and asserts the **same projected response on ≥ 2 targets**,
  differing only in how the host serves it. A host's caching primitives may change storage/serve
  but MUST NOT make output probabilistic.
- **Rationale:** Constitution Principle 3 (deterministic output, pinnable golden snapshot);
  §15.3 "Portable along two axes" / FR-009; NFR-002. §44 milestone **M3** ("prove every seam
  swaps") is what this harness validates.
- **Alternatives considered:** Trusting per-target manual QA (rejected: determinism is a
  testable invariant, not a hope — Principle 3).

## D10 — Deploy lifecycle wiring (one entrypoint, two surfaces)

- **Decision:** Deploy runs as the **`deploy` lifecycle hook (kind: sequential)**: the resolved
  DeployTarget ships the built artifact. The **same step is invoked by both** the one-shot
  `0 deploy` verb and the Ink console's `/deploy` action, via one shared entrypoint. The deploy
  build reads **only committed data + committed traffic** — never a production DB.
- **Rationale:** §31 Listing 14 (`deploy: (ctx) => void // sequential`); §N.2 "Deploy" row
  (`0 deploy` / `/deploy` → "Package the build-output for one target; map tiers to that
  target's primitives"); §44. Constitution Principle 4 + §8.1 "No build-to-database coupling."
  FR-012, FR-013.
- **Alternatives considered:** Two separate deploy code paths for CLI vs console (rejected:
  invites drift; the doc shows both verbs invoking the one DeployTarget).

---

## Known gaps / follow-ups (observed during the docs↔code alignment pass — NO code changed)

These are real, recorded observations from reading the shipped `packages/plugins/deploy-*` and
`@ever-zero/plugin` code. They are documentation notes only; no source/tests were edited in this pass.

1. **Vendor-free socket lives in `@ever-zero/plugin`, not `@ever-zero/core`.** The design intent (§65.3
   Listing 15) and the original spec/plan/data-model/tasks/contracts place the `DeployTarget`
   interface + token in `@ever-zero/core/src/providers/deploy-target.ts`. As shipped, `DeployTargetRef`
   (`defineToken<DeployTarget>('ever.deploy')`) is in `packages/plugin/src/tokens.ts` and the
   structural `DeployTarget` placeholder is in `packages/plugin/src/capabilities.ts`, both with a
   tracked `TODO(M0)` to migrate to core. Follow-up: complete the M0 migration, then collapse the
   per-plugin contract mirrors + `toSocket(...)` adapters (spec FR-019).
2. **Rich contract duplicated across plugins.** The full contract is copied in three places
   (`deploy-node/src/deploy-target.ts`, `deploy-vercel/src/contract.ts` as `DeployTargetContract`,
   `deploy-cloudflare/src/contract.ts` as `DeployTarget`). They are byte-for-shape identical today;
   the M0 migration removes the duplication. Until then, a drift between the three copies would be a
   silent bug — a future no-fork/identity test (cf. feature 031's `no-fork.test.ts`) could lock it.
3. **No `packages/runtime/src/deploy/` seam.** The plan/tasks describe `artifact.ts` +
   `traffic-normalize.ts` under `packages/runtime/src/deploy/`. As shipped, `BuildArtifact` lives
   only in the plugin contract mirrors, and host-analytics normalisation is done locally per plugin
   (`normalizeVercelPoint`, `normalizeZoneRow`) with a `TODO(M3)` to centralise it in `@ever-zero/runtime`.
   The runtime traffic seam that exists is `packages/runtime/src/traffic/{record,rollup}.ts`.
4. **`nitropack` is v2, not v3.** All three `package.json` files depend on `nitropack ^2.x`. The
   plan/research/data-model describe "Nitro v3 (h3 v2 / Rolldown)". Follow-up: bump to v3 when GA
   (the plugin wraps preset selection precisely so this churn is absorbed in the plugins).
5. **`needs` not yet in an `ever` package.json manifest.** `git-*` plugins declare
   `ever.provides`/`ever.needs` in their `package.json`; the three `deploy-*` packages declare their
   least-privilege needs only as exported constants (`VERCEL_NEEDS`, `CLOUDFLARE_NEEDS`, the node
   target's constructed `needs`). The kernel reads provides from `definePlugin(...).provides`, so the
   capability resolves; the manifest-field parity is a follow-up for tooling that scans package.json.
6. **Cross-target golden-snapshot harness not a single test.** Determinism *invariants* are enforced
   inline (unique Tier-0 static paths in `build-output.ts`; `builtFromRepoOnly` guards; frozen tier
   mappings), but the parameterised harness that deploys ONE `BuildArtifact` to ≥2 targets and diffs
   byte-identical projected content (tasks T025, quickstart §6) is not yet a standalone test file.
7. **Publish/upload genuinely deferred (`TODO(M3)`).** Each target emits the correct package (Vercel
   `.vercel/output/` tree via `emitBuildOutput`; CF Worker package via `packageWorker`; Node Nitro
   config) and returns a deterministic, crawlable URL, but the real upload (`vc deploy --prebuilt`,
   `wrangler`/Nitro CF publish, live process supervision) is a typed stub. This is intentional and
   isolated; it does not affect the spec's behavioral requirements (deploy is "the least interesting
   of the three times", §N.2).

## Open clarifications (carried from the spec, routed to Governance)

1. `[NEEDS CLARIFICATION]` **Per-environment target selection semantics** — how `ever.yml`
   expresses an environment-specific `DeployTargetRef` and resolves an ambiguous/unknown token.
   "Exactly one wins per environment" is fixed (§32, §72.6); the per-environment expression is
   not. The plan's default: deterministic single resolution + a clear error (not silent
   failure) on an unknown token.
2. `[NEEDS CLARIFICATION]` **ever.co managed + Docker/k8s scope** — Table 19/§72.6 list both,
   but §65.3 frames node/vercel/cloudflare as the three MVP packages. The plan treats ever.co
   and `deploy-docker` as out-of-MVP (later, same seam); confirmation requested.
3. `[NEEDS CLARIFICATION]` **Host-analytics ingest contract** — the exact split of what a target
   exposes vs. what the runtime owns when normalising host analytics into the in-repo summary
   (§8.1, §15.3 c). The plan keeps prebake ownership in the runtime and gives the target only a
   `TrafficIngestAdapter`.
4. `[NEEDS CLARIFICATION]` **Bun/Deno preset ownership** — which plugin/field surfaces the
   Bun/Deno preset switch (under `deploy-node` vs a top-level `runtime:` key). Default: a
   `runtime:` selector inside the standalone-runtime plugin.
