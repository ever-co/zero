/** 064 FR-003/004 · Fixed read endpoints. No model-selected URLs or provider SDK defaults. */
import {
  evidence, object, RecallError, type RecallRequest, type RemoteSource, type HindsightSource,
} from "./contract.js";

const MAX_RESPONSE = 128 * 1024;

async function readJson(response: Response, endpoint: string, signal: AbortSignal): Promise<unknown> {
  const size = response.headers.get("content-length");
  const contentType = response.headers.get("content-type")?.split(";")[0]?.toLowerCase().trim();
  if (response.status !== 200 || response.redirected || (response.url && response.url !== endpoint) ||
      !response.body || contentType !== "application/json" ||
      (size !== null && (!/^\d+$/.test(size) || Number(size) > MAX_RESPONSE))) {
    void response.body?.cancel().catch(() => undefined);
    throw new RecallError("response");
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let chunks = 0;
  let json = "";
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (++chunks > 4096 || bytes > MAX_RESPONSE) throw new RecallError("response");
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch {
    cancel();
    throw new RecallError("response");
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function remoteSearch(
  source: RemoteSource | HindsightSource, partition: string, { query, limit }: Required<RecallRequest>,
  signal: AbortSignal, authorize: () => Promise<void>,
) {
  const sm = source.kind === "supermemory";
  const bank = source.kind === "hindsight";
  const endpoint = sm
    ? `https://api.supermemory.ai/ns/${partition}/search`
    : bank ? `https://api.hindsight.ai/v1/default/banks/${partition}/memories/recall`
    : "https://api.mem0.ai/v3/memories/search/";
  const body = sm ? {
    query, limit, searchMode: "memories",
    filter: { field: "ever_zero_scope", operator: "eq", value: partition },
  } : bank ? {
    query, max_tokens: Math.min(4096, limit * 512), types: ["world", "experience"],
    tags: [partition], tags_match: "exact", trace: false,
  } : {
    query, top_k: limit, filters: { user_id: partition }, metadata: { ever_zero_scope: partition },
  };
  let key: string | undefined;
  try {
    key = (await (source.kind === "hindsight"
      ? source.secret("HINDSIGHT_API_KEY", signal)
      : source.secret(sm ? "SUPERMEMORY_API_KEY" : "MEM0_API_KEY", signal)))?.trim();
  } catch {
    throw new RecallError("configuration");
  }
  if (!key || !/^[!-~]{1,4096}$/.test(key)) throw new RecallError("configuration");
  await authorize();
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
      referrerPolicy: "no-referrer", signal,
      headers: {
        Authorization: `${sm || bank ? "Bearer" : "Token"} ${key}`,
        "Content-Type": "application/json", Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new RecallError("transport");
  }
  const payload = await readJson(response, endpoint, signal);
  if (!object(payload) || !Array.isArray(payload.results) || payload.results.length > (bank ? 128 : limit)) {
    throw new RecallError("response");
  }
  const ids = new Set<string>();
  const hits: ReturnType<typeof evidence>[] = [];
  for (const row of payload.results) {
    if (!object(row) || !object(row.metadata) || row.metadata.ever_zero_scope !== partition ||
        ("namespace" in row && row.namespace !== partition) ||
        ("user_id" in row && row.user_id !== partition)) throw new RecallError("scope");
    if (bank && (!Array.isArray(row.tags) || row.tags.length !== 1 || row.tags[0] !== partition ||
        ("bank_id" in row && row.bank_id !== partition))) throw new RecallError("scope");
    const hit = bank
      ? evidence(source.kind, row.id, row.text, 1 / (hits.length + 1))
      : evidence(source.kind, row.id, row.memory, sm ? row.similarity : row.score);
    // Keep provider-only fields, stale facts and reflected credentials out of evidence.
    if (row.isLatest === false || ids.has(hit.id) || hit.id.includes(key) || hit.text.includes(key)) {
      throw new RecallError("response");
    }
    ids.add(hit.id);
    hits.push(hit);
  }
  // A token budget can return more records than requested. Validate even the undisclosed tail.
  return hits.slice(0, limit);
}
