/**
 * create-ever-zero — the single source of the package version marker.
 *
 * Kept in its own leaf module (no imports) so both the public `index.ts` surface and the `bin.ts`
 * entry can read it without forming an import cycle.
 *
 * Pre-alpha; parity with sibling @ever-zero/* packages. Bump in lockstep with `package.json`.
 */
export const VERSION = "0.1.2";
