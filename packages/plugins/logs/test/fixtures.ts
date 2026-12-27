/**
 * Shared 050 test fixtures — a golden `LogEntry` set spanning all four sources + all four levels,
 * a deployment id, a `requestId`-correlated triple (console/request/runtime sharing `req_1`), and
 * one entry whose message carries a TOKEN-SHAPED value (for the masking test — never a real
 * secret). Deterministic timestamps (ascending) so newest-first assertions are exact.
 */

import type { LogEntry } from '@ever-zero/core';

/** Deterministic ISO timestamps, ascending by index. */
export const at = (i: number): string => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();

const base = {
  tier: 'static' as const,
  cacheHit: false,
  provenance: { model: '', version: '', seed: 0 },
};

/** The golden fixture set (append order = ascending timestamps). */
export function fixtureEntries(): LogEntry[] {
  return [
    // The requestId-correlated triple (FR-018): console + request + runtime.
    {
      ...base,
      requestId: 'req_1',
      route: '/jobs',
      timestamp: at(0),
      level: 'debug',
      source: 'console',
      message: 'boot: dev server listening',
    },
    {
      requestId: 'req_1',
      route: '/jobs',
      tier: 'cached',
      cacheHit: true,
      provenance: { model: 'offline-dev', version: 'v1', seed: 42 },
      timestamp: at(1),
      level: 'info',
      source: 'request',
      deploymentId: 'dpl_1',
      env: 'production',
    },
    {
      ...base,
      requestId: 'req_1',
      route: '/jobs',
      timestamp: at(2),
      level: 'info',
      source: 'runtime',
      message: 'materialize: gather',
      attributes: { ns: 'materialize', step: 'gather' },
    },
    // A warn build line on another deployment.
    {
      ...base,
      requestId: 'req_2',
      route: '',
      timestamp: at(3),
      level: 'warn',
      source: 'build',
      deploymentId: 'dpl_2',
      message: 'build: 1 route had no head',
    },
    // An error console line, un-joined (no deployment).
    {
      ...base,
      requestId: '',
      route: '',
      timestamp: at(4),
      level: 'error',
      source: 'console',
      message: 'EADDRINUSE: port already in use',
    },
    // A token-shaped value in the message (the masking case — NOT a real secret).
    {
      ...base,
      requestId: 'req_3',
      route: '/',
      timestamp: at(5),
      level: 'info',
      source: 'console',
      message: 'authenticated with ghp_abcdefghijklmnop1234 ok',
    },
  ];
}
