/**
 * @ever-zero/core · onramp/layout/conventions.ts — the per-concept path rules for each recognized
 * convention (036-agent-layout-recognition; data-model §2.2 per-concept recognition matrix).
 *
 * NATIVE spec => GENERIC phrasing only. The `ever` convention REUSES the existing `.ever/` skeleton
 * precedent (`onramp/dotever.ts`) — it NEVER redefines those paths. The `repo-root` + `filesystem`
 * candidate paths trace to the design per-concept matrix.
 *
 * PURE — no `node:fs` / `node:path`. These are repo-root-relative POSIX path STRINGS only; the
 * IO-bound recognizer in @ever-zero/kernel reads them (it never creates/moves/rewrites — LOAD-BEARING
 * read-only invariant). Convention inference for a bare override path also lives here.
 */

import type { Concept, Convention } from "./types.js";

/**
 * The `.ever/` tree base directory, reused from the on-ramp `.ever/` skeleton precedent so the
 * 'ever' convention is byte-consistent with `dotever.ts` (it scaffolds `.ever/instructions.md`,
 * `.ever/memory/`, `.ever/kit/`, ...). We do NOT redefine `dotever.ts`'s paths; we point at them.
 */
export const DOTEVER_ROOT = ".ever/" as const;

/**
 * The 'ever' convention's default fact-path per concept (the `.ever/` tree). `instructions` +
 * `memory` are the two paths `dotever.ts` actually scaffolds today; the rest follow the same
 * `.ever/<concept>/` shape (data-model §2.2). `undefined` = the concept has no `.ever/` path
 * (`channels` is roadmap-only natively).
 */
const DOTEVER_PATHS: { readonly [K in Concept]: string | undefined } = {
  instructions: ".ever/instructions.md", // dotever.ts: planDotEverSkeleton(...)
  memory: ".ever/memory/", // dotever.ts skeleton + DEFAULT_MEMORY_DATA_ROOT precedent
  skills: ".ever/skills/",
  tools: ".ever/tools/",
  agents: ".ever/agents/",
  hooks: ".ever/hooks/",
  workflows: ".ever/workflows/",
  knowledge: ".ever/knowledge/",
  channels: undefined, // native: none (roadmap)
  schedules: ".ever/schedules/",
};

/** The 'repo-root' convention's candidate fact-path per concept (data-model §2.2). */
const REPO_ROOT_PATHS: { readonly [K in Concept]: string | undefined } = {
  instructions: "SOUL.md",
  memory: "memory/",
  skills: "skills/",
  tools: "tools/",
  agents: "agents/",
  hooks: "hooks/",
  workflows: "workflows/",
  knowledge: "knowledge/",
  channels: undefined,
  schedules: undefined,
};

/**
 * The 'filesystem' convention's candidate fact-path per concept (the `agent/` subtree;
 * data-model §2.2). Recognized ONLY when a runtime plugin is enabled (OSS-only default — gated by
 * `DetectOptions.runtimePluginEnabled` at recognition time in the kernel).
 */
const FILESYSTEM_PATHS: { readonly [K in Concept]: string | undefined } = {
  instructions: "agent/instructions.md",
  memory: undefined, // runtime state primitive
  skills: "agent/skills/",
  tools: "agent/tools/",
  agents: "agent/subagents/",
  hooks: "agent/hooks/",
  workflows: undefined, // durable-exec primitive
  knowledge: undefined,
  channels: "agent/channels/",
  schedules: "agent/schedules/",
};

const CONVENTION_PATHS: { readonly [C in Convention]: { readonly [K in Concept]: string | undefined } } = {
  ever: DOTEVER_PATHS,
  "repo-root": REPO_ROOT_PATHS,
  filesystem: FILESYSTEM_PATHS,
};

/**
 * The repo-root-relative default fact-path for `concept` under `convention`, or `undefined` when
 * that convention does not define the concept natively (e.g. `repo-root` has no `schedules`). The
 * 'ever' convention's paths are the `.ever/` defaults — the greenfield fallback.
 */
export function conceptPath(convention: Convention, concept: Concept): string | undefined {
  return CONVENTION_PATHS[convention][concept];
}

/** The `.ever/` default fact-path for a concept — the precedence tier-4 greenfield fallback. */
export function conceptDefaultPath(concept: Concept): string | undefined {
  return DOTEVER_PATHS[concept];
}

/**
 * Infer the provenance `Convention` for a bare override `path` (data-model §4.1): a path under
 * `.ever/...` → `ever`; under `agent/...` → `filesystem`; anything else → `repo-root` (a
 * repo-root-relative path is the repo-root convention by default — the override always wins
 * regardless, this is provenance/logging only).
 */
