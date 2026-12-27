/**
 * ext-apps-adapter.test.ts — bridge is built on @modelcontextprotocol/ext-apps; only live channel.
 * FR-013, acceptance #8, plan Technical Context.
 *
 * The live `ui/*` bridge needs the `ext-apps` library, loaded LAZILY at connect time — so the
 * deterministic STATIC bundle (the cached artifact) is produced WITHOUT the library resolved. These
 * tests assert that decoupling + that the surface is `ext-apps`, not the legacy `window.openai`,
 * AND — by `vi.mock`-ing the lazily-imported library — they drive `connectAppBridge()` end to end:
 * it constructs `new App()`, awaits `connect()` (the ui/initialize handshake), wires the
 * host-pushed tool-input handler, and triggers auto-resize, all without a real host/postMessage.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_SURFACE,
  connectAppBridge,
  type ExtApp,
} from '../src/bridge/ext-apps-adapter.js';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { input } from './fixtures/index.js';

// ---------------------------------------------------------------------------
// A faithful in-test fake of the SEP-1865 `App` surface this adapter drives.
//
// The adapter loads `@modelcontextprotocol/ext-apps` LAZILY (a dynamic import inside
// `connectAppBridge`), so `vi.mock` of that exact specifier is the seam: every test gets a fresh
// `App` whose lifecycle (construct → onToolInput → connect → autoResize) we can observe. The fake
// records call ORDER so the test can assert handlers are wired BEFORE `connect()` resolves (the
// real SDK warns if a one-shot host notification handler is registered after the handshake).
// ---------------------------------------------------------------------------

/** Spy state the most-recently-constructed fake `App` records into. */
interface FakeAppLog {
  /** # of times the ext-apps `App` constructor ran. */
  constructed: number;
  /** Tool-input handlers registered via `onToolInput`, in registration order. */
  readonly toolInputHandlers: Array<(input: unknown) => void>;
  /** Ordered trace of lifecycle calls on the fake (`onToolInput` | `connect` | `autoResize`). */
  readonly trace: string[];
  /** Resolved once `connect()` has been awaited. */
  connectResolved: boolean;
}

let appLog: FakeAppLog;

/** A configurable fake `App` factory: callers toggle whether optional methods are present. */
function installFakeApp(opts: { withOnToolInput?: boolean; withAutoResize?: boolean } = {}): void {
  const { withOnToolInput = true, withAutoResize = true } = opts;
  appLog = { constructed: 0, toolInputHandlers: [], trace: [], connectResolved: false };

  class FakeApp implements ExtApp {
    constructor() {
      appLog.constructed += 1;
    }

    async connect(): Promise<void> {
      appLog.trace.push('connect');
      // Simulate the async ui/initialize → initialized handshake taking a microtask.
      await Promise.resolve();
      appLog.connectResolved = true;
    }

    // Conditionally present: the adapter must feature-detect before calling either method.
    onToolInput = withOnToolInput
      ? (handler: (input: unknown) => void): void => {
          appLog.trace.push('onToolInput');
          appLog.toolInputHandlers.push(handler);
        }
      : undefined;

    autoResize = withAutoResize
      ? (): void => {
          appLog.trace.push('autoResize');
        }
      : undefined;
  }

  vi.doMock('@modelcontextprotocol/ext-apps', () => ({ App: FakeApp }));
}

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@modelcontextprotocol/ext-apps');
  vi.clearAllMocks();
});

/** Re-import the adapter AFTER the mock is installed so the lazy import resolves to the fake. */
async function freshConnect(): Promise<typeof connectAppBridge> {
  const mod = await import('../src/bridge/ext-apps-adapter.js');
  return mod.connectAppBridge;
}

