# Data Model — CLI agent verbs (`export`, `skills`, `adapters`/`providers`, `new`)

**Feature**: `042-cli-agent-verbs` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the typed surface of the four agent verbs this feature adds to the `0`
binary. Types are illustrative TypeScript; the authoritative contracts live
in `./contracts/` (`cli-agent-verbs.ts` for the verb shapes, `cli-agent-verbs.schema.json` for
the runtime-validated `0 new` scaffold + `0 export` invocation payloads). Shapes that belong to
sibling features — the generation layer's `MaterializationProvider`/`TargetRef`/`FidelityMap`
(`037`), the runtime/provider seams of `035`, the resolved layout of `036`, and the agentic
`SkillManifest`/`SkillRef` (`packages/core/src/agentic/skills.ts`) — are **referenced, not
redefined**. Every field traces to a spec requirement and a Constitution principle; nothing is
invented. This is a **native** feature in generic terms — **no external product is named**: an export target/runtime is an OPAQUE id.

---

## Entity overview & relationships

```
0 export <target>  ──delegates──> MaterializationProviderRef (037)   [carries no codegen of its own, D2]
   │ ExportFlags { out?, commit?, seed?, json? }                      out = OUTSIDE the data repo (P1, D3)
   └─> ExportReport { target, outDir, artifacts[], fidelity, gated, committed }
          ├─ ExportedArtifact { path, kind, status: Untrusted|Trusted, fromCache }   born Untrusted (P6, D4)
          └─ fidelity : FidelityMap (037)  full | partial | absent      reported VERBATIM, never faked (P5, D4)

0 skills list        ──reads──> the resolved skills (036 layout + SkillPoint + catalog)   READ-ONLY (D5)
   └─> SkillSummary[] { id, title, description, source, origin? }       source ∈ { layout, point, catalog }
0 skills info <id>   ──reads──> one resolved skill
   └─> SkillDetail { summary, manifest: SkillManifest, allowedTools? }  least-privilege tools (P9)

0 providers list     ──reads──> the kernel's boot-time resolution (P8/P9)   READ-ONLY; never re-selects (D6)
   └─> ResolvedRegistry { providers: ResolvedProvider[], runtime? }
          └─ ResolvedProvider { seam, impl, isDefault, capabilities? }  impl = registered id, never a brand
0 adapters           ──reads──> the runtime/provider subset (alias view of `providers list`, same data)

0 new <skill-id>     ──writes──> ONE blank SKILL.md into the resolved layout (036)   the ONLY data-repo write
   │ BlankSkillManifest { id, title, description, allowedTools? }       FACTS/MD only — never code (P1, D7)
   └─> ScaffoldResult { id, path, journaled }                          refuses overwrite; appends 1 journal entry

every verb ─> AgentVerbResult { exitCode, json? }   |  failure ─> AgentVerbError { code, message }   (D8)
```

Boundary summary (the LOAD-BEARING INVARIANT):

| Concern | Owned by | NOT in these verbs |
|---|---|---|
| Generate / eval-gate / cache the export | the materialization provider (`037`) | the verbs run no codegen, call no model directly (D2) |
| Clear the `Untrusted` brand | the policy gate (`core/src/policy/gate.ts`) | the verbs only REPORT the verdict; they never execute an artifact (D4, P6) |
| Provider/runtime SELECTION | `ever.yml` data, resolved once at boot by `@ever-zero/kernel` | `0 providers`/`0 adapters` only LIST; they never re-select (D6, P8/P9) |
| Where a skill scaffold lands | `036` `ProjectLayoutRef` | the verb does not hard-code a path; it resolves one (D7) |
| Installing an existing skill | the existing `0 add` + `@ever-zero/catalog` | `0 skills` is read-only; `0 new` makes a BLANK skill, not an install (D5, D7) |
| The data repo holding code | nothing — forbidden | an export writes OUTSIDE the repo; a scaffold writes FACTS/MD (D3, D7, P1) |

---

## The verb catalog (additive to the `0` surface)

`AGENT_VERB_SURFACE` in `cli-agent-verbs.ts` — the typed catalog, the way `005-cli-verbs`'
`COMMAND_SURFACE` lists verbs. Live oclif `topicSeparator` is a SPACE.

| Invocation | Side effect | Writes | FR |
|---|---|---|---|
| `0 export <target>` | `materialize` | a build artifact **outside** the data repo | FR-001..FR-004 |
| `0 skills list` | `read-only` | nothing | FR-005, FR-006 |
| `0 skills info <id>` | `read-only` | nothing | FR-006, FR-007 |
| `0 adapters` | `read-only` | nothing (alias of `providers list`) | FR-008, FR-009 |
| `0 providers list` | `read-only` | nothing | FR-008, FR-009, FR-010 |
| `0 new <skill-id>` | `scaffold` | ONE `SKILL.md` into the resolved layout (data-diff) | FR-011, FR-012 |

