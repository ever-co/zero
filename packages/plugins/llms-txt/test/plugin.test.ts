/**
 * The default plugin export: it registers ONE contribution on ProtocolPoint (FR-008, FR-003),
 * accumulating — it must coexist with proto-rest/proto-mcp (it never overrides).
 *
 * The kernel-supplied Registrar is FAKED in-test: a tiny accumulator that records `.add(item)` per
 * extension point. The default export's build is adapted to the kernel's looser `{ path; build }`
 * shape; we confirm the adapted build still yields a working handler from the data definition.
 */

import { describe, expect, it } from 'vitest';
import { ProtocolPoint } from '@ever-zero/plugin';
import type { ExtensionPoint, Registrar } from '@ever-zero/plugin';
import llmsTxtPlugin from '../src/index.js';
import { careersDefinition } from './fixtures.js';

/** A minimal fake Registrar that records every `.add` per point id. */
function fakeRegistrar(): Registrar & { added: Map<string, unknown[]> } {
  const added = new Map<string, unknown[]>();
  return {
    added,
    get<T>(point: ExtensionPoint<T>) {
      const bucket = added.get(point.id) ?? [];
      added.set(point.id, bucket);
      return { add: (item: T) => void bucket.push(item) };
    },
  };
}

describe('@ever-zero/llms-txt default plugin', () => {
  it('has the expected plugin name', () => {
    expect(llmsTxtPlugin.name).toBe('@ever-zero/llms-txt');
  });

  it('register(reg) adds exactly one contribution to ProtocolPoint (FR-008)', () => {
    const reg = fakeRegistrar();
    llmsTxtPlugin.register?.(reg);
    const contributions = reg.added.get(ProtocolPoint.id) ?? [];
    expect(contributions).toHaveLength(1);
  });

  it('the registered contribution mounts /llms.txt and builds a working Fetch handler', async () => {
    const reg = fakeRegistrar();
    llmsTxtPlugin.register?.(reg);
    const contribution = (reg.added.get(ProtocolPoint.id) ?? [])[0] as {
      path: string;
      build: (def: unknown) => (req: Request) => Promise<Response>;
    };
    expect(contribution.path).toBe('/llms.txt');

    // The kernel passes the resolved data definition positionally; the adapter narrows it back.
    const handler = contribution.build(careersDefinition);
    const res = await handler(new Request('https://acme.example/llms.txt'));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('# Ever Zero site'); // the default site meta, day-0
  });

  it('register does not touch other extension points (accumulating, FR-009)', () => {
    const reg = fakeRegistrar();
    llmsTxtPlugin.register?.(reg);
    expect([...reg.added.keys()]).toEqual([ProtocolPoint.id]);
  });
});
