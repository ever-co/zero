# Quickstart — CLI ops verbs + console primitives

**Feature**: `034-cli-ops-verbs` · **Plan**: ./plan.md

How an operator and an author exercise and verify the v2 delta once `apps/cli` carries the
Vercel-parity ops verbs and the post-2024 console primitives. Everything here maps to an acceptance
scenario in `./spec.md` and a design-doc section (§38, §38.1, §38.2, §39, §39.1, §62, §70.1–§70.5).
No hosted-platform billing surface is involved — the goal is to prove **Vercel-parity ops on an
immutable render** and **agentic-console primitives on a data repo of facts**, page-not-patch.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.
- A linked Ever Zero project (`0 link`), a `DeployTarget` provider resolved by `ever.yml` (Principle 8).
- `0 build` has produced at least one immutable render in `ever.output/` (§62).

---

## 1. Ship — the ops verbs, in CI (§62, §70.3)

The deployment-lifecycle verbs keep conventional names; CI snippets port with zero translation.

```bash
0 build                       # emit immutable ever.output/ (never committed to the repo, §62)
0 deploy                      # preview by default (a unique URL for this branch/PR)
0 deploy --prebuilt           # deploy the EXISTING render WITHOUT re-rendering (FR-005)
0 deploy --prod               # production
0 deploy --target=staging # a custom environment [NEEDS CLARIFICATION]
```

**Verify one-shot determinism (FR-013, NFR-002, §70.3).** Each verb exits with a status code, prints
machine-readable output, and never opens a prompt — a GitHub Action / cron can call it headless.

```bash
0 deploy --prod --json | jq -r '.url'    # stdout is the deployment URL
echo $?                                   # 0 on success
```

**Verify the creds-free op plan (FR-030, NFR-010).** Even with **no** resolved `DeployTarget` (no
live creds), `0 deploy` still returns a deterministic, reviewable plan — routes, resolved target name,
per-environment model, env refs by name, and the existing immutable render — so a creds-less CI gets
the plan and a clear "no target" reason rather than a silent fake.

```bash
0 deploy --json | jq '.plan'    # { routes, target, model, env_refs } — deterministic, creds-free
```

---

## 2. Promote & rollback — instant alias re-points, NO rebuild (FR-002, FR-003, FR-004)

This is the load-bearing semantic: promote/rollback **re-point an alias at an existing immutable
render** — there is no rebuild on this path.

```bash
0 promote <id>        # re-point production at an existing render, no re-render (§62)
0 promote status      # report the pending re-point operation
0 rollback            # instant revert to the previous production render (no rebuild)
0 rollback status
0 promote <id> # undoing a rollback IS a promote
```

**Verify no rebuild (plan "Complexity & Risks").** The promote/rollback path calls only
`repointTo(renderId)` — assert no render/build is invoked. A render that no longer exists fails
clearly rather than silently rebuilding.

```ts
// contract: ops-verbs.ts — DeployTargetOps
expect(target.promote).toBeDefined();
expect(target).not.toHaveProperty('rebuildOnPromote');   // there is no such entry point
```

---

## 3. Three environments + per-environment model (§62, FR-006, FR-007)

```bash
0 env ls production
0 env add preview API_BASE                 # scoped to preview, per-branch override possible
0 env pull production .env.production       # write a local env file (distinct from `0 pull`)
0 env run -- node seed.mjs                  # inject vars WITHOUT writing to disk
```

```yaml
# ever.yml — the Agent/model itself scopes per environment (FR-007, Principle 8)
environments:
  preview:    { model: ollama }     # a cheap local model in preview
  production: { model: ai-gateway }  # a hosted model in prod
secrets:
  api: env:API_BASE                  # by NAME — value resolved via the secrets provider (§33)
```

**Verify the link/pull split (FR-008).** `0 link` binds the repo to a project;
`0 pull` pulls project settings + env into config — two distinct commands.

---

## 4. Provenance-rich logs & inspect (FR-009, FR-010, NFR-003, §15.2)

```bash
0 logs --follow         # stream request + render traces, live
0 inspect <id> --logs   # routes, tier mix, providers resolved, source commit + render logs
```

