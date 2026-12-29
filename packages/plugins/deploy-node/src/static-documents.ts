/** 058 FR-007. Stage the complete public tree in a new directory under a trusted build parent. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { planStaticDocuments } from "@ever-zero/runtime";

export async function stageStaticDocuments(
  files: Readonly<Record<string, string>>, approved: readonly string[], directory: string,
): Promise<string> {
  const plan = planStaticDocuments(files, approved);
  const root = resolve(directory);
  await mkdir(root);
  for (const { path, body } of plan) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body, { flag: "wx" });
  }
  return root;
}
