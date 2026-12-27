# Quickstart — Deploy targets (Nitro presets)

How a developer exercises and verifies the **DeployTarget** capability once it is built. Every
step maps to an acceptance scenario / FR in `./spec.md` and the contracts in `./contracts/`.
Authoring and build always run on **Node 24**; the shipped site runs on whichever runtime the
target deploys to ("develop on Node, ship on any" — Appendix L.5, FR-008).

## 0. Prerequisites

- A built Ever Zero site (data repo + committed `.ever/` traffic summary) on Node 24.
- `0 build` produces the `BuildArtifact` (prebaked Tier-0 head + runtime bundle) from
  **committed** data + traffic only — no production DB touched (FR-013).

## 1. Deploy with no target configured (Acceptance #1, FR-002)

```bash
0 deploy
```

**Expect:** a friendly message — "no deploy target configured" — that **names** the first-party
targets `node`, `vercel`, `cloudflare`. It MUST NOT fail silently.

## 2. Node target — standalone server (Acceptance #4, FR-006)

```yaml
# ever.yml
deploy:
  target: node
  cache: { driver: redis }   # or fs/disk
```

```bash
0 deploy
```

**Verify:** a standalone, long-running web-standard h3 server is produced; run it behind any
reverse proxy; Tier-0 served from the static dir, Tier-1 from Redis/disk (§15.3 d, §37 Table 19).

## 3. Vercel target — Build Output API + Fluid Compute + ISR (Acceptance #2, FR-004)

```yaml
# ever.yml
deploy:
  target: vercel
  cache: { driver: fs }
  secrets: [VERCEL_TOKEN]    # NAME only — resolved via the secrets provider (FR-014)
```

```bash
0 deploy
```

**Verify the emitted Build Output bundle (`.vercel/output/`):**
- prebaked Tier-0 routes are **static output**,
- the request pipeline runs on **Fluid Compute**,
- Tier-1 is mapped to **ISR / the data cache** (§15.3 b, Ref 23).

## 4. Cloudflare target — Worker + Static Assets + KV (Acceptance #3, FR-005)

```yaml
# ever.yml
deploy:
  target: cloudflare
  cache: { driver: cf-kv }
  secrets: [CF_API_TOKEN, CF_ZONE_ANALYTICS_TOKEN]
```

```bash
0 deploy
```

**Verify:** the app is packaged as a **Worker**, Tier-0 is served from **Static Assets**, and
Tier-1 + the semantic cache live in **Workers KV** (§15.3 c, §37 Table 19, Refs 11/22).

## 5. Bun/Deno as presets — no extra package (Acceptance #7, FR-007)

```yaml
# ever.yml
deploy:
  target: node
  runtime: bun     # Nitro preset — try deno-server / deno-deploy too
  cache: { driver: redis }
```

```bash
0 deploy
# then confirm:
ls packages/plugins | grep -E 'deploy-(bun|deno)'   # expect: NOTHING — they are presets, not packages
```

**Verify:** the site ships natively on Bun/Deno via the Nitro preset; **no** `deploy-bun` /
`deploy-deno` package exists (§72.6, §65.3).

## 6. Identical output across targets (Acceptance #5, FR-009, NFR-002)

```bash
# Pin a golden snapshot for a fixed (intent, data-version, seed), then deploy to two targets:
0 deploy --target node       && 0 snapshot GET /jobs?team=robotics   # → snap-node.json
0 deploy --target cloudflare && 0 snapshot GET /jobs?team=robotics   # → snap-cf.json
diff snap-node.json snap-cf.json     # expect: NO content difference (only serve mechanics differ)
```

**Verify:** the projected response is **identical** on both targets; the host changed only *how*
it was served, never the content (Principle 3, §15.3 "Portable along two axes").

## 7. Portable traffic-aware prebake (Acceptance #6, FR-010; edge case `*.workers.dev`)

```bash
# Same committed traffic summary → same hot set prebaked into Tier-0 on every target.
0 deploy --target cloudflare --domain '*.workers.dev'
```

**Verify:** even on `*.workers.dev` (no zone analytics), prebake still works from the **in-repo
committed log** — the default source. With a custom domain + `CF_ZONE_ANALYTICS_TOKEN`, the
target may *enrich* the same in-repo summary, but never depends on it (§8.1, §15.3 c, FR-011).

## 8. Guards fail loudly (NFR-008, Appendix L.5)

```yaml
# ever.yml — illegal combo
deploy:
  target: vercel
  runtime: bun        # bun preset on Vercel
```

```bash
0 deploy   # expect: HARD ERROR — "use Vercel's own path", not a silent fallback
```

**Also verify:** deploying a NAPI-only dependency to Cloudflare/Workers uses the **WASM
fallback**, never fails the deploy by attempting to load a native binary on Workers.

## 9. Switching targets is a one-line change (FR-010, spec "Switching targets")

Change only `deploy.target` in `ever.yml`, re-deploy: **no** change to data, protocol, or kit;
traffic-aware prebake and the self-improvement loop are **not** forfeited — they travel with the
repo. The diff is reviewable and reversible (Principle 10).

---

### Done when

- All nine steps behave as above.
- The cross-target determinism diff (step 6) is empty.
- No secret value appears in `ever.yml` (only names) — `0 deploy` resolves them via the secrets
  provider.
- `packages/plugins/` contains exactly `deploy-node`, `deploy-vercel`, `deploy-cloudflare` — and
  no `deploy-bun` / `deploy-deno`.

---

### As-shipped status (so the walkthrough matches the code today)

The behavioral contract above is the goal; this note records what the shipped code does *now* so
the quickstart stays accurate (nothing above was removed):

- **Packaging is real; publish/upload is a typed stub (`TODO(M3)`).** `deploy-vercel` writes the
  full `.vercel/output/` Build Output tree (`config.json` + `static/` + `functions/render.func/`);
  `deploy-cloudflare` assembles the Worker package (Static Assets dir + KV mount + WASM
  substitutions); `deploy-node` selects the Nitro preset config and validates the static head. Each
  returns a deterministic, crawlable URL. The actual upload (`vc deploy --prebuilt`, `wrangler`/Nitro
  CF publish, live process supervision) is the one genuinely-deferred bit.
- **`cache: { driver: ... }`** accepts a `CacheDriverChoice` — `memory | fs | redis | cf-kv` (the
  unstorage driver). It is NOT a tier-store name like `vercel-isr` (that is a `TierMapping.tier1`
  kind, chosen by the target, not the operator).
- **Step 6 (determinism)** is enforced today as *invariants* inside packaging (unique Tier-0 static
  paths, `builtFromRepoOnly` guard, frozen tier mappings) and via the projection path being shared;
  the standalone parameterised golden-snapshot harness that diffs two live deploys (`0 snapshot`) is
  still a follow-up (tasks T025; research "Known gaps / follow-ups #6"). The flags shown
  (`--target`, `--domain`, `0 snapshot`) are illustrative of the intended verb surface.
- **Step 7 fallback** is implemented: `deploy-cloudflare`'s `isWorkersDevDomain(...)` makes
  `*.workers.dev` (or a missing `CF_ZONE_ANALYTICS_TOKEN`) return no enrichment rows so the in-repo
  log stays the authority (FR-021, NFR-010); `deploy-vercel` analytics likewise returns `[]` on a
  missing/failed token rather than throwing.
