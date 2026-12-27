/**
 * @ever-zero/kernel — same-trust-boundary guard (FR-018, NFR-004; §33, Principle 6; T047).
 *
 * FR-018: anything a plugin causes to be rendered or run MUST be subject to the same
 * validation + sandbox guarantees as model output — a plugin may WIDEN what a site can
 * do, but MUST NOT open a render/exec bypass around the policy gate. Principle 6 ("no
 * iframes ever") is the load-bearing case: an iframe would let a contribution escape the
 * gate. This test asserts that guarantee at the SOURCE-SURFACE level for the two packages
 * that define what a plugin can express: `@ever-zero/kernel` (the lifecycle/registry substrate)
 * and `@ever-zero/plugin` (the authoring contract). It statically scans their `src/` trees for
 * any iframe/`srcdoc`/render-exec escape, and — because `@ever-zero/plugin` owns the frozen
 * execution-placement floor (FR-038) — it also imports that floor and asserts an iframe is
 * not representable as a client boundary and the floor's invariants hold at runtime.
 *
 * This is the cross-feature guard T047 scopes to this file (a stub toward 016-policy-gate):
 * the substantive gate lives downstream, but the surface here must never MINT an escape.
 *
 * @ever-zero/kernel · packages/kernel/test/trust-boundary.test.ts
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLACEMENT_FLOOR, definePlacementOptIn } from '@ever-zero/plugin';

const HERE = dirname(fileURLToPath(import.meta.url));
const KERNEL_SRC = join(HERE, '..', 'src');
const PLUGIN_SRC = join(HERE, '..', '..', 'plugin', 'src');

/** Recursively collect every .ts file under a directory. */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/**
 * Strip line + block comments so a doc-block that NAMES a forbidden escape (this very file
 * mentions "iframe" in prose, as does placement.ts explaining the no-iframe rule) is not a
 * false positive. The guard is about what the surface can DO, not what its docs describe.
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

const KERNEL_FILES = collectTsFiles(KERNEL_SRC);
const PLUGIN_FILES = collectTsFiles(PLUGIN_SRC);
const ALL_FILES = [...KERNEL_FILES, ...PLUGIN_FILES];

describe('FR-018 / NFR-004 · Principle 6: kernel/plugin surface opens no render/exec bypass', () => {
  it('collects both src trees to scan (sanity)', () => {
    expect(KERNEL_FILES.length).toBeGreaterThan(5);
    expect(PLUGIN_FILES.length).toBeGreaterThan(3);
  });

  // The kernel/plugin surface is pure typed lifecycle + authoring machinery — it never
  // constructs DOM, never evaluates a string, never opens an iframe. Any of these tokens
  // in code (not comments) would be a smell that a bypass is being minted here.
  // NOTE: these match iframe/exec CONSTRUCTION, not the mere word "iframe" — the
  // placement surface legitimately NAMES iframes in error-message string literals while
  // REJECTING them (e.g. "an iframe profile is forbidden"). A guard that tripped on the
  // word would fire on the very code enforcing the rule. So we match an actual `<iframe`
  // element, a `createElement('iframe')` construction, `srcdoc`, and DOM/eval sinks.
  const ESCAPES: Array<{ label: string; re: RegExp }> = [
    { label: '<iframe> element construction (Principle 6 — no iframes ever)', re: /<\s*iframe|createElement\s*\(\s*["'`]iframe/i },
    { label: 'iframe srcdoc render bypass', re: /srcdoc/i },
    { label: 'eval(...) dynamic code execution', re: /\beval\s*\(/ },
    { label: 'new Function(...) dynamic code execution', re: /new\s+Function\s*\(/ },
    { label: 'document.write render bypass', re: /document\s*\.\s*write\b/ },
    { label: 'dangerouslySetInnerHTML / innerHTML sink', re: /dangerouslySetInnerHTML|\.innerHTML\b/ },
  ];

  it('no kernel/plugin source (comments stripped) contains a render/exec escape', () => {
    const offenders: string[] = [];
    for (const file of ALL_FILES) {
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const { label, re } of ESCAPES) {
        if (re.test(code)) offenders.push(`${file}: ${label}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('FR-018 / FR-038: an iframe is not representable as a client boundary', () => {
  it('the placement floor pins the no-iframe + gate-before-exec invariants at runtime', () => {
    // The frozen floor a plugin authoring a profile MUST reuse — proof the invariants are live.
    expect(PLACEMENT_FLOOR.noIframeEver).toBe(true);
    expect(PLACEMENT_FLOOR.gateBeforeExecution).toBe(true);
    expect(PLACEMENT_FLOOR.noClientExecOfUnclearedOutput).toBe(true);
    expect(Object.isFrozen(PLACEMENT_FLOOR)).toBe(true);
  });

  it('definePlacementOptIn rejects an iframe execution profile a plugin might try to mint', () => {
    // A well-formed opt-in passes unchanged — the helper is a validating identity.
    expect(
      definePlacementOptIn({
        placement: 'client',
        profile: 'strict',
        allowedExecutionProfiles: ['standard', 'sandbox-worker'],
      }),
    ).toBeDefined();

    // But a plugin cannot widen the site to run in an iframe: 'sandbox-iframe' is
    // intentionally NOT a representable ExecutionProfileName, so the validating helper
    // throws rather than letting the escape reach the decision (FR-017).
    expect(() =>
      definePlacementOptIn({
        placement: 'client',
        // @ts-expect-error 'sandbox-iframe' is intentionally NOT a representable profile.
        allowedExecutionProfiles: ['sandbox-iframe'],
      }),
    ).toThrow(/iframe/i);
  });
});
