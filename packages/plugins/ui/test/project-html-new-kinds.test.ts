import { describe, expect, it } from 'vitest';
import { projectDashboardHtml, safeExternalHref } from '../src/render/project-html.js';
import { renderSingleProjectView } from '../src/render/render-single-project.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';

describe('inert-HTML serialization for the expanded IR', () => {
  it('serializes new kinds safely', () => {
    const html = projectDashboardHtml(
      renderSingleProjectView(
        {
          ...singleProjectFromDataRepo({ name: '<x>', dataRepo: { host: 'github', owner: 'a', repo: 'b' } }),
          status: 'dangling',
          access: 'missing',
        },
        { socketUrl: 'ws://127.0.0.1:7017/console/x?t=t' },
      ),
    );
    expect(html).not.toContain('<iframe');
    expect(html).toContain('&lt;x&gt;'); // heading escaped
    expect(html).toContain('role="alert"');
    expect(html).toContain('<dl'); // detail-list
    expect(html).toContain('<section'); // section
    expect(html).toContain('class="grid'); // grid
    expect(html).toContain('data-console'); // console-mount
    expect(html).toContain('class="status-badge'); // status-badge
  });

  it('button-link with external href opens safely in a new tab', () => {
    const html = projectDashboardHtml(
      renderSingleProjectView(
        singleProjectFromDataRepo({ name: 'p', dataRepo: { host: 'github', owner: 'a', repo: 'b' } }),
        {},
      ),
    );
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('https://github.com/a/b');
  });

  describe('safeExternalHref', () => {
    it('permits http/https', () => {
      expect(safeExternalHref('https://github.com/a/b')).toBe('https://github.com/a/b');
      expect(safeExternalHref('http://example.com')).toBe('http://example.com');
    });
    it('rejects active/unknown schemes to #', () => {
      expect(safeExternalHref('javascript:alert(1)')).toBe('#');
      expect(safeExternalHref('data:text/html,x')).toBe('#');
      expect(safeExternalHref('ws://x')).toBe('#');
      expect(safeExternalHref('')).toBe('#');
    });
    it('strips control chars before scheme detection', () => {
      expect(safeExternalHref('java\tscript:alert(1)')).toBe('#');
    });
    it('escapes the returned href for an attribute context', () => {
      expect(safeExternalHref('https://x.com/?a="b"')).toContain('&quot;');
    });
  });
});
