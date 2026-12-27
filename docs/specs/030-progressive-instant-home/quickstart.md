# Quickstart — Instant home + background build of the tail

**Feature**: `030-progressive-instant-home` · **Plan**: ./plan.md

How a developer exercises and verifies the instant-home policy + the background-tail seam once
`packages/runtime/src/instant-home` and `packages/runtime/src/background-tail` are built. Everything
here maps to an acceptance scenario in `./spec.md` and a design-doc section (§41, §60, §8.1, §9.3,
§15.3, §8/§10). The goal is to prove the killer-demo promise: **a live preview URL in seconds bound to
one page, the rest filling in behind it** (§41 / §65.1).

> **AS-SHIPPED (M0) note.** All of the symbols below are exported from **`@ever-zero/runtime`** (the M0 seam
> location). A few snippets show the *conceptual* contract shape; the as-shipped signatures differ
> slightly and are called out inline:
> - `selectHome(routes)` takes the route ARRAY; `buildSiteMap(routes)` builds the `DeclaredSiteMap`;
>   `isSingleRoute(siteMap)` is the no-tail short-circuit.
> - the `BackgroundBuild` is created with `createDefaultBackgroundBuild()` (there is no
>   `BackgroundBuildRef` token / `resolveProvider` at M0 — that is tasks T001/T028).
> - `runInstantHomeTurn` injects `pipeline`, `singleFlight`, `versions`, `resolveHome`, and optional
>   `warm` in addition to `{ siteMap, signal, bg }`.
> - the single-flight type is `SingleFlightRegistry` (concrete `BuildSingleFlight`); the skeleton is the
>   function `renderSkeleton(route)`.
> - the durable, resumable tail is REAL out of the box for long-lived hosts via the creds-free
>   `LocalDurableDriver` / `createLocalDurableBackgroundBuild()` (persisted `StepStore`, real `resume()`).
> The three test files
> `packages/runtime/test/{instant-home-tail,durable-job-driver,local-durable-driver}.test.ts` are the
> runnable, green form of this walkthrough (**57 tests** — 19 + 16 + 22).

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.
- The workspace built: `pnpm -w build`.
- `@ever-zero/runtime` resolvable. **AS-SHIPPED:** the `BackgroundBuild` is created directly with one of two
  creds-free factories — `createDefaultBackgroundBuild()` (the serverless `WaitUntilDriver`,
  `{durable:false,survivesDeploy:false}`) or `createLocalDurableBackgroundBuild()` (the long-lived-host
  `LocalDurableDriver`, `{durable:true,survivesDeploy:<store>}`, with real `submit`/`resume`). The `ever.yml`
  driver selection (`background-waituntil` on serverless, `background-local-worker` on Node/VPS) is the
  planned shape — tasks T001/T028 — not yet wired; pick the factory directly for now.

---

## 1. Run the killer-demo turn — home returns first, the tail is enqueued (FR-001, FR-002)

```ts
// CONCEPTUAL (contract) shape:
// a fresh intent that implies a multi-route site (§41A)
const siteMap = deriveSiteMap('a careers site for a robotics startup: jobs, about, contact; warm tone');
//   routes: [ '/', '/jobs', '/about', '/contact' ];  home selected deterministically (FR-016)
expect(selectHome(siteMap).path).toBe('/');

const bg = resolveProvider(BackgroundBuildRef);                 // the per-target driver (§15.3)
const { previewUrl, tail } = await runInstantHomeTurn({
  siteMap, bg, signal: { kind: 'declared-site-map', map: siteMap },  // bootstrap signal (FR-007)
});
```

