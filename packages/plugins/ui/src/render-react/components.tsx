/** @jsxImportSource react */
/**
 * The default React component map for the dashboard IR (Phase 5 of the UI multi-target plan).
 *
 * A byte-for-byte MIRROR of the Solid component map (`../render-solid/components.tsx`): each factory
 * lowers one {@link DashboardNode} kind to a React `ReactElement`, styled with the SAME shared `cva`
 * catalog (`../theme/variants.js`) + `cn()`, so the Platform's React surface is byte-identical to the
 * CLI's self-served Solid UI (same class strings, same tokens). Both maps plug into the SAME pure
 * `(IR, ComponentMap<E>) → E` walk ({@link renderNodeWith}); the maps differ ONLY in the element type
 * (`ReactElement` here vs `JSX.Element` in Solid) and the framework's JSX attribute spelling
 * (`className` vs `class`).
 *
 * The console mount is a DOM terminal SLOT — `<div data-console data-project data-socket>` plus a
 * styled black terminal panel matching the Platform's HostedConsole — NEVER an iframe (Principle 6).
 * On the server it renders inert; the Platform hydrates it client-side.
 *
 * React requires a stable `key` on every sibling in a mapped array (list items, detail-list rows);
 * the keys are derived from the node's own stable fields (index for list items, the row label for
 * detail rows) and never affect the serialized markup the parity test compares.
 */

import { Fragment, useState, type FormEvent, type ReactElement } from 'react';
import { cn } from '../theme/cn.js';
import {
  alertVariants,
  badgeVariants,
  buttonVariants,
  cardClasses,
  inputVariants,
  sidebarMenuButtonVariants,
} from '../theme/variants.js';
import type { ComponentMap } from '../render/renderer-contract.js';
import { MASKED_VALUE_PLACEHOLDER } from '../render/kit/catalog.js';
import type {
  AlertNode,
  BadgeNode,
  ButtonLinkNode,
  ConnectionPanelNode,
  DashboardNode,
  DetailListNode,
  MetricNode,
  StatusBadgeNode,
} from '../render/kit/catalog.js';
import type { ActionBinding, ConnectionAffordance, FormField, NamedFormControl } from '../render/actions/contract.js';
import { collectFormPayload } from '../render/actions/contract.js';
import { safeExternalHref, safeInternalHref } from '../render/project-html.js';

/** The placeholder rendered for a `null` field value (mirrors the inert serializer). */
const NULL_VALUE_PLACEHOLDER = '—';

/** Render a primitive node value, substituting the em-dash placeholder for `null`. */
const valueText = (value: string | number | boolean | null): string =>
  value === null ? NULL_VALUE_PLACEHOLDER : String(value);

/** Map an access-tone badge to the closest cva badge variant. */
const TONE_BADGE_VARIANT: Record<BadgeNode['tone'], BadgeVariant> = {
  ok: 'default',
  warn: 'secondary',
  error: 'destructive',
  neutral: 'outline',
};

/** Map a lifecycle status to the closest cva badge variant. */
const STATUS_BADGE_VARIANT: Record<StatusBadgeNode['status'], BadgeVariant> = {
  active: 'default',
  provisioning: 'secondary',
  dangling: 'destructive',
  archived: 'outline',
};

/** Map an alert tone to the cva alert variant (only `error` maps to destructive). */
const ALERT_VARIANT: Record<AlertNode['tone'], AlertVariant> = {
  info: 'default',
  warn: 'default',
  error: 'destructive',
};

/** Map a button-link variant to the cva button variant. */
const BUTTON_VARIANT: Record<ButtonLinkNode['variant'], ButtonVariant> = {
  default: 'default',
  outline: 'outline',
  ghost: 'ghost',
};

type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';
type AlertVariant = 'default' | 'destructive';
type ButtonVariant = 'default' | 'outline' | 'ghost';

