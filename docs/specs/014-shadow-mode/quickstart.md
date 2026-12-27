# Quickstart — Shadow-mode adoption

**Feature**: `014-shadow-mode` · **Spec**: ./spec.md · **Plan**: ./plan.md

How a developer exercises and verifies shadow mode once `@ever-zero/shadow` is built. The walkthrough mirrors the narrated §71.3 (design doc lines 4946–4978) but runs against a **local fake origin** so it is safe, deterministic, and CI-runnable. No real production traffic is required.

> Prereqs: Node >= 24 (Appendix L.1), repo bootstrapped (`pnpm install`), the `0` CLI available (`apps/cli`), and `@ever-zero/shadow` installed/selectable by token in `ever.yml`.

> **Implementation status — read before running.** This walkthrough is the *target* end-to-end experience once the feature-014 runtime ships. **Shipped today:** the CLI verb *surface* — `0 shadow <url>` (returns an owner-only `shadowDomainUrl`; M2 surface stub, does not yet proxy) and `0 shadow promote <route…>` (excludes mutation routes, records a reversible `Cutover`; M2 surface stub, no parity gate yet). **Not yet shipped:** the proxy/observe/learn/render/parity loop (`@ever-zero/shadow`), the fixtures (`fixtures/fake-origin.mjs`, `drive-traffic.mjs` — created by task T008), and the `0 shadow progress` / `0 shadow demote` verbs used in §2–§6. Steps below are tagged **[shipped]** or **[planned]** accordingly; run the `[planned]` steps once the corresponding tasks land. See spec.md "Implementation Status" and research.md "Known gaps / follow-ups".

---

## 0. Stand up a fake origin  **[planned — fixtures land with T008]**

A tiny local origin standing in for "a closed PHP monolith you cannot see inside" — Ever Zero reads none of its source, only its traffic.

```bash
# a throwaway server serving a few GET routes + one POST (the "mutation")
#   GET  /products        -> product list JSON/HTML
#   GET  /product/:id     -> product detail
#   GET  /search?q=...    -> noisy results (will score low — that's expected)
#   POST /cart            -> side-effecting (must NEVER be replayed)
node docs/specs/014-shadow-mode/fixtures/fake-origin.mjs   # (fixture added with the impl)
# -> listening on http://localhost:8787
```

## 1. Start shadow mode (proxy & observe — FR-002/003/004)  **[surface shipped; proxy planned]**

```bash
0 shadow http://localhost:8787
```

> **Shipped today:** `0 shadow <url>` validates the origin URL, derives the owner-only `shadowDomainUrl`, and returns `{ phase:"shadow", origin, shadowDomainUrl, ownerOnly:true }` (run it inside an Ever Zero repo — outside one it exits `2` with `not-an-ever-repo`). **Planned:** actually fronting the origin and recording traffic (the `[planned]` verifications below) lands with the `@ever-zero/shadow` runtime (tasks T034/T035/T041/T042).

Expected console (cf. §71.3 lines 4957–4960):

```
+ Ever Zero fronting origin as transparent proxy · users see the real site, unchanged
+ recording request/response pairs + upstream API calls    ← step 1: proxy & observe
▲ shadow (owner-only) → http://localhost:3000/__shadow
```

**Verify the transparent-proxy guarantee (AS-1, NFR-007)** **[planned]**: hit the proxy and the origin directly; bodies MUST be byte-identical for a non-cut-over route.

```bash
curl -s http://localhost:3000/products   > /tmp/via-proxy.html
curl -s http://localhost:8787/products   > /tmp/direct.html
diff /tmp/via-proxy.html /tmp/direct.html && echo "PASS: visitors see the real site unchanged"
```

## 2. Drive traffic so the corpus accumulates  **[planned — needs the runtime + `0 shadow progress`]**

```bash
# replay a small read-only traffic mix (GETs only) against the proxy
node docs/specs/014-shadow-mode/fixtures/drive-traffic.mjs --base http://localhost:3000
```

**Verify privacy gate (FR-015, NFR-005)**: include an authenticated request with a fake cookie/secret and a PII field, then inspect what was persisted.

```bash
0 shadow progress --dump-corpus | grep -i -E "set-cookie|password|ssn|@.*\\.com" \
  && echo "FAIL: PII/secret reached the corpus" || echo "PASS: corpus is PII/secret-stripped"
```

## 3. Watch it learn (FR-005..FR-008)  **[planned — needs `0 shadow progress` (T055) + the Learner]**

```bash
0 shadow progress
```

Expected (cf. lines 4964–4966):

```
· learned 4 routes from N pairs · inferred data behind each      ← step 2: learn
· repeated shapes → kit schemas (§9.2) · endpoint→route call graph → candidate skills/tools
· shadow-rendering reads on the owner-only domain                ← step 3: shadow-render
```

**Verify mutation handling (FR-013, AS-7)**: `/cart` MUST appear as a mutation, excluded — never replayed, no parity score.

```bash
0 shadow progress | grep "/cart"
# expect:  /cart  — (mutation, never replayed)
```

## 4. Continuously evaluate (FR-010, FR-018)  **[planned — needs `0 shadow progress --parity` (T055) + the ParityScorer]**

```bash
0 shadow progress --parity
```

Expected (cf. line 4967–4968 — illustrative values):

