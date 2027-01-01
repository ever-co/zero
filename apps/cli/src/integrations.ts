/** 057 FR-001/002. Only an explicit operator command may run an optional installer. */
import { spawn } from "node:child_process";
import { providerSupported, registryCompatibility, stableRuntimeVersion } from "./registry-compatibility.js";
import { lstat, open, readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, isAbsolute, sep } from "node:path";
import { listIntegrations, resolveHostProvider, resolveIntegration, type HostFilter } from "@ever-zero/catalog";

export function planIntegration(id: string, filter: HostFilter = {}) {
  if (id.startsWith("host/")) {
    const item = resolveHostProvider(id, filter);
    return { item, provider: "host", action: "bind" as const, next: item.setup };
  }
  if (filter.host || filter.local) throw new Error("Host filters require an exact host binding.");
  const item = resolveIntegration(id);
  switch (item.installation) {
    case "registry":
      return {
        item, provider: "eve", action: "install" as const,
        args: ["add", item.id, "--non-interactive", "--skip-setup"],
        next: "Review generated files, grant the required hosts and configure named credentials.",
      };
    case "configure":
      return {
        item, provider: "eve", action: "configure" as const,
        next: item.id === "channel/web-tanstack"
          ? "Select TanStack Start when adding channel/web in the service project."
          : item.id === "channel/web-sign-in-with-vercel"
            ? "Choose Sign in with Vercel during web identity setup in the service project."
            : "Review the extension in an isolated development project. Require a reviewed diff, evaluation and approval before any changes reach a deployment.",
      };
    case "web-template":
      return {
        item, provider: "assistant-ui", action: "scaffold" as const,
        args: ["dlx", "create-assistant-ui@0.0.110", "-t", "eve", "my-app", "--use-pnpm", "--no-skills"],
        next: "Run the pnpm arguments interactively in a separate web workspace. Verify my-app/package.json exists before configuring the authenticated session endpoint.",
      };
    case "source":
      return {
        item, provider: "@mux/eve-video", action: "link-source" as const,
        next: "Review the source workspace, link its local extension package, mount it and grant MUX_TOKEN_ID and MUX_TOKEN_SECRET. Keep approvals enabled.",
      };
  }
}

function inside(base: string, dir: string): boolean {
  const path = relative(base, dir);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

async function checkProject(cwd: string, target: string): Promise<string> {
  const project = await realpath(target);
  const root = await realpath(cwd);
  if (inside(root, project) || inside(project, root)) {
    throw new Error("Use a separate provider workspace outside the current project.");
  }
  for (let dir = project; ; dir = dirname(dir)) {
    for (const name of ["ever.yml", "ever.yaml", ".ever"]) {
      const file = await stat(join(dir, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (file) throw new Error("Cannot install executable integrations inside a facts project.");
    }
    if (dirname(dir) === dir) break;
  }
  const manifest = JSON.parse(await readFile(join(project, "package.json"), "utf8"));
  if (!manifest.dependencies?.eve && !manifest.devDependencies?.eve) {
    throw new Error("Declare the optional runtime provider in the target package first.");
  }
  return project;
}

export type Installer = (cli: string, args: readonly string[], cwd: string) => Promise<number>;

const launch: Installer = async (cli, args, cwd) => {
  const env: NodeJS.ProcessEnv = { CI: "1" };
  for (const key of ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATHEXT"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env, cwd, windowsHide: true, shell: false, stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
};

/** No shell, overwrite, deploy, implicit install, arbitrary URL or token arguments. */
export async function installIntegration(id: string, cwd: string, target: string, run: Installer = launch, registryIndex?: string) {
  const plan = planIntegration(id);
  if (plan.action !== "install") return { ...plan, status: "operator-setup" as const };
  const project = await checkProject(cwd, target);
  const local = createRequire(join(project, "package.json"));
  const file = local.resolve("eve/package.json");
  const pkg = JSON.parse(await readFile(file, "utf8"));
  if (pkg.name !== "eve" || !providerSupported(pkg.version)) {
    throw new Error("Install a compatible 1.x provider (minimum 1.30.0) in the target workspace.");
  }
  if (registryIndex !== undefined) {
    const report = await inspectRegistryFile(registryIndex, pkg.version);
    const check = report.compatibility;
    if (!check?.supported || report.missing.includes(id) || check.incompatible.includes(id) ||
        check.unrecognized.includes(id) || check.setupChanged.includes(id)) {
      throw new Error("Selected integration requires compatibility review.");
    }
  }
  const exit = await run(join(dirname(file), "bin", "eve.js"), plan.args, project);
  if (exit !== 0 && exit !== 2) throw new Error("Provider installation failed. Review the build project before retrying.");
  return { ...plan, status: exit === 2 ? "needs-input" as const : "installed" as const };
}

/** 057 FR-006. Report provider ID drift. No registry content is executable or persisted. */
export function checkRegistry(index: unknown, runtimeVersion?: string) {
  function invalid(): never { throw new Error("Invalid service registry index."); }
  if (!index || typeof index !== "object" || !("name" in index) || index.name !== "eve" ||
      !("items" in index) || !Array.isArray(index.items) || !index.items.length || index.items.length > 4096) {
    return invalid();
  }
  const supplied = new Set<string>();
  for (const item of index.items) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(item.name) ||
        supplied.has(item.name)) return invalid();
    supplied.add(item.name);
  }
  const directory = listIntegrations("", { all: true });
  const comparable = directory.filter(item => item.installation === "registry" || item.installation === "configure");
  const expected = new Set(comparable.map(item => item.id));
  const added = [...supplied].filter(name => !expected.has(name)).sort();
  const missing = [...expected].filter(name => !supplied.has(name)).sort();
  const compatibility = runtimeVersion === undefined ? undefined : registryCompatibility(
    index.items, runtimeVersion, new Set(comparable.filter(item => item.installation === "configure").map(item => item.id)),
  );
  const changed = compatibility && (!compatibility.supported || compatibility.incompatible.length ||
    compatibility.unrecognized.length || compatibility.setupChanged.length);
  return {
    ...(compatibility && { compatibility }),
    provider: "eve", status: added.length || missing.length || changed ? "changed" : "current",
    supplied: supplied.size, expected: expected.size, external: directory.length - expected.size,
    installable: comparable.filter(item => item.installation === "registry").length,
    configuration: comparable.filter(item => item.installation === "configure").length,
    added, missing,
  } as const;
}

export async function inspectRegistryFile(filename: string, runtimeVersion?: string) {
  if (runtimeVersion !== undefined && !stableRuntimeVersion(runtimeVersion)) {
    throw new Error("Expected a stable runtime version such as 1.32.0.");
  }
  const maxBytes = 2 * 1024 * 1024;
  const invalid = () => new Error("Expected a local service registry JSON file up to 2 MiB.");
  if (/^[\\/]{2}/.test(filename)) throw invalid();
  const stat = await lstat(filename).catch(() => undefined);
  if (!stat?.isFile() || !stat.size || stat.size > maxBytes) throw invalid();
  const file = await open(filename, "r").catch(() => undefined);
  if (!file) throw invalid();
  try {
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await file.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used !== stat.size) throw invalid();
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used));
    return checkRegistry(JSON.parse(json), runtimeVersion);
  } catch {
    // JSON parse errors can include the operator's input, which is not a diagnostic.
    throw invalid();
  } finally { await file.close(); }
}
