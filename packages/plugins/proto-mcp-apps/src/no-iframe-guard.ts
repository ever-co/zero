/**
 * @ever-zero/proto-mcp-apps — the no-iframe guard (FR-015, NFR-001, Principle 6 *scoped*).
 *
 * The no-iframe rule (Constitution Principle 6 / §9.4) governs the markup Ever Zero renders into a
 * browser IT CONTROLS — the HUMAN projection. The agent projection emits an INERT bundle that a
 * FOREIGN host frames in ITS OWN sandbox per SEP-1865; that host's iframe is the host's trust
 * boundary, not Ever Zero's. So the rule for THIS plugin is sharp: Ever Zero adds NO iframe to any surface it
 * controls, and the emitted bundle itself contains no iframe (it is inert, framed only by the host).
 *
 * This module asserts that invariant on the emitted bundle: the `ui://` HTML the plugin produces
 * MUST NOT contain an `<iframe` (the host frames it; the bundle does not frame anything). The human
 * projection of the same plan stays iframe-free and unchanged — verified by the human-projection
 * test, which renders the SAME plan through the human path.
 *
 * Spec: FR-015, NFR-001, acceptance #9, quickstart §6. Design: §9.4 *Scope*, §36.
 */

/** Thrown when an iframe is detected in an Ever Zero-controlled/emitted surface (Principle 6 scoped). */
export class IframeInControlledSurfaceError extends Error {
  constructor(where: string) {
    super(
      `no-iframe violation: an <iframe was found in ${where}, an Ever Zero-controlled surface. ` +
        `Ever Zero emits an INERT bundle; the FOREIGN host frames it in its own sandbox (Principle 6, ` +
        `§9.4 Scope). Ever Zero MUST NOT add an iframe to any surface it controls.`,
    );
    this.name = 'IframeInControlledSurfaceError';
  }
}

/** Case-insensitive detector for an opening iframe tag (`<iframe`, `< IFRAME`, etc.). */
const IFRAME_OPEN = /<\s*iframe\b/i;

/** True iff the markup contains an opening `<iframe` tag. */
export function containsIframe(html: string): boolean {
  return IFRAME_OPEN.test(html);
}

/**
 * Assert the emitted bundle is iframe-free. Called on `emit-bundle` output before the resource is
 * returned, so a renderer regression that smuggled an iframe into Ever Zero's output fails closed here.
 * `where` names the surface for the diagnostic (e.g. "the emitted ui:// bundle").
 */
export function assertNoIframe(html: string, where = 'the emitted ui:// bundle'): void {
  if (containsIframe(html)) {
    throw new IframeInControlledSurfaceError(where);
  }
}
