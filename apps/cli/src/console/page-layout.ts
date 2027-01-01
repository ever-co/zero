/** Local, inert presentation for pages created in the console. No remote assets. */
export const PAGE_STYLE = `
  :root { color-scheme: light; color: #202b25; background: #f9f8f3; font: 16px/1.5 system-ui, sans-serif }
  body { margin: 0 }
  main { max-width: 56rem; margin: auto; padding: 32px clamp(24px, 6vw, 64px); overflow-wrap: anywhere }
  nav, footer { display: flex; flex-wrap: wrap; align-items: baseline; gap: 12px 24px; font-size: .9375rem }
  nav { padding-bottom: 20px; border-bottom: 1px solid #bec9c0 }
  a { color: #285d46; text-underline-offset: .25em; text-decoration-color: #9cafa2 }
  a:hover, a:focus-visible { text-decoration-color: currentColor }
  a:focus-visible { outline: 2px solid currentColor; outline-offset: 4px }
  [aria-current] { color: #202b25; text-decoration-thickness: 2px; text-decoration-color: #285d46 }
  article { padding: clamp(48px, 10vw, 112px) 0; font: 1.375rem/1.6 Georgia, serif }
  h1 { margin: 0; font-size: clamp(2.75rem, 7vw, 5rem); font-weight: 400; line-height: 1.08; letter-spacing: -.035em; text-wrap: balance }
  p { max-width: 52ch; margin: 24px 0 0; color: #445449 }
  footer { padding-top: 20px; border-top: 1px solid #bec9c0; justify-content: space-between }
  footer a:last-child { margin-left: auto }
  pre { overflow: auto }
`;

/** Titles have been HTML-escaped. Routes come from validated page slugs. */
export function pageLayout(
  pages: readonly { route: string; title: string }[],
  route: string,
  article: string,
): string {
  const nav = pages.map((p) => {
    const current = p.route === route ? ' aria-current="page"' : "";
    return `<a href="${p.route}"${current}>${p.route === "/" ? "Home" : p.title}</a>`;
  });
  const next = pages.length > 1 ? pages[(pages.findIndex((p) => p.route === route) + 1) % pages.length] : undefined;
  const onward = next ? `<a href="${next.route}">${next.title} <span aria-hidden="true">→</span></a>` : "";
  return `<nav aria-label="Pages">${nav.join("")}</nav><article>${article}</article>` +
    `<footer><a href="${route}.md">View Markdown</a>${onward}</footer>`;
}
