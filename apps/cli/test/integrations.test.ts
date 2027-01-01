/** 057 FR-001/002. Test installer boundaries without a registry, credentials or shell. */
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { listHostProviders, listIntegrations } from "@ever-zero/catalog";
import { checkRegistry, inspectRegistryFile, planIntegration, installIntegration } from "../src/integrations.js";

it("dispatches every optional entry to a supported setup path", () => {
  for (const { id, installation } of listIntegrations("", { all: true })) {
    const plan = planIntegration(id);
    if (installation === "registry") {
      expect(plan.action).toBe("install");
      if (plan.action === "install") {
        expect(plan.args).toEqual(["add", id, "--non-interactive", "--skip-setup"]);
      }
    } else if (installation === "configure") {
      expect(plan.action).toBe("configure");
    } else {
      expect(plan.action).toBe(installation === "source" ? "link-source" : "scaffold");
    }
  }
  expect(() => planIntegration("--overwrite")).toThrow();
});

it("plans the optional web starter without running setup or installing skills", async () => {
  const id = "channel/assistant-ui";
  const launch = vi.fn(async () => 0);
  expect(planIntegration(id)).toMatchObject({
    provider: "assistant-ui", action: "scaffold",
    args: ["dlx", "create-assistant-ui@0.0.110", "-t", "eve", "my-app", "--use-pnpm", "--no-skills"],
  });
  expect(await installIntegration(id, "facts", "absent", launch))
    .toMatchObject({ action: "scaffold", status: "operator-setup" });
  expect(launch).not.toHaveBeenCalled();
});

