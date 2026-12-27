/**
 * HOST ANALYTICS — a Common/Combined Log Format access log → the SAME DemandEvent stream the
 * runtime's own request-log harvest produces (spec-028 FR-015 / NFR-007).
 *
 * The SECOND demand source: a deployment normalizes demand from its own request log AND an optional
 * host access log into the ONE in-repo demand summary shape. These tests pin that a host-sourced
 * event (a) maps the right kind (404 → route-miss; 2xx/3xx → resolved-hit with method/status meta),
 * (b) is PII-scrubbed via the SAME normalizeIntent the request-log path uses, (c) never throws on a
 * malformed line (NFR-006), and (d) folds into the demand ledger + traffic rollup IDENTICALLY to a
 * request-log-sourced event (the "one summary shape" invariant).
 *
 * Creds-free + deterministic: pure parsing over an in-test fixture; no network, model, or DB.
 */

import { describe, expect, it } from 'vitest';
import {
  normalizeAccessLog,
  parseClfLine,
  recordToDemandEvent,
} from '../src/ledger/host-analytics.js';
import { foldEvents } from '../src/ledger/rollup.js';
import { foldTraffic } from '../src/shape/traffic-rollup.js';
import { normalizeIntent } from '../src/contracts.js';
import { FIXED_NOW } from './helpers.js';

// A small fixture of REAL-shaped Combined Log Format lines: one 404 (a route-miss), two served 200s
// (resolved-hits), one 200 whose query carries an email (PII — must be scrubbed), and one malformed
// line (must be skipped, never crash).
const CLF_FIXTURE = [
  '203.0.113.7 - - [06/Jun/2026:12:00:00 +0000] "GET /careers/staff-engineer HTTP/1.1" 200 5320 "https://ref" "Mozilla/5.0"',
  '198.51.100.2 - - [06/Jun/2026:12:00:01 +0000] "GET /remote-react-jobs HTTP/1.1" 404 412 "-" "curl/8.0"',
  '203.0.113.9 - - [06/Jun/2026:12:00:02 +0000] "GET /search?q=alice@example.com HTTP/1.1" 200 880 "-" "Mozilla/5.0"',
  '203.0.113.4 - - [06/Jun/2026:12:00:03 +0000] "POST /apply HTTP/1.1" 200 - "-" "Mozilla/5.0"',
  'this is not a log line at all',
  '',
];

describe('normalizeAccessLog — CLF access log → DemandEvent[] (FR-015/NFR-007)', () => {
  it('maps a 404 to a route-miss and a 2xx to a resolved-hit, and skips malformed/blank lines', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    // 4 well-formed lines → 4 events; the junk + blank lines are skipped (never throw).
    expect(events).toHaveLength(4);

    const miss = events.filter((e) => e.kind === 'route-miss');
    const hits = events.filter((e) => e.kind === 'resolved-hit');
    expect(miss).toHaveLength(1);
    expect(hits).toHaveLength(3);

    // The 404 became a route-miss for the normalized request shape.
    expect(miss[0]?.intent).toBe(normalizeIntent('/remote-react-jobs'));
  });

  it('records method/status meta on resolved-hits (the supply-side observability the traffic side reads)', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    const apply = events.find((e) => e.kind === 'resolved-hit' && e.intent === normalizeIntent('/apply'));
    expect(apply?.meta).toMatchObject({ source: 'access-log', method: 'POST', status: 200 });
    // `bytes` was `-` on that line → omitted (a partial event, never coerced to zero).
    expect(apply?.meta && 'bytes' in apply.meta).toBe(false);

    const careers = events.find((e) => e.kind === 'resolved-hit' && e.intent === normalizeIntent('/careers/staff-engineer'));
    expect(careers?.meta).toMatchObject({ method: 'GET', status: 200, bytes: 5320 });
  });

  it('PII-scrubs the request shape identically to the request-log path (an email in the query is stripped)', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    const search = events.find((e) => e.kind === 'resolved-hit' && e.intent.startsWith('search'));
    expect(search).toBeDefined();
    // normalizeIntent strips the email + collapses the query separators — no raw PII survives.
    expect(search!.intent).not.toContain('alice@example.com');
    expect(search!.intent).not.toContain('@');
    // It is the SAME shape the runtime's own harvest would carry for that path.
    expect(search!.intent).toBe(normalizeIntent('/search?q=alice@example.com'));
  });

  it('parses the CLF timestamp into the event `at` (ISO), falling back to the clock when absent', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    // The fixture lines carry `[06/Jun/2026:12:00:00 +0000]` → ISO.
    expect(events[0]?.at).toBe('2026-06-06T12:00:00.000Z');
    // A line with NO bracketed date uses the injected clock.
    const noDate = normalizeAccessLog(['"GET /x HTTP/1.1" 200 10'], { now: FIXED_NOW });
    expect(noDate[0]?.at).toBe(FIXED_NOW().toISOString());
  });

  it('the missStatusFloor is configurable: raising it above a status folds that status as a resolved-hit', () => {
    // missStatusFloor is a FLOOR — a status AT/ABOVE it is a route-miss. A 404 is a miss at the
    // default floor (400); raising the floor to 405 reclassifies the 404 as a served resolved-hit.
    const line = '203.0.113.1 - - [06/Jun/2026:12:00:00 +0000] "GET /gone HTTP/1.1" 404 0 "-" "ua"';
    expect(normalizeAccessLog([line], { now: FIXED_NOW })[0]?.kind).toBe('route-miss'); // default 400 floor
    expect(normalizeAccessLog([line], { now: FIXED_NOW, missStatusFloor: 405 })[0]?.kind).toBe('resolved-hit');
  });
});

