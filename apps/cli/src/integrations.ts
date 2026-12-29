/** 057 FR-001/002. Only an explicit operator command may run an optional installer. */
import { spawn } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, isAbsolute, sep } from "node:path";
import { resolveIntegration } from "@ever-zero/catalog";

export function planIntegration(id: string) {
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
        args: ["dlx", "create-assistant-ui@0.0.109", "-t", "eve", "my-app"],
        next: "Run the pnpm arguments in a separate web workspace and configure the authenticated session endpoint.",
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
export async function installIntegration(id: string, cwd: string, target: string, run: Installer = launch) {
  const plan = planIntegration(id);
  if (plan.action !== "install") return { ...plan, status: "operator-setup" as const };
  const project = await checkProject(cwd, target);
  const local = createRequire(join(project, "package.json"));
  const file = local.resolve("eve/package.json");
  const pkg = JSON.parse(await readFile(file, "utf8"));
  if (pkg.name !== "eve" || !/^1\.(?:3[0-9]|[4-9][0-9]|[1-9]\d{2,})\.\d+$/.test(pkg.version)) {
    throw new Error("Install a compatible 1.x provider (minimum 1.30.0) in the target workspace.");
  }
  const exit = await run(join(dirname(file), "bin", "eve.js"), plan.args, project);
  if (exit !== 0 && exit !== 2) throw new Error("Provider installation failed. Review the build project before retrying.");
  return { ...plan, status: exit === 2 ? "needs-input" as const : "installed" as const };
}
