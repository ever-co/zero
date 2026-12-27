# Contract: the `/llms.txt` + `/llms-full.txt` surface (`@ever-zero/llms-txt`)

Feature `009-interface-protocols`. The model-native **discovery** surface for reading agents
and crawlers — `content → index`, statically generated, served behind stable crawlable URLs.

**Traceability**: §36 Table 18 (`@ever-zero/llms-txt`, "static generation", "content → index");
§72.5 (`llms-txt (1P)` contributes `/llms.txt` + `/llms-full.txt`); §36 ("the format behind
llms.txt and the .md views … the cheap, model-native read that reading agents prefer").
**Spec**: FR-003, FR-006; NFR-006. Constitution §1 (artifact built to cache, never the data
repo), §11 (stable, crawlable).

> `[NEEDS CLARIFICATION]` (research D8): the design doc specifies only "content → index"; the
> field-level structure, the concise-vs-full split, and ordering are **proposed defaults**
> below, routed to Governance. The day-0 surface ships on the proposed default.

---

## Surface

Two stable paths, both registered as one `ProtocolContribution` (capabilities: `['read']`):

| Path | Purpose | Generated from |
|------|---------|----------------|
| `/llms.txt`      | **Concise** index — one line per top-level collection/page: `title` + stable URL | repo content |
| `/llms-full.txt` | **Expanded** index — the same entries with their content-negotiated Markdown body inlined | repo content |

Both are **statically generated** (a build artifact written to the cache, **not** committed to
the data repo — Principle 1) and rebuilt when the repo changes (FR-006, stays current).

## Proposed format (default, D8 — to be ratified)

`/llms.txt`

```
# <Site title>
> <one-line site description, from repo config>

## Collections
- [Jobs](/jobs): open roles at <company>
- [About](/about): what <company> does

## Content
- [Robotics Engineer](/jobs/robotics-engineer)
- [Frontend Engineer](/jobs/frontend-engineer)
```

`/llms-full.txt` — same entries, each followed by its `agent-markdown` projection (the same
Markdown a `.md` URL / `Accept: text/markdown` request returns, FR-012), so a reading agent
can ingest the whole site in one fetch.

## Selection / ordering rule (proposed)

- One entry per **top-level** collection/page for `/llms.txt`; the full per-item list for
  `/llms-full.txt`.
- Ordering follows the repo's declared navigation / per-folder convention order.
- Titles and URLs come from repo facts; **no model assertion** is introduced (grounded, §5).

## Invariants

- **Stable, crawlable URLs** (NFR-006): both paths are addressable and shareable.
- **No protocol needed for the read itself**: the cheapest agent read is the
  content-negotiated Markdown view (FR-012); `llms.txt` only *indexes* it. MCP is for agents
  that **act**; Markdown/llms.txt is for agents that **read** (§36).
- **Grounded + provenanced**: every line is derived from repo content; nothing is fabricated
  (FR-014, §5).
- **Built to cache, never committed**: the generated files are technology, not facts
  (Principle 1).

## As-shipped note (additive)

`@ever-zero/llms-txt` registers ONE `ProtocolContribution` (`capabilities: ['read']`) for both
paths — `LLMS_TXT_PATH = '/llms.txt'`, `LLMS_FULL_TXT_PATH = '/llms-full.txt'` (both in
`LLMS_TXT_PATHS`), content type `LLMS_TXT_CONTENT_TYPE`. It carries **no** third-party protocol
dependency (static generation); types come from `@ever-zero/core` (first-party), not
`@standard-schema/spec` directly (NFR-011). Shipped helpers: `indexFromContent`,
`renderLlmsTxt`, `renderLlmsFullTxt`, `deriveRepoContentFromSchema` /
`schemaDerivedContentSource` (day-0 derives content from the schema view), `markdownProjection`
+ `provenanceGuard` / `UngroundedProjectionError`. The provider-backed live repo loader and the
cache-first artifact write are typed seams with explicit `TODO(Mx)` markers (see
`src/contribution.ts`). There is no `@ever-zero/proto-shared` package — these helpers live in this
plugin (NFR-012).
