/** 065 FR-004/005. Require a live, specific approval and a durable reservation before POST. */
import { brandUntrusted, type ToolDef, type Untrusted } from "@ever-zero/core";
import { bearer, bindOperation, type ApiCaller, type ReadOperation } from "./connection.js";
import { compileWrite, type OperationScalar } from "./operation.js";

/** Structural subset shared with the host's ActionLedger. */
interface RecordValue {
  readonly status: number;
  readonly body: string;
  readonly invalidate: boolean;
}
export interface ApiLedger {
  run(operation: {
    readonly scope: string;
    readonly fingerprint: string;
    readonly mutate: () => Promise<RecordValue>;
    readonly invalidate: () => Promise<void>;
  }): Promise<RecordValue>;
}

export interface AccountBinding {
  readonly account: string;
  /** A new value on every reconnect. Refreshing a token preserves this value. */
  readonly generation: string;
}

export interface WriteCredential extends AccountBinding {
  readonly mode: "application" | "caller";
  readonly name: string;
  resolve(name: string, subject: Omit<ApiCaller, "principal"> & { principal?: string }, signal: AbortSignal):
    Promise<(AccountBinding & { token: string }) | undefined>;
}

export interface WriteIntent extends AccountBinding {
  readonly caller: ApiCaller;
  readonly mode: WriteCredential["mode"];
  readonly credentialName: string;
  readonly operationId: string;
  readonly method: "POST";
  readonly target: string;
  readonly json: string;
  readonly requestKey: string;
  readonly digest: string;
}

export interface WriteOperation extends Omit<ReadOperation, "credential" | "authorize"> {
  readonly credential: WriteCredential;
  readonly bindBody?: Readonly<Record<string, OperationScalar>>;
  readonly requestKey: string;
  readonly ledger: ApiLedger;
  authorize(intent: WriteIntent, signal: AbortSignal): Promise<boolean>;
  /** Look up an existing approval in host storage. Repeated reads must not prompt the user again. */
  confirmation(intent: WriteIntent, signal: AbortSignal): Promise<{ digest: string; expiresAt: number } | undefined>;
}

async function digestKey(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256 &&
    !/[\x00-\x1f\x7f\ud800-\udfff]/u.test(value);
}

function bindChange(config: WriteOperation) {
  const { operationId, baseUrl, credential, requestKey, ledger } = config;
  const { original, execute, transport } = bindOperation(config, credential);
  const { mode, name: credentialName, account, generation } = credential;
  if (!["caller", "application"].includes(mode) || ![account, generation, requestKey].every(validIdentifier) ||
      typeof ledger?.run !== "function" || typeof config.confirmation !== "function") {
    throw new TypeError("Invalid API write grant");
  }
  const { schema, prepare } = compileWrite(config.document, operationId, baseUrl, config.bind ?? {}, config.bindBody ?? {});
  const scope = JSON.stringify(["api.write.v1", original.application, original.tenant, original.principal, requestKey]);
  async function describe(input: unknown): Promise<WriteIntent> {
    const { target, json } = prepare(input);
    const digest = await digestKey(JSON.stringify([scope, operationId, "POST", target.href, json,
      credentialName, mode, account, generation]));
    return Object.freeze({
      caller: original, mode, credentialName, account, generation, operationId, method: "POST",
      target: target.href, json, requestKey, digest,
    });
  }
  return { execute, transport, scope, schema, describe };
}

/** For an authenticated host's review UI only. Never expose this projection as a model tool. */
export function reviewWriteOperation(config: WriteOperation, input: unknown): Promise<WriteIntent> {
  const { execute, describe } = bindChange(config);
  return execute(async (signal, check) => {
    const intent = await describe(input);
    check();
    if (await config.authorize(intent, signal) !== true) throw new Error("Missing grant");
    check();
    return intent;
  });
}

/** Use one host-issued request key per logical change. No automatic retries. */
export function createWriteOperation(config: WriteOperation): ToolDef<unknown, Untrusted<{ accepted: true }>> {
  const { name, description, ledger, credential } = config;
  const { execute, transport, scope, schema, describe } = bindChange(config);
  return {
    name, description, source: "wired", inputSchema: schema,
    execute: input => execute(async (signal, check) => {
      const intent = await describe(input);
      const { target, json, digest, caller: original, mode, credentialName, account, generation } = intent;
      async function permit() {
        check();
        if (await config.authorize(intent, signal) !== true) throw new Error("Missing grant");
        check();
        const approval = await config.confirmation(intent, signal);
        check();
        if (approval?.digest !== digest || !Number.isSafeInteger(approval.expiresAt) || approval.expiresAt <= Date.now()) {
          throw new Error("Missing confirmation");
        }
        return approval.expiresAt;
      }

      await permit();
      check();
      const receipt = await ledger.run({
        scope, fingerprint: digest,
        async mutate() {
          await permit();
          check();
          const subject = mode === "caller" ? original
            : { application: original.application, tenant: original.tenant };
          const resolved = await credential.resolve(credentialName, subject, signal);
          if (!resolved || resolved.account !== account || resolved.generation !== generation) {
            throw new Error("Account changed");
          }
          const headers = new Headers({
            "content-type": "application/json", "authorization": bearer(resolved.token),
            "idempotency-key": digest,
          });
          const deadline = await permit();
          check();
          if (deadline <= Date.now()) throw new Error("Approval expired");
          const response = await transport(new URL(target), {
            method: "POST", body: json, headers, signal, redirect: "error", cache: "no-store", credentials: "omit",
          });
          // Acknowledge only acceptance. A 202 can still represent pending remote work.
          void response.body?.cancel().catch(() => undefined);
          if (!response.ok || response.redirected) throw new Error("Write indeterminate");
          return { status: 200, body: "accepted", invalidate: false };
        },
        async invalidate() {},
      });
      if (receipt.status !== 200 || receipt.body !== "accepted" || receipt.invalidate) throw new Error("Write unavailable");
      await permit();
      check();
      return brandUntrusted({ accepted: true as const });
    }),
  };
}
