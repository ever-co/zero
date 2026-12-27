/**
 * The SERIALISABLE host-bound action contract for the {@link ConnectionPanelNode} (Feature (a): the
 * editable Git connection — connect / change / disconnect — surfaced by @ever-zero/plugin-ui and bound by
 * the host).
 *
 * Design constraints (load-bearing):
 *   - NO behaviour ships in the package. A {@link HostAction} is pure DATA — a POST endpoint + form
 *     fields + an optional type-to-confirm guard — so the inert-HTML target serializes it to a real
 *     `<form method=post>` with no script (progressive-enhancement baseline, Principle 6). The HOST
 *     binds the mutation (Octokit / git remote / DB write); the package never performs it.
 *   - SCOPE-AGNOSTIC. {@link buildConnectionPanel} emits the SAME node shape for a PROJECT data-repo
 *     (Feature (a)) and a WORKSPACE registry-repo (Feature (c)); the only difference is the `scope`
 *     field + the caps the caller passes. The platform reuses this EXACT factory for both.
 *   - ADDITIVE. This module introduces NO change to the 16 pre-existing IR kinds or the public
 *     React/Solid API; the connection-panel is the additive 17th kind (catalog.ts).
 *
 * The serialisable contract (`HostAction`, `FormField`, `ConfirmGuard`, `ConnectionAffordance`,
 * `ConnectionFacts`) carries no functions, so it round-trips through JSON (the cache key, the embedded
 * `<script id="__ever_view">` IR, an RPC boundary). The only function-bearing type is
 * {@link ActionBinding} — the OPTIONAL host interface a live renderer (Solid/React) threads in to turn
 * a form submit into `host.onAction(intent, payload)`; absent a binding the inert form action is the
 * fallback, so existing callers with no host keep compiling + rendering.
 */

import type { ConnectionPanelNode } from '../kit/catalog.js';

/** The three mutations a connection panel can offer. The closed intent vocabulary (a discriminator). */
export const CONNECTION_INTENTS = ['connection.connect', 'connection.change', 'connection.disconnect'] as const;

/** A connection mutation intent — `connection.connect` | `connection.change` | `connection.disconnect`. */
export type ConnectionIntent = (typeof CONNECTION_INTENTS)[number];

/** The connect intent const (re-exported individually for ergonomic host imports). */
export const INTENT_CONNECT: ConnectionIntent = 'connection.connect';
/** The change intent const. */
export const INTENT_CHANGE: ConnectionIntent = 'connection.change';
/** The disconnect intent const. */
export const INTENT_DISCONNECT: ConnectionIntent = 'connection.disconnect';

/** The kinds of form control a {@link FormField} can be (mirrors a minimal HTML input vocabulary). */
export type FormFieldKind = 'text' | 'select' | 'hidden';

/**
 * A serialisable HINT that a `select` field's live options are filled by the HOST (the package stays
 * headless — it never reaches a Git API). The host reads this marker and populates the `<select>`'s
 * options from the matching async source (the actor's repo owners / a chosen owner's repos / a chosen
 * repo's branches). A pure string discriminator so the {@link FormField} still round-trips through JSON.
 *   - `git-owners`:   the orgs/users the actor can write to.
 *   - `git-repos`:    the repos under the currently-selected owner.
 *   - `git-branches`: the branches of the currently-selected repo.
 */
export type FormFieldAsyncSource = 'git-owners' | 'git-repos' | 'git-branches';

/** One `<select>` option (value + human label). */
export interface FormFieldOption {
  readonly value: string;
  readonly label: string;
}

/**
 * One serialisable form field of a {@link HostAction}. Lowered to a real `<input>`/`<select>` in the
 * inert-HTML target (with the value escaped) and to a controlled control in the live renderers. NO
 * function members — pure data so the action round-trips through JSON.
 */
