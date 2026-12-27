/** @jsxImportSource react */
/**
 * The React renderer (`@ever-zero/plugin-ui/react`) — Phase 5 of the UI multi-target plan.
 *
 * Lowers the dashboard IR ({@link RenderedView}) to a React `ReactElement` tree via the SAME pure
 * `(IR, ComponentMap<E>) → E` walk every renderer reuses ({@link renderNodeWith}). The default
 * component map is the shared-`cva` {@link reactComponents}; a host may override individual kinds via
 * the `components` prop. This MIRRORS the Solid renderer (`../render-solid/index.tsx`) exactly — same
 * walk, same override semantics, same Principle-6 guard — only the element type differs.
 *
 * This is the Platform's React surface: one-app.ever.co renders the dashboard with React, while the CLI
 * self-serves the identical view with Solid. Because both lower the SAME IR through the SAME walk and
 * the SAME `cva` classes, the two surfaces are structurally + visually equivalent (the Phase 5 parity
 * test asserts it).
 */

import { Fragment, type ReactElement } from 'react';
import { renderNodeWith } from '../render/renderer-contract.js';
import type { ComponentMap } from '../render/renderer-contract.js';
import { assertNoIframe } from '../render/kit/catalog.js';
import type { RenderedView } from '../render/render-dashboard.js';
import type { ActionBinding } from '../render/actions/contract.js';
import { makeReactConnectionPanel, reactComponents } from './components.js';

export { reactComponents, makeReactConnectionPanel } from './components.js';
export type { ReactComponentMap } from './components.js';

/** Props for {@link DashboardView}: the IR view + an optional per-kind component override map. */
export interface DashboardViewProps {
  /** The rendered view (IR) to lower to React. */
  readonly view: RenderedView;
  /**
   * Optional partial override of the default {@link reactComponents}. Provided entries replace the
   * default factory for that kind; omitted kinds keep the shared-`cva` default. A custom `fallback`
   * overrides the default no-op fallback.
   */
  readonly components?: Partial<ComponentMap<ReactElement>>;
  /**
   * OPTIONAL host binding for the connection-panel mutations (connect/change/disconnect). When
   * supplied, a connection-panel form submit calls `host.onAction(intent, payload)`; when ABSENT the
   * forms fall back to their inert POST `action` — so existing host-less callers compile + render
   * unchanged (no public API break).
   */
  readonly host?: ActionBinding;
}

/**
 * Render a {@link RenderedView} to a React tree. Merges any `components` override over the default
 * map, then lowers every top-level node via {@link renderNodeWith}. Guards Principle 6 at entry: a
 * smuggled `iframe` node anywhere in the tree throws before any factory runs.
 *
 * When `host` is supplied, the `connection-panel` factory is rebound to that host (the form submit
 * routes to `host.onAction`); an explicit `components['connection-panel']` override still wins.
 *
 * Returns a keyed React fragment wrapping the top-level nodes (React requires a stable `key` on each
 * sibling in a list); the keys are positional and never affect the serialized markup.
 */
export function DashboardView(props: DashboardViewProps): ReactElement {
  assertNoIframe(props.view.nodes);
  const base: ComponentMap<ReactElement> = props.host
    ? { ...reactComponents, 'connection-panel': makeReactConnectionPanel(props.host) }
    : reactComponents;
  const map: ComponentMap<ReactElement> = props.components ? { ...base, ...props.components } : base;
  return (
    <>
      {props.view.nodes.map((node, i) => (
        <Fragment key={i}>{renderNodeWith(node, map)}</Fragment>
      ))}
    </>
  );
}
