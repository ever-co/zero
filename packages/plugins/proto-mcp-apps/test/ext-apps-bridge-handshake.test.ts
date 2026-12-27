/**
 * ext-apps-bridge-handshake.test.ts — DRIVE the LIVE `ui/*` bridge handshake end to end through a
 * fake postMessage HOST harness, and assert the `ui://` resource projection + the provenance guard
 * fire (FR-001, FR-011, FR-013, FR-014, acceptance #8, #10).
 *
 * Why a host harness, and why it is NOT a credential ---------------------------------------------
 * The live `ui/*` JSON-RPC-over-postMessage bridge (SEP-1865 `ext-apps`) is the ONLY live channel
 * after the host frames the inert bundle (FR-013). `ext-apps-adapter.test.ts` already proves the
 * adapter's lifecycle wiring (construct → onToolInput → connect → autoResize) against a structural
 * `vi.mock`. What was UNtested is the *handshake itself*: a real
 *
 *   view ──ui/initialize──▶ host
 *   view ◀─McpUiInitializeResult─ host
 *   view ──ui/notifications/initialized──▶ host
 *   view ◀─ui/notifications/tool-input─ host (host pushes tool input)
 *
 * round-trip over a postMessage transport. The real `@modelcontextprotocol/ext-apps` `App` cannot be
 * driven here: it needs `@modelcontextprotocol/sdk` + `zod` v4 + a real DOM `window` (none installed;
 * the vitest env is `node`, the tsconfig `lib` has no DOM). So this test builds the missing seam
 * itself: a self-contained, in-process pair of fake postMessage buses (a fake HOST window and a fake
 * VIEW window that relay JSON-RPC frames to each other), and a `FakeBridgeApp` that speaks the EXACT
 * SEP-1865 `ui/*` wire protocol over them. The fake host is plumbing in the test environment — a
 * stand-in for the agent host that would frame the bundle — NOT a credential and NOT a network call.
 *
 * The adapter's lazy `import('@modelcontextprotocol/ext-apps')` is the seam (same as the sibling
 * suite): `vi.doMock` swaps in `FakeBridgeApp`, so `connectAppBridge()` constructs it, awaits a REAL
 * async handshake over the bus, wires the host-pushed tool-input handler BEFORE the handshake
 * resolves (the one-shot-notification ordering the real SDK warns about), and returns the connected
 * handle. Then we assert:
 *
 *   1. ui:// resource projection — the host served the BYTE-EXACT `projectMcpApp(input)` resource
 *      over the bridge (its `ui://…` URI, `text/html;profile=mcp-app` mime, derived `_meta.ui.csp`),
 *      and the wired tool carries that same `resourceUri` (FR-002, FR-004, FR-007).
 *   2. provenance guard — a host-pushed tool-input that drives a `tools/call` back over the bridge
 *      is routed through `createAppCallbackHandler` bound to `policy.run`: a non-app-visible tool and
 *      an unconfirmed mutation are REJECTED at the boundary (never reaching `policy.run`), while a
 *      grounded read routes straight through (FR-008, FR-011, FR-014, FR-024).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { projectMcpApp } from '../src/project-ui-resource.js';
import { wireTools } from '../src/tools/wire-tools.js';
import {
  AppVisibilityError,
  EverApprovalRequiredError,
  createAppCallbackHandler,
} from '../src/bridge/app-callback.js';
import { MCP_APP_MIME } from '../src/types.js';
import type { ExtApp } from '../src/bridge/ext-apps-adapter.js';
import type { UiResource, Visibility } from '../src/types.js';
import {
  input,
  makePolicyStub,
  modelOnlyTool,
  mutateTool,
  readTool,
} from './fixtures/index.js';

// ---------------------------------------------------------------------------
// Bounded async waiting — NEVER a fixed flush(n). Polls the microtask/macrotask
// queue until `predicate()` is truthy or the deadline lapses, so the handshake
// (which crosses several postMessage hops) is awaited by OUTCOME, not by guess.
// ---------------------------------------------------------------------------
async function waitFor<T>(
  predicate: () => T | undefined | false | null,
  { timeoutMs = 1000, label = 'condition' }: { timeoutMs?: number; label?: string } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  // First chance on the current microtask, then back off onto macrotasks.
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() > deadline) {
      throw new Error(`waitFor timed out after ${timeoutMs}ms waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

// ---------------------------------------------------------------------------
// The fake postMessage HOST harness (NOT a credential).
//
// A minimal JSON-RPC frame + a pair of message buses. `FakePostMessageBus` is the
// `postMessage`/`onmessage` half a `PostMessageTransport` would sit on; two of them
// are wired so a frame sent on one is delivered (asynchronously, like the browser)
// on the other. This is the live wire under the `ui/*` bridge, modelled in-process.
// ---------------------------------------------------------------------------

/** A JSON-RPC 2.0 frame as it crosses the bridge (request | result | notification). */
interface JsonRpcFrame {
  jsonrpc: '2.0';
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

/** One end of a postMessage channel: send pushes onto the peer; onmessage receives. */
class FakePostMessageBus {
  peer?: FakePostMessageBus;
  onmessage?: (frame: JsonRpcFrame) => void;
  /** Every frame this end has RECEIVED — lets the test inspect the live conversation. */
  readonly received: JsonRpcFrame[] = [];