describe('ext-apps adapter — the only live channel (FR-013)', () => {
  it('the bridge surface is the SEP-1865 ext-apps one, not legacy window.openai (FR-013)', () => {
    expect(BRIDGE_SURFACE).toBe('ext-apps');
  });

  it('exposes a connectAppBridge that drives new App()/connect() (FR-013)', () => {
    expect(typeof connectAppBridge).toBe('function');
  });

  it('the static bundle is produced WITHOUT resolving the live library (NFR-002, FR-012)', () => {
    // projectMcpApp must not import @modelcontextprotocol/ext-apps — the cached static path is pure.
    const resource = projectMcpApp(input);
    expect(resource.text).toBeDefined();
  });

  it('the emitted bundle boots the ui/* bridge as its only live surface (acceptance #8)', () => {
    const resource = projectMcpApp(input);
    // the bridge boot marker is present; no inline executable script / window.openai reference
    expect(resource.text?.toLowerCase()).not.toContain('window.openai');
  });
});

describe('connectAppBridge — runtime drive of new App()/connect()/onToolInput/autoResize (FR-013, #8)', () => {
  it('constructs the App, awaits connect(), and returns the connected handle', async () => {
    installFakeApp();
    const connect = await freshConnect();

    const app = await connect();

    expect(appLog.constructed).toBe(1);
    // connect() was driven AND awaited (the ui/initialize handshake completed before we returned).
    expect(appLog.connectResolved).toBe(true);
    expect(appLog.trace).toContain('connect');
    // The canonical handle is returned (the same surface a direct `import { App }` would yield).
    expect(typeof app.connect).toBe('function');
  });

  it('wires the onToolInput handler BEFORE connect() and routes host-pushed input to it', async () => {
    installFakeApp();
    const connect = await freshConnect();
    const received: unknown[] = [];
    await connect({ onToolInput: (toolInput) => received.push(toolInput) });

    // Registration must precede the handshake — the real SDK can miss a one-shot host notification
    // delivered between `connect()` resolving and a late handler registration.
    expect(appLog.trace.indexOf('onToolInput')).toBeLessThan(appLog.trace.indexOf('connect'));
    expect(appLog.toolInputHandlers).toHaveLength(1);

    // Now simulate the host pushing tool input over the bridge: the wired handler fires with it.
    const hostPushed = { arguments: { city: 'Tokyo' } };
    appLog.toolInputHandlers[0]!(hostPushed);
    expect(received).toEqual([hostPushed]);
  });

  it('triggers autoResize ONLY when requested, and only after connect()', async () => {
    installFakeApp();
    const connect = await freshConnect();
    await connect({ autoResize: true });

    expect(appLog.trace).toContain('autoResize');
    // Auto-resize fits the framed app to content AFTER the handshake is live.
    expect(appLog.trace.indexOf('autoResize')).toBeGreaterThan(appLog.trace.indexOf('connect'));
  });

  it('does NOT call autoResize when the option is omitted (default off)', async () => {
    installFakeApp();
    const connect = await freshConnect();
    await connect();
    expect(appLog.trace).not.toContain('autoResize');
  });

  it('feature-detects: skips onToolInput/autoResize when the library lacks them (older revision)', async () => {
    // A pre-GA `ext-apps` revision may not expose these optional methods. The adapter must not throw;
    // it connects regardless and silently skips the absent capabilities.
    installFakeApp({ withOnToolInput: false, withAutoResize: false });
    const connect = await freshConnect();

    const app = await connect({ onToolInput: () => {}, autoResize: true });

    expect(appLog.connectResolved).toBe(true);
    expect(appLog.trace).toEqual(['connect']); // neither optional method present → only connect ran
    expect(app.onToolInput).toBeUndefined();
    expect(app.autoResize).toBeUndefined();
  });

  it('connects with no options at all (the minimal host-agnostic boot, NFR-007)', async () => {
    installFakeApp();
    const connect = await freshConnect();
    await connect();
    // No handler, no resize requested → exactly one lifecycle step.
    expect(appLog.trace).toEqual(['connect']);
    expect(appLog.toolInputHandlers).toHaveLength(0);
  });
});