**Verify provenance (NFR-003, Principle 5).** Each trace carries model / version / seed / cache-hit —
strictly richer than `vercel logs`.

```ts
// contract: ops-verbs.ts — RenderTrace
expect(trace.provenance).toMatchObject({ model: expect.any(String), seed: expect.any(Number) });
expect(typeof trace.cacheHit).toBe('boolean');
```

---

## 5. Previews are how self-improvement is reviewed (FR-012, §62, Principle 10)

```bash
# a self-improvement PR (§14) renders into its OWN preview environment at a unique URL
0 logs --deployment <preview-id>
# open it as a link (NEVER an iframe, §9.4); diff it (humans read HTML, agents diff Markdown/JSON)
0 promote <preview-id>     # ...and only then promote it live
```

---

## 6. `/plan` — the fifth permission mode (FR-014, FR-015, §39, §70.2)

Open the console (`0`) and enter plan mode. `plan` produces a **batched data diff + a preview render
and applies nothing** — the "review the page, not the patch" acceptance to its limit.

```
> /plan add a benefits section to /careers, lead with health + remote
  ◇ plan — propose only, apply nothing
  + content/careers/benefits.md   (4 items)     ← the data diff (not a code patch)
  ▲ preview  http://localhost:3000/careers      ← the page it WOULD render
  (nothing applied — /mode accept-edits to apply, or /undo to discard the plan)
```

**Verify plan applies nothing (FR-015).**

```ts
// contract: console-primitives.ts — PlanProposal
expect(proposal.applied).toBe(false);
expect(proposal.previewRender.url).toBeDefined();   // a link, never an iframe
```

---

## 7. Specialist sub-agents under `.ever/agents/` (FR-016, FR-017, FR-018, §38.2, §70.2)

```md
<!-- .ever/agents/eval-sweeper.md  (front-matter — agent-def.schema.json) -->
---
name: eval-sweeper
description: Run the golden evals across all routes and report regressions.
tools: [eval, why]          # SCOPED tool set — gated by the permission model (§70.4)
context: separate # own context window [NEEDS CLARIFICATION]
background: true            # dispatchable by a loop/workflow without blocking the console
---
```

```bash
0 agents list
0 agents create eval-sweeper
# a loop/workflow dispatches it as a background worker (§38.2):
0 loop "raise /careers eval to 0.9"      # may dispatch eval-sweeper in the background
```

**Verify scoping (FR-018, NFR-004).** The agent's tools are a scoped subset — it cannot touch a seam
its scope does not grant, nor bypass the active permission mode/hooks.

---

## 8. Console hooks over the kernel bus (FR-019, FR-020, §70.2, §58)

Declare a `PreToolUse` hook that gates writes through the policy gate. It registers onto the
**existing** `@ever-zero/kernel` `hookable` bus — not a new event system (NFR-005).

```
> /hooks
  SessionStart       refresh context from .ever/instructions.md
  PreToolUse         allow|deny|ask|defer a write BEFORE it executes (→ policy gate §58)
  PostToolUse        observe the result
```

**Verify the gate (FR-020, Principle 6).** A `PreToolUse` `deny`/`ask`/`defer` stops or gates the
write before it executes; a contributed tool or MCP prompt cannot bypass it.

```ts
// contract: hook-events.schema.json — a PreToolUse decision
hook.run({ event: 'PreToolUse', tool: 'write', input });  // → { decision: 'ask' } stops the write
```

---

## 9. Named profiles (FR-021, §70.1, §70.2)

```bash
0 deploy --prod --profile staging     # apply the named overlay on top of ever.yml
0 --profile review                    # open the console under a named profile
```

```yaml
# .ever/profiles/staging.yml  (project scope; ~/.ever/ is user scope)
environments:
  production: { model: ollama }   # staging overlays the prod model with a cheap local one
```

**Verify overlay + scope (NFR-006, Principle 1).** The overlay is declarative YAML over `ever.yml`
(never `ever.config.ts`); secrets stay by-name; project `.ever/` overrides/extends user `~/.ever/`.