export interface FormField {
  /** The field name (the POST body key). */
  readonly name: string;
  /** The human-facing label. */
  readonly label: string;
  /** The control kind. */
  readonly kind: FormFieldKind;
  /** A prefilled value (e.g. the current owner/repo when changing a connection). */
  readonly value?: string;
  /** Whether the field is required (mapped to the HTML `required` attribute). */
  readonly required?: boolean;
  /** Placeholder text for a `text` field. */
  readonly placeholder?: string;
  /** The `<select>` options when `kind === 'select'`. */
  readonly options?: readonly FormFieldOption[];
  /**
   * A HINT that this `select`'s live options are filled by the HOST (the package is headless — it
   * never reaches a Git API). When present, the package emits the `<select>` with whatever static
   * `options`/`disabledOptions` it has; the host reads this marker and injects the async-loaded
   * options (owners/repos/branches). A pure string — the field still serialises to JSON.
   */
  readonly asyncSource?: FormFieldAsyncSource;
  /**
   * STATICALLY-EMITTED disabled `<select>` options — choices the package knows are unavailable up
   * front (e.g. SOON Git hosts: GitLab, Bitbucket). Lowered to `<option disabled>` in every target so
   * the user SEES the roadmap without being able to pick it. Pure data — serialises to JSON. Distinct
   * from {@link asyncSource} (host-filled enabled options); the two compose on one field.
   */
  readonly disabledOptions?: readonly FormFieldOption[];
}

/**
 * A type-to-confirm guard. The user must type `match` into a confirmation field before the
 * destructive action submits. Used ONLY on the disconnect affordance — the inert target renders an
 * extra required input whose expected value is shown in `label`; the live renderers gate the submit
 * button until the typed value equals `match`.
 */
export interface ConfirmGuard {
  readonly kind: 'type-to-confirm';
  /** The exact string the user must type to confirm (e.g. the repo `owner/repo`). */
  readonly match: string;
  /** The confirmation prompt (e.g. `Type acme/jobs to confirm disconnect`). */
  readonly label: string;
}

/**
 * A serialisable, host-bound action. Pure DATA: a POST `endpoint` + the `fields` to submit + an
 * optional type-to-confirm `confirm` guard. The package emits this; the HOST binds what the POST
 * does. There is no client behaviour in the package — the inert-HTML target serializes this to a real
 * `<form method=post action=endpoint>`; the live renderers optionally route the submit through
 * {@link ActionBinding} (falling back to the same form action when no binding is present).
 */
export interface HostAction {
  /** The connection intent this action performs. */
  readonly intent: ConnectionIntent;
  /** Always POST — a mutation, never a GET (no side effects on navigation/crawl). */
  readonly method: 'POST';
  /**
   * The host endpoint the form posts to. OPTIONAL: when omitted the host MUST bind a live
   * {@link ActionBinding} (the inert form then posts to the current URL as a degenerate fallback).
   */
  readonly endpoint?: string;
  /** The form fields to collect + submit. */
  readonly fields: readonly FormField[];
  /** A type-to-confirm guard (disconnect only). */
  readonly confirm?: ConfirmGuard;
}

/**
 * One affordance on the connection panel: an intent, its serialisable {@link HostAction}, and whether
 * it is currently available. When unavailable (`available: false`) the renderers show the action as a
 * disabled/explained control rather than a live form, with the `readOnlyReason` as the explanation
 * (e.g. the CLI single-project mode where there is no connect/change concept).
 */
export interface ConnectionAffordance {
  readonly intent: ConnectionIntent;
  readonly action: HostAction;
  readonly available: boolean;
  /** Why this affordance is unavailable (shown when `available === false`). */
  readonly readOnlyReason?: string;
}

/**
 * The OPTIONAL host interface a live renderer threads in (via the `host` prop on `DashboardView`) to
 * turn a connection-panel form submit into a host call. This is the ONE function-bearing type in the
 * contract — it never travels through JSON; it is wired at render time. When NO binding is supplied,
 * the live forms fall back to their inert `action`/`method` so existing host-less callers keep
 * compiling and rendering (no public API break).
 */
export interface ActionBinding {
  /**
   * Perform a connection mutation. `payload` is the collected form field name→value map. Resolves to
   * `{ ok: true }` on success or `{ ok: false, error }` so the renderer can surface the outcome.
   */
  onAction(intent: ConnectionIntent, payload: Record<string, string>): Promise<{ ok: boolean; error?: string }>;
}

/** The minimal shape of one form control the payload extractor reads (DOM-lib-free, structural). */
export interface NamedFormControl {
  readonly name: string;
  readonly value: string;
}

/**
 * Collect a `name → value` payload from a form's controls, skipping the type-to-confirm `confirm`
 * field (the host knows the target; the confirmation never travels in the payload). Shared by the
 * Solid + React renderers so both submit IDENTICAL payloads. Pure + DOM-lib-free (it takes a
 * structural {@link NamedFormControl}[] so the SSR Solid build — which has no DOM lib — still compiles).
 */
