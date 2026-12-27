# Quickstart: Scaffolder & in-place init / autodiscovery

**Feature**: `011-scaffolder-init` · **Spec**: ./spec.md · **Plan**: ./plan.md

How a developer exercises and verifies this feature once built. Each scenario maps to an
acceptance scenario in `spec.md` and an anchor in the design doc. Use Node 24 or later.

From the framework repository root, prepare the [source build](../../getting-started.md) and
save its absolute path for this shell. Run the scenarios in separate scratch directories.
In the examples, `0` means `node "$ZERO_ROOT/scripts/zero.mjs"`.

```bash
pnpm install
pnpm build
export ZERO_ROOT="$PWD"
```

> What "done" means for this feature: a **committed, ground-ready repo** — `ever.yml` + `.ever/`,
> zero application code. It ends *before* the first render (the console/teaching loop is spec 006;
> rendering is specs 003/004).

> **As built (how the shipped code maps to the commands below):**
> - The shared on-ramp engine lives in `apps/create-ever-zero/src/onramp/` today (TODO(M2) → `@ever-zero/core/onramp`).
> - For CI / scripted runs, pass `--yes` (or `-y`/`--non-interactive`) to skip the TTY (defaults: seed
>   blank, git github, model hosted); `--name`/`--target-dir` are also accepted (FR-037).
> - The automated suites inject an in-memory `GitProvider` fake, so the `git log`/`git remote` checks
>   below are asserted against `OnRampResult.createdPaths` + the fake's recorded commits/remotes
>   rather than a real repo. The source build uses isomorphic-git to make a local commit.
> - CL-1 through CL-5 describe the implemented defaults. CL-6 (indexing and consent)
>   remains open and belongs to specs 003/004.
> - Reference suites: `apps/create-ever-zero/test/scaffold.e2e.test.ts`,
>   `apps/create-ever-zero/test/onramp.unit.test.ts`, `apps/cli/test/repo-context.test.ts`.

---

## Scenario A — Empty folder → scaffold a new data repo (spec AS-1, AS-2)

```bash
# Path 1. Start in the parent directory. The scaffolder creates acme itself.
node "$ZERO_ROOT/scripts/create-ever-zero.mjs" acme
cd acme
#   ? seed from…  (a) a prompt  (b) a folder of docs  (c) nothing — start blank   → a
#   ? Git host?   github
#   ? who serves the model?   hosted (AI Gateway)
#   ✓ created acme/ · ever.yml + .ever/ committed

# Alternatively, start in a different empty directory and run the CLI directly (FR-009).
# node "$ZERO_ROOT/scripts/zero.mjs"
#   → branches to scaffold (does not open the console against nothing)
```

**Verify:**
```bash
test -f ever.yml            # root config present (FR-003)
test -d .ever               # framework folder present (FR-003, FR-019)
test ! -f ever.config.ts    # NEVER an executable config (FR-018; Appendix L.1)
ls .ever                    # instructions.md  state.json  kit/  journal/  evals/   (§13.1)
git log --oneline           # exactly one onboarding commit (FR-003)
git ls-files                # inspect the committed files for application code (FR-004)
```

---

## Scenario B — Folder with content → autodiscover & ground (spec AS-3)

```bash
mkdir mysite && cd mysite
mkdir docs && printf -- '---\ntitle: Handbook\n---\n# Hello\n' > docs/handbook.md
mkdir media && cp ~/logo.png media/

0
#   → branch: has-content → autodiscover (FR-010)
#   reads + indexes existing material; first render grounds in it, not a blank prompt
```

**Verify the inferred roles (§13.1 zero-config table; FR-010, FR-022):**
- `docs/` with front-matter Markdown → inferred **collection** (routed); prose/PDF would be **rag**.
- `media/` (images) → inferred **assets**.
- Drop a `docs/.ever.yml` with `use: rag` → marker **overrides** inference.

```bash
# fail-fast guard (FR-021; §13.1): two accepted config names in one folder must error
printf 'use: rag\n' > docs/ever.yml
printf 'use: collection\n' > docs/.ever
0   # → fails fast, non-zero exit, no partial write
```

---

## Scenario C — Detected app → in-place init (spec AS-4, AS-5)

