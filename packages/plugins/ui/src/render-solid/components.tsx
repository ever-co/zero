/**
 * The default Solid component map for the dashboard IR (Phase 4 of the UI multi-target plan).
 *
 * Each factory lowers one {@link DashboardNode} kind to a Solid `JSX.Element`, styled with the
 * SHARED `cva` catalog (`../theme/variants.js`) + `cn()` so the CLI's self-served UI is byte-identical
 * to the Platform's React surface (same class strings, same tokens). The map is built from the same
 * `ComponentMap<E>` seam every renderer uses ({@link renderNodeWith}); the React renderer (Phase 5)
 * mirrors this file exactly, only swapping the element type.
 *
 * The console mount is a DOM terminal SLOT — `<div data-console data-project data-socket>` plus a
 * styled black terminal panel matching the Platform's HostedConsole — NEVER an iframe (Principle 6).
 * The browser bundle (entry.tsx) hydrates it; on the server it renders inert.
 */

import { createSignal, type JSX } from 'solid-js';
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

/** Grid column count → the responsive Tailwind class (shared with the React renderer). */
const gridColsClass = (columns: 1 | 2 | 3): string =>
  cn(
    'grid gap-4',
    columns === 2 && 'md:grid-cols-2',
    columns === 3 && 'md:grid-cols-3',
  );

/** Metric delta direction → the tone class (048 `metric`; shared with the React renderer). */
const METRIC_DELTA_CLASS: Record<NonNullable<MetricNode['delta']>['direction'], string> = {
  up: 'text-xs font-medium text-emerald-600',
  down: 'text-xs font-medium text-destructive',
  flat: 'text-xs font-medium text-muted-foreground',
};

/** A single intent's human label (mirrors the inert serializer). */
const INTENT_LABEL: Readonly<Record<ConnectionAffordance['intent'], string>> = {
  'connection.connect': 'Connect',
  'connection.change': 'Change connection',
  'connection.disconnect': 'Disconnect',
};