export function collectFormPayload(controls: Iterable<NamedFormControl>): Record<string, string> {
  const payload: Record<string, string> = {};
  for (const c of controls) {
    if (c.name && c.name !== 'confirm') payload[c.name] = c.value;
  }
  return payload;
}

/** The scope a connection panel describes: a single PROJECT data-repo, or the WORKSPACE registry-repo. */
export type ConnectionScope = 'project' | 'workspace';

/** The reachability/authorization state of a connection (mirrors the data-repo access vocabulary). */
export type ConnectionStatus = 'connected' | 'disconnected' | 'unauthorized' | 'missing';

/**
 * The facts a connection panel renders — the current Git connection, as plain data. Carries no
 * secrets (the token is referenced by name + resolved by the host, never embedded here, Principle 9).
 */
export interface ConnectionFacts {
  /** Git host token (e.g. `github`, `gitlab`). */
  readonly host: string;
  /** The repo owner/org. */
  readonly owner: string;
  /** The repo name. */
  readonly repo: string;
  /** Optional branch/ref. */
  readonly branch?: string;
  /** Optional visibility. */
  readonly visibility?: 'public' | 'private';
  /** The connection's reachability/authorization state. */
  readonly status: ConnectionStatus;
  /** Whether the host token currently authorizes access. */
  readonly access: 'ok' | 'unauthorized' | 'missing';
}

/**
 * The per-intent availability + read-only reasons the caller passes to {@link buildConnectionPanel}.
 * A CLI single-project caller passes all-false caps + a `readOnlyReason`; the platform passes the
 * caps it computed from the actor's permissions + the connection state.
 */
export interface ConnectionCaps {
  readonly canConnect: boolean;
  readonly canChange: boolean;
  readonly canDisconnect: boolean;
  /** A single reason applied to every affordance the caps make unavailable (the read-only default). */
  readonly readOnlyReason?: string;
  /**
   * OPTIONAL classification of WHY the affordances are read-only, so the host can distinguish two very
   * different unavailable states (the {@link readOnlyReason} text alone cannot):
   *   - `state`: the action does not exist in this STATE (e.g. the CLI single-project mode has no
   *     connect/change concept) — the host may OMIT the affordance entirely.
   *   - `rbac`:  the actor LACKS PERMISSION (e.g. a viewer on a team project) — the host should SHOW
   *     the affordance with an explanatory note rather than hide it.
   * Additive + purely advisory: the package itself renders read-only affordances identically; this is
   * a hint the host reads when deciding to omit vs. show-with-note.
   */
  readonly readOnlyKind?: 'rbac' | 'state';
}

/**
 * The per-scope endpoint routes the host binds. OPTIONAL: when omitted, each {@link HostAction} emits
 * with NO `endpoint` (the host MUST then bind a live {@link ActionBinding}). When present, the inert
 * forms post to these real routes (the progressive-enhancement baseline works with JS disabled).
 */
export interface ConnectionRoutes {
  readonly connect?: string;
  readonly change?: string;
  readonly disconnect?: string;
}

/** Input to {@link buildConnectionPanel}. Scope-agnostic — the platform passes the same shape for a
 * project data-repo (Feature (a)) and a workspace registry-repo (Feature (c)). */
export interface BuildConnectionPanelInput {
  /** Which scope this panel describes. */
  readonly scope: ConnectionScope;
  /** The current connection facts. */
  readonly connection: ConnectionFacts;
  /** Per-intent availability + the read-only reason (the CLI passes all-false + a reason). */
  readonly caps: ConnectionCaps;
  /** Optional per-intent POST endpoints (omitted ⇒ the host must bind a live {@link ActionBinding}). */
  readonly routes?: ConnectionRoutes;
}

/**
 * The Git hosts the package OFFERS as static `<select>` choices. GitHub is the one ENABLED option (the
 * default/selected); GitLab + Bitbucket ship as `disabledOptions` — SOON markers the user SEES on the
 * roadmap but cannot pick (lowered to `<option disabled>` in every target). The package emits these
 * statically (no host round-trip); the platform supplies nothing for the host field.
 */
const HOST_OPTIONS: readonly FormFieldOption[] = [{ value: 'github', label: 'GitHub' }];
const HOST_DISABLED_OPTIONS: readonly FormFieldOption[] = [
  { value: 'gitlab', label: 'GitLab — SOON' },
  { value: 'bitbucket', label: 'Bitbucket — SOON' },
];