```bash
# a host app we must NOT touch
mkdir careers-app && cd careers-app
printf 'export default {}\n' > next.config.mjs
printf '{"dependencies":{"next":"15.0.0"}}\n' > package.json
mkdir app && printf 'export default function Page(){return null}\n' > app/page.tsx

# snapshot the host app BEFORE (non-destructiveness check, NFR-004)
find . -type f -not -path './.git/*' | sort | xargs sha256sum > /tmp/before.sums

0
#   · detected Next.js (next.config.mjs)
#   ? Ever Zero found an app here. (a) init in place  (b) full source migration  (c) just observe traffic
#   > a
#   + added .ever/ + ever.yml to THIS repo · your app untouched
#   ✓ Ever Zero now renders alongside what you have
```

**Verify (FR-013/014/015/016, NFR-004):**
```bash
test -d .ever && test -f ever.yml          # the two added paths (FR-013)
# every PRE-EXISTING file is byte-for-byte unchanged:
find . -type f -not -path './.git/*' -not -path './.ever/*' -not -name ever.yml \
  | sort | xargs sha256sum > /tmp/after.sums
diff /tmp/before.sums /tmp/after.sums       # → no differences (host app untouched)
git remote -v                               # → unchanged; NO new repository created (FR-015)
```

---

## Scenario D — `0 init` directly (spec AS-6)

```bash
cd careers-app    # or any repo you want to adopt without bare-0 branching
0 init
#   → in-place init in the current repo, no new repo (FR-017; §70.1)
#   identical effect to Scenario C choice (a) — same initInPlace()
```

---

## Scenario E — Seed from a folder of docs (spec AS-7)

```bash
mkdir handbook && printf '# Onboarding\n' > handbook/onboarding.md
node "$ZERO_ROOT/scripts/create-ever-zero.mjs" acme   # choose seed (b) a folder of docs → point at ./handbook
#   ✓ the scaffolded repo is grounded in those documents from the first render (FR-005)
```

---

## Cross-cutting invariants to assert (spec AS-8; Constitution)

After **any** on-ramp completes:

| Check | Command | Requirement |
|---|---|---|
| Declarative config | `test -f ever.yml && test ! -f ever.config.ts` | FR-018, NFR-002 |
| `.ever/` committed & reviewable | `git ls-files .ever | head` | FR-019 |
| Zero app code | Inspect `git ls-files` and the file contents for application code | FR-004, NFR-001 |
| Canonical root name | root config is `ever.yml`, no bare `.ever` *file* at root | FR-020 |
| No inlined secrets | `grep -Eiq '(api[_-]?key|secret|token|password)\s*[:=]\s*\S' ever.yml && echo FAIL || echo OK` | NFR-003 |
| Single reviewable commit | `git log --oneline | wc -l` | FR-003, Principle 10 |

---

## Scenario F — re-running over an Ever Zero repo, and non-interactive scaffold (as built)

```bash
# Inside an already-initialized repo (ever.yml + .ever/ present):
0
#   → branch: ever-repo → opens the agentic console (FR-024); does NOT re-scaffold
0 init
#   → idempotent no-op: "already an Ever Zero repo" (CL-2)

```

In a separate fresh directory, scaffold without a TTY (FR-037).

```bash
node "$ZERO_ROOT/scripts/create-ever-zero.mjs" acme --yes
#   → seed: blank, git: github, model: hosted (documented defaults)
#   ✓ created acme/ · ever.yml + .ever/ committed
```

**Verify the four-branch gate (apps/cli/test/repo-context.test.ts):**
- empty → `scaffold`, has-content → `autodiscover`, detected-app → `offer-init`, ever-repo → `console`.
- a lone `ever.yml` (no `.ever/`) is NOT an Ever Zero repo → `has-content`.

---

## Open behaviors (NEEDS CLARIFICATION) — shipped defaults vs. still-open

These are `[NEEDS CLARIFICATION]` in `research.md`. The quickstart asserts the *recommended default*;
the table now records which are SHIPPED as that default and which remain genuinely open:

- **CL-1** content + app overlap → **shipped:** app wins; always prompted (`classify-dir.ts`).
- **CL-2** re-run over an existing `.ever/` → **shipped (per register):** bare `0` console / `0 init`
  no-op / `create-ever-zero` refuse-to-overwrite.
- **CL-3** non-Next/Astro or bare `package.json` → **shipped:** fall through (`framework: null`).
- **CL-4** offline / no Git host → **shipped:** local-only commit allowed (`generic` host option).
- **CL-5** "empty" by file content vs. Git status → **shipped:** by file content (`EMPTY_IGNORED`).
- **CL-6** eager vs. lazy indexing, and consent before reading existing files → **still OPEN:** this
  feature only classifies (reads only enough to classify); indexing/consent belongs to specs 003/004.
