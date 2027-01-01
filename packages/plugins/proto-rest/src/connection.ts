/**
 * 065 FR-002/003. A reviewed API read operation becomes one catalog tool.
 * The application supplies the only scope, permission and credential resolvers.
 */
import { brandUntrusted, type ToolDef, type Untrusted } from "@ever-zero/core";
import { compileRead, type OperationScalar } from "./operation.js";

export interface ApiCaller {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
}

export type ApiCredential =
  | { readonly mode: "public" }
  | {
    readonly mode: "application" | "caller";
    readonly name: string;
    resolve(name: string, subject: Omit<ApiCaller, "principal"> & { principal?: string }, signal: AbortSignal):
      Promise<string | undefined>;
  };

export interface ReadOperation {
  readonly document: unknown;
  readonly operationId: string;
  readonly name: string;
  readonly description: string;
  readonly baseUrl: string;
  readonly bind?: Readonly<Record<string, OperationScalar>>;
  readonly credential: ApiCredential;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  caller(): ApiCaller;
  authorize(input: {
    readonly caller: ApiCaller;
    readonly operationId: string;
    readonly target: string;
    readonly mode: ApiCredential["mode"];
    readonly signal: AbortSignal;
  }): Promise<boolean>;
}

function actor(source: Pick<ReadOperation, "caller">): ApiCaller {
  const { application, tenant, principal } = source.caller();
  for (const id of [application, tenant, principal]) {
    if (typeof id !== "string" || !id.trim() || id.length > 512) throw new Error("Missing caller");
  }
  return Object.freeze({ application, tenant, principal });
}

async function body(response: Response, signal: AbortSignal) {
  const stream = response.body;
  const maxBytes = 16_384;
  if (!response.ok || response.redirected || !stream ||
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" ||
      Number(response.headers.get("content-length")) > maxBytes) {
    void stream?.cancel().catch(() => undefined);
    throw new Error("Invalid API response");
  }
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (length + value.byteLength > maxBytes) throw new Error("Response limit");
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

type CommonOperation = Pick<ReadOperation, "name" | "description" | "caller" | "timeoutMs" | "signal" | "fetch">;

/** Capture scope at binding time and fence every later asynchronous boundary. */
export function bindOperation(config: CommonOperation, credential: Pick<ApiCredential, "mode"> & { name?: string }) {
  const { name, description, timeoutMs = 10000, fetch: transport = fetch } = config;
  if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,30}$/.test(name) || !description.trim() || description.length > 384 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 ||
      !credential || !["public", "caller", "application"].includes(credential.mode) ||
      (credential.mode !== "public" && (typeof credential.name !== "string" || !/^[A-Z][A-Z0-9_]{0,127}$/.test(credential.name)))) {
    throw new Error("Invalid API grant");
  }
  const original = actor(config);
  async function execute<T>(perform: (signal: AbortSignal, check: () => void) => Promise<T>): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = config.signal ? AbortSignal.any([timeout, config.signal]) : timeout;
    function check() {
      signal.throwIfAborted();
      const now = actor(config);
      if (now.application !== original.application || now.tenant !== original.tenant ||
          now.principal !== original.principal) throw new Error("Caller changed");
    }
    let terminate!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      terminate = () => reject(new Error("Operation stopped"));
      signal.addEventListener("abort", terminate, { once: true });
    });
    try {
      check();
      return await Promise.race([perform(signal, check), aborted]);
    } catch {
      throw new Error("API operation unavailable");
    } finally {
      signal.removeEventListener("abort", terminate);
    }
  }
  return { original, execute, transport };
}

export function bearer(token: string | undefined) {
  if (typeof token !== "string" || token.length > 16_384 || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(token)) {
    throw new Error("No credential");
  }
  return "Bearer " + token;
}

/** Construct in the authenticated request scope. Never cache across users. */
export function createReadOperation(config: ReadOperation): ToolDef<unknown, Untrusted<unknown>> {
  const { operationId, name, description, baseUrl, credential } = config;
  const { original, execute, transport } = bindOperation(config, credential);
  const { schema, prepare } = compileRead(config.document, operationId, baseUrl, config.bind ?? {});
  return {
    name, description, source: "wired", inputSchema: schema,
    execute: input => execute(async (signal, check) => {
      const { target } = prepare(input);
      async function grant() {
        check();
        const allowed = await config.authorize({
          caller: original, operationId, target: target.href, mode: credential.mode, signal,
        });
        check();
        if (allowed !== true) throw new Error("No grant");
      }
      await grant();
      const headers = new Headers({ accept: "application/json" });
      if (credential.mode !== "public") {
        const subject = credential.mode === "caller" ? original
          : { application: original.application, tenant: original.tenant };
        const token = await credential.resolve(credential.name, subject, signal);
        headers.set("authorization", bearer(token));
        await grant();
      }
      check();
      const response = await transport(target, {
        method: "GET", signal, headers, credentials: "omit", redirect: "error", cache: "no-store",
      });
      const result: unknown = await body(response, signal);
      await grant();
      return brandUntrusted(result);
    }),
  };
}
