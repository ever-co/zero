/**
 * Lifecycle kinds + phase table.
 *
 * Covers acceptance scenario #5 (build/deploy run sequential+awaited in order;
 * observe fires parallel/unordered) and the four hook kinds (FR-006) and the
 * canonical phase order (FR-009, §73.1).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  runWaterfall,
  runWaterfallWith,
  runFirstBail,
  runSequential,
  runParallel,
  passthroughGuard,
  type Tap,
  PHASES,
  BOOT_PHASES,
  POST_BOOT_PHASES,
  UNLOAD_PHASES,
  phase,
  comparePhaseOrder,
} from '../src/index.js';

function tap<Fn extends (...a: never[]) => unknown>(plugin: string, fn: Fn): Tap<Fn> {
  return { plugin, fn };
}

describe('waterfall kind (FR-007, acceptance #4)', () => {
  it('folds each tap contribution into the accumulator', () => {
    const taps = [
      tap('a', (acc: { sum: number }) => ({ sum: acc.sum + 1 })),
      tap('b', (acc: { sum: number }) => ({ sum: acc.sum + 10 })),
    ];
    const out = runWaterfall('config', taps, { sum: 0 }, (acc, c) => ({ ...acc, ...c }));
    expect(out.sum).toBe(11);
  });

  it('a tap returning undefined leaves the accumulator unchanged', () => {
    const taps = [
      tap('a', (acc: { n: number }) => ({ n: acc.n + 1 })),
      tap('b', (_acc: { n: number }) => undefined),
      tap('c', (acc: { n: number }) => ({ n: acc.n + 1 })),
    ];
    const out = runWaterfall('config', taps, { n: 0 }, (acc, c) => ({ ...acc, ...c }));
    expect(out.n).toBe(2);
  });

  it('passes trailing args (env) through runWaterfallWith', () => {
    const taps = [tap('a', (acc: { v: string }, env: string) => ({ v: acc.v + env }))];
    const out = runWaterfallWith<{ v: string }, [string]>(
      'config',
      taps,
      { v: '' },
      ['ENV'],
      (acc, c) => ({ ...acc, ...c }),
    );
    expect(out.v).toBe('ENV');
  });
});

describe('first/bail kind (FR-008, acceptance #2)', () => {
  it('returns the FIRST tap that answers and skips the rest', () => {
    const second = vi.fn(() => 'second');
    const taps = [
      tap('a', () => null),
      tap('b', () => 'first'),
      tap('c', second),
    ];
    const winner = runFirstBail('resolve', taps, {});
    expect(winner).toEqual({ plugin: 'b', value: 'first' });
    expect(second).not.toHaveBeenCalled(); // bail: later taps never run
  });

  it('returns undefined when no tap answers', () => {
    const taps = [tap('a', () => null), tap('b', () => null)];
    expect(runFirstBail('resolve', taps, {})).toBeUndefined();
  });
});

describe('sequential kind (FR-006, acceptance #5: build/deploy)', () => {
  it('runs taps in order and awaits each before the next', async () => {
    const order: string[] = [];
    const taps = [
      tap('a', async () => {
        await new Promise((r) => setTimeout(r, 20));
        order.push('a');
      }),
      tap('b', async () => {
        await new Promise((r) => setTimeout(r, 1));
        order.push('b');
      }),
    ];
    await runSequential('build', taps, {});
    // Despite 'a' sleeping longer, it must finish before 'b' starts (awaited).
    expect(order).toEqual(['a', 'b']);
  });

  it('contains an async throw via the guard so later taps still run', async () => {
    const order: string[] = [];
    const failures: string[] = [];
    const guard = <R>(plugin: string, _phase: string, run: () => R): R | undefined => {
      try {
        return run();
      } catch (err) {
        failures.push(`${plugin}:${String((err as Error).message)}`);
        return undefined;
      }
    };
    const taps = [
      tap('bad', async () => {
        throw new Error('boom');
      }),
      tap('good', async () => {
        order.push('good');
      }),
    ];
    await runSequential('build', taps, {}, guard);
    expect(order).toEqual(['good']);
    expect(failures).toContain('bad:boom');
  });
});

describe('parallel kind (FR-006, acceptance #5: observe)', () => {
  it('fires every tap (fire-and-forget) regardless of order', () => {
    const seen = new Set<string>();
    const taps = [
      tap('a', () => void seen.add('a')),
      tap('b', () => void seen.add('b')),
      tap('c', () => void seen.add('c')),
    ];
    runParallel('observe', taps, {});
    expect(seen).toEqual(new Set(['a', 'b', 'c']));
  });

  it('a throwing observer does not stop siblings (contained by guard)', () => {
    const seen: string[] = [];
    const guard = <R>(_p: string, _ph: string, run: () => R): R | undefined => {
      try {
        return run();
      } catch {
        return undefined;
      }
    };
    const taps = [
      tap('bad', () => {
        throw new Error('x');
      }),
      tap('good', () => void seen.push('good')),
    ];
    expect(() => runParallel('observe', taps, {}, guard)).not.toThrow();
    expect(seen).toEqual(['good']);
  });
});

describe('passthroughGuard', () => {
  it('lets a throw propagate (isolation off)', () => {
    expect(() =>
      passthroughGuard('p', 'phase', () => {
        throw new Error('propagated');
      }),
    ).toThrow('propagated');
  });
});

describe('phase table (FR-009, §73.1)', () => {
  it('declares the canonical phase order verbatim, with teardown appended as the inverse of load', () => {
    expect(PHASES.map((p) => p.name)).toEqual([
      'load',
      'config',
      'select',
      'resolve',
      'register',
      'render:setup',
      'server:setup',
      'build',
      'deploy',
      'observe',
      // teardown is additive: it runs ONLY on an explicit unload, never in the
      // forward boot/post-boot walk (see UNLOAD_PHASES), so the canonical boot
      // order above is unchanged — teardown is simply the inverse of `load`.
      'teardown',
    ]);
  });

  it('maps each phase to its declared resolution kind', () => {
    expect(phase('config').kind).toBe('waterfall');
    expect(phase('resolve').kind).toBe('first-bail');
    expect(phase('build').kind).toBe('sequential');
    expect(phase('deploy').kind).toBe('sequential');
    expect(phase('observe').kind).toBe('parallel');
    expect(phase('load').kind).toBe('internal');
    expect(phase('select').kind).toBe('internal');
  });

  it('marks register as internal (honest): kernel-driven, ordered, accumulating — not a parallel hook', () => {
    const register = phase('register');
    // The kernel runs register as a synchronous in-order loop over plugin.register()
    // (KernelImpl.runRegister); it taps no LifecycleHooks key and no HookKind runner.
    expect(register.kind).toBe('internal');
    expect(register.kind).not.toBe('parallel');
    expect(register.hook).toBeUndefined();
  });

  it('comparePhaseOrder orders config before resolve before build', () => {
    expect(comparePhaseOrder('config', 'resolve')).toBeLessThan(0);
    expect(comparePhaseOrder('build', 'config')).toBeGreaterThan(0);
    expect(comparePhaseOrder('build', 'build')).toBe(0);
  });

  it('splits boot vs post-boot phases', () => {
    expect(BOOT_PHASES).toContain('server:setup');
    expect(BOOT_PHASES).not.toContain('build');
    expect(POST_BOOT_PHASES).toEqual(['build', 'deploy', 'observe']);
  });

  it('teardown is the inverse of load: sequential+awaited, taps the teardown hook, runs OUT of the boot/post-boot walk', () => {
    const teardown = phase('teardown');
    // mirrors load as its inverse, but driven as a sequential awaited hook (like
    // build/deploy) so a plugin's dispose completes before the next tears down.
    expect(teardown.kind).toBe('sequential');
    expect(teardown.hook).toBe('teardown');
    // additive: it never runs in the forward boot or post-boot walk.
    expect(BOOT_PHASES).not.toContain('teardown');
    expect(POST_BOOT_PHASES).not.toContain('teardown');
    // it has its own unload list instead.
    expect(UNLOAD_PHASES).toEqual(['teardown']);
    // and it sorts AFTER every forward phase (last in the canonical table).
    expect(comparePhaseOrder('observe', 'teardown')).toBeLessThan(0);
    expect(comparePhaseOrder('load', 'teardown')).toBeLessThan(0);
  });

  it('phase() throws on an unknown name', () => {
    // @ts-expect-error — exercising the runtime guard with an invalid phase name
    expect(() => phase('nope')).toThrow(/Unknown lifecycle phase/);
  });
});