/** One controlled form field (text/select/hidden), styled with the shared `inputVariants`. */
function SolidField(props: { field: FormField }): JSX.Element {
  const f = props.field;
  if (f.kind === 'hidden') {
    return <input type="hidden" name={f.name} value={f.value ?? ''} />;
  }
  if (f.kind === 'select') {
    // Mark the matching option `selected` (NOT the `<select value>` prop) so the SSR markup is
    // byte-identical to the React renderer + the inert serializer (cross-renderer parity).
    return (
      <label class="flex flex-col gap-1 text-sm">
        <span class="text-muted-foreground">{f.label}</span>
        <select class={cn(inputVariants())} name={f.name} required={f.required} data-async-source={f.asyncSource}>
          {(f.options ?? []).map((o) => (
            <option value={o.value} selected={o.value === (f.value ?? '')}>
              {o.label}
            </option>
          ))}
          {/* Statically-emitted disabled options (e.g. SOON providers): visible roadmap, unpickable. */}
          {(f.disabledOptions ?? []).map((o) => (
            <option value={o.value} disabled>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label class="flex flex-col gap-1 text-sm">
      <span class="text-muted-foreground">{f.label}</span>
      <input
        class={cn(inputVariants())}
        type="text"
        name={f.name}
        value={f.value ?? ''}
        placeholder={f.placeholder}
        required={f.required}
      />
    </label>
  );
}

/**
 * One affordance as a Solid form. When `host` is bound, the submit is intercepted → `host.onAction`;
 * otherwise it falls back to the inert `action`/`method` POST (so a host-less caller still works). The
 * disconnect type-to-confirm gates the submit button until the typed value equals `match`.
 */
function SolidAffordance(props: { aff: ConnectionAffordance; host?: ActionBinding }): JSX.Element {
  const aff = props.aff;
  const action = aff.action;
  const [confirmValue, setConfirmValue] = createSignal('');
  const [error, setError] = createSignal<string | undefined>(undefined);
  const confirmOk = (): boolean => !action.confirm || confirmValue() === action.confirm.match;

  if (!aff.available) {
    return (
      <div class="flex flex-col gap-2" data-intent={aff.intent} data-available="false">
        <h3 class="font-medium tracking-tight">{INTENT_LABEL[aff.intent]}</h3>
        {aff.readOnlyReason && <p class="text-sm text-muted-foreground">{aff.readOnlyReason}</p>}
        <button type="button" class={cn(buttonVariants({ variant: 'outline' }))} disabled>
          {INTENT_LABEL[aff.intent]}
        </button>
      </div>
    );
  }

  const onSubmit = (event: SubmitEvent & { currentTarget: HTMLFormElement }): void => {
    if (!props.host) return; // no binding → let the native form POST (inert fallback)
    event.preventDefault();
    // The handler runs ONLY in the browser (the SSR build never fires it). The Solid SSR tsconfig has
    // no DOM lib, so read the form controls through a structural cast (DOM-lib-free) rather than the
    // DOM `HTMLFormElement.elements` member that this config does not know.
    const form = event.currentTarget as unknown as { elements: ArrayLike<NamedFormControl> };
    const payload = collectFormPayload(Array.from(form.elements));
    void props.host.onAction(aff.intent, payload).then((r) => setError(r.ok ? undefined : r.error ?? 'Action failed'));
  };

  return (
    <form
      class="flex flex-col gap-2"
      method="post"
      action={action.endpoint !== undefined ? safeInternalHref(action.endpoint) : undefined}
      data-intent={aff.intent}
      data-available="true"
      onSubmit={onSubmit}
    >
      <h3 class="font-medium tracking-tight">{INTENT_LABEL[aff.intent]}</h3>
      {action.fields.map((field) => <SolidField field={field} />)}
      {action.confirm && (
        <label class="flex flex-col gap-1 text-sm">
          <span class="text-muted-foreground">{action.confirm.label}</span>
          <input
            class={cn(inputVariants())}
            type="text"
            name="confirm"
            required
            onInput={(e) => setConfirmValue((e.currentTarget as unknown as { value: string }).value)}
          />
        </label>
      )}
      {error() && <p class="text-sm text-destructive" role="alert">{error()}</p>}
      <button
        type="submit"
        class={cn(buttonVariants({ variant: aff.intent === 'connection.disconnect' ? 'destructive' : 'default' }))}
        disabled={!confirmOk()}
      >
        {INTENT_LABEL[aff.intent]}
      </button>
    </form>
  );
}

/** The connection-panel: facts + one form per affordance. Host-aware via {@link makeSolidConnectionPanel}. */
function SolidConnectionPanel(props: { node: ConnectionPanelNode; host?: ActionBinding }): JSX.Element {
  const c = props.node.connection;
  return (
    <section class={cn(cardClasses(), 'gap-4 px-6')} data-scope={props.node.scope}>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt class="text-muted-foreground">Scope</dt>
        <dd class="font-medium text-right">{props.node.scope}</dd>
        <dt class="text-muted-foreground">Host</dt>
        <dd class="font-medium text-right">{c.host}</dd>
        <dt class="text-muted-foreground">Owner</dt>
        <dd class="font-medium text-right">{c.owner}</dd>
        <dt class="text-muted-foreground">Repository</dt>
        <dd class="font-medium text-right">{c.repo}</dd>
        {c.branch !== undefined && (
          <>
            <dt class="text-muted-foreground">Branch</dt>
            <dd class="font-medium text-right">{c.branch}</dd>
          </>
        )}
        {c.visibility !== undefined && (
          <>
            <dt class="text-muted-foreground">Visibility</dt>
            <dd class="font-medium text-right">{c.visibility}</dd>
          </>
        )}
        <dt class="text-muted-foreground">Status</dt>
        <dd class="font-medium text-right">{c.status}</dd>
        <dt class="text-muted-foreground">Access</dt>
        <dd class="font-medium text-right">{c.access}</dd>
      </dl>
      {props.node.affordances.map((aff) => <SolidAffordance aff={aff} host={props.host} />)}
    </section>
  );
}

/**
 * Build a `connection-panel` factory bound to an OPTIONAL host. With a host, form submits route to
 * `host.onAction`; without one, the forms fall back to their inert POST action — so the default map
 * (no host) and a host-bound override share one component.
 */
export const makeSolidConnectionPanel =
  (host?: ActionBinding) =>
  (node: ConnectionPanelNode): JSX.Element =>
    <SolidConnectionPanel node={node} host={host} />;

/**
 * The default Solid {@link ComponentMap}. Every known IR kind has a factory; `fallback` drops an
 * unknown/omitted kind (never throws — matches the inert serializer + the renderer contract).
 */
export const solidComponents: ComponentMap<JSX.Element> = {
  heading: (node) => {
    const cls = cn(
      node.level === 1 && 'text-2xl font-semibold tracking-tight',
      node.level === 2 && 'text-lg font-semibold',
      node.level === 3 && 'text-base font-medium',
    );
    if (node.level === 1) return <h1 class={cls}>{node.text}</h1>;
    if (node.level === 2) return <h2 class={cls}>{node.text}</h2>;
    return <h3 class={cls}>{node.text}</h3>;
  },
  text: (node) => <p class="text-sm text-muted-foreground">{node.text}</p>,
  link: (node) => (
    <a class="text-primary underline-offset-4 hover:underline" href={safeInternalHref(node.href)}>
      {node.label}
    </a>
  ),
  field: (node) => (
    <div class="flex items-center justify-between gap-4 text-sm">
      <span class="text-muted-foreground">{node.label}</span>
      <span class="font-medium">{valueText(node.value)}</span>
    </div>
  ),
  list: (_node, children) => <ul class="flex flex-col gap-2">{children.map((c) => <li>{c}</li>)}</ul>,
  card: (node, children) => (
    <section class={cardClasses()}>
      <div class="px-6">
        <h3 class="font-semibold leading-none tracking-tight">{node.title}</h3>
      </div>
      <div class="px-6 flex flex-col gap-4">{children}</div>
    </section>
  ),
  badge: (node) => (
    <span class={cn(badgeVariants({ variant: TONE_BADGE_VARIANT[node.tone] }))}>{node.text}</span>
  ),
  'console-mount': (node) => (
    // A DOM terminal mount slot — NEVER an iframe (Principle 6). The browser bundle reads
    // `data-socket` and mounts wterm into the black terminal panel (Platform HostedConsole parity).
    <div
      data-console
      data-project={node.projectName}
      data-socket={node.socketUrl}
      class="bg-black/90 text-white rounded-lg overflow-hidden border min-h-[20rem] font-mono text-sm"
    />
  ),
  action: (node) => (
    <a class={cn(buttonVariants({ variant: 'default' }))} href={safeInternalHref(node.route)}>
      {node.label}
    </a>
  ),
  section: (node, children) => (
    <section class={cn(cardClasses(), 'gap-4')}>
      {(node.title || node.description) && (
        <div class="px-6 flex flex-col gap-1">
          {node.title && <h2 class="font-semibold leading-none tracking-tight">{node.title}</h2>}
          {node.description && <p class="text-sm text-muted-foreground">{node.description}</p>}
        </div>
      )}
      <div class="px-6 flex flex-col gap-4">{children}</div>
    </section>
  ),
  grid: (node, children) => <div class={gridColsClass(node.columns)}>{children}</div>,
  'detail-list': (node) => <DetailList node={node} />,
  'status-badge': (node) => (
    <span class={cn(badgeVariants({ variant: STATUS_BADGE_VARIANT[node.status] }))}>
      {node.label}
    </span>
  ),
  alert: (node) => (
    <div role="alert" class={cn(alertVariants({ variant: ALERT_VARIANT[node.tone] }))}>
      <strong class="font-medium tracking-tight">{node.title}</strong>
      {node.body && <div data-slot="alert-description" class="text-sm">{node.body}</div>}
    </div>
  ),
  'button-link': (node) => {
    const href = node.external ? safeExternalHref(node.href) : safeInternalHref(node.href);
    const ext = node.external ? { rel: 'noreferrer', target: '_blank' } : {};
    return (
      <a class={cn(buttonVariants({ variant: BUTTON_VARIANT[node.variant] }))} href={href} {...ext}>
        {node.label}
      </a>
    );
  },
  'console-v2-panel': (node) => (
    // Inert affordance slot — the renderer hydrates it; the data is NOT serialized as markup.
    <div class="rounded-lg border p-4 text-sm" data-panel={node.panel} />
  ),
  // No host bound by default — the forms fall back to their inert POST action (Feature (a)/(c)).
  'connection-panel': makeSolidConnectionPanel(),
  // ── The five 048 surface kinds (FR-012/FR-013; all leaves, mirrored in the React map) ──
  nav: (node) => (
    // The composed chrome region (FR-010/FR-033), wired to the shared sidebarMenuButtonVariants.
    <nav class="flex flex-col gap-1" data-kind="nav">
      {node.items.map((it) => (
        <a
          class={cn(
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
      <div class="rounded-lg border p-4 text-sm text-muted-foreground" data-kind="table-empty">
        {node.emptyText ?? 'No rows yet.'}
      </div>
    ) : (
      <table class="w-full text-sm" data-kind="table">
        <thead>
          <tr>
            {node.columns.map((c) => (
              <th class="p-2 text-left font-medium text-muted-foreground">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {node.rows.map((row, i) => (
            <tr class="border-t">
              {node.columns.map((c, ci) => {
                const text = valueText(row[c.key] ?? null);
                const href = ci === 0 ? node.rowHref?.[i] : undefined;
                return (
                  <td class="p-2">
                    {typeof href === 'string' ? (
                      <a class="text-primary underline-offset-4 hover:underline" href={safeInternalHref(href)}>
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
    <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm" data-kind="key-value">
      {node.rows.map((r) => (
        <>
          <dt class="text-muted-foreground">{r.key}</dt>
          {/* Masked rows render the placeholder BY CONSTRUCTION — `value` is never read (FR-014). */}
          <dd class="font-medium text-right" data-masked={r.masked ? 'true' : undefined}>
            {r.masked ? MASKED_VALUE_PLACEHOLDER : valueText(r.value)}
          </dd>
        </>
      ))}
    </dl>
  ),
  'log-stream': (node) => (
    // An inert DOM stream mount like console-mount — NEVER an iframe (Principle 6, FR-016). The
    // client bundle reads `data-socket` and attaches the token-gated stream.
    <div
      data-kind="log-stream"
      data-stream-id={node.streamId}
      data-socket={node.socketUrl}
      class="bg-black/90 text-white rounded-lg overflow-hidden border min-h-[12rem] font-mono text-sm"
    >
      {node.seed && node.seed.length > 0 ? <pre class="p-2">{node.seed.join('\n')}</pre> : null}
    </div>
  ),
  metric: (node) => (
    <div class={cn(cardClasses(), 'px-6 gap-1')} data-kind="metric">
      <span class="text-sm text-muted-foreground">{node.label}</span>
      <span class="text-2xl font-semibold tracking-tight">{valueText(node.value)}</span>
      {node.delta ? (
        <span class={METRIC_DELTA_CLASS[node.delta.direction]} data-direction={node.delta.direction}>
          {valueText(node.delta.value)}
        </span>
      ) : null}
    </div>
  ),
  fallback: (_node) => null,
};

/** A `<dl>` of label/value rows, each optionally linking out (shared layout with the serializer). */
function DetailList(props: { node: DetailListNode }): JSX.Element {
  return (
    <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {props.node.rows.map((row) => (
        <>
          <dt class="text-muted-foreground">{row.label}</dt>
          <dd class="font-medium text-right">
            {row.href !== undefined ? (
              <a class="text-primary underline-offset-4 hover:underline" href={safeInternalHref(row.href)}>
                {valueText(row.value)}
              </a>
            ) : (
              valueText(row.value)
            )}
          </dd>
        </>
      ))}
    </dl>
  );
}

/** The IR kinds the default Solid map covers — exported for the parity test (Phase 5.2). */
export type SolidComponentMap = ComponentMap<JSX.Element>;
export type { DashboardNode };
