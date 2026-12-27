/**
 * @ever-zero/plugin-ui plugin entry — the path the kernel's discovery convention looks for at the package root
 * (plan.md Project Structure). The real `definePlugin()` instance lives in `src/plugin.ts`; this is
 * a thin re-export so both the discovery convention (`ever.plugin.ts`) and the package `exports`
 * (`src/index.ts`) resolve to the same instance.
 */
export { default, uiPlugin, uiCommandContribution, authAdapterFromContext } from './src/plugin.js';