  /** Deliver a frame to the peer asynchronously, exactly as a real postMessage would. */
  post(frame: JsonRpcFrame): void {
    const peer = this.peer;
    if (!peer) throw new Error('bus has no peer wired');
    // A real postMessage is async (next macrotask); mirror that so ordering is realistic.
    setTimeout(() => {
      peer.received.push(frame);
      peer.onmessage?.(frame);
    }, 0);
  }

  /** Wire two ends into a bidirectional channel (host ↔ view). */
  static channel(): { host: FakePostMessageBus; view: FakePostMessageBus } {
    const host = new FakePostMessageBus();
    const view = new FakePostMessageBus();
    host.peer = view;
    view.peer = host;
    return { host, view };
  }
}

/**
 * The fake MCP-Apps HOST. It owns the host end of the bridge, answers the view's `ui/initialize`
 * with an `McpUiInitializeResult`, records the view's `ui/notifications/initialized`, then — exactly
 * as a real host does after the handshake — pushes `ui/notifications/tool-input`. It SERVES the
 * real, byte-exact `projectMcpApp(input)` resource over a `ui/resources/read`-style request so the
 * test can assert the `ui://` projection the bridge actually surfaces. App-initiated `tools/call`
 * frames are routed through Ever Zero's grounding stack via the injected `routeAppCall` (the provenance
 * guard), and the host replies with the guard's verdict.
 */
class FakeMcpAppsHost {
  readonly bus: FakePostMessageBus;
  initializedReceived = false;
  toolInputPushed = false;
  /** Results of routing app-initiated calls through the provenance guard (verdict per call). */
  readonly callVerdicts: Array<{ tool: string; ok: boolean; error?: string }> = [];

  constructor(
    bus: FakePostMessageBus,
    private readonly resource: UiResource,
    private readonly routeAppCall: (call: {
      tool: string;
      args: unknown;
      hostApproved: boolean;
      everApproved?: boolean;
    }) => Promise<unknown>,
  ) {
    this.bus = bus;
    this.bus.onmessage = (frame) => void this.handle(frame);
  }

  private reply(id: number, result: Record<string, unknown>): void {
    this.bus.post({ jsonrpc: '2.0', id, result });
  }

