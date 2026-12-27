/**
 * 037 materialize engine — step 3a STRATEGY: the per-artifact generation-MODE decision (T026).
 * @ever-zero/runtime · packages/runtime/src/materialize/strategy.ts
 *
 * Role: `decideStrategy(descriptor, facts)` resolves the descriptor's `generatorHint` into the ONE
 * mode the engine will actually run — `copy` | `deterministic` | `ai`. This is one engine's MODE
 * SELECTION, never a second codegen engine (FR-007): the very same engine renders the web, scaffolds
 * deterministically, and copies skills. The binding rules (data-model §4 / §5):
 *
 *   - `copy`  — a portable SKILL.md (`skill-copy`): byte-for-byte, may NEVER upgrade to ai/det. A
 *               `copy` HINT or a `skill-copy` KIND both pin copy (hard zero-translation).
 *   - `deterministic` — a 1:1 fact→artifact map exists: an export-adapter artifact (which emits ONLY
 *               deterministic/copy, never ai — FR-026), an agent scaffold, a channel, instructions,
 *               a sandbox/schedule module, OR a tool that carries a CONCRETE impl fact. No model call.
 *   - `ai`    — no 1:1 map: a declarative tool YAML / 0-chat-learned tool with NO body → a typed
 *               module via the consumed AgentProvider.
 *
 * An `ai` HINT MAY downgrade to `deterministic` (a concrete impl was found); a `copy` HINT/KIND may
 * NEVER upgrade. Pure + total — no IO, no vendor (CON-001). Makes T009 green.
 */

import { factBundleKey, type ArtifactDescriptor, type FactBundle, type GeneratorHint } from "@ever-zero/core";

/** Kinds that an EXPORT-adapter target emits — these may emit ONLY deterministic/copy (FR-026). */
const EXPORT_KINDS = new Set(["framework-prompt"]);

/** Kinds with a built-in 1:1 fact→artifact map (the deterministic floor — no model call). */
const DETERMINISTIC_KINDS = new Set([
  "agent-entry",
  "channel-module",
  "schedule-module",
  "sandbox-module",
  "instructions",
  "route-handler",
  "framework-prompt",
]);

/**
 * Detect whether a tool fact carries a CONCRETE impl body (so the engine can DOWNGRADE an `ai` hint
 * to `deterministic` — a 1:1 map exists). A declarative tool YAML with no body has no `impl`/body
 * marker; a learned/concrete tool record does. Read off the NORMALIZED fact bytes the gather step
 * produced (the seam carries no parser — a presence check on the canonical text, never execution).
 */
function toolHasConcreteImpl(descriptor: ArtifactDescriptor, facts: FactBundle): boolean {
  const decoder = new TextDecoder();
  for (const ref of descriptor.sourceFacts) {
    if (ref.source !== "tool") continue;
    const entry = facts.entries.get(factBundleKey(ref));
    if (!entry) continue;
    const text = decoder.decode(entry.bytes);
    // A concrete impl is signalled by an `impl:`/`body:`/`code:` block or a `=>`/`function` body.
    if (/^\s*(impl|body|code)\s*:/m.test(text) || /=>|function\s/.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the descriptor's hint into the ONE generation mode the engine will run. Pure + total.
 *
 * @param descriptor the work-list unit (its `kind` + `generatorHint` + `sourceFacts`)
 * @param facts      the gathered facts (consulted only to detect a concrete tool impl for downgrade)
 */
export function decideStrategy(descriptor: ArtifactDescriptor, facts: FactBundle): GeneratorHint {
  // 1) `copy` is a HARD floor: a copy KIND or a copy HINT pins copy and may NEVER upgrade.
  if (descriptor.kind === "skill-copy" || descriptor.generatorHint === "copy") {
    return "copy";
  }

  // 2) An EXPORT-adapter artifact emits ONLY deterministic/copy — never ai (FR-026). Even an `ai`
  //    hint on an export kind resolves to deterministic (the export target has no AI path).
  if (EXPORT_KINDS.has(descriptor.kind)) {
    return "deterministic";
  }

  // 3) A kind with a built-in 1:1 map is deterministic regardless of an over-eager `ai` hint.
  if (DETERMINISTIC_KINDS.has(descriptor.kind)) {
    return "deterministic";
  }

  // 4) Tool modules: an `ai` hint DOWNGRADES to deterministic when a concrete impl fact exists.
  if (descriptor.generatorHint === "ai") {
    return toolHasConcreteImpl(descriptor, facts) ? "deterministic" : "ai";
  }

  // 5) A `deterministic` hint stays deterministic.
  return descriptor.generatorHint;
}
