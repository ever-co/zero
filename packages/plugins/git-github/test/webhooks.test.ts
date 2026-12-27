/**
 * Webhook signature verification BEFORE acting (FR-010, NFR-008, AC-6).
 *
 * GitHub signs each delivery `X-Hub-Signature-256: sha256=<hex hmac>` over the EXACT body keyed by
 * the per-repo secret. `verifyGitHubWebhook` returns true ONLY on an exact match, and never throws
 * on a bad payload — the caller's reject path is a plain boolean.
 *
 * We compute the real expected signature with node:crypto (the same primitive the impl uses) so
 * the test exercises the genuine HMAC path, not a re-implementation.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  verifyGitHubWebhook,
  GITHUB_SIGNATURE_HEADER,
  GITHUB_SIGNATURE_SCHEME,
} from '../src/webhooks.js';

const SECRET = 'shhh-webhook-secret';

function sign(body: Uint8Array, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

const body = new TextEncoder().encode('{"action":"opened"}');

describe('verifyGitHubWebhook (FR-010, AC-6)', () => {
  it('returns true for a correctly signed payload', () => {
    const headers = { 'x-hub-signature-256': sign(body) };
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(true);
  });

  it('matches the signature header case-insensitively (HTTP headers are case-insensitive)', () => {
    const headers = { 'X-Hub-Signature-256': sign(body) };
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(true);
  });

  it('rejects a TAMPERED body (signature no longer matches)', () => {
    const headers = { 'x-hub-signature-256': sign(body) };
    const tampered = new TextEncoder().encode('{"action":"closed"}');
    expect(verifyGitHubWebhook(headers, tampered, SECRET)).toBe(false);
  });

  it('rejects when signed with the WRONG secret', () => {
    const headers = { 'x-hub-signature-256': sign(body, 'attacker-secret') };
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(false);
  });

  it('rejects a missing signature header (→ reject, never act)', () => {
    expect(verifyGitHubWebhook({}, body, SECRET)).toBe(false);
  });

  it('rejects a malformed header that lacks the sha256= scheme', () => {
    const headers = { 'x-hub-signature-256': 'deadbeef' };
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(false);
  });

  it('rejects when no secret is configured (cannot verify ⇒ reject)', () => {
    const headers = { 'x-hub-signature-256': sign(body) };
    expect(verifyGitHubWebhook(headers, body, '')).toBe(false);
  });

  it('does not throw on any malformed input — returns a boolean', () => {
    expect(() => verifyGitHubWebhook({ 'x-hub-signature-256': 'sha256=zz' }, body, SECRET)).not.toThrow();
    expect(verifyGitHubWebhook({ 'x-hub-signature-256': 'sha256=zz' }, body, SECRET)).toBe(false);
  });

  // ── hardening (NFR-008): strict shape gate before the timing-safe compare ──

  it('rejects a NON-HEX signature without throwing (gated before timingSafeEqual)', () => {
    const headers = { 'x-hub-signature-256': `sha256=${'z'.repeat(64)}` };
    expect(() => verifyGitHubWebhook(headers, body, SECRET)).not.toThrow();
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(false);
  });

  it('rejects a WRONG-LENGTH (too short / too long) hex signature', () => {
    const valid = sign(body).slice(GITHUB_SIGNATURE_SCHEME.length);
    expect(verifyGitHubWebhook({ 'x-hub-signature-256': `sha256=${valid.slice(0, 63)}` }, body, SECRET)).toBe(false);
    expect(verifyGitHubWebhook({ 'x-hub-signature-256': `sha256=${valid}ab` }, body, SECRET)).toBe(false);
  });

  it('accepts an UPPER-CASE hex digest (hex is case-insensitive)', () => {
    const lower = sign(body).slice(GITHUB_SIGNATURE_SCHEME.length);
    const headers = { 'x-hub-signature-256': `sha256=${lower.toUpperCase()}` };
    expect(verifyGitHubWebhook(headers, body, SECRET)).toBe(true);
  });

  it('verifies a body passed as a Buffer (a Uint8Array subclass) identically', () => {
    const buf = Buffer.from('{"action":"opened"}', 'utf8');
    const sig = `sha256=${createHmac('sha256', SECRET).update(buf).digest('hex')}`;
    expect(verifyGitHubWebhook({ 'x-hub-signature-256': sig }, buf, SECRET)).toBe(true);
  });

  it('exposes the header name + scheme as stable public constants', () => {
    expect(GITHUB_SIGNATURE_HEADER).toBe('x-hub-signature-256');
    expect(GITHUB_SIGNATURE_SCHEME).toBe('sha256=');
  });
});
