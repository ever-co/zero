import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../src/theme/tokens.css', import.meta.url)), 'utf8');
// Tokens that change between light and dark modes (defined in both :root and .dark).
const REQUIRED = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--destructive',
  '--success',
  '--border',
  '--input',
  '--ring',
  '--sidebar',
  '--sidebar-foreground',
  '--sidebar-accent',
  '--sidebar-border',
];

// Mode-invariant tokens (defined once in :root only, matching stock shadcn / the Platform source).
const ROOT_ONLY = ['--radius'];

describe('theme tokens', () => {
  it('defines :root and .dark blocks', () => {
    expect(css).toMatch(/:root\s*\{/);
    expect(css).toMatch(/\.dark\s*\{/);
  });
  it('defines every required token in light and dark', () => {
    const root = css.slice(css.indexOf(':root'), css.indexOf('.dark'));
    const dark = css.slice(css.indexOf('.dark'));
    for (const v of REQUIRED) {
      expect(root, `light ${v}`).toContain(`${v}:`);
      expect(dark, `dark ${v}`).toContain(`${v}:`);
    }
  });
  it('defines mode-invariant tokens in :root', () => {
    const root = css.slice(css.indexOf(':root'), css.indexOf('.dark'));
    for (const v of ROOT_ONLY) {
      expect(root, `root ${v}`).toContain(`${v}:`);
    }
  });
});
