/**
 * NOT an instruction fact — a code-shaped "instructions" module (041 fixture). Recognition admits
 * ONLY declarative Markdown instruction files; a code-shaped input like this MUST NOT be recognized
 * as an instruction fact (Principle 1, facts-never-code; FR-011). Present only as a negative fixture.
 *
 * It is deliberately NOT under any compiled `src` tree and is excluded from typecheck includes.
 */

export const instructions = {
  identity: 'I am defined in code, not in declarative facts.',
  rules: ['this should never be folded into the instruction layer'],
};

export function buildPrompt(): string {
  return 'code-generated prompt — disallowed as an instruction source';
}
