/** 058 FR-007. Stage the complete public tree in a new directory under a trusted build parent. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { compileAssets, planStaticDocuments, planDiscovery, type DocumentDiscovery, type PublicAsset } from "@ever-zero/runtime";

export async function stageStaticDocuments(
  files: Readonly<Record<string, string>>, approved: readonly string[], directory: string,
  media?: { readonly assets?: readonly PublicAsset[]; readonly discovery?: DocumentDiscovery },
): Promise<string> {
  const plan = planStaticDocuments(files, approved);
  for (const file of media?.discovery ? planDiscovery(media.discovery, approved) : []) {
    plan.push({ ...file, route: "/" + file.path });
  }
  const catalog = await compileAssets(media?.assets ?? []);
  const root = resolve(directory);
  await mkdir(root);
  for (const { path, body } of plan) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body, { flag: "wx" });
  }
  for (const { id, bytes } of catalog.files()) {
    const target = join(root, catalog.address(id).url.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx" });
  }
  return root;
}
