/**
 * @ever-zero/plugin-ui — the public barrel surface. v8 mis-attributes a re-export-only barrel as uncovered
 * when no test imports it directly; this test imports the package entry (`../src/index.ts`) and asserts
 * the load-bearing public exports exist, crediting the barrel's executed re-export + VERSION lines.
 */

import { describe, expect, it } from "vitest";
import * as ui from "../src/index.js";
// Type-only imports — assert the new rc.5 type surface is re-exported from the public barrel. These
// are erased at runtime; the test compiling (under `tsc`) IS the assertion the types are exported.
import type {
  FormFieldAsyncSource,
  FormField,
  ConnectionCaps,
} from "../src/index.js";

describe("@ever-zero/plugin-ui public barrel", () => {
  it("re-exports the plugin instance, manifest, and version marker", () => {
    expect(ui.uiPlugin).toBeDefined();
    expect(typeof ui.authAdapterFromContext).toBe("function");
    expect(ui.uiCommandContribution).toBeDefined(); // a CommandContribution object
    expect(ui.UI_PLUGIN_NAME).toBeTruthy();
    expect(ui.UI_MANIFEST).toBeTruthy();
    expect(ui.VERSION).toBe("0.0.0");
  });

  it("re-exports the auth contract + adapter surface", () => {
    expect(typeof ui.AuthError).toBe("function");
    expect(typeof ui.isAuthError).toBe("function");
    expect(typeof ui.isAuthErrorReason).toBe("function");
    expect(Array.isArray(ui.AUTH_ERROR_REASONS)).toBe(true);
    expect(typeof ui.DashboardAuth).toBe("function");
    expect(ui.AuthProviderRef).toBeDefined();
    expect(typeof ui.everAuthAdapterFrom).toBe("function");
  });

  it("re-exports the workspace model validators + resolvers", () => {
    for (const name of [
      "parseWorkspaceConfig",
      "parseTeamConfig",
      "parseProjectEntry",
      "parseRepoPointer",
      "expectValid",
      "resolveWorkspace",
      "resolveWorkspacePath",
      "tryResolveWorkspace",
      "readRegistry",
      "listProjectFiles",
      "createProject",
      "buildProjectEntry",
      "projectEntryPath",
      "registryRepoState",
      "projectDataRepoAccess",
      "isRegistryPath",
    ] as const) {
      expect(typeof (ui as Record<string, unknown>)[name]).toBe("function");
    }
    expect(typeof ui.WorkspaceResolutionError).toBe("function");
    expect(typeof ui.DuplicateProjectError).toBe("function");
    expect(typeof ui.DEFAULT_MAX_PROJECT_NAME_LENGTH).toBe("number");
  });

  it("re-exports the render kit IR + projections", () => {
    expect(ui.CATALOG).toBeDefined();
    expect(Array.isArray(ui.NODE_KINDS)).toBe(true);
    for (const name of [
      "assertNoIframe",
      "isNodeKind",
      "childNodesOf",
      "walkNodes",
      "renderNodeWith",
      "renderProjectList",
      "renderSettings",
      "renderProjectView",
      "renderSingleProjectView",
      "dataRepoUrl",
      "projectDashboardHtml",
      "escapeHtml",
      "safeInternalHref",
      "safeExternalHref",
      "singleProjectFromDataRepo",
    ] as const) {
      expect(typeof (ui as Record<string, unknown>)[name]).toBe("function");
    }
    expect(ui.RenderTier).toBeDefined();
    expect(ui.RENDER_KIT_VERSION).toBeTruthy();
    expect(ui.DEFAULT_RENDERER).toBeTruthy();
  });

  it("re-exports the Git/connection surface (factory, intent consts, section helper)", () => {
    // The pure scope-agnostic factory + section helper.
    expect(typeof ui.buildConnectionPanel).toBe("function");
    expect(typeof ui.renderConnectionSection).toBe("function");
    // The intent consts (the closed vocabulary).
    expect(ui.INTENT_CONNECT).toBe("connection.connect");
    expect(ui.INTENT_CHANGE).toBe("connection.change");
    expect(ui.INTENT_DISCONNECT).toBe("connection.disconnect");
    expect(ui.CONNECTION_INTENTS).toEqual([
      ui.INTENT_CONNECT,
      ui.INTENT_CHANGE,
      ui.INTENT_DISCONNECT,
    ]);
    // The CLI read-only caps default.
    expect(ui.CLI_READ_ONLY_CONNECTION_CAPS).toMatchObject({
      canConnect: false,
      canChange: false,
      canDisconnect: false,
    });
    // The factory produces a connection-panel node.
    const panel = ui.buildConnectionPanel({
      scope: "project",
      connection: { host: "github", owner: "a", repo: "b", status: "connected", access: "ok" },
      caps: { canConnect: true, canChange: true, canDisconnect: true },
    });
    expect(panel.kind).toBe("connection-panel");
  });

  it("re-exports the rc.5 selector-field type surface (FormFieldAsyncSource + the extended FormField/ConnectionCaps)", () => {
    // Type-level proof the new exports exist + carry the right shape. Erased at runtime; compiling is
    // the assertion (the runtime expects below just keep the values referenced).
    const source: FormFieldAsyncSource = "git-owners";
    const field: FormField = {
      name: "owner",
      label: "Owner",
      kind: "select",
      options: [],
      disabledOptions: [{ value: "gitlab", label: "GitLab — SOON" }],
      asyncSource: source,
    };
    const caps: ConnectionCaps = {
      canConnect: false,
      canChange: false,
      canDisconnect: false,
      readOnlyKind: "rbac",
    };
    expect(field.asyncSource).toBe("git-owners");
    expect(field.disabledOptions?.[0]?.value).toBe("gitlab");
    expect(caps.readOnlyKind).toBe("rbac");
  });

  it("the connection factory emits the host select with disabled SOON providers + async-sourced owner/repo/branch", () => {
    const panel = ui.buildConnectionPanel({
      scope: "project",
      connection: { host: "github", owner: "a", repo: "b", branch: "main", status: "connected", access: "ok" },
      caps: { canConnect: true, canChange: true, canDisconnect: true },
    });
    const connect = panel.affordances.find((a) => a.intent === ui.INTENT_CONNECT)!;
    const byName = (n: string) => connect.action.fields.find((f) => f.name === n)!;
    expect(byName("host").kind).toBe("select");
    expect(byName("host").disabledOptions?.map((o) => o.value)).toEqual(["gitlab", "bitbucket"]);
    expect(byName("owner").asyncSource).toBe("git-owners");
    expect(byName("repo").asyncSource).toBe("git-repos");
    expect(byName("branch").asyncSource).toBe("git-branches");
  });

  it("re-exports the server + console + command surface", () => {
    for (const name of [
      "serve",
      "findFreePort",
      "isPortFree",
      "createSessionAccess",
      "localUrl",
      "isTerminalPtyStatus",
      "createRelay",
      "isTerminalConsoleStatus",
      "mountWtermClient",
      "encodeResizeFrame",
      "runUiCommand",
      "openBrowser",
      "isHeadless",
      "isOpenableUrl",
    ] as const) {
      expect(typeof (ui as Record<string, unknown>)[name]).toBe("function");
    }
    expect(ui.childProcessSpawner).toBeDefined(); // a PtySpawner { spawn } object
    expect(typeof ui.childProcessSpawner.spawn).toBe("function");
    expect(ui.DEFAULT_DASHBOARD_PORT).toBeGreaterThan(0);
    expect(ui.LOOPBACK_HOST).toBeTruthy();
  });
});
