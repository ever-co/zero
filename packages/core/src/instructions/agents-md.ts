/**
 * @ever-zero/core · instructions/agents-md.ts — the unified, sectioned `AGENTS.md` parser (041-agent-instructions; FR-003/FR-004/FR-010).
 *
 * Parses ONE `AGENTS.md` into routed `AgentsSection`s (agent vs repo-tooling) with the richer 041
 * model: the fenced-marker opt-in (`<!-- ever:agent -->` … `<!-- /ever:agent -->`, HIGHEST
 * precedence), recognized-heading routing (case-insensitive), `routedBy` provenance, and per-section
 * role mapping (`as`). ADDITIVE over the 036 `splitAgentsMd`/`assemblyOrder` helpers in
 * `../onramp/layout/conventions.ts` — it does NOT remove or alter them (the existing
 * `test/layout/agents-md-sectioned.test.ts` stays green). PURE over the TEXT: the fs read that
 * supplies the text is the kernel's job (Principle 8).
 *
 * NATIVE spec => GENERIC phrasing only. The recognized-heading vocabulary + the fence delimiters are
 * swappable constants from the vendored contract; the closed final title set is an open
 * [NEEDS CLARIFICATION] routed to Governance (T032).
 *
 * TODO(T032) [NEEDS CLARIFICATION — route to Governance] the recognized `AGENTS.md` section-heading
 * vocabulary (`AGENT_SECTION_HEADINGS`) and the fence spelling (`AGENT_FENCE_OPEN/CLOSE`) are interim
 * editorial defaults from the vendored contract; the final closed title set is unratified. Both are
 * swappable constants so widening them needs no shape change. Linked to plan "Complexity & Risks".
 */

import {
  AGENT_FENCE_CLOSE,
  AGENT_FENCE_OPEN,
  AGENT_SECTION_HEADINGS,
  type AgentsDocument,
  type AgentsDocumentParser,
  type AgentsSection,
  type InstructionRole,
} from "./contract.js";

/** A recognized heading routes to an agent role; map a few headings to a richer role than 'fallback'. */
const HEADING_ROLE: Readonly<Record<string, InstructionRole>> = {
  identity: "identity",
  persona: "identity",
  rules: "rules",
  duties: "duties",
};

/** Is this heading text one of the recognized agent-facing headings (case-insensitive)? */
function isRecognizedHeading(headingText: string): boolean {
  const lower = headingText.trim().toLowerCase();
  return AGENT_SECTION_HEADINGS.some((h) => h.toLowerCase() === lower);
}

/** The richer instruction role a recognized agent heading feeds (default 'fallback'). */
function roleForHeading(headingText: string): InstructionRole {
  return HEADING_ROLE[headingText.trim().toLowerCase()] ?? "fallback";
}

/**
 * Parse a single unified `AGENTS.md` body into routed sections (FR-003). PURE over `content`.
 *
 * Algorithm (deterministic, single pass):
 *  - A fenced region (`<!-- ever:agent -->` … `<!-- /ever:agent -->`) is ALWAYS an 'agent' section,
 *    `routedBy: 'fenced-marker'` — the highest-precedence opt-in. Fence delimiters are not carried
 *    into the routed body.
 *  - Otherwise sections are split on Markdown ATX headings; a heading in the recognized set routes
 *    'agent' (`routedBy: 'recognized-heading'`), everything else defaults to 'tooling'
 *    (`routedBy: 'default'`, conservative — D5).
 *  - Empty (whitespace-only) sections are dropped.
 */
export function parseAgentsDocument(path: string, content: string): AgentsDocument {
  const sections: AgentsSection[] = [];

  const pushHeadingSection = (heading: string, bodyLines: readonly string[]): void => {
    const body = bodyLines.join("\n").trim();
    if (body.length === 0 && heading.length === 0) return;
    const recognized = heading.length > 0 && isRecognizedHeading(heading);
    if (recognized) {
      sections.push({
        heading,
        body,
        route: "agent",
        routedBy: "recognized-heading",
        as: roleForHeading(heading),
      });
    } else {
      sections.push({ heading, body, route: "tooling", routedBy: "default" });
    }
  };

  const lines = content.split(/\r?\n/);
  let heading = "";
  let buffer: string[] = [];
  let inFence = false;
  let fenceBuffer: string[] = [];

  const flushHeading = (): void => {
    pushHeadingSection(heading, buffer);
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!inFence && trimmed === AGENT_FENCE_OPEN) {
      // close the current heading section first, then open a fenced agent region
      flushHeading();
      heading = "";
      inFence = true;
      fenceBuffer = [];
      continue;
    }
    if (inFence && trimmed === AGENT_FENCE_CLOSE) {
      const body = fenceBuffer.join("\n").trim();
      if (body.length > 0) {
        sections.push({
          heading: "",
          body,
          route: "agent",
          routedBy: "fenced-marker",
          as: "fallback",
        });
      }
      inFence = false;
      fenceBuffer = [];
      continue;
    }
    if (inFence) {
      fenceBuffer.push(line);
      continue;
    }

    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) {
      flushHeading();
      heading = (m[2] ?? "").trim();
      continue;
    }
    buffer.push(line);
  }
  // an unterminated fence is treated as an agent region too (opt-in is sticky)
  if (inFence) {
    const body = fenceBuffer.join("\n").trim();
    if (body.length > 0) {
      sections.push({ heading: "", body, route: "agent", routedBy: "fenced-marker", as: "fallback" });
    }
  } else {
    flushHeading();
  }

  const frozen = Object.freeze(sections.map((s) => Object.freeze(s))) as readonly AgentsSection[];
  return Object.freeze({
    path,
    sections: frozen,
    hasAgentSections: frozen.some((s) => s.route === "agent"),
  });
}

/**
 * A {@link AgentsDocumentParser} bound to an injected reader. The kernel supplies a `node:fs`-backed
 * reader at boot; `parse(path)` reads + delegates to the pure {@link parseAgentsDocument}. Keeps the
 * core IO-free while satisfying the contract's `parse(path): Promise<AgentsDocument>` shape.
 */
export function createAgentsDocumentParser(
  readBody: (path: string) => Promise<string>,
): AgentsDocumentParser {
  return {
    async parse(path: string): Promise<AgentsDocument> {
      return parseAgentsDocument(path, await readBody(path));
    },
  };
}