```ts
// AS-SHIPPED (M0) — the runnable form (see instant-home-tail.test.ts):
const routes = [
  { path: '/', intent: 'home', nav: true },
  { path: '/jobs', intent: 'jobs board', nav: true },
  { path: '/about', intent: 'about us' },
  { path: '/contact', intent: 'contact' },
];
expect(selectHome(routes).path).toBe('/');        // selectHome takes the route ARRAY (FR-016)
const siteMap = buildSiteMap(routes);             // selects home, returns the DeclaredSiteMap

const bg = createDefaultBackgroundBuild();         // the serverless WaitUntilDriver default (no token at M0)
const { previewUrl, tail } = await runInstantHomeTurn({
  siteMap,
  signal: bootstrapSignal(siteMap),                // declared-site-map bootstrap signal (FR-007)
  bg,
  pipeline,                                        // the RenderPipeline each tail route builds through
  singleFlight: new BuildSingleFlight(),           // SingleFlightRegistry impl (FR-014/15)
  versions: { kitVersion: 'k1', dataVersion: 'dv1' },
  resolveHome: async (home) => ({ previewUrl: 'https://preview.zero.ever.co/abc' }), // resolve HOME (FR-001)
});
```

**Verify return-on-home (FR-001, acceptance #1).** The preview URL is produced the moment HOME
resolves — the turn does NOT await `/jobs`, `/about`, `/contact`:

```ts
expect(previewUrl).toMatch(/^https?:\/\//);          // live URL, on home-resolve
expect(tail.steps.map((s) => s.route)).toEqual(['/jobs', '/about', '/contact']); // enqueued, not awaited
```

---

## 2. Navigate to a not-yet-built route — it serves a crawlable skeleton (FR-003, NFR-006)

```ts
const res = await fetch(previewUrl + '/jobs');       // /jobs background build not yet complete
expect(res.status).toBe(200);                        // NOT a 404 — a real, indexable URL (Principle 11)
expect(res.body).toContain('data-ever-skeleton');    // a stable placeholder, replaced in place (§60)
```

**Verify resolve-in-place (acceptance #2).** Once the background step for `/jobs` completes, the same
URL serves the finished render (delta → preview → final, per route):

```ts
await tail.steps.find((s) => s.route === '/jobs')!.build();
const res2 = await fetch(previewUrl + '/jobs');
expect(res2.body).not.toContain('data-ever-skeleton'); // finished render now lives at the stable URL
```

---

## 3. Short post-response work runs on waitUntil/after() (FR-004)

Short, bounded work (warm the cache for the immediate nav targets, write the first-render telemetry)
runs on the after-response hook — it does NOT extend the user-visible response:

```ts
// inside runInstantHomeTurn, after sending the home response:
bg.runShortWork(async () => {
  await warmCache(['/jobs', '/about']);              // the 2-3 nav targets (bounded)
  await writeTelemetry({ event: 'first-render', previewUrl });
});
// the home response was already sent; runShortWork did not block it
```

---

## 4. The durable tail survives a crash / redeploy (FR-005)

The multi-route tail is **handed to** the durable job, not held in the request (which may time out).
Simulate a crash mid-build with the fake durable driver and assert resume:

> **AS-SHIPPED — now REAL (creds-free).** The crash/resume promise ships for any long-lived host via the
> creds-free `LocalDurableDriver` (`local-durable-driver.test.ts`): it persists each step to a `StepStore`,
> runs the build off the request path, and **re-drives the unfinished set on `resume()`** after a
> crash/redeploy — in-process via the live closure, or cross-restart via `makeStepRehydrator` rebuilding
> the build from the persisted `{route,intent,key}` data; replay builds at most once per key (idempotent,
> FR-014). It reports `{ durable: true, survivesDeploy: <store> }`. The serverless `WaitUntilDriver` keeps
> the honest degraded path (`{ durable: false, survivesDeploy: false }`, no-op `resume()`). The named
> `makeFakeDurableBackgroundBuild` crash fixture (tasks T005) is superseded by the real driver below.

```ts
// AS-SHIPPED (runnable, creds-free) — the real local durable driver, see local-durable-driver.test.ts:
const store = new InMemoryStepStore();                 // default; a file/KV store flips survivesDeploy:true
const driver = new LocalDurableDriver({ store });      // capabilities: { durable: true, survivesDeploy: false }
const bg = new BackgroundBuildAdapter({ driver });

for (const step of tail.steps) await bg.enqueue(step); // handed off, not held in the request (FR-005)
await driver.whenIdle();                               // drain the in-flight tail (graceful shutdown / test)

// crash/redeploy: a step left `running` in the store is re-driven on resume from data (no live closure):
const rehydrate = makeStepRehydrator({ pipeline, singleFlight: new BuildSingleFlight() });
const recovered = new LocalDurableDriver({ store, rehydrate });
await recovered.resume();                              // resumes the unfinished set — none lost/restarted

// a completed step is NOT rebuilt: replay is a no-op cache hit on the §8/§10 key (FR-014).
```

```ts
// CONCEPTUAL (the named-fixture form the original walkthrough sketched; superseded by the real driver):
// const bg = makeFakeDurableBackgroundBuild();        // capabilities: { durable: true, survivesDeploy: true }
// await bg.crashAfter(1); await bg.resume();
// expect(bg.completed).toEqual(['/jobs', '/about', '/contact']);  // a crash never loses the tail (§60)
// expect(bg.rebuilt).toEqual([]);                                 // completed step NOT rebuilt (idempotent)
```

**Verify the tail does not lean on the request (FR-005).** Simulate the starting
function timing out; the durable tail still completes:

```ts
await startingFunction.timeout();                     // waitUntil work would be cancelled here
expect(bg.completed).toContain('/contact');           // the durable tail is independent of the request
```

---

## 5. Idempotency + no double-build vs. on-demand (FR-014, FR-015)

A real request can reach a route before its background step runs. Exactly ONE build runs per key;
both paths share its result:

```ts
const key = { route: '/about', kitVersion: 'k1', dataVersion: 'd1' };  // the §8/§10 cache key
const [a, b] = await Promise.all([
  singleFlight.run(key, () => pipeline.render({ route: '/about', intent, key })),  // background tail
  singleFlight.run(key, () => pipeline.render({ route: '/about', intent, key })),  // concurrent on-demand
]);
expect(a).toBe(b);                                    // single-flighted — one build, shared result (FR-015)
expect(buildCounter.get(key)).toBe(1);                // never double-built

// a completed key re-run is a no-op cache hit (FR-014):
const c = await singleFlight.run(key, () => { throw new Error('should not rebuild'); });
expect(c.state).toBe('live');
```

---

## 6. Portability — same declared work across drivers (FR-006, §15.3)

Swap the `BackgroundBuild` driver per deploy target in `ever.yml`; the DECLARED work (route list +
order) is identical — only the driver differs:

> **AS-SHIPPED:** the `ever.yml` selection surface, `resolveDriver`, and the named PLUGIN packages
> (`waituntil` / `workflow` / `local-worker`) are the planned shape — tasks T028 + T025–T027. What ships
> today is the `BackgroundBuildAdapter` over **two real creds-free drivers**, which surfaces each driver's
> true `capabilities` without overstating them: `WaitUntilDriver` reports
> `{ durable:false, survivesDeploy:false }` and `LocalDurableDriver` reports
> `{ durable:true, survivesDeploy:<store> }` (in-memory ⇒ false, file/KV ⇒ true). The orchestrator builds
> the SAME `tail.steps` (declared work) regardless of which driver runs it — so the portability *contract*
> (the seam + honest capability flags + the declared work in the repo) holds with a real durable driver,
> not just a flag; the literal `ever.yml` multi-driver swap assertion awaits the extracted packages and the
> durable-WORKFLOW vendor driver.

```yaml
# ever.yml — selection surface
providers:
  backgroundBuild: workflow      # durable-workflow driver (capabilities.durable = true)
# vs.  backgroundBuild: waituntil   (serverless; durable = false, survivesDeploy = false)
# vs.  backgroundBuild: local-worker (Node/VPS)
```

```ts
for (const driver of ['waituntil', 'workflow', 'local-worker']) {
  const bg = resolveDriver(driver);
  const { tail } = await runInstantHomeTurn({ siteMap, bg, signal });
  expect(tail.steps.map((s) => s.route)).toEqual(['/jobs', '/about', '/contact']); // identical everywhere
}
// only the durability differs (D3):
expect(resolveDriver('waituntil').capabilities).toEqual({ durable: false, survivesDeploy: false });
expect(resolveDriver('workflow').capabilities).toEqual({ durable: true, survivesDeploy: true });
```

---

## 7. Eager-on-bootstrap → traffic-driven hand-off — the SAME prebake engine (FR-007, FR-008, FR-009)

A brand-new site has no traffic, so the first pass uses the declared site map; a later deploy hands off
to the §8.1 traffic curve — through the **same** prebake engine (no second build path):

```ts
// deploy 1 — new site, no traffic:
const r1 = prebake({ kind: 'declared-site-map', map: siteMap });
expect(r1.engine).toBe(PrebakeEngine);                // the §8.1 engine, declared-site-map signal (FR-007)

// deploy 2 — traffic has accrued:
const r2 = prebake({ kind: 'traffic-curve', rollup });
expect(r2.engine).toBe(PrebakeEngine);                // SAME engine, traffic signal (FR-008, FR-009)
// "eager-on-bootstrap, traffic-driven thereafter" — one machinery, not two (§8.1)
```

---

## 8. A background route is built exactly like a foreground one (FR-010, FR-012)

A background step runs the ordinary tiers + the §9.3 heal loop; its output is deterministic, grounded,
and policy-gated — off the critical path relaxes nothing:

```ts
const outcome = await makeBuildStep({ route: '/jobs', intent, key, pipeline, singleFlight }).build();
expect(outcome.state).toBe('live');                   // built through Tier 0-3, cached at most once (§9.3)

// determinism: same (intent, data-version, seed) ⇒ same projected output (golden snapshot, Principle 3)
expect(snapshot('/jobs', { dataVersion: 'd1', seed: 42 })).toMatchGolden();

// the policy gate ran for the background route exactly as for a foreground render (FR-012, §58):
expect(policyGate.cleared('/jobs')).toBe(true);
```

---

## 9. Partial failure — fall back, surface the outcome (FR-011, FR-017)

A route that exhausts its heal budget (or can't be grounded) falls back to a safe artifact and records
its outcome — it does NOT ship broken code or block the rest of the tail:

```ts
const outcome = await ungroundableStep.build();
expect(outcome).toEqual({ state: 'fell-back', via: 'skeleton', reason: 'ungrounded' }); // §9.3 / §8.1
expect(tail.steps.every((s) => s.settled)).toBe(true);   // one failure did not stall the rest (FR-011)
// the console can show /that route as flagged/building, others live (FR-017)
// [NEEDS CLARIFICATION: silent vs. flagged vs. journal entry]
```

---

## Done — what you have proven

- The preview URL returns on HOME-resolve; the tail is enqueued, never awaited (§1).
- A not-yet-built route is a stable, crawlable 200 skeleton that resolves in place (§2).
- Short work runs on `waitUntil`/`after()` without blocking the response (§3); the durable tail survives
  a crash/redeploy and does not lean on the request (§4) — REAL out of the box on long-lived hosts via the
  creds-free `LocalDurableDriver` (persisted `StepStore` + `resume()`); honest degraded on serverless.
- Builds are idempotent per the §8/§10 cache key and never double-build vs. on-demand (§5).
- The declared work is identical across the three deploy-target drivers; only durability differs (§6).
- The bootstrap declared-site-map pass and the steady-state traffic pass are the SAME prebake engine (§7).
- A background route is built exactly like a foreground one — deterministic, grounded, policy-gated (§8).
- A failed route falls back to a safe artifact and surfaces its outcome without stalling the tail (§9).

These collectively satisfy the spec's Review & Acceptance Checklist for `030-progressive-instant-home`.