**Validation.**
- Every entry is purely **additive**; no existing verb/flag/behavior is removed or changed
  (CON-002, the additive rule).
- Only `0 new` (data-diff) and `0 export` (writes outside the repo) have side effects; the rest
  are read-only (NFR-001).

---

## `0 export` — `ExportFlags`, `ExportReport`, `ExportedArtifact`

The thin front-end to `037`'s materialization (D2/D3/D4). Authoritative invocation schema:
`./contracts/cli-agent-verbs.schema.json` (`exportInvocation`).

```ts
interface ExportFlags { out?: string; commit?: boolean; seed?: number; json?: boolean; }

interface ExportReport {
  target: TargetRef;            // opaque, e.g. "export:a" — never a product name
  outDir: string;               // OUTSIDE the data repo (P1)
  artifacts: readonly ExportedArtifact[];
  fidelity: FidelityMap;        // 037: full | partial | absent — reported verbatim (P5)
  gated: boolean;               // true only after eval gate AND policy gate cleared (P6)
  committed: boolean;           // a marked generated artifact, if --commit (P10)
}

interface ExportedArtifact {
  path: string; kind: string;   // 037 ArtifactKind, e.g. "framework-prompt"
  status: "Untrusted" | "Trusted";  // born Untrusted; only the policy gate flips it (P6)
  fromCache: boolean;           // hot path returns cached bytes (P4) — reported honestly
}
```

| Field | Required | Default | Rule (FR / Principle) |
|---|---|---|---|
| `target` (arg) | yes | — | opaque id `^[a-z][a-z0-9:-]*$`; unresolvable ⇒ typed `unknown-target` (FR-001, P5) |
| `out` | no | `runtime.codegen.outDir` / gitignored export dir | a path **inside** the data repo is rejected `io` (FR-002, P1) |
| `commit` | no | `false` | cache-only default (`037` C5); a commit is a marked artifact + raises the eval bar (FR-002, P10) |
| `seed` | no | — | part of the cache key `(target, dataVersion, seed)` (FR-001, P3/P4) |
| `json` | no | `false` | emit the `ExportReport` machine-readably (FR-003, P5) |
| `fidelity` (report) | — | — | the adapter's honest per-element map, verbatim (FR-003, P5) |
| `status` (per artifact) | — | `Untrusted` | flipped to `Trusted` only by the policy gate (FR-004, P6) |

**Validation.**
- The verb **delegates**; it owns no templating/model call (FR-001, D2, Principle 8).
- The artifact is a **build artifact** written **outside** the data repo — never committed as a
  fact; `--commit` stores a clearly-marked generated artifact (FR-002, Principle 1/10).
- A dropped/partial element is surfaced in `fidelity`; an unknown/unavailable target, an eval
  failure, or a gate block fails **typed** (`unknown-target` / `target-unavailable` /
  `eval-failed` / `gate-blocked`) — never a fabricated artifact or a green-on-failure result
  (FR-003, FR-004, Principle 5/6).

---

## `0 skills list` / `info` — `SkillSummary`, `SkillSource`, `SkillDetail`

A read-only projection over the **resolved** skills (D5). The Agent-Skills `SKILL.md` manifest is
referenced from `core/src/agentic/skills.ts`.

```ts
type SkillSource = "layout" | "point" | "catalog";

interface SkillSummary {
  id: string; title: string; description: string;   // from SKILL.md frontmatter
  source: SkillSource;                                // how it resolved (honest provenance, P5)
  origin?: string;                                    // 036-resolved path, logged
}

interface SkillDetail {
  summary: SkillSummary;
  manifest: SkillManifest;        // the resolved Agent-Skills manifest (referenced, not redefined)
  allowedTools?: readonly string[];  // least-privilege tool allow-list, if declared (P9)
}
```

| Field | Source | Rule (FR / Principle) |
|---|---|---|
| `id` / `title` / `description` | SKILL.md frontmatter | the shared Agent-Skills format, zero-translation across layouts (FR-005, FR-006) |
| `source` | the loader | `layout` (`036` `skills/<id>/SKILL.md`), `point` (`SkillPoint`), or `catalog` (`0 add`) — reported honestly (FR-006, P5) |
| `origin` | `036` `ProjectLayoutRef` | the resolved path, logged; never fabricated (FR-006, P5) |
| `manifest` | `core/src/agentic/skills.ts` | the resolved `SkillManifest`, referenced not copied (FR-007) |
| `allowedTools` | SKILL.md frontmatter | least-privilege tool scope, surfaced for review (FR-007, P9) |

**Validation.**
- Both verbs are **READ-ONLY**: they install/fetch/mutate **nothing** (installing is `0 add`)
  (FR-005, NFR-001).
- `0 skills list` reports the **effective resolved** set across layout + `SkillPoint` + catalog
  with honest provenance; `0 skills info <id>` on an unknown id fails typed `unknown-skill`
  (FR-006, FR-007, Principle 5).

---