it("requires a separate compatible project, preserves pending setup and never runs unknown inputs", async () => {
  const parent = await mkdtemp(join(tmpdir(), "zero-integration-"));
  const facts = join(parent, "facts");
  const project = join(parent, "build");
  const peer = join(project, "node_modules", "eve");
  await mkdir(facts);
  await mkdir(peer, { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({ dependencies: { eve: "^1.30.0" } }));
  await writeFile(join(peer, "package.json"), JSON.stringify({ name: "eve", version: "1.30.0" }));
  const run = vi.fn(async () => 2);
  const id = "channel/slack";
  await expect(installIntegration(id, facts, facts, run)).rejects.toThrow("separate");
  await expect(installIntegration("channel/../slack", facts, project, run)).rejects.toThrow("Unknown");
  for (const id of ["experimental/self-modification", "eve/self-modification", "channel/web-tanstack", "channel/web-sign-in-with-vercel"]) {
    expect((await installIntegration(id, facts, project, run)).status).toBe("operator-setup");
  }
  expect(run).not.toHaveBeenCalled();
  expect((await installIntegration(id, facts, project, run)).status).toBe("needs-input");
  expect(run).toHaveBeenCalledWith(expect.stringMatching(/eve[\\/]bin[\\/]eve.js$/),
    ["add", id, "--non-interactive", "--skip-setup"], expect.any(String));
  run.mockResolvedValue(0);
  expect((await installIntegration(id, facts, project, run)).status).toBe("installed");
  run.mockResolvedValue(1);
  await expect(installIntegration(id, facts, project, run)).rejects.toThrow("failed");
  await writeFile(join(project, "ever.yml"), "name: example");
  await expect(installIntegration(id, facts, project, run)).rejects.toThrow("facts");
});

it("checks provider inventory without activating unreviewed content or exposing its metadata", async () => {
  const items = listIntegrations("", { all: true })
    .filter(item => item.installation === "registry" || item.installation === "configure")
    .map(item => ({ name: item.id }));
  const index = { name: "eve", items };
  expect(checkRegistry(index)).toEqual({
    provider: "eve", status: "current", supplied: 150, expected: 150,
    installable: 146, configuration: 4, external: 2, added: [], missing: [],
  });
  const changed = checkRegistry({ ...index, items: [
    ...items.slice(1), { name: "tool/latest", files: ["do not run"] }, { name: "channel/new" },
  ] });
  expect(changed).toMatchObject({
    status: "changed", added: ["channel/new", "tool/latest"], missing: [items[0]!.name],
  });
  expect(JSON.stringify(changed)).not.toContain("do not run");
  expect(() => planIntegration("tool/latest")).toThrow("Unknown");
  for (const bad of [null, {}, { name: "other", items }, { name: "eve", items: [] },
    { ...index, items: items.concat(items) }, { ...index, items: [{ name: "tool/../x" }] }]) {
    expect(() => checkRegistry(bad)).toThrow("Invalid");
  }
  const dir = await mkdtemp(join(tmpdir(), "zero-registry-"));
  const file = join(dir, "index.json");
  await writeFile(file, JSON.stringify(index));
  expect(await inspectRegistryFile(file)).toEqual(checkRegistry(index));
  await expect(inspectRegistryFile(file, "latest")).rejects.toThrow("stable runtime");
  await writeFile(file, "private diagnostic");
  await expect(inspectRegistryFile(file)).rejects.toThrow(/^Expected a local/);
  await writeFile(file, Buffer.alloc(2 * 1024 * 1024 + 1));
  await expect(inspectRegistryFile(file)).rejects.toThrow("2 MiB");
  await expect(inspectRegistryFile(dir)).rejects.toThrow("local");
  await expect(inspectRegistryFile("//host/share/index.json")).rejects.toThrow("local");
});

it("keeps all host plans separate from project installers and service setup", async () => {
  const launch = vi.fn(async () => 0);
  const items = listHostProviders();
  expect(items).toHaveLength(80);
  expect(items.flatMap(item => item.bindings)).toHaveLength(119);
  expect(listHostProviders("tools/programs", { local: true })[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/runtime/programs", symbol: "compileProgram" },
    { host: "rust", module: "ever-zero-agent", feature: "catalog", symbol: "programs::ProgramPolicy::compile" },
  ]);
  expect(listHostProviders("tools/service-programs")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-runtime-eve/programs", symbol: "serviceProgramOptions" },
  ]);
  expect(listHostProviders("tools/service-programs", { host: "rust" })).toEqual([]);
  expect(listHostProviders("tools/service-programs", { local: true })).toEqual([]);
  expect(listHostProviders("web/discovery", { local: true })[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/runtime", symbol: "planDiscovery" },
    { host: "rust", module: "ever-zero-web", symbol: "application::DocumentApplication::with_discovery" },
  ]);
  expect(listHostProviders("agent/tasks")[0]?.bindings).toMatchObject([
    { module: "@ever-zero/plugin-agent-protocols", symbol: "connectTaskPeer" },
    { module: "ever-zero-agent", symbol: "peer::Peer::new", feature: "task-peer" },
  ]);
  expect(listHostProviders("agent/tasks", { local: true })).toEqual([]);
  expect(listHostProviders("agent/editor", { local: true })[0]?.bindings).toMatchObject([
    { module: "@ever-zero/plugin-agent-protocols/acp", symbol: "connectNativeEditor" },
    { symbol: "editor::Editor::serve", feature: "editor" },
  ]);
  expect(listHostProviders("web/progress-card", { local: true })[0]?.bindings).toMatchObject([
    { symbol: "createConversationEndpoint" }, { symbol: "conversation::ProgressCard::read", feature: "progress-card" },
  ]);
  expect(listHostProviders("session/data", { local: true })[0]?.bindings).toMatchObject([
    { symbol: "bindSessionData" }, { symbol: "data::SessionData::bind", feature: "session-data" },
  ]);
  expect(listHostProviders("session/service-data")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-runtime-eve/hooks", symbol: "sessionDataHook" },
  ]);
  expect(listHostProviders("session/service-data", { host: "rust" })).toEqual([]);
  expect(listHostProviders("session/service-follow-up")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-runtime-eve/hooks", symbol: "followUpHook" },
  ]);
  expect(listHostProviders("session/service-follow-up", { host: "rust" })).toEqual([]);
  expect(listHostProviders("session/service-follow-up", { local: true })).toEqual([]);
  expect(listHostProviders("session/journal", { local: true })[0]?.bindings).toMatchObject([
    { symbol: "journaledSqliteSessionStore" }, { symbol: "SqliteStore::open_journaled", feature: "sqlite" },
  ]);
  expect(listHostProviders("session/event-source", { host: "rust" })[0]?.kind).toBe("interface");
  expect(listHostProviders("session/hooks")[0]?.bindings).toMatchObject([
    { symbol: "bindSessionHook" }, { symbol: "events::SessionHook::poll" },
  ]);
  expect(listHostProviders("tools/mounts", { local: true })[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/runtime-native", symbol: "mountToolExtensions" },
    { host: "rust", module: "ever-zero-agent", feature: "catalog", symbol: "mounts::MountedPolicy::new" },
  ]);
  expect(listHostProviders("queue/sqlite", { host: "rust", local: true })[0]?.bindings).toEqual([
    { host: "rust", module: "ever-zero-agent", feature: "sqlite-queues", symbol: "queues::SqliteQueue::new" },
  ]);
  expect(listHostProviders("queue/custom", { host: "rust" })[0]?.kind).toBe("interface");
  expect(listHostProviders("schedule/route", { host: "rust" })[0]?.bindings[0]?.symbol).toBe("queues::ScheduledRoute::admit");
  expect(listHostProviders("schedule/vercel", { local: true })).toEqual([]);
  expect(listHostProviders("schedule/vercel-route", { host: "rust" })).toEqual([]);
  expect(listHostProviders("queue/sqlite", { local: true })[0]?.bindings[0]?.symbol).toBe("sqliteQueue");
  expect(listHostProviders("schedule/route")[0]?.bindings[0]?.module).toBe("@ever-zero/queue/schedules");
  expect(listHostProviders("schedule/sqlite", { local: true })[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/runtime-native", symbol: "sqliteScheduleProvider" },
    { host: "rust", module: "ever-zero-agent", feature: "sqlite-schedules", symbol: "schedules::SqliteScheduler::new" },
  ]);
  expect(listHostProviders("schedule/custom", { host: "rust" })[0]?.kind).toBe("interface");
  expect(listHostProviders("events/registration")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-api-accounts", symbol: "bindRegistration" },
    { host: "rust", module: "ever-zero-agent", feature: "subscriptions", symbol: "subscriptions::Registration::apply" },
  ]);
  expect(listHostProviders("events/connect-watch", { host: "rust" })).toEqual([]);
  expect(listHostProviders("account/connect", { local: true })).toEqual([]);
  expect(listHostProviders("channel/notice")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-conversation-channel", symbol: "createNoticeDelivery" },
    { host: "rust", module: "ever-zero-web", feature: "notices", symbol: "notices::deliver" },
  ]);
  expect(listHostProviders("channel/chat", { host: "rust" })).toEqual([]);
  expect(listHostProviders("channel/chat", { local: true })).toEqual([]);
  expect(listHostProviders("records/memory", { local: true })).toMatchObject([{
    bindings: [{ symbol: "memoryRecords" }, { symbol: "records::MemoryRecords" }],
  }]);
  expect(listHostProviders("session/selection", { local: true })).toMatchObject([{
    bindings: [{ symbol: "createSelectionCache" }, { symbol: "selection::SelectionCache", feature: "catalog" }],
  }]);
  expect(listHostProviders("web/model-layout", { host: "rust" })).toMatchObject([{
    bindings: [{ feature: "planning", symbol: "grounded::PageBrief::plan_with_chat" }],
  }]);
  expect(listHostProviders("web/grounded", { local: true })[0]?.bindings).toHaveLength(2);
  expect(listHostProviders("web/service-layout", { host: "rust" })).toEqual([]);
  expect(new Set(items.map(item => item.id)).size).toBe(items.length);
  for (const item of items) {
    expect(item.id).toMatch(/^host\/[a-z-]+\/[a-z0-9-]+$/);
    expect(item.bindings.length).toBeGreaterThan(0);
    expect(planIntegration(item.id)).toEqual({ provider: "host", action: "bind", item, next: item.setup });
    expect(await installIntegration(item.id, "facts", "absent", launch))
      .toMatchObject({ action: "bind", status: "operator-setup" });
  }
  expect(launch).not.toHaveBeenCalled();
  expect(() => planIntegration("host/sandbox/e2b", { host: "rust" })).toThrow("No matching host binding");
  expect(() => planIntegration("host/memory/redis", { local: true })).toThrow();
  expect(() => planIntegration("host/session/../memory")).toThrow();
  expect(() => planIntegration("channel/slack", { host: "typescript" })).toThrow();
  expect(listIntegrations()).toHaveLength(135);
  expect(listIntegrations("", { all: true })).toHaveLength(152);
});

