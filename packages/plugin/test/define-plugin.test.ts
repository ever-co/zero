/**
 * Runtime behavior tests for `definePlugin` (FR-020, FR-021, §73).
 *
 * `definePlugin` is a typed identity helper that does NO work. These assert exactly that.
 */

import { describe, expect, it } from 'vitest';
import {
  definePlugin,
  defineToken,
  definePoint,
  DataSourceRef,
  ProtocolPoint,
} from '../src/index.js';
import type { Registrar } from '../src/index.js';

describe('definePlugin', () => {
  it('returns its argument unchanged (referential identity; performs no work)', () => {
    const input = { name: 'ever-plugin-demo' };
    const output = definePlugin(input);
    expect(output).toBe(input);
  });

  it('does not mutate the plugin or inject defaults', () => {
    const input = { name: 'ever-plugin-demo' };
    definePlugin(input);
    // No `enforce`, `apply`, `provides`, etc. were added.
    expect(Object.keys(input)).toEqual(['name']);
  });

  it('accepts a plugin with only a name (FR-021)', () => {
    const p = definePlugin({ name: 'ever-plugin-minimal' });
    expect(p.name).toBe('ever-plugin-minimal');
  });

  it('accepts a plugin combining all three shapes (FR-021)', () => {
    const seen: string[] = [];
    const p = definePlugin({
      name: 'ever-plugin-full',
      enforce: 'post',
      apply: 'dev',
      provides: [{ ref: DataSourceRef, impl: { fetch: () => ({}) } }],
      register(reg) {
        reg.get(ProtocolPoint).add({ path: '/demo', build: () => undefined });
      },
      hooks: {
        config: () => ({ render: { budget: 5 } }),
        observe: () => seen.push('observed'),
      },
    });

    expect(p.provides).toHaveLength(1);
    expect(typeof p.register).toBe('function');
    expect(typeof p.hooks?.config).toBe('function');

    // The hooks are inert until the kernel drives them — definePlugin ran nothing.
    expect(seen).toEqual([]);

    // Exercise register against a fake accumulator to confirm the shape is callable.
    const added: unknown[] = [];
    const fakeReg: Registrar = { get: () => ({ add: (item) => added.push(item) }) };
    p.register?.(fakeReg);
    expect(added).toEqual([{ path: '/demo', build: expect.any(Function) }]);
  });
});

describe('token / point factories', () => {
  it('defineToken carries the id and nothing else at runtime', () => {
    const ref = defineToken<{ x: number }>('ever.test');
    expect(ref.id).toBe('ever.test');
    expect(Object.keys(ref)).toEqual(['id']);
  });

  it('definePoint carries the id and nothing else at runtime', () => {
    const point = definePoint<{ y: number }>('ever.test.point');
    expect(point.id).toBe('ever.test.point');
    expect(Object.keys(point)).toEqual(['id']);
  });

  it('known refs and points expose their stable ids', () => {
    expect(DataSourceRef.id).toBe('ever.datasource');
    expect(ProtocolPoint.id).toBe('ever.protocol');
  });
});
