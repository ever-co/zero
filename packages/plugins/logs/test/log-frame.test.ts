/**
 * 050 FR-019 (invariant I4): the `log` frame is APPENDED (a new kind — the console kinds are
 * untouched); the codec ROUND-TRIPS a LogEntry; `decode` returns `null` (never throws) on a
 * malformed payload; and a consumer DROPS an unknown frame kind rather than throwing
 * (forward-compatible union).
 */

import { describe, expect, it } from 'vitest';
import {
  LOG_FRAME_DIRECTION,
  LOG_FRAME_KIND,
  decodeLogFrame,
  encodeLogFrame,
  readLogFrame,
} from '../src/relay/log-frame.js';
import { fixtureEntries } from './fixtures.js';

describe('the log relay frame (FR-019)', () => {
  it('is the appended kind, server→browser only', () => {
    expect(LOG_FRAME_KIND).toBe('log');
    expect(LOG_FRAME_DIRECTION).toBe('server->browser');
    // The five existing console kinds are NOT this module's to change — the codec only ever
    // produces the appended kind.
    for (const legacy of ['stdout', 'stdin', 'resize', 'exit', 'error']) {
      expect(LOG_FRAME_KIND).not.toBe(legacy);
    }
  });

  it('round-trips every fixture entry byte-faithfully', () => {
    for (const entry of fixtureEntries()) {
      const frame = encodeLogFrame(entry);
      expect(frame.kind).toBe('log');
      expect(decodeLogFrame(frame.data)).toEqual(entry);
    }
  });

  it('decode → null on malformed base64 / JSON / shape (dropped, not thrown — I4)', () => {
    expect(decodeLogFrame('!!!not-base64!!!')).toBeNull();
    expect(decodeLogFrame(Buffer.from('not json', 'utf8').toString('base64'))).toBeNull();
    expect(decodeLogFrame(Buffer.from('{"kind":"x"}', 'utf8').toString('base64'))).toBeNull();
    // A valid JSON object that is NOT a LogEntry is dropped too (validated, Principle 5).
    expect(
      decodeLogFrame(Buffer.from(JSON.stringify({ level: 'info' }), 'utf8').toString('base64')),
    ).toBeNull();
  });

  it('a consumer drops an unknown/other frame kind, never throws (forward-compat)', () => {
    const entry = fixtureEntries()[0]!;
    expect(readLogFrame(encodeLogFrame(entry))).toEqual(entry);
    // The five existing console kinds — and any FUTURE kind — read as null (dropped).
    expect(readLogFrame({ kind: 'stdout', data: 'aGVsbG8=' })).toBeNull();
    expect(readLogFrame({ kind: 'resize', cols: 80, rows: 24 })).toBeNull();
    expect(readLogFrame({ kind: 'shiny-new-kind', data: 'eA==' })).toBeNull();
    expect(readLogFrame(null)).toBeNull();
    expect(readLogFrame('garbage')).toBeNull();
    expect(readLogFrame({ kind: 'log', data: 42 })).toBeNull(); // wrong payload type
  });
});
