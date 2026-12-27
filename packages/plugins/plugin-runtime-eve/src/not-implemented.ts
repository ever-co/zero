/**
 * @ever-zero/plugin-runtime-eve · not-implemented.ts — the typed NotImplemented marker for setup stubs.
 *
 * Role: the U1 (setup) stubs throw this so Phase B tests compile against the FULL typed signatures and
 *   fail RED for the right reason ("not implemented"), never with a `TypeError: x is not a function`.
 *   Later units replace each stub body and the marker disappears from that call site.
 *
 * FR/CON: TDD MANDATORY (write tests first → red → green). Honest-seams: a stub fails LOUD with the
 *   exact member name; it NEVER fabricates a fake result.
 */

/** A typed marker error for an unimplemented seam member (U1 setup stub). */
export class NotImplementedError extends Error {
  constructor(member: string) {
    super(
      `@ever-zero/plugin-runtime-eve: "${member}" is not implemented yet (043 build unit pending). ` +
        `This is a typed setup stub; the implementing unit lands the real behavior.`,
    );
    this.name = "NotImplementedError";
  }
}

/** Construct a {@link NotImplementedError} for `member` (e.g. `"config.parseEveConfig"`). */
export function notImplemented(member: string): NotImplementedError {
  return new NotImplementedError(member);
}
