/**
 * @ever-zero/core · onramp/layout/schema.ts — the VENDORED `ever.yml layout:` JSON-Schema
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 *
 * VENDORED — `layoutSchemaJson` is a byte-faithful copy of the AUTHORITATIVE spec contract
 * `docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.schema.json`; the
 * spec copy is authoritative (a sibling `agent-layout-recognition.schema.json` is also vendored
 * into this directory for tooling). It is embedded as a raw string so @ever-zero/core stays IO-free
 * (Constitution Principle 8) — no `node:fs` read at import time — while still exposing the EXACT
 * bytes a downstream host validates the parsed `layout:` map against with its own validator
 * (ajv/zod). `layoutSchema` is the parsed object form.
 *
 * Refs: FR-011 (the declarative `layout:` override surface; Principle 1 — never an ever.config.ts),
 *   FR-014 (per-concept recognition), NFR-002 (least privilege — the schema mirrors the read-only
 *   resolver posture), CON-001 (additive — an absent `layout:` block is a no-op for every repo).
 *
 * PURE — string + parsed-object constants only; no IO, no vendor import.
 */

/** The vendored `ever.yml layout:` JSON-Schema as its EXACT authoritative raw text. */
export const layoutSchemaJson: string = `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://zero.ever.co/schemas/036/agent-layout-recognition.schema.json",
  "title": "ever.yml layout: map",
  "description": "Runtime-validated payload for the proposed \`layout:\` map in ever.yml that overrides per-concept layout recognition (feature 036-agent-layout-recognition). All keys are OPTIONAL with sane defaults: omit the whole block and the resolver auto-detects with \`.ever/\` as the default. Declarative YAML/JSON only (FR override surface; Principle 1 — never an ever.config.ts). Each value selects the authoritative location for one concept; the resolver never moves, renames, or converts any file (LOAD-BEARING INVARIANT — recognition is read-only). Generic native phrasing: conventions are \`ever\` (the .ever/ tree, default), \`repo-root\` (instruction/skill/memory/... at the repository root), and \`filesystem\` (an agent/ subtree; recognized only when a runtime plugin is enabled).",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "layout": {
      "description": "Per-concept override map. Precedence per concept: explicit \`layout:\` entry wins -> else \`.ever/\` -> else the single present convention -> else the \`.ever/\` default path. Absent keys auto-detect; an absent block is a no-op for every existing repo (additive).",
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "instructions": {
          "description": "Identity/instruction input. \`.ever/instructions.md\` | repo-root SOUL.md(+RULES.md,DUTIES.md,PROMPT.md) | agent/instructions.md. Exclusive (single canonical identity).",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "memory": {
          "description": "CRUD note-space. \`.ever/memory/\` | repo-root memory/. Exclusive by default (one unambiguous write-root); reuses MEMORY_ROOT + normalizeMemoryPath so dual-read is nearly free.",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "skills": {
          "description": "Agent-Skills SKILL.md (byte-identical everywhere). \`.ever/skills/\` | repo-root skills/ | agent/skills/. UNION-capable: an ordered list reads every folder, \`.ever/\` first, ids dedupe.",
          "$ref": "#/$defs/layoutValueUnion"
        },
        "tools": {
          "description": "Tool inputs. \`.ever/\` ToolPoint/YAML | repo-root tools/*.yaml | agent/tools/. Exclusive. (Emitting typed TS is the generation layer, not recognition — Principle 1.)",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "agents": {
          "description": "Sub-agents. \`.ever/agents/<n>.md\` | repo-root agents/<n>/ or agents/<n>.md | agent/subagents/. Exclusive (one delegation source).",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "hooks": {
          "description": "Lifecycle hooks. \`.ever/\` kernel/console bus | repo-root hooks/*.{yaml,md} | agent/hooks/. Exclusive.",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "workflows": {
          "description": "Workflow definitions. \`.ever/workflows/*.yml\` | repo-root workflows/*.{yaml,md}. Exclusive; deterministic on both sides.",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "knowledge": {
          "description": "Grounding inputs. Any content folder | repo-root knowledge/(+index.yaml). UNION-capable: grounding already reads all content folders (Principle 5).",
          "$ref": "#/$defs/layoutValueUnion"
        },
        "channels": {
          "description": "Inbound messaging (roadmap natively). agent/channels/ when a runtime provides them. Rarely overridden. Exclusive.",
          "$ref": "#/$defs/layoutValueExclusive"
        },
        "schedules": {
          "description": "Scheduled work. \`.ever/\`/ever.yml schedule: | agent/schedules/. Rarely overridden. Exclusive.",
          "$ref": "#/$defs/layoutValueExclusive"
        }
      }
    }
  },
  "$defs": {
    "convention": {
      "description": "A recognized layout convention (generic native names). \`filesystem\` (agent/ subtree) is recognized only when a runtime plugin is enabled.",
      "type": "string",
      "enum": ["ever", "repo-root", "filesystem"]
    },
    "path": {
      "description": "A repo-root-relative folder or file path (e.g. \`memory/\`, \`.ever/memory/\`, \`SOUL.md\`). The resolver only reads it; it is never created, moved, or rewritten.",
      "type": "string",
      "minLength": 1,
      "pattern": "^[^\\\\\\\\]+$"
    },
    "fromPath": {
      "description": "An explicit convention + nonstandard path pair, e.g. { from: repo-root, path: m/ }.",
      "type": "object",
      "additionalProperties": false,
      "required": ["from", "path"],
      "properties": {
        "from": { "$ref": "#/$defs/convention" },
        "path": { "$ref": "#/$defs/path" }
      }
    },
    "singleLocation": {
      "description": "Any single-location override value: a bare path, a named convention, or a {from,path} pair. Convention inference for a bare path uses the concept's known paths; a non-standard path is still honored (the override always wins).",
      "oneOf": [
        { "$ref": "#/$defs/path" },
        { "$ref": "#/$defs/convention" },
        { "$ref": "#/$defs/fromPath" }
      ]
    },
    "layoutValueExclusive": {
      "description": "An override for an EXCLUSIVE concept: exactly one authoritative location (no list form). A single location wins unconditionally over detection.",
      "$ref": "#/$defs/singleLocation"
    },
    "layoutValueUnion": {
      "description": "An override for a UNION-capable concept (skills/knowledge): a single location, OR an ordered list whose entries are all read (\`.ever/\`-first by convention; first item is primary). Only set-shaped, dedup-able, read-only-grounded concepts accept a list.",
      "oneOf": [
        { "$ref": "#/$defs/singleLocation" },
        {
          "type": "array",
          "minItems": 1,
          "items": { "$ref": "#/$defs/singleLocation" }
        }
      ]
    }
  },
  "examples": [
    {},
    {
      "layout": {
        "instructions": "SOUL.md",
        "skills": "repo-root",
        "memory": ".ever/memory/",
        "knowledge": [".ever/", "knowledge/"]
      }
    },
    {
      "layout": {
        "tools": { "from": "repo-root", "path": "tools/" }
      }
    }
  ],
  "$comment": "Holds Principle 1 (declarative YAML facts; generated code is a build artifact, not a fact), Principle 7 (one decision record backs the boot trace and \`0 why layout\`), Principle 8 (the resolver is the always-on native seam, not a swappable provider), and Principle 9 (least privilege: the resolver is read-only over the root, no secrets, no network). Absence of this block changes nothing for any existing repo (additive; never-remove). Proposed — no layout schema exists in the repos today (only KernelOptions.root)."
}
`;

/** The parsed schema object — the runtime-validated shape of the `layout:` override map. */
export const layoutSchema = JSON.parse(layoutSchemaJson) as {
  readonly type: string;
  readonly additionalProperties: boolean;
  readonly required?: readonly string[];
  readonly properties: {
    readonly layout: {
      readonly type: string;
      readonly additionalProperties: boolean;
      readonly required?: readonly string[];
      readonly properties: Record<string, { readonly $ref?: string }>;
    };
  };
  readonly $defs: Record<
    string,
    { readonly enum?: readonly string[]; readonly oneOf?: ReadonlyArray<{ readonly type?: string }> }
  >;
  readonly examples: ReadonlyArray<Record<string, unknown>>;
};