---

## 10. MCP prompts as slash commands (FR-022, §39.1, §64)

```
> /mcp__ever__expose_graphql       # a prompt from the connected @ever-zero/proto-mcp server (§64)
> /mcp__sentry__triage_issue       # a prompt from a connected third-party server
```

**Verify discovery (FR-022).** Connected MCP servers' prompts appear as `/mcp__<server>__<prompt>`
alongside built-in / Skill / plugin commands — dynamically discovered, bidirectional with `@ever-zero/proto-mcp`.

---

## 11. `/rewind` — roll the data repo + conversation back together (FR-023, §39)

```
> /rewind
  ◇ checkpoints:  3 turns ago · 6 turns ago
  > 3 turns ago
  ✓ rolled back: data repo + conversation restored to checkpoint   (teaching continues)
```

**Verify (FR-023).** `/rewind` restores **both** the data-repo state and the conversation — not
conversation-only. [NEEDS CLARIFICATION: `/rewind` (session/data) vs `0 rollback` (production alias).]

---

## 12. Teaching/memory verbs — `0 init` / `0 memory` / `0 validate` (FR-024–FR-026, §38.1)

```bash
0 init                       # scaffold .ever/instructions.md + the journal IN PLACE (CLAUDE.md/AGENTS.md analogue)
0 memory "always cite a source on stats"   # edit durable guidance directly — the escape hatch
0 validate                   # check the repo vs schemas; flag stale/contradictory facts — READ-ONLY
```

**Verify read-only validate (FR-026, Principle 5).** `0 validate` never mutates the repo.

```ts
// contract: console-primitives.ts — MemoryOps.validate
const report = await ops.validate();
expect(report.mutated).toBe(false);
```

**Verify ordered, replayable memory (NFR-007, §38.1).** `.ever/instructions.md` + the journal are
Ever Zero's `CLAUDE.md`/`AGENTS.md` — but ordered and replayable (`0 replay`), not latest-state-only.

---

## 13. Additive hardening seams (FR-030–FR-034, NFR-010–NFR-011)

The shipped `apps/cli` additively hardens the surface above — each makes an existing invariant
enforceable + reviewable, and none widens what the console may *bypass*.

```ts
// Op plan — creds-free, deterministic (FR-030, ops/plan.ts)
const plan = await buildOpPlan(cwd, "deploy", "production");
expect(plan).toMatchObject({ routes: expect.any(Array), target: expect.anything(), model: expect.anything() });

// Slash-registry guardrails — built-ins are unshadowable (FR-031, slash-registry.ts)
expect(() => registry.registerStrict({ name: "fact", source: "plugin", /* … */ }))
  .toThrowError(/builtin-override|cannot be removed/);   // built-in /fact is protected
expect(registry.unregister("fact")).toBe(false);         // built-ins never removable

// Widen-only code-shaped-write rejection (FR-032, NFR-011, console/permission.ts)
import { DEFAULT_CODE_EXTENSIONS, CODE_EXTENSIONS } from "../src/console/permission.js";
expect(CODE_EXTENSIONS).toBe(DEFAULT_CODE_EXTENSIONS);   // @deprecated alias kept, value identical
new PermissionGate({ codeExtensions: [...DEFAULT_CODE_EXTENSIONS, ".py"] }); // widen only

// PreToolUse most-restrictive-wins (FR-033, hooks/decision.ts)
expect(aggregateDecisions(["allow", "ask", "deny"])).toBe("deny");

// Profile secret-leak guard (FR-034, profiles/resolve.ts)
expect(() => assertSecretsByName({ token: "AKIA" + "X".repeat(60) })).toThrow(/by name/i);
```

---

## 14. Now-real seams — catalog `0 add` + the gated tool turn (FR-035, FR-036, FR-037)

These confirm three capabilities that earlier drafts called deferred are SHIPPED; the residual live
halves are named honestly.