/** Grid column count → the responsive Tailwind class (shared with the Solid renderer). */
const gridColsClass = (columns: 1 | 2 | 3): string =>
  cn(
    'grid gap-4',
    columns === 2 && 'md:grid-cols-2',
    columns === 3 && 'md:grid-cols-3',
  );

/** Metric delta direction → the tone class (048 `metric`; shared with the Solid renderer). */
const METRIC_DELTA_CLASS: Record<NonNullable<MetricNode['delta']>['direction'], string> = {
  up: 'text-xs font-medium text-emerald-600',
  down: 'text-xs font-medium text-destructive',
  flat: 'text-xs font-medium text-muted-foreground',
};

/**
 * Wrap a pre-rendered children array in positional-keyed Fragments. React requires a stable `key` on
 * every sibling rendered from an array; the IR walk hands factories a plain `ReactElement[]`, so the
 * container factories (card/section/grid) route their children through this helper. The keys are
 * positional and never affect the serialized markup (so Solid↔React parity is preserved).
 */
const keyed = (children: ReactElement[]): ReactElement[] =>
  children.map((child, i) => <Fragment key={i}>{child}</Fragment>);

/** A single intent's human label (mirrors the inert serializer + the Solid renderer). */
const INTENT_LABEL: Readonly<Record<ConnectionAffordance['intent'], string>> = {
  'connection.connect': 'Connect',
  'connection.change': 'Change connection',
  'connection.disconnect': 'Disconnect',
};

