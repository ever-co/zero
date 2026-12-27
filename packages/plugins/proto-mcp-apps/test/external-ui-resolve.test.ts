/**
 * external-ui-resolve.test.ts — the end-to-end external-URL `ui://` pipeline (governance).
 *
 * Real behaviour through the four-stage secure pipeline (allowlist → SSRF → fetch → sanitise), all
 * creds-free via INJECTED fake seams (no network): an allowlisted host is fetched + gated + projected
 * inert (no iframe); an off-allowlist host is rejected/deferred; an allowlisted host resolving to a
 * private IP is rejected by the SSRF guard; external content carrying an `<iframe>`/`<script>` is
 * sanitised; and the cache key + `ui://` URI change when the fetched content changes (FR-012).
 * Constitution Principle 5/6, NFR-003. research.md D7.
 */
import { describe, expect, it } from 'vitest';
import {
  resolveExternalUi,
  ExternalUiRejected,
  type ExternalUiDeps,
} from '../src/external-ui/external-ui.js';
import {
  projectMcpAppExternal,
  type ProjectExternalOptions,
} from '../src/project-ui-resource.js';
import { bundleCacheKey } from '../src/determinism/cache-key.js';
import { containsIframe } from '../src/no-iframe-guard.js';
import { MCP_APP_MIME } from '../src/types.js';
import type {
  HostResolver,
  ResolvedAddress,
} from '../src/external-ui/ssrf-guard.js';
import type { ExternalFetcher } from '../src/external-ui/fetcher.js';
import { grounding, kit, groundedPlan } from './fixtures/index.js';
import type { McpAppsProjectionInput } from '../src/types.js';

const PUBLIC: readonly ResolvedAddress[] = [{ address: '93.184.216.34', family: 4 }];

/** A fake fetcher returning canned HTML + status (no network). */
function fakeFetch(html: string, status = 200): ExternalFetcher {
  return async () => ({ status, text: async () => html });
}

/** A fake resolver mapping every host to a public address (no DNS). */
const resolvePublic: HostResolver = async () => PUBLIC;

/** A fake resolver mapping every host to a private/internal address (DNS-rebinding scenario). */
const resolvePrivate: HostResolver = async () => [{ address: '10.0.0.5', family: 4 }];

const ALLOW = ['.example.com'];

function deps(over: Partial<ExternalUiDeps>): ExternalUiDeps {
  return {
    allowlist: ALLOW,
    fetch: fakeFetch('<p>default</p>'),
    resolve: resolvePublic,
    ...over,
  };
}

describe('resolveExternalUi — the secure pipeline', () => {
  it('allowlisted host → fetched + gated + sanitised inert (no iframe)', async () => {
    const res = await resolveExternalUi(
      'https://cdn.example.com/app.html',
      deps({ fetch: fakeFetch('<h1>External app</h1><button>Go</button>') }),
    );
    expect(res.html).toContain('<h1>External app</h1>');
    expect(containsIframe(res.html)).toBe(false);
    expect(res.html).toContain('data-mcp-ui-bridge="ext-apps"'); // emitted as an inert bundle
    expect(res.contentHash).toMatch(/^[0-9a-f]{64}$/); // sha-256 hex
  });

  it('off-allowlist host → typed reject (host-not-allowlisted = unsupported/deferred)', async () => {
    await expect(
      resolveExternalUi('https://evil.com/app.html', deps({ allowlist: ALLOW })),
    ).rejects.toMatchObject({ name: 'ExternalUiRejected', reason: 'host-not-allowlisted' });
  });

  it('DEFAULT empty allowlist → nothing allowed (first-party-only preserved)', async () => {
    await expect(
      resolveExternalUi('https://cdn.example.com/app.html', deps({ allowlist: [] })),
    ).rejects.toMatchObject({ reason: 'host-not-allowlisted' });
  });

  it('allowlisted host that RESOLVES to a private IP → rejected by the SSRF guard', async () => {
    await expect(
      resolveExternalUi(
        'https://cdn.example.com/app.html',
        deps({ resolve: resolvePrivate }),
      ),
    ).rejects.toMatchObject({ name: 'ExternalUiRejected', reason: 'unsafe-address' });
  });

  it('external content with an <iframe> → sanitised (the iframe is gone)', async () => {
    const res = await resolveExternalUi(
      'https://cdn.example.com/app.html',
      deps({ fetch: fakeFetch('<iframe src="https://evil/"></iframe><p>safe</p>') }),
    );
    expect(containsIframe(res.html)).toBe(false);
    expect(res.html).toContain('<p>safe</p>');
  });

  it('external content with a <script> → sanitised (no executable script)', async () => {
    const res = await resolveExternalUi(
      'https://cdn.example.com/app.html',
      deps({ fetch: fakeFetch('<script>fetch("/exfil")</script><p>ok</p>') }),
    );
    expect(res.html).not.toMatch(/<\s*script(?![^>]*application\/json)/i);
    expect(res.html).not.toContain('fetch("/exfil")');
  });

  it('non-2xx fetch → typed fetch-failed reject', async () => {
    await expect(
      resolveExternalUi('https://cdn.example.com/app.html', deps({ fetch: fakeFetch('nope', 503) })),
    ).rejects.toMatchObject({ reason: 'fetch-failed' });
  });

  it('a fetcher that throws → typed fetch-failed reject (the error is wrapped, not leaked)', async () => {
    const boom: ExternalFetcher = async () => {
      throw new Error('socket hang up');
    };
    await expect(
      resolveExternalUi('https://cdn.example.com/app.html', deps({ fetch: boom })),
    ).rejects.toBeInstanceOf(ExternalUiRejected);
  });

  it('the content hash CHANGES when the fetched content changes (FR-012)', async () => {
    const a = await resolveExternalUi(
      'https://cdn.example.com/app.html',
      deps({ fetch: fakeFetch('<p>version A</p>') }),
    );
    const b = await resolveExternalUi(
      'https://cdn.example.com/app.html',
      deps({ fetch: fakeFetch('<p>version B</p>') }),
    );
    expect(a.contentHash).not.toBe(b.contentHash);
  });
});