it("narrows concrete and application-supplied bindings without widening capabilities", () => {
  const local = listHostProviders("", { host: "rust", local: true });
  expect(local.every(p => p.kind === "adapter" && p.access === "local" &&
    p.bindings.every(b => b.host === "rust"))).toBe(true);
  expect(local.map(p => p.id)).toContain("host/recall/lexical");
  expect(listHostProviders("web/http1", { local: true })).toMatchObject([{
    id: "host/web/http1", bindings: [
      { host: "typescript", module: "@ever-zero/runtime/node", symbol: "writeNodeResponse" },
      { host: "rust", module: "ever-zero-web", feature: "http1", symbol: "http1::serve_http1" },
    ],
  }]);
  expect(listHostProviders("session/shared-sqlite", { local: true })).toMatchObject([{
    id: "host/session/shared-sqlite", bindings: [
      { host: "typescript", module: "@ever-zero/runtime-native", symbol: "sharedSqliteSessionStore" },
      { host: "rust", module: "ever-zero-agent", feature: "sqlite", symbol: "SqliteStore::open_shared" },
    ],
  }]);
  expect(listHostProviders("model/chat-completions", { host: "rust" })).toMatchObject([{
    bindings: [{ symbol: "chat::ChatCompletions", feature: "chat" }],
  }]);
  expect(listHostProviders("MEM0 memory", { host: "rust" })).toMatchObject([{
    id: "host/recall/mem0", bindings: [{ host: "rust", module: "ever-zero-agent", feature: "recall" }],
  }]);
  expect(listHostProviders("sandbox", { host: "rust" })).toMatchObject([{
    id: "host/sandbox-session/custom", kind: "interface", access: "host",
  }]);
  expect(listHostProviders("sandbox", { host: "rust", local: true })).toEqual([]);
  expect(listHostProviders("sandboxes.invalid")).toEqual([]);
  expect(listHostProviders("sandbox-session/daytona")[0]?.bindings).toEqual([
    { host: "typescript", module: "@ever-zero/plugin-sandbox-daytona/sessions", symbol: "createDaytonaSessions" },
  ]);
  expect(() => planIntegration("host/sandbox-session/daytona", { local: true })).toThrow();
  expect(listHostProviders("sandbox-session/e2b")[0]?.bindings[0]?.module).toBe("@ever-zero/plugin-sandbox-e2b/sessions");
});

