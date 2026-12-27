/**
 * @ever-zero/proto-mcp-apps — the SSRF guard for external-URL `ui://` fetches (Principle 5, NFR-003).
 *
 * The external-URL capability lets a `ui://` resource reference a FOREIGN
 * URL whose HTML the server fetches. That makes the server an HTTP client driven by UNTRUSTED content
 * (Principle 5) — a classic SSRF surface. The host allowlist (`host-allowlist.ts`) gates WHICH hosts
 * may be named at all; THIS guard is the second, independent line of defence that backstops
 * DNS-rebinding and address-level SSRF:
 *
 *   1. scheme MUST be `http`/`https` — never `file:`, `gopher:`, `data:`, `blob:`, …;
 *   2. the resolved IP(s) MUST NOT be loopback / private (RFC 1918) / link-local / unique-local /
 *      unspecified / metadata (e.g. 169.254.169.254). Even an allowlisted HOST is rejected if it
 *      RESOLVES to such an address (DNS rebinding: the host string passes the allowlist but the A/AAAA
 *      record points inward).
 *
 * Determinism + creds-free: the DNS resolution is an INJECTED seam (`HostResolver`) — production wires
 * Node's `dns.lookup`; tests pass a fake. Nothing here opens a socket. Pure, dependency-free address
 * math so the same input always yields the same verdict.
 *
 * Spec: FR (025 external-URL governance), NFR-003 (fail-closed), §58. Constitution Principle 5
 * (untrusted content — never trust foreign-controlled addresses), Principle 6 (no-iframe, enforced
 * downstream by the sanitizer). research.md D7 "external-URL".
 */

/** The only URL schemes an external-UI fetch may use (Principle 5 — no `file:`/`gopher:`/…). */
const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

/**
 * A resolved address for a host: the literal IP text plus its family. Mirrors the shape Node's
 * `dns.lookup(host, { all: true })` yields (`{ address, family }`), so the production resolver is a
 * thin adapter and tests can hand-craft entries.
 */
export interface ResolvedAddress {
  /** The literal IP, e.g. `"93.184.216.34"` or `"2606:2800:220:1:248:1893:25c8:1946"`. */
  readonly address: string;
  /** IP family: `4` or `6`. */
  readonly family: 4 | 6;
}

/**
 * The DNS-resolution seam: map a hostname to its resolved IP addresses. INJECTED so the guard never
 * performs real network I/O implicitly (creds-free tests pass a fake; production wires `dns.lookup`).
 * Resolving to an EMPTY array MUST be treated as a failure to resolve (fail-closed) by the caller.
 */
export type HostResolver = (host: string) => Promise<readonly ResolvedAddress[]>;