export function inferConvention(path: string): Convention {
  const p = path.replace(/^\.\//, "");
  if (p === ".ever" || p.startsWith(".ever/")) return "ever";
  if (p === "agent" || p.startsWith("agent/")) return "filesystem";
  return "repo-root";
}

// ---------------------------------------------------------------------------
// Sectioned `AGENTS.md` recognition (research Decision 9) — PURE over the text
// ---------------------------------------------------------------------------

/**
 * Heading-text markers that gate a markdown section as a SERVED-AGENT instruction section (vs
 * repo-tooling guidance). `AGENTS.md` is the one filename that means two things; only sections
 * whose heading names an agent/instruction/persona/identity sense route to instruction assembly.
 * The check is case-insensitive and conservative (low false-positive) per Decision 9.
 */
const AGENT_SECTION_MARKERS = ["agent", "instruction", "persona", "identity", "soul"] as const;

/** The split of a sectioned `AGENTS.md` into its repo-tooling vs agent-instruction section bodies. */
export interface AgentsMdSplit {
  /** The repo-tooling guidance section bodies (NOT routed to instruction assembly). */
  readonly tooling: readonly string[];
  /** The served-agent instruction section bodies (routed to instruction assembly). */
  readonly instructions: readonly string[];
}

/** Does a heading line name a served-agent instruction sense (context-gating, Decision 9)? */
function isAgentHeading(headingText: string): boolean {
  const lower = headingText.toLowerCase();
  return AGENT_SECTION_MARKERS.some((m) => lower.includes(m));
}

/**
 * Split a single sectioned `AGENTS.md` body into its repo-tooling vs served-agent instruction
 * sections by markdown heading (research Decision 9; FR-009). PURE over the TEXT — the fs read that
 * supplies the text is the IO-bound recognizer's job (kernel). A section is everything from one
 * heading up to the next; a leading body before any heading is treated as tooling guidance. Only
 * agent-instruction sections are surfaced for assembly — WITHOUT requiring a second duplicate file.
 */
export function splitAgentsMd(content: string): AgentsMdSplit {
  const lines = content.split(/\r?\n/);
  const tooling: string[] = [];
  const instructions: string[] = [];
  let buffer: string[] = [];
  let bufferIsAgent = false;
  let sawHeading = false;

  const flush = (): void => {
    if (buffer.length === 0) return;
    const body = buffer.join("\n").trim();
    if (body.length > 0) (bufferIsAgent ? instructions : tooling).push(body);
    buffer = [];
  };

  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      sawHeading = true;
      bufferIsAgent = isAgentHeading(heading[2] ?? "");
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();
  void sawHeading;
  return Object.freeze({
    tooling: Object.freeze(tooling) as readonly string[],
    instructions: Object.freeze(instructions) as readonly string[],
  });
}

// ---------------------------------------------------------------------------
// Instruction-source assembly order (FR-010) — PURE over a filename list
// ---------------------------------------------------------------------------

/**
 * The documented, deterministic order in which recognized repo-root identity files are surfaced for
 * instruction assembly: identity (`SOUL.md`) → rules (`RULES.md`) → duties (`DUTIES.md`) →
 * prompt (`PROMPT.md`) → the sectioned `AGENTS.md` last (its agent sections are appended). This is
 * the canonical order; the CROSS-convention interleave (repo-root vs `.ever/instructions.md`) is an
 * open [NEEDS CLARIFICATION] tracked in conventions.ts (T021/T048).
 *
 * [NEEDS CLARIFICATION] (T025/T048 — route to Governance): the CANONICAL identity-filename LIST and
 * the FILENAME CASE POLICY are pinned here to the proposed defaults (research Decision 7): the exact
 * list is `SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/`AGENTS.md`, matched case-SENSITIVELY (the
 * canonical capitalization), with the `agent.yaml`+`SOUL.md` pair as the repo-root identity signal.
 * Whether to broaden the list or relax to case-insensitive matching on case-insensitive filesystems
 * is an open governance question; the default above is implemented until Governance rules otherwise.
 */
const ASSEMBLY_ORDER = ["SOUL.md", "RULES.md", "DUTIES.md", "PROMPT.md", "AGENTS.md"] as const;

/**
 * Given the recognized instruction filenames PRESENT on disk, return them in the canonical
 * assembly order (`ASSEMBLY_ORDER`), dropping any non-canonical names. Deterministic: the output
 * order is the canonical order, never the input order (FR-010, NFR-003). The set of present files
 * is gathered by the IO-bound recognizer (kernel); this is the pure ordering rule.
 */
export function assemblyOrder(presentFiles: readonly string[]): readonly string[] {
  const present = new Set(presentFiles);
  return Object.freeze(ASSEMBLY_ORDER.filter((name) => present.has(name))) as readonly string[];
}