  private async handle(frame: JsonRpcFrame): Promise<void> {
    switch (frame.method) {
      case 'ui/initialize': {
        // The host answers the handshake with its capabilities + context (McpUiInitializeResult).
        this.reply(frame.id!, {
          protocolVersion: '2026-01-26',
          capabilities: { serverTools: {} },
          hostInfo: { name: 'fake-host', version: '0.0.0' },
        });
        break;
      }
      case 'ui/notifications/initialized': {
        this.initializedReceived = true;
        break;
      }
      case 'ui/resources/read': {
        // Serve the REAL projected resource over the bridge (the ui:// projection the view renders).
        this.reply(frame.id!, {
          contents: [
            {
              uri: this.resource.uri,
              mimeType: this.resource.mimeType,
              text: this.resource.text,
              _meta: this.resource._meta,
            },
          ],
        });
        break;
      }
      case 'tools/call': {
        // An app-initiated call. Route it through Ever Zero's grounding stack (the provenance guard).
        const params = (frame.params ?? {}) as {
          name: string;
          arguments?: unknown;
          hostApproved?: boolean;
          everApproved?: boolean;
        };
        try {
          await this.routeAppCall({
            tool: params.name,
            args: params.arguments,
            hostApproved: params.hostApproved === true,
            ...(params.everApproved !== undefined ? { everApproved: params.everApproved } : {}),
          });
          this.callVerdicts.push({ tool: params.name, ok: true });
          this.reply(frame.id!, { content: [{ type: 'text', text: `ran ${params.name}` }] });
        } catch (err) {
          const error = err as Error;
          this.callVerdicts.push({ tool: params.name, ok: false, error: error.name });
          // The guard rejected at the boundary; surface it as a JSON-RPC error to the view.
          this.bus.post({
            jsonrpc: '2.0',
            id: frame.id!,
            error: { code: -32001, message: `${error.name}: ${error.message}` },
          });
        }
        break;
      }
      default:
        break;
    }
  }

