/**
 * The Solid renderer (`@ever-zero/plugin-ui/solid`) — Phase 4 of the UI multi-target plan.
 *
 * Lowers the dashboard IR ({@link RenderedView}) to a Solid `JSX.Element` tree via the SAME pure
 * `(IR, ComponentMap<E>) → E` walk every renderer reuses ({@link renderNodeWith}). The default
 * component map is the shared-`cva` {@link solidComponents}; a host may override individual kinds via
 * the `components` prop (the React renderer mirrors this exactly in Phase 5).
 *
 * This is the CLI's self-served UI: the server emits inert HTML (`project-html.ts`), then the browser
 * bundle (`../client/entry.tsx`) hydrates `<main>` into this Solid tree and wires the live console.
 */

import type { JSX } from 'solid-js';
import { renderNodeWith } from '../render/renderer-contract.js';
import type { ComponentMap } from '../render/renderer-contract.js';
import { assertNoIframe } from '../render/kit/catalog.js';
import type { RenderedView } from '../render/render-dashboard.js';
import type { ActionBinding } from '../render/actions/contract.js';
import { makeSolidConnectionPanel, solidComponents } from './components.jsx';

export { solidComponents, makeSolidConnectionPanel } from './components.jsx';
export type { SolidComponentMap } from './components.jsx';

/** Props for {@link DashboardView}: the IR view + an optional per-kind component override map. */
export interface DashboardViewProps {
  /** The rendered view (IR) to lower to Solid. */
  readonly view: RenderedView;
  /**
   * Optional partial override of the default {@link solidComponents}. Provided entries replace the
   * default factory for that kind; omitted kinds keep the shared-`cva` default. A custom `fallback`
   * overrides the default no-op fallback.
   */
  readonly components?: Partial<ComponentMap<JSX.Element>>;
  /**
   * OPTIONAL host binding for the connection-panel mutations (connect/change/disconnect). When
   * supplied, a connection-panel form submit calls `host.onAction(intent, payload)`; when ABSENT the
   * forms fall back to their inert POST `action` — so existing host-less callers compile + render
   * unchanged (no public API break).
   */
  readonly host?: ActionBinding;
}

/**
 * Render a {@link RenderedView} to a Solid tree. Merges any `components` override over the default
 * map, then lowers every top-level node via {@link renderNodeWith}. Guards Principle 6 at entry: a
 * smuggled `iframe` node anywhere in the tree throws before any factory runs.
 *
 * When `host` is supplied, the `connection-panel` factory is rebound to that host (the form submit
 * routes to `host.onAction`); an explicit `components['connection-panel']` override still wins.
 */
export function DashboardView(props: DashboardViewProps): JSX.Element {
  assertNoIframe(props.view.nodes);
  const base: ComponentMap<JSX.Element> = props.host
    ? { ...solidComponents, 'connection-panel': makeSolidConnectionPanel(props.host) }
    : solidComponents;
  const map: ComponentMap<JSX.Element> = props.components ? { ...base, ...props.components } : base;
  // Return the lowered nodes as an array (Solid renders an array of elements directly); avoids a
  // JSX fragment so the output is identical under both the SSR and DOM Solid compilations.
  return props.view.nodes.map((node) => renderNodeWith(node, map)) as unknown as JSX.Element;
}