it("checks declared runtime bounds and setup visibility without echoing registry metadata", () => {
  const items = listIntegrations("", { all: true })
    .filter(item => item.installation === "registry" || item.installation === "configure")
    .map(item => ({ name: item.id, meta: { eve: { hidden: item.installation === "configure", requires: ">=1.0.0 <2.0.0" } } }));
  const index = { name: "eve", items };
  expect(checkRegistry(index, "1.32.0")).toMatchObject({
    status: "current", compatibility: {
      version: "1.32.0", supported: true, declared: 150, unspecified: 0,
      incompatible: [], unrecognized: [], setupChanged: [],
    },
  });
  for (const version of ["1.29.99","2.0.0"]) {
    expect(checkRegistry(index, version)).toMatchObject({ status: "changed", compatibility: { supported: false } });
  }
  for (const version of ["1.30", "1.30.0-preview", "01.30.0", "1.30.9007199254740992", "latest"]) {
    expect(() => checkRegistry(index, version)).toThrow("stable runtime");
  }
  const first = items[0]!;
  for (const requires of [">=1.32.0", "=1.32.0", "1.32.0", ">1.31.99 <=1.32.0", ">=1.0.0 <1.33.0"]) {
    first.meta.eve.requires = requires;
    expect(checkRegistry(index, "1.32.0").status).toBe("current");
  }
  for (const requires of [">1.32.0", ">=1.33.0", "<1.32.0", "<=1.31.99", "=1.31.0"]) {
    first.meta.eve.requires = requires;
    expect(checkRegistry(index, "1.32.0").compatibility?.incompatible).toEqual([first.name]);
  }
  for (const requires of ["^1.0.0", ">=2.0.0 || secret", "secret", "1.0", ">=1.0.0-beta", " ".repeat(512)]) {
    first.meta.eve.requires = requires;
    const report = checkRegistry(index, "1.32.0");
    expect(report.status).toBe("changed");
    expect(report.compatibility?.unrecognized).toEqual([first.name]);
    expect(JSON.stringify(report)).not.toContain("secret");
  }
  first.meta.eve.requires = ">=1.0.0";
  first.meta.eve.hidden = true;
  expect(checkRegistry(index, "1.32.0").compatibility?.setupChanged).toEqual([first.name]);
  expect(checkRegistry(index).status).toBe("current");
  for (const meta of [null, [], { eve: 42 }, { eve: { hidden: "yes" } }, { eve: { requires: false } }]) {
    const changed = { ...index, items: [{ name: first.name, meta }, ...items.slice(1)] };
    expect(checkRegistry(changed, "1.32.0").compatibility?.unrecognized).toEqual([first.name]);
  }
});

