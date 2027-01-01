/** Escape a string for safe insertion into HTML text / attribute context. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a Markdown string to INERT HTML for the dev preview and offline build (Constitution P6: never script/iframe).
 *
 * The offline provider emits a page's grounded content as ONE Markdown `Text` node, so escaping it raw
 * (the old behavior) showed literal `#`/`-`/`**` in the browser — a "website" that looked like a text
 * dump. This is a small, dependency-free, SAFE Markdown subset: ATX headings (`#`..`######`),
 * unordered (`-`/`*`) and ordered (`1.`) lists, blockquotes, fenced/`` `code` `` and `**bold**` /
 * `*italic*`, and `[text](url)` links — every text run is HTML-escaped FIRST (no raw-HTML passthrough)
 * and link hrefs are sanitized to `http(s):`/`mailto:`/relative only (no `javascript:`), so the output
 * is inert. Production rendering still flows through the resolved render kit (e.g. `@ever-zero/kit-html`);
 * this is the built-in lowering for authored Markdown without a render kit.
 */
export function markdownToInertHtml(md: string): string {
  const sanitizeHref = (raw: string): string => {
    const href = raw.trim();
    if (/^(https?:|mailto:)/i.test(href)) return href;
    if (/^[/#.]/.test(href)) return href; // relative / anchor / path
    return "#"; // drop javascript:, data:, and anything unrecognized
  };
  // Inline spans on an ALREADY-escaped string (so injected markup can never become live HTML).
  const inline = (text: string): string => {
    let s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, (_m, c: string) => `<code>${c}</code>`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      // `url` was escaped; unescape &amp; for the href check, re-escape for the attribute.
      const decoded = url.replace(/&amp;/g, "&");
      return `<a href="${escapeHtml(sanitizeHref(decoded))}">${label}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, (_m, b: string) => `<strong>${b}</strong>`);
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (_m, pre: string, i: string) => `${pre}<em>${i}</em>`);
    return s;
  };
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") { i++; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2]!.trim())}</h${level}>`);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? "")) { quote.push((lines[i] ?? "").replace(/^>\s?/, "")); i++; }
      out.push(`<blockquote>${inline(quote.join(" "))}</blockquote>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? "")) { items.push((lines[i] ?? "").replace(/^\s*[-*]\s+/, "")); i++; }
      out.push(`<ul>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) { items.push((lines[i] ?? "").replace(/^\s*\d+\.\s+/, "")); i++; }
      out.push(`<ol>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ol>`);
      continue;
    }
    // A paragraph runs until the next blank line.
    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? "").trim() !== "" && !/^(#{1,6})\s|^>\s?|^\s*[-*]\s+|^\s*\d+\.\s+/.test(lines[i] ?? "")) {
      para.push(lines[i] ?? "");
      i++;
    }
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("");
}