  /** After the handshake, push tool input to the view (host → view, one-shot). */
  pushToolInput(args: Record<string, unknown>): void {
    this.toolInputPushed = true;
    this.bus.post({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: { arguments: args },
    });
  }
}

// ---------------------------------------------------------------------------
// The view-side fake `App` — the real `ExtApp` seam, speaking the real `ui/*` wire
// protocol over the view bus. This is what `vi.doMock` injects in place of the lazily
// imported `@modelcontextprotocol/ext-apps`, so `connectAppBridge()` drives a genuine
// handshake instead of resolving a no-op.
// ---------------------------------------------------------------------------

/** The live wire the view end is connected to, shared with the constructed FakeBridgeApp. */
let viewBus: FakePostMessageBus;

/** Diagnostics the most-recently-constructed FakeBridgeApp records (handshake + read state). */
interface BridgeAppLog {
  constructed: number;
  connectResolved: boolean;
  /** The resource the view fetched over the bridge after `connect()` (the ui:// projection). */
  fetchedResource?: {
    uri: string;
    mimeType: string;
    text?: string;
    _meta?: { ui?: unknown };
  };
  /** Ordered lifecycle trace, including the wire steps (initialize/initialized/read). */
  readonly trace: string[];
  /** Host-pushed tool-input payloads delivered to the wired handler. */
  readonly toolInputs: unknown[];
}

let bridgeAppLog: BridgeAppLog;

function installFakeBridgeApp(): void {
  bridgeAppLog = { constructed: 0, connectResolved: false, trace: [], toolInputs: [] };

  class FakeBridgeApp implements ExtApp {
    private nextId = 1;
    private readonly pending = new Map<number, (frame: JsonRpcFrame) => void>();
    private toolInputHandler?: (input: unknown) => void;

    constructor() {
      bridgeAppLog.constructed += 1;
      // The view listens on its bus for host replies + host-pushed notifications.
      viewBus.onmessage = (frame) => {
        if (typeof frame.id === 'number' && (frame.result || frame.error)) {
          const resolve = this.pending.get(frame.id);
          if (resolve) {
            this.pending.delete(frame.id);
            resolve(frame);
          }
          return;
        }
        if (frame.method === 'ui/notifications/tool-input') {
          // The one-shot tool-input the host pushes after the handshake. The handler MUST already
          // be wired (registered before connect) or this notification would be missed.
          bridgeAppLog.trace.push('recv:tool-input');
          const args = (frame.params as { arguments?: unknown } | undefined)?.arguments;
          this.toolInputHandler?.(args);
          bridgeAppLog.toolInputs.push(args);
        }
      };
    }

    /** Send a request and await the host's matching reply (a real round-trip over the bus). */
    private request(method: string, params?: Record<string, unknown>): Promise<JsonRpcFrame> {
      const id = this.nextId++;
      return new Promise<JsonRpcFrame>((resolve) => {
        this.pending.set(id, resolve);
        viewBus.post({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
      });
    }

    private notify(method: string, params?: Record<string, unknown>): void {
      viewBus.post({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
    }

    onToolInput(handler: (input: unknown) => void): void {
      // Registered BEFORE connect (the adapter wires it first) so no one-shot push is missed.
      bridgeAppLog.trace.push('onToolInput');
      this.toolInputHandler = handler;
    }

    async connect(): Promise<void> {
      bridgeAppLog.trace.push('connect:start');
      // The real SEP-1865 handshake, over the live wire:
      //   ui/initialize → McpUiInitializeResult → ui/notifications/initialized
      const init = await this.request('ui/initialize', {
        protocolVersion: '2026-01-26',
        capabilities: {},
        appInfo: { name: 'ever-app', version: '0.0.0' },
      });
      if (init.error) throw new Error(`handshake failed: ${init.error.message}`);
      bridgeAppLog.trace.push('recv:initialize-result');

      this.notify('ui/notifications/initialized');
      bridgeAppLog.trace.push('send:initialized');

      // Fetch the framed resource over the bridge — the ui:// projection the host serves.
      const read = await this.request('ui/resources/read', { uri: 'ui://current' });
      const contents = (read.result as { contents?: BridgeAppLog['fetchedResource'][] } | undefined)
        ?.contents;
      bridgeAppLog.fetchedResource = contents?.[0];
      bridgeAppLog.trace.push('recv:resource');

      bridgeAppLog.connectResolved = true;
    }
  }

  vi.doMock('@modelcontextprotocol/ext-apps', () => ({ App: FakeBridgeApp }));
}

/** Re-import the adapter AFTER the mock is installed so the lazy import resolves to the fake. */
async function freshConnect(): Promise<
  typeof import('../src/bridge/ext-apps-adapter.js').connectAppBridge
> {
  const mod = await import('../src/bridge/ext-apps-adapter.js');
  return mod.connectAppBridge;
}

// ---------------------------------------------------------------------------

beforeEach(() => {
  const { host, view } = FakePostMessageBus.channel();
  viewBus = view;
  // Stash the host bus where each test's host can pick it up.
  currentHostBus = host;
});

let currentHostBus: FakePostMessageBus;

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@modelcontextprotocol/ext-apps');
  vi.clearAllMocks();
});

describe('ext-apps bridge — live ui/* handshake over a fake postMessage host (FR-013, #8)', () => {
  it('drives App().connect() through ui/initialize → initialized and resolves the connected handle', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    const route = createAppCallbackHandler(policy, { visibilityOf: () => ['model', 'app'] });
    const host = new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();

    const received: unknown[] = [];
    const app = await connect({ onToolInput: (i) => received.push(i) });

    // The handshake actually crossed the wire (request/result/notification all observed).
    expect(bridgeAppLog.constructed).toBe(1);
    expect(bridgeAppLog.connectResolved).toBe(true);
    expect(host.initializedReceived).toBe(true);
    // Ordering: handler wired BEFORE the handshake resolved (one-shot push cannot be missed).
    expect(bridgeAppLog.trace.indexOf('onToolInput')).toBeLessThan(
      bridgeAppLog.trace.indexOf('connect:start'),
    );
    expect(bridgeAppLog.trace).toEqual([
      'onToolInput',
      'connect:start',
      'recv:initialize-result',
      'send:initialized',
      'recv:resource',
    ]);
    // The canonical handle is returned.
    expect(typeof app.connect).toBe('function');
    expect(received).toEqual([]); // no tool input pushed yet in this test
  });

  it('surfaces the ui:// resource projection over the bridge (FR-002, FR-004, FR-007)', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    const route = createAppCallbackHandler(policy, { visibilityOf: () => ['model', 'app'] });
    new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();
    await connect();

    const fetched = await waitFor(() => bridgeAppLog.fetchedResource, {
      label: 'resource served over the bridge',
    });
    // The bridge surfaced the BYTE-EXACT projected resource: ui:// URI + the MVP mime + derived CSP.
    expect(fetched.uri).toBe(resource.uri);
    expect(fetched.uri.startsWith('ui://')).toBe(true);
    expect(fetched.mimeType).toBe(MCP_APP_MIME);
    expect(fetched.mimeType).toBe('text/html;profile=mcp-app');
    expect(fetched.text).toBe(resource.text);
    // _meta.ui (the derived, fail-closed CSP/permission block) travels with the resource (FR-004).
    expect(fetched._meta?.ui).toEqual(resource._meta.ui);

    // The wired tool carries the SAME resourceUri the bridge served — the projection is the join key.
    const [wiring] = wireTools(resource, [readTool]);
    expect(wiring!.resourceUri).toBe(fetched.uri);
    expect(wiring!.visibility).toEqual<Visibility>(['model', 'app']);
  });

  it('routes a host-pushed tool-input to the wired handler over the live bridge (acceptance #8)', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    const route = createAppCallbackHandler(policy, { visibilityOf: () => ['model', 'app'] });
    const host = new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();
    const received: unknown[] = [];
    await connect({ onToolInput: (i) => received.push(i) });

    // The host pushes tool input AFTER the handshake; it must reach the pre-wired handler.
    host.pushToolInput({ city: 'Tokyo' });
    await waitFor(() => received.length > 0, { label: 'host-pushed tool input' });
    expect(received).toEqual([{ city: 'Tokyo' }]);
    expect(bridgeAppLog.toolInputs).toEqual([{ city: 'Tokyo' }]);
    expect(bridgeAppLog.trace).toContain('recv:tool-input');
  });
});