describe('parseClfLine — line parsing edge cases', () => {
  it('returns undefined for blank, comment, and unparseable lines (never throws)', () => {
    expect(parseClfLine('')).toBeUndefined();
    expect(parseClfLine('   ')).toBeUndefined();
    expect(parseClfLine('# a comment')).toBeUndefined();
    expect(parseClfLine('garbage with no request line')).toBeUndefined();
  });

  it('reads method/path/status/bytes from a Combined line', () => {
    const rec = parseClfLine('1.2.3.4 - - [06/Jun/2026:00:00:00 +0000] "GET /a/b HTTP/1.1" 200 1024 "-" "ua"');
    expect(rec).toMatchObject({ method: 'GET', path: '/a/b', status: 200, bytes: 1024 });
  });

  it('treats a `-` bytes field as unknown (omitted, not zero)', () => {
    const rec = parseClfLine('1.2.3.4 - - [06/Jun/2026:00:00:00 +0000] "POST /a HTTP/1.1" 201 - "-" "ua"');
    expect(rec?.bytes).toBeUndefined();
    expect(rec?.status).toBe(201);
  });
});

describe('recordToDemandEvent — single record mapping', () => {
  it('drops a record with no usable path', () => {
    expect(recordToDemandEvent({ path: '', status: 200 }, { now: FIXED_NOW })).toBeUndefined();
  });
});

// ===========================================================================
// The "ONE summary shape" invariant (FR-015 / NFR-007): host-sourced events fold into the demand
// ledger + traffic rollup EXACTLY like request-log-sourced events — same fold, same shapes.
// ===========================================================================

describe('host-sourced events fold identically to request-log events (the one summary shape)', () => {
  it('the demand ledger folds ONLY the route-miss (resolved-hits are dropped to the traffic side)', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    const ledger = foldEvents(events, { now: FIXED_NOW });
    // Only the single 404 route-miss reaches the demand ledger; the three 200 resolved-hits do not.
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]?.signal).toBe('route-miss');
    expect(ledger.entries[0]?.intent).toBe(normalizeIntent('/remote-react-jobs'));
  });

  it('the traffic rollup folds the resolved-hits by route (the supply side), dropping the miss', () => {
    const events = normalizeAccessLog(CLF_FIXTURE, { now: FIXED_NOW });
    const traffic = foldTraffic(events, { now: FIXED_NOW });
    // The three resolved-hits become three per-route traffic stats; the route-miss is not folded here.
    expect(traffic.routes).toHaveLength(3);
    const careers = traffic.routes.find((r) => r.route === normalizeIntent('/careers/staff-engineer'));
    expect(careers?.requests).toBe(1);
    expect(traffic.routes.some((r) => r.route === normalizeIntent('/remote-react-jobs'))).toBe(false);
  });

  it('a host route-miss and a request-log route-miss for the same shape FOLD INTO ONE counted entry', () => {
    // The proof that the two sources share one shape: a route-miss from the access log and an
    // identical-shape route-miss event (as the runtime would append) fold to a single entry, count 2.
    const hostEvents = normalizeAccessLog(
      ['1.2.3.4 - - [06/Jun/2026:12:00:00 +0000] "GET /remote-react-jobs HTTP/1.1" 404 0 "-" "ua"'],
      { now: FIXED_NOW },
    );
    const requestLogEvent = {
      kind: 'route-miss' as const,
      intent: normalizeIntent('/remote-react-jobs'),
      at: '2026-06-06T13:00:00.000Z',
    };
    const ledger = foldEvents([...hostEvents, requestLogEvent], { now: FIXED_NOW });
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]?.count).toBe(2); // host + request-log folded into ONE
  });
});
