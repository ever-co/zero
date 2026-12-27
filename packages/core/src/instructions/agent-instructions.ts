/**
 * @ever-zero/core · instructions/agent-instructions.ts — the design-companion re-export
 * (041-agent-instructions). The vendored contract `instruction-files.ts` is the SINGLE authoritative
 * source (FR-012); this thin module re-exports it under the `agent-instructions` name that
 * data-model.md / quickstart.md reference, so both import styles resolve. No new surface is defined
 * here — the spec copy at `docs/specs/041-agent-instructions/contracts/instruction-files.ts` (mirrored
 * in ./contract.ts) is authoritative.
 *
 * NATIVE spec => GENERIC phrasing only.
 */

export * from './contract.js';
