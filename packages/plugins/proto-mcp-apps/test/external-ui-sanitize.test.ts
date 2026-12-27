/**
 * external-ui-sanitize.test.ts — the §58 inert sanitizer for UNTRUSTED external HTML (governance).
 *
 * The fetched bytes are fully untrusted (Principle 5). They MUST pass the SAME inert / no-iframe gate
 * as any projected UI before emission: no `<iframe>` (Principle 6 / FR-015), no executable `<script>`,
 * no inline `on*=` handlers, no active-scheme (`javascript:`/`data:`) URLs. The sanitizer PROVES the
 * result inert and FAILS CLOSED otherwise (NFR-003). research.md D7.
 */
import { describe, expect, it } from 'vitest';
import {
  sanitizeExternalHtml,
  scrubHtml,
  assertNoActiveScript,
  ActiveScriptError,
} from '../src/external-ui/sanitize-html.js';
import { containsIframe } from '../src/no-iframe-guard.js';

describe('§58 sanitizer — scrubHtml removes executable/framing/exfil vectors', () => {
  it('removes a <script> element AND its body', () => {
    const out = scrubHtml('<p>ok</p><script>alert(document.cookie)</script><p>tail</p>');
    expect(out).not.toMatch(/<\s*script/i);
    expect(out).not.toContain('alert(');
    expect(out).toContain('<p>ok</p>');
    expect(out).toContain('<p>tail</p>');
  });

  it('removes an <iframe> entirely (Principle 6)', () => {
    const out = scrubHtml('<div><iframe src="https://evil.example/x"></iframe></div>');
    expect(containsIframe(out)).toBe(false);
  });

  it('removes nested dangerous elements (object/embed/frame/svg/math/base/meta/link/form)', () => {
    const out = scrubHtml(
      '<object data="x"></object><embed src="y">' +
        '<base href="https://evil/"><meta http-equiv="refresh" content="0;url=https://evil/">' +
        '<link rel="import" href="z"><form action="https://evil/"><input></form>' +
        '<svg><script>1</script></svg><math><mtext>x</mtext></math>',
    );
    for (const tag of ['object', 'embed', 'base', 'meta', 'link', 'form', 'svg', 'math', 'script']) {
      expect(out, `${tag} must be gone`).not.toMatch(new RegExp(`<\\s*${tag}\\b`, 'i'));
    }
  });

  it('strips inline event-handler attributes (onclick/onerror/onload)', () => {
    const out = scrubHtml('<img src="ok.png" onerror="steal()"><div onclick="x()">a</div>');
    expect(out).not.toMatch(/\bon\w+\s*=/i);
    expect(out).toContain('src="ok.png"'); // benign attribute preserved
  });

  it('drops attributes whose value carries an active URL scheme (javascript:/data:/vbscript:)', () => {
    const out = scrubHtml(
      '<a href="javascript:alert(1)">x</a><img src="data:text/html;base64,PHN2Zz4=">' +
        '<a href="vbscript:msgbox(1)">y</a>',
    );
    expect(out.toLowerCase()).not.toContain('javascript:');
    expect(out.toLowerCase()).not.toContain('vbscript:');
    expect(out.toLowerCase()).not.toContain('data:text/html');
  });

  it('catches an OBFUSCATED active scheme (entity-encoded / control-char split)', () => {
    const out = scrubHtml('<a href="java&#9;script:alert(1)">x</a><a href="  JaVaScRiPt:1">y</a>');
    expect(out.toLowerCase()).not.toContain('script:');
  });

  it('strips style= attributes (CSS exfiltration surface)', () => {
    const out = scrubHtml('<div style="background:url(https://evil/leak)">a</div>');
    expect(out).not.toMatch(/\bstyle\s*=/i);
  });

  it('removes HTML comments (legacy conditional-comment script)', () => {
    const out = scrubHtml('<!--[if IE]><script>bad()</script><![endif]--><p>ok</p>');
    expect(out).not.toContain('bad()');
    expect(out).toContain('<p>ok</p>');
  });

  it('handles a case/space-obfuscated <ScRiPt > opener (stripper agrees with the detector)', () => {
    // `< ScRiPt >` is not a real tag in a browser, but the scrub still removes it so the post-scrub
    // inert assertion never has to fail closed on this benign oddity.
    const out = scrubHtml('<p>a</p>< ScRiPt >bad()< / ScRiPt ><p>b</p>');
    expect(out.toLowerCase()).not.toContain('bad()');
    expect(out).toContain('<p>a</p>');
    expect(out).toContain('<p>b</p>');
  });

  it('strips an uppercase / spaced close tag </SCRIPT >', () => {
    const out = scrubHtml('<script>x()</SCRIPT ><p>ok</p>');
    expect(out).not.toMatch(/<\s*script/i);
    expect(out).toContain('<p>ok</p>');
  });

  it('neutralises a nested SVG with onload + foreignObject <script>', () => {
    const out = scrubHtml(
      '<svg onload="x()"><foreignObject><script>y()</script></foreignObject></svg><p>ok</p>',
    );
    expect(out).not.toMatch(/<\s*svg/i);
    expect(out).not.toMatch(/<\s*script/i);
    expect(out).not.toMatch(/\bon\w+\s*=/i);
    expect(out).toContain('<p>ok</p>');
  });
});

describe('§58 sanitizer — sanitizeExternalHtml wraps + PROVES inert', () => {
  it('produces a self-contained inert document with the ui/* bridge boot marker', () => {
    const doc = sanitizeExternalHtml('<h1>Hello</h1><p>world</p>');
    expect(doc.startsWith('<!doctype html>')).toBe(true);
    expect(doc).toContain('data-mcp-ui-bridge="ext-apps"');
    expect(doc).toContain('<h1>Hello</h1>');
    expect(containsIframe(doc)).toBe(false);
    expect(() => assertNoActiveScript(doc)).not.toThrow();
  });

  it('an external doc with an <iframe> is sanitized so the emitted bundle has none (Principle 6)', () => {
    const doc = sanitizeExternalHtml('<iframe src="https://evil/"></iframe><p>content</p>');
    expect(containsIframe(doc)).toBe(false);
    expect(doc).toContain('<p>content</p>');
  });

  it('an external doc with a <script> is sanitized so no executable script remains', () => {
    const doc = sanitizeExternalHtml('<script>fetch("/steal")</script><p>x</p>');
    expect(doc).not.toMatch(/<\s*script(?![^>]*application\/json)/i);
    expect(doc).not.toContain('fetch("/steal")');
  });

  it('an unpaired <iframe> (no close tag) is removed from the emitted bundle', () => {
    const doc = sanitizeExternalHtml('<iframe src="https://evil/"><p>after</p>');
    expect(containsIframe(doc)).toBe(false);
  });

  it('a truncated <script> (no close tag) leaves no executable script opener', () => {
    const doc = sanitizeExternalHtml('<p>a</p><script>steal()');
    expect(doc).not.toMatch(/<\s*script(?![^>]*application\/json)/i);
  });

  it('is deterministic — same input ⇒ byte-identical sanitised output (FR-012)', () => {
    const html = '<div onclick="x()"><a href="javascript:1">l</a><b>keep</b></div>';
    expect(sanitizeExternalHtml(html)).toBe(sanitizeExternalHtml(html));
  });

  it('assertNoActiveScript throws on a raw executable script (fail-closed)', () => {
    expect(() => assertNoActiveScript('<script>x()</script>')).toThrow(ActiveScriptError);
    // ...but allows an inert JSON data block.
    expect(() =>
      assertNoActiveScript('<script type="application/json">{"a":1}</script>'),
    ).not.toThrow();
  });
});
