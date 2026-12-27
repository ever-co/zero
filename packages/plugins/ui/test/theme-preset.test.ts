import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  fileURLToPath(new URL('../src/theme/tailwind-theme.css', import.meta.url)),
  'utf8',
);

describe('tailwind preset', () => {
  it('wires tailwind v4 + tokens + dark variant + geist', () => {
    expect(css).toContain('@import "tailwindcss"');
    expect(css).toContain('./tokens.css');
    expect(css).toMatch(/@custom-variant dark/);
    expect(css).toContain('@theme inline');
    expect(css).toContain('--color-primary: var(--primary)');
    expect(css).toContain('--font-sans: var(--font-geist-sans)');
  });
});