/** One controlled form field (text/select/hidden), styled with the shared `inputVariants`. */
function ReactField(props: { field: FormField }): ReactElement {
  const f = props.field;
  if (f.kind === 'hidden') {
    return <input type="hidden" name={f.name} defaultValue={f.value ?? ''} />;
  }
  if (f.kind === 'select') {
    // Mark the matching option `selected` (NOT the `<select value>`/`defaultValue` attr) so the SSR
    // markup is byte-identical to the Solid renderer + the inert serializer (cross-renderer parity).
    return (
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">{f.label}</span>
        <select className={cn(inputVariants())} name={f.name} required={f.required} data-async-source={f.asyncSource}>
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value} selected={o.value === (f.value ?? '')}>
              {o.label}
            </option>
          ))}
          {/* Statically-emitted disabled options (e.g. SOON providers): visible roadmap, unpickable. */}
          {(f.disabledOptions ?? []).map((o) => (
            <option key={o.value} value={o.value} disabled>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{f.label}</span>
      <input
        className={cn(inputVariants())}
        type="text"
        name={f.name}
        defaultValue={f.value ?? ''}
        placeholder={f.placeholder}
        required={f.required}
      />
    </label>
  );
}

/**
 * One affordance as a React form. When `host` is bound, the submit is intercepted → `host.onAction`;
 * otherwise it falls back to the inert `action`/`method` POST (so a host-less caller still works). The
 * disconnect type-to-confirm gates the submit button until the typed value equals `match`.
 */
function ReactAffordance(props: { aff: ConnectionAffordance; host?: ActionBinding }): ReactElement {
  const { aff, host } = props;
  const action = aff.action;
  const [confirmValue, setConfirmValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const confirmOk = !action.confirm || confirmValue === action.confirm.match;

  if (!aff.available) {
    return (
      <div className="flex flex-col gap-2" data-intent={aff.intent} data-available="false">
        <h3 className="font-medium tracking-tight">{INTENT_LABEL[aff.intent]}</h3>
        {aff.readOnlyReason && <p className="text-sm text-muted-foreground">{aff.readOnlyReason}</p>}
        <button type="button" className={cn(buttonVariants({ variant: 'outline' }))} disabled>
          {INTENT_LABEL[aff.intent]}
        </button>
      </div>
    );
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (!host) return; // no binding → let the native form POST (inert fallback)
    event.preventDefault();
    // The React renderer's tsconfig has no DOM lib either, so read the form controls through a
    // structural cast (DOM-lib-free) rather than the DOM `HTMLFormElement.elements` member.
    const form = event.currentTarget as unknown as { elements: ArrayLike<NamedFormControl> };
    const payload = collectFormPayload(Array.from(form.elements));
    void host.onAction(aff.intent, payload).then((r) => setError(r.ok ? undefined : r.error ?? 'Action failed'));
  };

  return (
    <form
      className="flex flex-col gap-2"
      method="post"
      action={action.endpoint !== undefined ? safeInternalHref(action.endpoint) : undefined}
      data-intent={aff.intent}
      data-available="true"
      onSubmit={onSubmit}
    >
      <h3 className="font-medium tracking-tight">{INTENT_LABEL[aff.intent]}</h3>
      {action.fields.map((field, i) => (
        <ReactField key={i} field={field} />
      ))}
      {action.confirm && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{action.confirm.label}</span>
          <input
            className={cn(inputVariants())}
            type="text"
            name="confirm"
            required
            onChange={(e) => setConfirmValue((e.currentTarget as unknown as { value: string }).value)}
          />
        </label>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        className={cn(
          buttonVariants({ variant: aff.intent === 'connection.disconnect' ? 'destructive' : 'default' }),
        )}
        disabled={!confirmOk}
      >
        {INTENT_LABEL[aff.intent]}
      </button>
    </form>
  );
}

/** The connection-panel: facts + one form per affordance. Host-aware via {@link makeReactConnectionPanel}. */
function ReactConnectionPanel(props: { node: ConnectionPanelNode; host?: ActionBinding }): ReactElement {
  const c = props.node.connection;
  return (
    <section className={cn(cardClasses(), 'gap-4 px-6')} data-scope={props.node.scope}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Scope</dt>
        <dd className="font-medium text-right">{props.node.scope}</dd>
        <dt className="text-muted-foreground">Host</dt>
        <dd className="font-medium text-right">{c.host}</dd>
        <dt className="text-muted-foreground">Owner</dt>
        <dd className="font-medium text-right">{c.owner}</dd>
        <dt className="text-muted-foreground">Repository</dt>
        <dd className="font-medium text-right">{c.repo}</dd>
        {c.branch !== undefined && (
          <Fragment>
            <dt className="text-muted-foreground">Branch</dt>
            <dd className="font-medium text-right">{c.branch}</dd>
          </Fragment>
        )}
        {c.visibility !== undefined && (
          <Fragment>
            <dt className="text-muted-foreground">Visibility</dt>
            <dd className="font-medium text-right">{c.visibility}</dd>
          </Fragment>
        )}
        <dt className="text-muted-foreground">Status</dt>
        <dd className="font-medium text-right">{c.status}</dd>
        <dt className="text-muted-foreground">Access</dt>
        <dd className="font-medium text-right">{c.access}</dd>
      </dl>
      {props.node.affordances.map((aff, i) => (
        <ReactAffordance key={i} aff={aff} host={props.host} />
      ))}
    </section>
  );
}

/**
 * Build a `connection-panel` factory bound to an OPTIONAL host. With a host, form submits route to
 * `host.onAction`; without one, the forms fall back to their inert POST action — so the default map
 * (no host) and a host-bound override share one component.
 */
export const makeReactConnectionPanel =
  (host?: ActionBinding) =>
  (node: ConnectionPanelNode): ReactElement =>
    <ReactConnectionPanel node={node} host={host} />;

/**
 * The default React {@link ComponentMap}. Every known IR kind has a factory; `fallback` drops an
 * unknown/omitted kind (never throws — matches the inert serializer + the renderer contract).
 */
export const reactComponents: ComponentMap<ReactElement> = {
  heading: (node) => {
    const cls = cn(
      node.level === 1 && 'text-2xl font-semibold tracking-tight',
      node.level === 2 && 'text-lg font-semibold',
      node.level === 3 && 'text-base font-medium',
    );
    if (node.level === 1) return <h1 className={cls}>{node.text}</h1>;
    if (node.level === 2) return <h2 className={cls}>{node.text}</h2>;
    return <h3 className={cls}>{node.text}</h3>;
  },
  text: (node) => <p className="text-sm text-muted-foreground">{node.text}</p>,
  link: (node) => (
    <a className="text-primary underline-offset-4 hover:underline" href={safeInternalHref(node.href)}>
      {node.label}
    </a>
  ),
  field: (node) => (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{node.label}</span>
      <span className="font-medium">{valueText(node.value)}</span>
    </div>
  ),
  list: (_node, children) => (
    <ul className="flex flex-col gap-2">
      {children.map((c, i) => (
        <li key={i}>{c}</li>
      ))}
    </ul>
  ),
  card: (node, children) => (
    <section className={cardClasses()}>
      <div className="px-6">
        <h3 className="font-semibold leading-none tracking-tight">{node.title}</h3>
      </div>
      <div className="px-6 flex flex-col gap-4">{keyed(children)}</div>
    </section>
  ),
  badge: (node) => (
    <span className={cn(badgeVariants({ variant: TONE_BADGE_VARIANT[node.tone] }))}>{node.text}</span>
  ),
  'console-mount': (node) => (
    // A DOM terminal mount slot — NEVER an iframe (Principle 6). The Platform hydrates it: it reads
    // `data-socket` and mounts wterm into the black terminal panel (CLI HostedConsole parity).
    <div
      data-console
      data-project={node.projectName}
      data-socket={node.socketUrl}
      className="bg-black/90 text-white rounded-lg overflow-hidden border min-h-[20rem] font-mono text-sm"
    />
  ),
  action: (node) => (
    <a className={cn(buttonVariants({ variant: 'default' }))} href={safeInternalHref(node.route)}>
      {node.label}
    </a>
  ),
  section: (node, children) => (
    <section className={cn(cardClasses(), 'gap-4')}>
      {(node.title || node.description) && (
        <div className="px-6 flex flex-col gap-1">
          {node.title && <h2 className="font-semibold leading-none tracking-tight">{node.title}</h2>}
          {node.description && <p className="text-sm text-muted-foreground">{node.description}</p>}
        </div>
      )}
      <div className="px-6 flex flex-col gap-4">{keyed(children)}</div>
    </section>
  ),
  grid: (node, children) => <div className={gridColsClass(node.columns)}>{keyed(children)}</div>,
  'detail-list': (node) => <DetailList node={node} />,
  'status-badge': (node) => (
    <span className={cn(badgeVariants({ variant: STATUS_BADGE_VARIANT[node.status] }))}>
      {node.label}
    </span>
  ),
  alert: (node) => (
    <div role="alert" className={cn(alertVariants({ variant: ALERT_VARIANT[node.tone] }))}>
      <strong className="font-medium tracking-tight">{node.title}</strong>
      {node.body && (
        <div data-slot="alert-description" className="text-sm">
          {node.body}
        </div>
      )}
    </div>
  ),
  'button-link': (node) => {
    const href = node.external ? safeExternalHref(node.href) : safeInternalHref(node.href);
    const ext = node.external ? { rel: 'noreferrer', target: '_blank' } : {};
    return (
      <a className={cn(buttonVariants({ variant: BUTTON_VARIANT[node.variant] }))} href={href} {...ext}>
        {node.label}
      </a>
    );
  },
  'console-v2-panel': (node) => (
    // Inert affordance slot — the renderer hydrates it; the data is NOT serialized as markup.
    <div className="rounded-lg border p-4 text-sm" data-panel={node.panel} />
  ),
  // No host bound by default — the forms fall back to their inert POST action (Feature (a)/(c)).
  'connection-panel': makeReactConnectionPanel(),
  // ── The five 048 surface kinds (FR-012/FR-013; all leaves, mirroring the Solid map) ──
  nav: (node) => (
    // The composed chrome region (FR-010/FR-033), wired to the shared sidebarMenuButtonVariants.
    <nav className="flex flex-col gap-1" data-kind="nav">
      {node.items.map((it, i) => (
        <a
          key={i}
          className={cn(
            sidebarMenuButtonVariants({ variant: 'default' }),
            it.active && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
          )}
          href={safeInternalHref(it.href)}
          aria-current={it.active ? 'page' : undefined}
          data-group={it.group}
        >
          {it.label}
        </a>
      ))}
    </nav>
  ),
  table: (node) =>
    node.rows.length === 0 ? (
      <div className="rounded-lg border p-4 text-sm text-muted-foreground" data-kind="table-empty">
        {node.emptyText ?? 'No rows yet.'}
      </div>
    ) : (
      <table className="w-full text-sm" data-kind="table">
        <thead>
          <tr>
            {node.columns.map((c) => (
              <th key={c.key} className="p-2 text-left font-medium text-muted-foreground">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {node.rows.map((row, i) => (
            <tr key={i} className="border-t">
              {node.columns.map((c, ci) => {
                const text = valueText(row[c.key] ?? null);
                const href = ci === 0 ? node.rowHref?.[i] : undefined;
                return (
                  <td key={c.key} className="p-2">
                    {typeof href === 'string' ? (
                      <a
                        className="text-primary underline-offset-4 hover:underline"
                        href={safeInternalHref(href)}
                      >
                        {text}
                      </a>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    ),
  'key-value': (node) => (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm" data-kind="key-value">
      {node.rows.map((r) => (
        <Fragment key={r.key}>
          <dt className="text-muted-foreground">{r.key}</dt>
          {/* Masked rows render the placeholder BY CONSTRUCTION — `value` is never read (FR-014). */}
          <dd className="font-medium text-right" data-masked={r.masked ? 'true' : undefined}>
            {r.masked ? MASKED_VALUE_PLACEHOLDER : valueText(r.value)}
          </dd>
        </Fragment>
      ))}
    </dl>
  ),
  'log-stream': (node) => (
    // An inert DOM stream mount like console-mount — NEVER an iframe (Principle 6, FR-016). The
    // host hydrates it: it reads `data-socket` and attaches the token-gated stream.
    <div
      data-kind="log-stream"
      data-stream-id={node.streamId}
      data-socket={node.socketUrl}
      className="bg-black/90 text-white rounded-lg overflow-hidden border min-h-[12rem] font-mono text-sm"
    >
      {node.seed && node.seed.length > 0 ? <pre className="p-2">{node.seed.join('\n')}</pre> : null}
    </div>
  ),
  metric: (node) => (
    <div className={cn(cardClasses(), 'px-6 gap-1')} data-kind="metric">
      <span className="text-sm text-muted-foreground">{node.label}</span>
      <span className="text-2xl font-semibold tracking-tight">{valueText(node.value)}</span>
      {node.delta ? (
        <span className={METRIC_DELTA_CLASS[node.delta.direction]} data-direction={node.delta.direction}>
          {valueText(node.delta.value)}
        </span>
      ) : null}
    </div>
  ),
  fallback: (_node) => null as unknown as ReactElement,
};

/** A `<dl>` of label/value rows, each optionally linking out (shared layout with the serializer). */
function DetailList(props: { node: DetailListNode }): ReactElement {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {props.node.rows.map((row) => (
        <Fragment key={row.label}>
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="font-medium text-right">
            {row.href !== undefined ? (
              <a className="text-primary underline-offset-4 hover:underline" href={safeInternalHref(row.href)}>
                {valueText(row.value)}
              </a>
            ) : (
              valueText(row.value)
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The IR kinds the default React map covers — exported for the parity test (Phase 5.4). */
export type ReactComponentMap = ComponentMap<ReactElement>;
export type { DashboardNode };