```bash
# A catalogued SKILL is REALLY installed into .ever/skills/<name>/SKILL.md (a fact, never ever.yml).
0 add query-postgres   # → resolves the catalog row, validates the level-1 manifest, writes SKILL.md
                       #   (idempotent; bodyPending until the registry fetch of levels 2/3 — TODO(M2))

# A PLUGIN name resolves CATALOG-FIRST to its real @ever-zero/* package, wired into ever.yml plugins:
0 add ui               # → @ever-zero/plugin-ui   (catalog-resolved; node_modules install is TODO(M2))
0 add mcp              # → @ever-zero/proto-mcp   (catalog alias — NOT a single-prefix rule)
0 add foo              # → ever-plugin-foo   (community fallback for a name the catalog does not own)
```

**Verify the catalog Skill install (FR-035).** The deterministic, creds-free half is real.

```ts
// @ever-zero/catalog — installSkill writes a valid Agent-Skills artifact from level-1 immediately
const result = await installSkill("query-postgres", nodeSink);
expect(result.status).toBe("installed");
expect(result.path).toMatch(/\.ever[\\/]skills[\\/]query-postgres[\\/]SKILL\.md$/);
expect(result.bodyPending).toBe(true);   // levels 2/3 fetched from the registry later (TODO(M2))
expect(isCatalogSkill("query-postgres")).toBe(true);
expect(resolvePluginPackage("mcp")).toBe("@ever-zero/proto-mcp");  // catalog-first package resolution
```

**Verify the console EXECUTES through the one gate, and `submit` is real (FR-036).** A contributed
tool reaches the agent ONLY through `ToolHost.guard()`; a denied call never runs `invoke`; a real
gated turn degrades-not-crashes with no agent.

```ts
// console/tool-host.ts — guard gates AND executes; a deny stops before invoke runs
const guarded = host.guard(writeTool, { sessionId, mode: "read-only", repoRoot });
expect(await guarded(args)).toMatchObject({ ok: false, reason: "denied" }); // invoke never called

// console/launch.ts — submit drives a real gated turn; no agent → graceful degrade (Principle 8)
const handle = launchConsole({ repoRoot, agent: null });
const turn = await handle.submit({ kind: "prompt", text: "add a benefits section" });
expect(turn.degraded).toBe(true);             // non-crashing TurnResult carrying NO_AGENT_NOTICE
```

---

## Done — what you have proven

- The full ops verb set ships on `0`, three environments (§1, §3).
- Promote/rollback re-point an alias at an **immutable render with no rebuild** (§2) — instant revert.
- Logs/inspect carry generation **provenance** (model/version/seed/cache-hit) (§4); previews are how
  self-improvement is reviewed before promote (§5).
- The console has a **fifth `/plan` mode** that applies nothing (§6), **specialist sub-agents** with
  scoped tools (§7), **hooks over the kernel bus + policy gate** (§8), **named profiles** (§9),
  **MCP prompts as slashes** (§10), and **`/rewind`** (§11).
- The named memory verbs `0 init` / `0 memory` / `0 validate` make memory first-class, ordered, and
  replayable (§12).
- Every primitive edits **data** and re-renders, gated by the **one** permission model — the review
  surface is the rendered page, not a patch.
- The shipped additive seams hold (§13): a deterministic creds-free **op plan** on every ops verb,
  **unshadowable built-in** slash commands, a **widen-only** configurable code-shaped-write rejection
  (with the `@deprecated` `CODE_EXTENSIONS` alias kept), **most-restrictive-wins** `PreToolUse`
  aggregation, and a **profile secret-leak guard** — all additive, none a bypass.
- The now-real seams confirmed in the alignment pass hold (§14): **catalog-driven `0 add`** really
  installs a catalogued Skill into `.ever/skills/` and resolves plugin packages catalog-first; the
  console **`ToolHost` executes** the guarded tool through the one gate (deny → never invoke; an
  allow re-gates the real edit); and `launchConsole(...).submit` drives a **real gated turn** that
  degrades-not-crashes with no agent. The residual live halves (node_modules install, skill-registry
  levels 2/3, the interactive Ink shell) are named `TODO(M2)`, never silently faked (FR-035…FR-037).

These collectively satisfy the spec's Review & Acceptance Checklist for `034-cli-ops-verbs`.