it("checks just the selected ID against the runtime installed in the target before launch", async () => {
  const parent = await mkdtemp(join(tmpdir(), "zero-registry-"));
  const facts = join(parent, "facts");
  const project = join(parent, "build");
  const peer = join(project, "node_modules", "eve");
  const file = join(parent, "index.json");
  const id = "channel/slack";
  const run = vi.fn(async () => 0);
  await mkdir(facts);
  await mkdir(peer, { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({ dependencies: { eve: "^1.30.0" } }));
  const install = () => installIntegration(id, facts, project, run, file);
  await writeFile(join(peer, "package.json"), JSON.stringify({ name: "eve", version: "1.30.0" }));
  const other = { name: "tool/latest", meta: { eve: { requires: ">=9.0.0" } } };
  for (const item of [undefined, { name: id, meta: { eve: { hidden: true } } },
    { name: id, meta: { eve: { requires: "private" } } }, { name: id, meta: { eve: { requires: ">=1.31.0" } } }]) {
    await writeFile(file, JSON.stringify({ name: "eve", items: item ? [other, item] : [other] }));
    await expect(install()).rejects.toThrow("compatibility review");
  }
  expect(run).not.toHaveBeenCalled();
  await writeFile(join(peer, "package.json"), JSON.stringify({ name: "eve", version: "1.32.0" }));
  expect((await install()).status).toBe("installed");
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/eve[\\/]bin[\\/]eve.js$/),
    ["add", id, "--non-interactive", "--skip-setup"], expect.any(String));
});
