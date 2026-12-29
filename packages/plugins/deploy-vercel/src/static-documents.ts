/** 058 FR-007. Static-only Build Output v3 with explicit media types. No render fallback. */
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { planStaticDocuments } from "@ever-zero/runtime";
import { writeBuildOutput } from "./build-output.js";

export async function stageStaticDocuments(
  files: Readonly<Record<string, string>>, approved: readonly string[], directory: string,
): Promise<string> {
  const plan = planStaticDocuments(files, approved);
  const overrides = Object.fromEntries(plan.map(({ path, contentType }) => [path, { contentType }]));
  const routes = plan.filter(file => file.path.endsWith(".html")).map(({ route, path }) => ({
    src: "^" + route + "$", dest: "/" + path, continue: false,
  }));
  const root = resolve(directory);
  await mkdir(root);
  const result = await writeBuildOutput({
    config: { version: 3, routes, overrides },
    staticFiles: plan.map(({ path, body }) => ({ path: "static/" + path, contents: body })),
    functionFiles: [],
  }, root);
  return result.outputDir;
}
