/**
 * external-ui-allowlist.test.ts — the host allowlist gate for external-URL `ui://` (governance).
 *
 * Default `[]` ⇒ NOTHING allowed (first-party-only, today's behaviour). Exact-host and `.suffix`
 * sub-domain matching; case-insensitive; no wildcard; apex not admitted by a `.suffix` entry; a
 * malformed URL is never allowed (fail-closed). Constitution Principle 5. research.md D7.
 */
import { describe, expect, it } from 'vitest';
import { isHostAllowed, isUrlHostAllowed } from '../src/external-ui/host-allowlist.js';

describe('external-UI host allowlist', () => {
  it('admits NOTHING by default (empty/undefined list) — first-party-only preserved', () => {
    expect(isHostAllowed('app.example.com', [])).toBe(false);
    expect(isHostAllowed('app.example.com', undefined)).toBe(false);
    expect(isUrlHostAllowed('https://app.example.com/x', [])).toBe(false);
  });

  it('admits an exact host match (case-insensitive, FQDN-tolerant)', () => {
    expect(isHostAllowed('app.example.com', ['app.example.com'])).toBe(true);
    expect(isHostAllowed('APP.Example.COM', ['app.example.com'])).toBe(true);
    expect(isHostAllowed('app.example.com.', ['app.example.com'])).toBe(true); // trailing FQDN dot
  });

  it('does NOT admit a different host or a look-alike', () => {
    expect(isHostAllowed('evil.com', ['app.example.com'])).toBe(false);
    expect(isHostAllowed('app.example.com.evil.com', ['app.example.com'])).toBe(false);
    expect(isHostAllowed('notapp.example.com', ['app.example.com'])).toBe(false);
  });

  it('a `.suffix` entry admits sub-domains but NOT the apex, and not a look-alike', () => {
    const list = ['.example.com'];
    expect(isHostAllowed('a.example.com', list)).toBe(true);
    expect(isHostAllowed('a.b.example.com', list)).toBe(true);
    expect(isHostAllowed('example.com', list)).toBe(false); // apex needs an exact entry
    expect(isHostAllowed('evil-example.com', list)).toBe(false); // suffix boundary respected
  });

  it('never honours a wildcard entry', () => {
    expect(isHostAllowed('anything.com', ['*'])).toBe(false);
    expect(isHostAllowed('anything.com', ['*.example.com'])).toBe(false);
    expect(isHostAllowed('a.example.com', ['*.example.com'])).toBe(false);
  });

  it('isUrlHostAllowed extracts the host and matches it; malformed URL ⇒ not allowed', () => {
    expect(isUrlHostAllowed('https://a.example.com/p?q=1', ['.example.com'])).toBe(true);
    expect(isUrlHostAllowed('https://other.com/x', ['.example.com'])).toBe(false);
    expect(isUrlHostAllowed('not a url', ['.example.com'])).toBe(false);
  });
});
