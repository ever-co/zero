/**
 * external-ui-ssrf.test.ts — the SSRF guard for external-URL `ui://` fetches (governance).
 *
 * Exercises the real address math + the injected DNS-resolver seam (creds-free, no network): only
 * http(s) schemes are allowed; a host that resolves to ANY private/internal/loopback/link-local/
 * metadata address is rejected (DNS-rebinding backstop); literal private IPs are blocked directly;
 * resolve failures fail closed. Constitution Principle 5, NFR-003. research.md D7.
 */
import { describe, expect, it } from 'vitest';
import {
  assertSafeFetchUrl,
  isBlockedAddress,
  SsrfBlockedError,
  type HostResolver,
  type ResolvedAddress,
} from '../src/external-ui/ssrf-guard.js';

/** A fake resolver that maps a host to fixed addresses (no DNS, no network). */
function fakeResolver(map: Record<string, readonly ResolvedAddress[]>): HostResolver {
  return async (host: string) => map[host] ?? [];
}

const PUBLIC_V4: readonly ResolvedAddress[] = [{ address: '93.184.216.34', family: 4 }];

describe('SSRF guard — address classification (isBlockedAddress)', () => {
  it('blocks loopback / private / link-local / metadata IPv4 ranges (NFR-003)', () => {
    for (const ip of [
      '127.0.0.1',
      '127.1.2.3',
      '10.0.0.1',
      '10.255.255.255',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '192.168.1.1',
      '169.254.0.1',
      '169.254.169.254', // cloud metadata
      '0.0.0.0',
      '100.64.0.1', // CGNAT
      '198.18.0.1', // benchmarking
      '224.0.0.1', // multicast
      '255.255.255.255', // broadcast
    ]) {
      expect(isBlockedAddress(ip), `${ip} must be blocked`).toBe(true);
    }
  });

  it('permits ordinary public unicast IPv4 (e.g. 93.184.216.34, 8.8.8.8)', () => {
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
    expect(isBlockedAddress('172.15.0.1')).toBe(false); // just outside 172.16/12
    expect(isBlockedAddress('172.32.0.1')).toBe(false); // just outside 172.16/12
  });

  it('blocks loopback / unique-local / link-local / mapped-private IPv6', () => {
    for (const ip of [
      '::1', // loopback
      '::', // unspecified
      'fc00::1', // unique-local
      'fd12:3456::1', // unique-local
      'fe80::1', // link-local
      '::ffff:127.0.0.1', // IPv4-mapped loopback
      '::ffff:169.254.169.254', // IPv4-mapped metadata
      '::ffff:10.0.0.1', // IPv4-mapped private
    ]) {
      expect(isBlockedAddress(ip), `${ip} must be blocked`).toBe(true);
    }
  });

  it('permits public IPv6 (global unicast)', () => {
    expect(isBlockedAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
    expect(isBlockedAddress('2001:4860:4860::8888')).toBe(false);
  });

  it('fails closed on an unparseable literal (treated as unsafe)', () => {
    expect(isBlockedAddress('not-an-ip')).toBe(true);
    expect(isBlockedAddress('999.999.999.999')).toBe(true);
  });
});

describe('SSRF guard — assertSafeFetchUrl (scheme + resolve)', () => {
  it('allows an http(s) URL whose host resolves to a public address', async () => {
    const url = await assertSafeFetchUrl(
      'https://cdn.example.com/app.html',
      fakeResolver({ 'cdn.example.com': PUBLIC_V4 }),
    );
    expect(url.hostname).toBe('cdn.example.com');
  });

  it('rejects a non-http(s) scheme (file:, gopher:, data:) — Principle 5', async () => {
    for (const bad of ['file:///etc/passwd', 'gopher://x/', 'data:text/html,<h1>x']) {
      await expect(assertSafeFetchUrl(bad, fakeResolver({}))).rejects.toMatchObject({
        name: 'SsrfBlockedError',
        reason: 'scheme-not-allowed',
      });
    }
  });

  it('rejects an allowlisted-looking host that RESOLVES to a private IP (DNS rebinding)', async () => {
    // The host string is innocuous, but DNS points it at an internal address — the IP guard backstops.
    await expect(
      assertSafeFetchUrl(
        'https://app.example.com/x',
        fakeResolver({ 'app.example.com': [{ address: '10.0.0.5', family: 4 }] }),
      ),
    ).rejects.toMatchObject({ name: 'SsrfBlockedError', reason: 'private-address' });
  });

  it('rejects when ANY of several resolved addresses is private (mixed records)', async () => {
    await expect(
      assertSafeFetchUrl(
        'https://app.example.com/x',
        fakeResolver({
          'app.example.com': [
            { address: '93.184.216.34', family: 4 },
            { address: '127.0.0.1', family: 4 }, // one poisoned record is enough to reject
          ],
        }),
      ),
    ).rejects.toMatchObject({ reason: 'private-address' });
  });

  it('rejects a URL whose host is the metadata IP literal directly (no resolver needed)', async () => {
    await expect(
      assertSafeFetchUrl('http://169.254.169.254/latest/meta-data/', fakeResolver({})),
    ).rejects.toMatchObject({ reason: 'private-address' });
  });

  it('rejects localhost (resolves to loopback)', async () => {
    await expect(
      assertSafeFetchUrl(
        'http://localhost:8080/x',
        fakeResolver({ localhost: [{ address: '127.0.0.1', family: 4 }] }),
      ),
    ).rejects.toMatchObject({ reason: 'private-address' });
  });

  it('fails closed when the host resolves to NO addresses', async () => {
    await expect(
      assertSafeFetchUrl('https://ghost.example.com/x', fakeResolver({})),
    ).rejects.toMatchObject({ reason: 'resolve-failed' });
  });

  it('fails closed when the resolver throws', async () => {
    const throwing: HostResolver = async () => {
      throw new Error('ENOTFOUND');
    };
    await expect(
      assertSafeFetchUrl('https://x.example.com/x', throwing),
    ).rejects.toMatchObject({ reason: 'resolve-failed' });
  });

  it('rejects a malformed URL', async () => {
    await expect(assertSafeFetchUrl('not a url', fakeResolver({}))).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  it('allows a public IPv4 literal host directly', async () => {
    const url = await assertSafeFetchUrl('https://93.184.216.34/x', fakeResolver({}));
    expect(url.hostname).toBe('93.184.216.34');
  });
});
