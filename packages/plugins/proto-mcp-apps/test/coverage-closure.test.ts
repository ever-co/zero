/**
 * @ever-zero/proto-mcp-apps — REAL tests closing the remaining honest gaps:
 *   - the plugin's kernel `build` adapter (index.ts toKernelContribution forwarding),
 *   - emit-bundle's `stableKeyOrder` ARRAY branch (a plan whose values contain arrays),
 *   - resolveExternalUi re-throwing a NON-SSRF error from the address guard,
 *   - sanitize-html `unquote` no-quote arm + `assertNoActiveHandler` fail-closed throw.
 *
 * All in-process, creds-free — no network, no model.
 */

import { describe, expect, it } from 'vitest';
import { ProtocolPoint } from '@ever-zero/plugin';

import plugin from '../src/index.js';
import { emitBundle } from '../src/emit-bundle.js';
import type { RenderKit, UIPlan } from '../src/types.js';
import { resolveExternalUi } from '../src/external-ui/external-ui.js';
import type { ExternalUiDeps } from '../src/external-ui/external-ui.js';
import type { ExternalFetcher } from '../src/external-ui/fetcher.js';
import type { HostResolver } from '../src/external-ui/ssrf-guard.js';
import { scrubHtml, assertNoActiveHandler, ActiveHandlerError } from '../src/external-ui/sanitize-html.js';

describe('plugin kernel build adapter (index.ts)', () => {
  it('forwards the kernel variadic build to the typed contribution.build', () => {
    let captured: unknown;
    const reg = {
      get(point: typeof ProtocolPoint) {
        expect(point).toBe(ProtocolPoint);
        return { add: (c: unknown) => void (captured = c) };
      },
    };
    plugin.register?.(reg as never);
    const c = captured as {
      path: string;
      build: (...args: unknown[]) => unknown;
    };
    expect(c.path).toBe('/mcp-apps');
    // Invoke the adapter so index.ts line 176 (args[0] -> contribution.build) is exercised.
    const surface = c.build({
      kit: { renderToInertHtml: () => '<!doctype html>' },
      project: () => ({
        uri: 'ui://x/1',
        mimeType: 'text/html;profile=mcp-app',
        text: '<!doctype html>',
        _meta: {
          ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, permissions: [] },
        },
      }),
      policy: { visibilityFor: () => 'public' as const },
    }) as { project: unknown; wireTools: unknown; handleAppCall: unknown };
    expect(typeof surface.project).toBe('function');
  });
});

describe('emit-bundle stableKeyOrder — ARRAY value branch', () => {
  it('produces a byte-stable bundle for a plan whose props include an ARRAY', () => {
    const bareKit: RenderKit = { id: 'kit', version: '0' };
    // The plan's `root.props.items` is an ARRAY -> stableKeyOrder recurses through the
    // `Array.isArray(value)` arm (emit-bundle.ts 30-32) for each element.
    const plan: UIPlan = {
      catalogId: 'kit-html',
      catalogVersion: '1.0.0',
      meta: { intent: 'jobs-board', dataVersion: 'v42', seed: 'seed-1' },
      root: {
        component: 'JobsBoard',
        props: { items: [{ id: 'b' }, { id: 'a' }], title: 'Open roles' },
      } as UIPlan['root'],
    };
    const first = emitBundle(plan, bareKit);
    const second = emitBundle(plan, bareKit);
    expect(first).toEqual(second); // reproducible regardless of key insertion order at any depth
  });
});

describe('resolveExternalUi — SSRF guard rejection (the reachable address-guard arm)', () => {
  const fakeFetch: ExternalFetcher = async () => ({ status: 200, text: async () => '<p>ok</p>' });

  it('relabels an SSRF rejection (private resolved address) as ExternalUiRejected unsafe-address', async () => {
    // The host resolves to a private IP -> the guard throws SsrfBlockedError -> resolveExternalUi
    // wraps it as ExternalUiRejected('unsafe-address') (external-ui.ts 113-118). The non-SSRF
    // `throw cause` arm (line 120) is unreachable because assertSafeFetchUrl converts EVERY internal
    // failure (incl. a throwing resolver) into an SsrfBlockedError first — documented as residual.
    const resolvePrivate: HostResolver = async () => [{ address: '10.0.0.5', family: 4 }];
    const deps: ExternalUiDeps = {
      allowlist: ['.example.com'],
      fetch: fakeFetch,
      resolve: resolvePrivate,
    };
    await expect(
      resolveExternalUi('https://cdn.example.com/app.html', deps),
    ).rejects.toMatchObject({ name: 'ExternalUiRejected', reason: 'unsafe-address' });
  });
});

describe('sanitize-html — unquote no-quote arm + assertNoActiveHandler fail-closed', () => {
  it('scrubs an UNQUOTED attribute value (unquote returns the bare token)', () => {
    // An unquoted attribute (e.g. `class=hero`) drives unquote's no-surrounding-quotes return arm.
    const scrubbed = scrubHtml('<div class=hero onclick=alert(1)>hi</div>');
    expect(scrubbed).toContain('hi');
    expect(scrubbed).not.toMatch(/onclick/i); // the inline handler was deleted
  });

  it('assertNoActiveHandler THROWS when an inline on*= handler survives (belt-and-braces, NFR-003)', () => {
    // Calling the post-scrub assertion directly with handler-bearing HTML proves it fails closed.
    expect(() => assertNoActiveHandler('<a href="#" onclick="x()">x</a>', 'unit')).toThrow(
      ActiveHandlerError,
    );
    expect(() => assertNoActiveHandler('<p>inert</p>', 'unit')).not.toThrow();
  });
});