/* ---------------------------------------------------------------- projectMcpAppExternal (resource) */

function externalInput(externalUrl?: string): McpAppsProjectionInput {
  return {
    plan: {
      ...groundedPlan,
      meta: {
        intent: 'jobs-board',
        dataVersion: 'v42',
        seed: 'seed-1',
        ...(externalUrl ? { externalUrl } : {}),
      },
    },
    grounding,
    kit,
    seed: 'seed-1',
  };
}

function opts(over: Partial<ExternalUiDeps>): ProjectExternalOptions {
  return { external: deps(over) };
}

describe('projectMcpAppExternal — resource projection', () => {
  it('projects an allowlisted external resource into a valid ui:// resource (inert)', async () => {
    const res = await projectMcpAppExternal(
      externalInput('https://cdn.example.com/app.html'),
      opts({ fetch: fakeFetch('<main>External UI</main>') }),
    );
    expect(res.uri.startsWith('ui://')).toBe(true);
    expect(res.mimeType).toBe(MCP_APP_MIME);
    expect(res.text).toContain('<main>External UI</main>');
    expect(containsIframe(res.text ?? '')).toBe(false);
    // _meta.ui still derived from the grounding (CSP not widened by external content).
    expect(res._meta.ui.csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
  });

  it('no externalUrl → falls through to the inline first-party bundle (unchanged)', async () => {
    const res = await projectMcpAppExternal(externalInput(undefined), opts({}));
    // The inline kit lowering is used (carries the intent marker), NOT a fetched doc.
    expect(res.text).toContain('data-intent="jobs-board"');
  });

  it('off-allowlist externalUrl → degrades to the inline bundle (unsupported, deferred)', async () => {
    const res = await projectMcpAppExternal(
      externalInput('https://evil.com/app.html'),
      opts({ allowlist: ['.example.com'] }),
    );
    // Degraded to inline first-party content — NOT the external doc, NOT a throw.
    expect(res.text).toContain('data-intent="jobs-board"');
  });

  it('allowlisted host resolving to a private IP → REJECTS (does NOT silently inline)', async () => {
    await expect(
      projectMcpAppExternal(
        externalInput('https://cdn.example.com/app.html'),
        opts({ resolve: resolvePrivate }),
      ),
    ).rejects.toMatchObject({ name: 'ExternalUiRejected', reason: 'unsafe-address' });
  });

  it('the ui:// URI changes when the external content changes (cache invalidation, FR-012)', async () => {
    const a = await projectMcpAppExternal(
      externalInput('https://cdn.example.com/app.html'),
      opts({ fetch: fakeFetch('<p>A</p>') }),
    );
    const b = await projectMcpAppExternal(
      externalInput('https://cdn.example.com/app.html'),
      opts({ fetch: fakeFetch('<p>B</p>') }),
    );
    expect(a.uri).not.toBe(b.uri);
  });

  it('supports blob delivery for the external bundle', async () => {
    const res = await projectMcpAppExternal(
      externalInput('https://cdn.example.com/app.html'),
      { external: deps({ fetch: fakeFetch('<p>blobbed</p>') }), delivery: 'blob' },
    );
    expect(typeof res.blob).toBe('string');
    expect(res.text).toBeUndefined();
    const decoded = Buffer.from(res.blob ?? '', 'base64').toString('utf8');
    expect(decoded).toContain('<p>blobbed</p>');
    expect(containsIframe(decoded)).toBe(false);
  });
});

/* ---------------------------------------------------------------- cache-key external-hash folding */

describe('cache key — external content hash folding (FR-012)', () => {
  const input = externalInput('https://cdn.example.com/app.html');

  it('omitting the external hash yields the pre-external key (byte-identical, additive)', () => {
    // Same key as a first-party projection of the same (intent,dv,kit,seed).
    expect(bundleCacheKey(input)).toBe(bundleCacheKey(input, undefined));
  });

  it('two different external hashes yield two different keys', () => {
    expect(bundleCacheKey(input, 'a'.repeat(64))).not.toBe(bundleCacheKey(input, 'b'.repeat(64)));
  });

  it('the external key is a strict superset of the inline key (the ext field is appended)', () => {
    const inline = bundleCacheKey(input);
    const external = bundleCacheKey(input, 'deadbeef');
    expect(external.startsWith(inline)).toBe(true);
    expect(external).toContain('ext:8:deadbeef');
  });
});