```
live parity eval, per route, vs origin (a running §24.2):       ← step 4: continuously evaluate
   /products 0.96   /product/:id 0.94   /search 0.71   /cart — (mutation, never replayed)
```

**Verify it is a time-series, not one-shot**: re-run after more traffic; `/search` parity should move and a per-route history MUST be retained.

## 5. Cut over a cleared route (FR-011, FR-012, NFR-006)  **[promote surface shipped; gating + demote planned]**

Promote only the routes that cleared the bar; `/search` (below the bar) and `/cart` (mutation) must be refused.

```bash
0 shadow promote /products "/product/*"
```

> **Shipped today:** `0 shadow promote <route…>` is variadic (globs allowed), excludes `isMutationRoute` matches into `excludedMutations`, and records a reversible `Cutover { originFallback:true, reversible:true }` per non-mutation route. **Planned:** the *below-bar refusal* (check (c)) requires the parity gate (`CutoverController.isEligible`, `TODO(M2)` → T039/FR-023); `0 shadow demote` (check (e)) is a planned verb (T056); origin-down fallback (check (b)) needs the runtime (R4/T039). The mutation refusal (check (d)) works today via the keyword heuristic — but note that heuristic is interim (FR-022/G4): a side-effecting POST on a non-keyword path is not yet caught at the surface.

Expected (cf. lines 4970–4971):

```
✓ /products, /product/:id now served by Ever Zero · origin = fallback · cold routes wait for traffic (§8.1)
```

**Verify each guarantee** (tags: [planned] needs the runtime; [shipped] works at the surface today):

```bash
# (a) [planned] cut-over route is now served by Ever Zero, same URL (NFR-006)
curl -sI http://localhost:3000/products | grep -i "x-ever-served-by: ever"   # PASS

# (b) [planned] origin retained as fallback (FR-012): stop the origin, hit a cut-over route
#     -> must NOT hard-error (R4 default: last-good render)
kill %1   # stop fake-origin
curl -s http://localhost:3000/products | grep -q "<" && echo "PASS: served despite origin down"

# (c) [planned — parity gate T039] refuse to promote a below-bar route
0 shadow promote /search 2>&1 | grep -i "below the cut-over bar" && echo "PASS: /search refused"

# (d) [shipped] refuse to promote a mutation (FR-013) — via the keyword heuristic (FR-022)
0 shadow promote /cart 2>&1 | grep -i "mutation" && echo "PASS: /cart refused"

# (e) [planned — verb T056] cut-over is reversible (NFR-004)
0 shadow demote /products && echo "PASS: reverted to origin"
```

## 6. Cold routes do not block (FR-014, AS-8)  **[planned — needs `0 shadow progress` (T055) + the runtime]**

Add a route with zero traffic to the fake origin, restart, and confirm it stays `cold` on the origin while already-cleared routes remain cut over.

```bash
0 shadow progress | grep -E "cold|waiting for traffic"
# expect the untrafficked route listed as cold; /products still cut over
```

---

## What "done" looks like

> "Status" reflects what is realized in code: **shipped** = works today; **partial** = surface shipped, depth pending the runtime; **planned** = needs the feature-014 runtime / unbuilt verbs. No row is dropped — these are the full done-criteria once the loop lands.

| Check | Requirement | Pass condition | Status |
|---|---|---|---|
| `0 shadow <url>` surface | FR-020 | returns owner-only `shadowDomainUrl`; rejects bad URLs / non-repo | shipped |
| `0 shadow promote` surface | FR-021, FR-022 | variadic promote, mutation routes excluded, reversible `Cutover` recorded | shipped |
| Transparent proxy | FR-002, AS-1, NFR-007 | proxy vs direct body diff is empty | planned |
| Pairs + upstream recorded | FR-003, FR-004 | corpus has pairs with visitor class + upstream calls | planned |
| PII/secret stripped before persist | FR-015, NFR-005 | dumped corpus has no secrets/PII | planned |
| Routes/data/shapes/graph learned | FR-005..008 | progress lists routes, kit-schema + tool candidates | planned |
| Shadow render owner-only | FR-009, NFR-005 | shadow domain not reachable as a visitor | planned |
| Per-route parity, over time | FR-010, FR-018 | parity series present and moves with traffic | planned |
| Cut over keeps origin fallback + URL | FR-011, FR-012, NFR-006 | cut-over route served by Ever Zero, survives origin-down, same URL | partial (record shipped; gate + serving planned) |
| Mutation excluded | FR-013, AS-7 | `/cart` never replayed, never promotable | partial (keyword heuristic shipped; `classifyKind` planned) |
| Cold routes don't block | FR-014, AS-8 | cold route waits; cleared routes stay cut over | planned |
| Reversible / owner-driven | NFR-004 | `demote` reverts; promotion is an explicit command | partial (promote is explicit; `demote` verb planned) |
| Deterministic render | NFR-003 | same `(intent, dataVersion, seed)` ⇒ identical shadow render | planned |

All Agent calls in the run go through `AgentProvider` (AI SDK 6 + AI Gateway); corpus + parity series persist via unstorage; nothing is written to the data repo except confirmed facts (route config, kit schemas, bound data-source refs) — never code (Constitution Principle 1; spec NFR-002).