describe('ext-apps bridge — provenance guard fires on app-initiated calls (FR-008, FR-011, FR-014)', () => {
  it('routes an app-initiated read through Ever Zero policy.run — the same gate a human/MCP call takes', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    // Wire the bridge's visibility/mutation lookups from the SAME wireTools the projection uses.
    const wirings = wireTools(resource, [readTool, mutateTool, modelOnlyTool]);
    const visByTool = new Map<string, Visibility>([
      [readTool.name, wirings[0]!.visibility],
      [mutateTool.name, wirings[1]!.visibility],
      [modelOnlyTool.name, wirings[2]!.visibility],
    ]);
    const route = createAppCallbackHandler(policy, {
      visibilityOf: (t) => visByTool.get(t),
      mutatesOf: (t) =>
        t === mutateTool.name ? true : t === readTool.name || t === modelOnlyTool.name ? false : undefined,
    });
    const host = new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();
    const app = await connect();

    // Simulate the app calling back over the live bridge: a grounded READ.
    await driveAppCall(app, { name: readTool.name, arguments: { q: 'x' }, hostApproved: false });

    await waitFor(() => host.callVerdicts.length > 0, { label: 'read verdict' });
    expect(host.callVerdicts).toEqual([{ tool: readTool.name, ok: true }]);
    // The read actually reached the grounding stack — provenance routed it, never bypassed it.
    expect(policy.calls).toHaveLength(1);
    expect(policy.calls[0]).toMatchObject({ tool: readTool.name });
  });

  it('REJECTS an app call to a model-only tool at the boundary — never reaches policy.run (FR-008)', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    const wirings = wireTools(resource, [modelOnlyTool]);
    const route = createAppCallbackHandler(policy, {
      visibilityOf: (t) => (t === modelOnlyTool.name ? wirings[0]!.visibility : undefined),
    });
    const host = new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();
    const app = await connect();

    // The model-only tool is wired with visibility ['model'] — not app-callable.
    expect(wirings[0]!.visibility).toEqual<Visibility>(['model']);
    await driveAppCall(app, { name: modelOnlyTool.name, arguments: {}, hostApproved: true });

    await waitFor(() => host.callVerdicts.length > 0, { label: 'model-only verdict' });
    expect(host.callVerdicts).toEqual([
      { tool: modelOnlyTool.name, ok: false, error: AppVisibilityError.name },
    ]);
    expect(policy.calls).toHaveLength(0); // never silently executed (the guard fired)
  });

  it('REJECTS an unconfirmed mutating app call under host+ever (default) before policy.run (FR-024)', async () => {
    const resource = projectMcpApp(input);
    const policy = makePolicyStub();
    const wirings = wireTools(resource, [mutateTool]);
    const route = createAppCallbackHandler(policy, {
      visibilityOf: (t) => (t === mutateTool.name ? wirings[0]!.visibility : undefined),
      mutatesOf: (t) => (t === mutateTool.name ? true : undefined),
      // mutationApproval defaults to the stricter 'host+ever' (D8, fail-safe) — locked, configurable.
    });
    const host = new FakeMcpAppsHost(currentHostBus, resource, route);

    installFakeBridgeApp();
    const connect = await freshConnect();
    const app = await connect();

    // Mutating call, host-approved but WITHOUT Ever Zero's own confirmation → rejected at the boundary.
    await driveAppCall(app, { name: mutateTool.name, arguments: { name: 'y' }, hostApproved: true });

    await waitFor(() => host.callVerdicts.length > 0, { label: 'unconfirmed mutation verdict' });
    expect(host.callVerdicts).toEqual([
      { tool: mutateTool.name, ok: false, error: EverApprovalRequiredError.name },
    ]);
    expect(policy.calls).toHaveLength(0); // the grounding gate was never reached

    // ADMITTED once Ever Zero's confirmation is present — still grounds (additive, never a bypass).
    await driveAppCall(app, {
      name: mutateTool.name,
      arguments: { name: 'y' },
      hostApproved: true,
      everApproved: true,
    });
    await waitFor(() => host.callVerdicts.length > 1, { label: 'confirmed mutation verdict' });
    expect(host.callVerdicts[1]).toEqual({ tool: mutateTool.name, ok: true });
    expect(policy.calls).toHaveLength(1);
    expect(policy.calls[0]).toMatchObject({ tool: mutateTool.name });
  });
});

/**
 * Drive an app-initiated `tools/call` over the LIVE view bus (the app calling back to the host),
 * and await the host's reply (the provenance guard's verdict). This is the app→host leg of the
 * bidirectional bridge — the same wire `connect()` opened.
 */
function driveAppCall(
  _app: ExtApp,
  params: { name: string; arguments?: unknown; hostApproved?: boolean; everApproved?: boolean },
): Promise<void> {
  return new Promise<void>((resolve) => {
    const id = 1_000 + Math.floor(Math.random() * 1_000_000);
    const prior = viewBus.onmessage;
    viewBus.onmessage = (frame) => {
      if (frame.id === id && (frame.result || frame.error)) {
        viewBus.onmessage = prior; // restore the app's own listener
        resolve();
        return;
      }
      prior?.(frame);
    };
    viewBus.post({ jsonrpc: '2.0', id, method: 'tools/call', params });
  });
}
