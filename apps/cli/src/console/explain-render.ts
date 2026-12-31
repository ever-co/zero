import * as fs from "node:fs";
import { log, readBlob, readTree } from "isomorphic-git";
import { dataVersionOf, findRender, projectProvenance, type TraceRow } from "../provenance.js";

/** Only an ordinal and the content commit link the teaching to the render. Never replay journal text. */
async function teachingIndex(dir: string, revision: string, commit: string): Promise<number | undefined> {
  const { tree } = await readTree({ fs, dir, oid: revision, filepath: ".ever/journal" });
  for (const file of tree.toReversed()) {
    if (file.type !== "blob" || !/^\d+-.*\.json$/.test(file.path)) continue;
    try {
      const { blob } = await readBlob({ fs, dir, oid: file.oid });
      const entry = JSON.parse(new TextDecoder().decode(blob)) as { commit?: string; index?: number };
      if (
        entry?.commit === commit &&
        Number.isSafeInteger(entry.index) &&
        entry.index === Number.parseInt(file.path, 10)
      ) return entry.index;
    } catch {
      // A malformed journal entry has no bearing on the other teachings.
    }
  }
  return undefined;
}

/** Uncommitted edits, an unavailable Git history or an older trace must not imply a teaching. */
async function sourceHistory(dir: string, row: TraceRow): Promise<string> {
  if (!row.source) return "";
  const { revision, filepath } = row.source;
  if (
    typeof revision !== "string" || !/^[0-9a-f]{40}$/.test(revision) ||
    typeof filepath !== "string" || /[\\:\0]/.test(filepath) ||
    filepath.split("/").some((part) => !part || part === "." || part === "..")
  ) return "";
  const sources = row.trace.groundingSnapshot.sources;
  if (!sources.some(({ uri }) => filepath === uri || filepath.endsWith("/" + uri))) return "";
  try {
    const snapshot = await readBlob({ fs, dir, oid: revision, filepath });
    if (dataVersionOf(Buffer.from(snapshot.blob).toString("utf8")) !== row.trace.dataVersion) return "";
    const [change] = await log({ fs, dir, ref: revision, filepath, depth: 1 });
    if (!change) return "";
    if (change.oid !== revision && (await readBlob({ fs, dir, oid: change.oid, filepath })).oid !== snapshot.oid) {
      return "";
    }
    const index = await teachingIndex(dir, revision, change.oid).catch(() => undefined);
    const journal = index === undefined ? "" : ` · journal #${index}`;
    return ` · commit ${change.oid}${journal}`;
  } catch {
    return "";
  }
}

/** Read the same trace as `0 why <url>`, with the last response as the console default. */
export async function explainRender(dir: string, url: string): Promise<string> {
  const row = await findRender(dir, url || undefined);
  if (!row) return "No render trace found. Render the page first, then try /why again.";
  const prov = projectProvenance(row.route, row.trace);
  const list = (items: string[]) => items.join(", ") || "(none)";
  return (
    `why ${prov.url} — facts: ${list(prov.facts)} · skills: ${list(prov.skills)} · data: ${list(prov.dataSources)} · ` +
    `data@${prov.triple.dataVersion ?? "?"} model@${prov.triple.modelVersion ?? "?"} kit@${prov.triple.kitVersion ?? "?"}` +
    await sourceHistory(dir, row)
  );
}