/** Raised when a URL is rejected by the SSRF guard. Carries a stable `reason` for typed handling. */
export class SsrfBlockedError extends Error {
  constructor(
    readonly reason:
      | 'invalid-url'
      | 'scheme-not-allowed'
      | 'resolve-failed'
      | 'private-address',
    message: string,
  ) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

/** Parse a string to a URL, or `undefined` if it is not a valid absolute URL. */
function parseUrl(raw: string): URL | undefined {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

/**
 * Strip an IPv6 zone id (`%eth0`) and surrounding brackets so the literal can be parsed. `URL.hostname`
 * for an IPv6 host omits the brackets already, but a raw `dns.lookup` address never carries them; this
 * normalises both shapes to bare hextets.
 */
function normalizeIpLiteral(addr: string): string {
  let a = addr.trim();
  if (a.startsWith('[') && a.endsWith(']')) a = a.slice(1, -1);
  const zone = a.indexOf('%');
  if (zone !== -1) a = a.slice(0, zone);
  return a.toLowerCase();
}

/** Parse a dotted-quad IPv4 literal into its four octets, or `undefined` if it is not one. */
function parseIpv4(addr: string): readonly [number, number, number, number] | undefined {
  const parts = addr.split('.');
  if (parts.length !== 4) return undefined;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const n = Number(part);
    if (n < 0 || n > 255) return undefined;
    octets.push(n);
  }
  return octets as unknown as readonly [number, number, number, number];
}

/**
 * TRUE if an IPv4 address is private/internal/loopback/link-local/unspecified/metadata — anything an
 * external fetch MUST NOT be steered to (Principle 5, NFR-003):
 *   0.0.0.0/8 (this network / unspecified), 10.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8 (loopback),
 *   169.254.0.0/16 (link-local — incl. the 169.254.169.254 cloud-metadata IP), 172.16.0.0/12,
 *   192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15 (benchmarking), and 224.0.0.0/4 + 240.0.0.0/4
 *   (multicast / reserved). Public unicast addresses return FALSE.
 */
function isPrivateIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 — "this" network / unspecified
  if (a === 10) return true; // 10/8
  if (a === 127) return true; // 127/8 — loopback
  if (a === 169 && b === 254) return true; // 169.254/16 — link-local + 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0/24 — IETF protocol assignments
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 — CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 — benchmarking
  if (a >= 224) return true; // 224/4 multicast + 240/4 reserved (incl. 255.255.255.255 broadcast)
  return false;
}

/** Expand an IPv6 literal to its eight 16-bit hextets, or `undefined` if it is not a valid IPv6. */
function parseIpv6(addr: string): readonly number[] | undefined {
  // Reject anything with characters outside the IPv6 alphabet (hex digits, ':', and a trailing
  // embedded-IPv4 '.'). The split/`::` expansion below assumes a well-formed literal.
  if (!/^[0-9a-f:.]+$/.test(addr)) return undefined;

  // Handle an embedded IPv4 tail (e.g. `::ffff:192.168.0.1`): convert it to two hextets first.
  let head = addr;
  let tail: number[] = [];
  const lastColon = addr.lastIndexOf(':');
  const maybeV4 = addr.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const v4 = parseIpv4(maybeV4);
    if (!v4) return undefined;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    head = addr.slice(0, lastColon + 1); // keep the trailing ':' so the join logic sees the group
  }

  const doubleColon = head.indexOf('::');
  let groups: string[];
  if (doubleColon !== -1) {
    if (head.indexOf('::', doubleColon + 1) !== -1) return undefined; // only one `::` allowed
    const left = head.slice(0, doubleColon).split(':').filter((s) => s.length > 0);
    const right = head.slice(doubleColon + 2).split(':').filter((s) => s.length > 0);
    const fill = 8 - tail.length - left.length - right.length;
    if (fill < 0) return undefined;
    groups = [...left, ...Array<string>(fill).fill('0'), ...right];
  } else {
    groups = head.split(':').filter((s) => s.length > 0);
  }

  const hextets: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return undefined;
    hextets.push(parseInt(g, 16));
  }
  const all = [...hextets, ...tail];
  return all.length === 8 ? all : undefined;
}

/**
 * TRUE if an IPv6 address is loopback (`::1`), unspecified (`::`), unique-local (`fc00::/7`),
 * link-local (`fe80::/10`), or an IPv4-mapped/compatible address whose embedded v4 is private. Public
 * global-unicast addresses return FALSE.
 */
function isPrivateIpv6(hextets: readonly number[]): boolean {
  const [h0] = hextets;
  const allZeroButLast = hextets.slice(0, 7).every((h) => h === 0);
  if (allZeroButLast && (hextets[7] === 0 || hextets[7] === 1)) return true; // :: and ::1
  if ((h0! & 0xfe00) === 0xfc00) return true; // fc00::/7 — unique-local
  if ((h0! & 0xffc0) === 0xfe80) return true; // fe80::/10 — link-local
  // IPv4-mapped (::ffff:a.b.c.d) / IPv4-compatible (::a.b.c.d): re-check the embedded v4.
  const firstSixZero = hextets.slice(0, 5).every((h) => h === 0);
  if (firstSixZero && (hextets[5] === 0xffff || hextets[5] === 0)) {
    const v4: readonly [number, number, number, number] = [
      hextets[6]! >> 8,
      hextets[6]! & 0xff,
      hextets[7]! >> 8,
      hextets[7]! & 0xff,
    ];
    if (!(v4[0] === 0 && v4[1] === 0 && v4[2] === 0 && v4[3] === 0)) {
      return isPrivateIpv4(v4);
    }
  }
  return false;
}

