/**
 * Default port + conflict handling for the local dashboard (NFR-008).
 *
 * The design doc shows `http://localhost:7017` as an EXAMPLE; it is NOT fixed as a contract. We use
 * 7017 as the default and walk forward on conflict so concurrent `0 ui` instances each get a free
 * port rather than colliding.
 *
 * NFR-008: default port 7017 + walk-forward on conflict (probe up to 50).
 */
import { createServer } from 'node:net';

/** The documented default port (illustrative in §67, used as the default here). */
export const DEFAULT_DASHBOARD_PORT = 7017;

/** The loopback host probed/bound by default — never the wildcard address. */
export const DEFAULT_PROBE_HOST = '127.0.0.1';

/** The default number of sequential ports {@link findFreePort} tries before giving up. */
export const DEFAULT_MAX_PORT_PROBES = 50;

/** Highest valid TCP port number. */
const MAX_TCP_PORT = 65_535;

/** True iff `port` is a usable, bindable TCP port number (integer in [0, 65535]). */
function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 0 && port <= MAX_TCP_PORT;
}

/**
 * Resolve whether a TCP port is free on the given host (loopback by default).
 *
 * Resolves `false` (never rejects) for an out-of-range port or any bind error, so callers can use it
 * as a simple predicate. Port `0` (ephemeral) always resolves `true` — the OS picks a free port.
 */
export function isPortFree(port: number, host = DEFAULT_PROBE_HOST): Promise<boolean> {
  if (!isValidPort(port)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

/** Tunables for {@link findFreePort} (all optional; each defaults to the documented constant). */
export interface FindFreePortOptions {
  /** Loopback host to probe (default {@link DEFAULT_PROBE_HOST}). */
  readonly host?: string;
  /** How many sequential ports to try before giving up (default {@link DEFAULT_MAX_PORT_PROBES}). */
  readonly maxProbes?: number;
}

/**
 * Find the first free port starting at `start` (default 7017), walking forward on conflict.
 * Rejects only if no port in the probe window is free.
 *
 * `host` may be passed as the second positional argument (back-compat) OR via an options object that
 * also tunes how many ports to probe; an explicit `port: 0` short-circuits to the OS-chosen ephemeral
 * port. Behaviour for existing one/two-argument callers is unchanged.
 *
 * @param start - the first port to try (default {@link DEFAULT_DASHBOARD_PORT}); clamped to a valid
 *   TCP port if out of range so a stray argument can't produce an empty probe window.
 * @param hostOrOptions - the loopback host (string, back-compat) OR a {@link FindFreePortOptions}.
 * @throws RangeError if `maxProbes` is not a positive integer.
 * @throws Error if no port in `[start, start + maxProbes)` is free.
 */
export async function findFreePort(
  start: number = DEFAULT_DASHBOARD_PORT,
  hostOrOptions: string | FindFreePortOptions = DEFAULT_PROBE_HOST,
): Promise<number> {
  const opts: FindFreePortOptions =
    typeof hostOrOptions === 'string' ? { host: hostOrOptions } : hostOrOptions;
  const host = opts.host ?? DEFAULT_PROBE_HOST;
  const maxProbes = opts.maxProbes ?? DEFAULT_MAX_PORT_PROBES;

  if (!Number.isInteger(maxProbes) || maxProbes < 1) {
    throw new RangeError(`findFreePort: maxProbes must be a positive integer (got ${maxProbes}).`);
  }

  // The OS-chosen ephemeral port is always honoured directly (matches binding to port 0).
  if (start === 0) return 0;

  const from = isValidPort(start) ? start : DEFAULT_DASHBOARD_PORT;
  const end = Math.min(from + maxProbes, MAX_TCP_PORT + 1);
  for (let port = from; port < end; port++) {
    if (await isPortFree(port, host)) return port;
  }
  throw new Error(
    `No free port found in [${from}, ${end}). Close another 0 ui instance or pass an explicit port.`,
  );
}