/**
 * Build the connect-action fields: the host/owner/repo/branch the user supplies to connect. Now
 * SELECTS, not free text — the host field offers the static GitHub option (+ disabled SOON providers)
 * and the owner/repo/branch fields carry an {@link FormFieldAsyncSource} marker so the HOST fills their
 * options (the package stays headless — it never reaches a Git API). The current connection value is
 * prefilled on each field so a `change` keeps the existing selection.
 */
function connectFields(c: ConnectionFacts): readonly FormField[] {
  return [
    {
      name: 'host',
      label: 'Host',
      kind: 'select',
      value: c.host,
      required: true,
      options: HOST_OPTIONS,
      disabledOptions: HOST_DISABLED_OPTIONS,
    },
    {
      name: 'owner',
      label: 'Owner',
      kind: 'select',
      value: c.owner,
      required: true,
      // The host fills the owners the actor can write to; the package emits no static options.
      options: [],
      asyncSource: 'git-owners',
    },
    {
      name: 'repo',
      label: 'Repository',
      kind: 'select',
      value: c.repo,
      required: true,
      options: [],
      asyncSource: 'git-repos',
    },
    {
      name: 'branch',
      label: 'Branch',
      kind: 'select',
      value: c.branch ?? '',
      required: false,
      options: [],
      asyncSource: 'git-branches',
    },
  ];
}

/**
 * The PURE, SCOPE-AGNOSTIC factory: emit a {@link ConnectionPanelNode} carrying the connection facts
 * + the affordances per `caps`. The EXACT same factory serves a PROJECT data-repo (Feature (a)) and a
 * WORKSPACE registry-repo (Feature (c)) — only `scope` + `caps` differ.
 *
 * Affordance rules:
 *   - connect:    available iff `caps.canConnect`;    fields = host/owner/repo/branch.
 *   - change:     available iff `caps.canChange`;     fields = host/owner/repo/branch (prefilled).
 *   - disconnect: available iff `caps.canDisconnect`; carries the type-to-confirm guard (the user
 *     types `owner/repo` to confirm). Type-to-confirm is on disconnect ONLY.
 *
 * An unavailable affordance carries `caps.readOnlyReason` so the renderers can explain WHY (e.g. the
 * CLI single-project mode: "one data repo has no connect/change concept"). Deterministic + pure: no
 * side effects, no network, byte-stable for a given input.
 */
export function buildConnectionPanel(input: BuildConnectionPanelInput): ConnectionPanelNode {
  const { scope, connection, caps, routes } = input;
  const fields = connectFields(connection);
  const repoPath = `${connection.owner}/${connection.repo}`;

  const affordances: ConnectionAffordance[] = [
    {
      intent: INTENT_CONNECT,
      action: {
        intent: INTENT_CONNECT,
        method: 'POST',
        ...(routes?.connect !== undefined ? { endpoint: routes.connect } : {}),
        fields,
      },
      available: caps.canConnect,
      ...(caps.canConnect ? {} : caps.readOnlyReason !== undefined ? { readOnlyReason: caps.readOnlyReason } : {}),
    },
    {
      intent: INTENT_CHANGE,
      action: {
        intent: INTENT_CHANGE,
        method: 'POST',
        ...(routes?.change !== undefined ? { endpoint: routes.change } : {}),
        fields,
      },
      available: caps.canChange,
      ...(caps.canChange ? {} : caps.readOnlyReason !== undefined ? { readOnlyReason: caps.readOnlyReason } : {}),
    },
    {
      intent: INTENT_DISCONNECT,
      action: {
        intent: INTENT_DISCONNECT,
        method: 'POST',
        ...(routes?.disconnect !== undefined ? { endpoint: routes.disconnect } : {}),
        // Disconnect collects nothing but the confirmation — the host knows what to detach.
        fields: [],
        // Type-to-confirm is on disconnect ONLY (the one destructive intent).
        confirm: {
          kind: 'type-to-confirm',
          match: repoPath,
          label: `Type ${repoPath} to confirm disconnect`,
        },
      },
      available: caps.canDisconnect,
      ...(caps.canDisconnect ? {} : caps.readOnlyReason !== undefined ? { readOnlyReason: caps.readOnlyReason } : {}),
    },
  ];

  return { kind: 'connection-panel', scope, connection, affordances };
}