/**
 * TRUE if a literal IP string is in a private/internal/loopback/link-local/metadata range and so MUST
 * NOT be the target of an external-UI fetch (Principle 5, NFR-003). An UNPARSEABLE literal returns
 * TRUE (fail-closed — an address we cannot classify is treated as unsafe). Exported for direct unit
 * coverage of the address math.
 */
export function isBlockedAddress(addr: string): boolean {
  const norm = normalizeIpLiteral(addr);
  const v4 = parseIpv4(norm);
  if (v4) return isPrivateIpv4(v4);
  const v6 = parseIpv6(norm);
  if (v6) return isPrivateIpv6(v6);
  return true; // unclassifiable ⇒ fail closed
}

/**
 * Assert a URL is safe to fetch for external-UI resolution. Throws {@link SsrfBlockedError} on any of:
 * a malformed URL, a non-http(s) scheme, a host that fails to resolve, or a host that resolves to ANY
 * blocked address. On success returns the parsed `URL`. This is the IP-level backstop that runs AFTER
 * the host allowlist has already gated the hostname (defence-in-depth against DNS rebinding).
 *
 * `resolve` is the injected DNS seam (creds-free: tests pass a fake; production wires `dns.lookup`).
 * If the host is ITSELF an IP literal, it is classified directly without invoking the resolver.
 */
export async function assertSafeFetchUrl(rawUrl: string, resolve: HostResolver): Promise<URL> {
  const url = parseUrl(rawUrl);
  if (!url) {
    throw new SsrfBlockedError('invalid-url', `external-UI url is not a valid URL: ${rawUrl}`);
  }
  if (!ALLOWED_SCHEMES.has(url.protocol)) {
    throw new SsrfBlockedError(
      'scheme-not-allowed',
      `external-UI url scheme "${url.protocol}" is not allowed (only http/https — Principle 5)`,
    );
  }

  const host = url.hostname;

  // If the host is a literal IP, classify it directly — no DNS needed, and a literal private IP must
  // be blocked even though it never hits the resolver.
  const literalV4 = parseIpv4(normalizeIpLiteral(host));
  const literalV6 = parseIpv6(normalizeIpLiteral(host));
  if (literalV4 || literalV6) {
    if (isBlockedAddress(host)) {
      throw new SsrfBlockedError(
        'private-address',
        `external-UI host "${host}" is a private/internal address (SSRF guard, NFR-003)`,
      );
    }
    return url;
  }

  // Otherwise resolve the hostname and reject if ANY resolved address is blocked (an attacker who
  // controls DNS could return one public + one internal record — all must be public).
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await resolve(host);
  } catch (cause) {
    throw new SsrfBlockedError(
      'resolve-failed',
      `external-UI host "${host}" failed to resolve (fail-closed): ${String(cause)}`,
    );
  }
  if (addresses.length === 0) {
    throw new SsrfBlockedError(
      'resolve-failed',
      `external-UI host "${host}" resolved to no addresses (fail-closed)`,
    );
  }
  for (const { address } of addresses) {
    if (isBlockedAddress(address)) {
      throw new SsrfBlockedError(
        'private-address',
        `external-UI host "${host}" resolves to private/internal address ${address} ` +
          `(DNS-rebinding/SSRF guard, NFR-003)`,
      );
    }
  }

  return url;
}