## `0 providers list` / `0 adapters` — `ResolvedRegistry`, `ResolvedProvider`

A faithful mirror of boot-time resolution (D6). Reflects the kernel registry; never mutates it.

```ts
interface ResolvedRegistry {
  providers: readonly ResolvedProvider[];
  runtime?: ResolvedProvider;     // 035 resolved runtime; undefined ⇒ native runtime (default)
}

interface ResolvedProvider {
  seam: string;                   // the ref token id, e.g. "@ever-zero/core:agent-provider" / "ever.runtime"
  impl: string;                   // the WINNING impl's registered id, e.g. "runtime:b" — never a brand
  isDefault: boolean;             // is this the built-in OSS default for the seam?
  capabilities?: readonly string[];  // advertised presence, e.g. "channels","schedules"
}
```

| Field | Source | Rule (FR / Principle) |
|---|---|---|
| `seam` | the kernel registry | the `ProviderRef` token id; exactly one impl wins per ref (FR-008, P8) |
| `impl` | boot-time resolution | the winning impl's **registered id**, reported, never faked; **no product name** (FR-009, P5) |
| `isDefault` | the kernel | makes the OSS-only-defaults posture visible (FR-009, the OSS-default rule) |
| `runtime` | `035` `AgentRuntimeRef`/`RuntimeProviderRef` | the resolved runtime; absent ⇒ native default (FR-010) |
| `capabilities` | the resolved impl | advertised presence only; honest, never assumed (FR-010, P5) |

**Validation.**
- READ-ONLY: the verbs reflect resolution **as it happened once at boot** (frozen after `[boot
  complete]`) and **never change selection** (selection is `ever.yml` data, Principle 9) (FR-008,
  NFR-004).
- `0 adapters` renders the **same** boot-time data as `0 providers list`, filtered to the
  runtime/provider subset (the alias view) (FR-008, FR-009).

---

## `0 new` — `BlankSkillManifest`, `NewSkillOptions`, `ScaffoldResult`

The only data-repo write (D7). Authoritative payload schema:
`./contracts/cli-agent-verbs.schema.json` (`blankSkillManifest`).

```ts
interface BlankSkillManifest {
  id: string;                     // kebab-case ^[a-z][a-z0-9-]*$ — folder name + SKILL.md `name`
  title: string;                  // SKILL.md frontmatter `name`
  description: string;            // SKILL.md frontmatter `description`
  allowedTools?: readonly string[];  // optional least-privilege seed (P9)
}

interface NewSkillOptions { title?: string; description?: string; }

interface ScaffoldResult { id: string; path: string; journaled: boolean; }
```

| Field | Required | Default | Rule (FR / Principle) |
|---|---|---|---|
| `id` (arg) | yes | — | kebab-case `^[a-z][a-z0-9-]*$`, ≤64 chars; an invalid id ⇒ typed `invalid-id` (FR-011) |
| `title` | no | title-cased `id` | SKILL.md `name` (FR-011) |
| `description` | no | a TODO placeholder | never a fabricated description; the author fills it (FR-011, P5) |
| `allowedTools` | no | omitted | tool **names** only; least privilege — the author grants capability explicitly (P9) |
| `path` (result) | — | — | the `036`-resolved destination, e.g. `.ever/skills/<id>/SKILL.md`; never fabricated (FR-011, P5) |
| `journaled` | — | `true` | one teaching-journal entry appended (FR-012, P10) |

**Validation.**
- The scaffold is **FACTS/MD only — never code** (FR-011, Principle 1); the destination comes
  from `036` `ProjectLayoutRef` (FR-011, D7).
- It **refuses to overwrite** an existing skill (`skill-exists`) and **rejects an invalid id**
  (`invalid-id`) — no silent clobber, no fabricated success (FR-012, Principle 5).
- It appends **one** teaching-journal entry so the scaffold is reviewable/reversible like the
  other authoring verbs (FR-012, Principle 10).

---

## `AgentVerbResult` / `AgentVerbError` (deterministic, typed-on-failure)

```ts
interface AgentVerbResult<T = unknown> { exitCode: number; json?: T; }
interface AgentVerbError { code: string; message: string; }
//  code ∈ { unknown-target, target-unavailable, eval-failed, gate-blocked,
//           unknown-skill, skill-exists, invalid-id, layout-unresolved, io }
```

**Validation.**
- Every verb is deterministic + scriptable: a stable `exitCode` + a `--json` payload, **no prompt
  on the one-shot path** (NFR-002, mirrors `034`'s `OpsVerbResult`).
- A failure surfaces as a typed `AgentVerbError` with a stable `code`; the verb **never** returns
  a fabricated, empty, or green result on failure (FR-003, FR-004, FR-012, Principle 5).
- The read-only verbs and `0 new` run **creds-free**; `0 export` is creds-free on its
  deterministic path and references any model credential **by name** when the AI path is taken
  (NFR-001, NFR-005, Principle 9).
