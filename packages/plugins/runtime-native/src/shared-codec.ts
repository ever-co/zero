/** 062 FR-020..024. The v1 journal has one canonical spelling in both hosts. */
import { createHash, randomBytes } from "node:crypto";
import { conversationTextTypes, isConversationFilename, type ConversationFileInfo } from "@ever-zero/core";
import { normalize, type NativeInteractionRequest, type StoredInteraction } from "./interactions.js";
import type { SessionFingerprints, SessionRecord, StoredTurn } from "./session-store.js";

export const sharedLimits = Object.freeze({ maxTurns: 100, maxMessageBytes: 8192, maxReplyBytes: 16_384 });
export const maxBytes = 20 * 1024 * 1024;
const forever = Number.MAX_SAFE_INTEGER;
const zero = "0".repeat(64);

function unique(values: Set<string>, value: string) {
  if (values.has(value)) throw invalid();
  values.add(value);
  return value;
}

function invalid() { return new Error("Invalid shared session record"); }
function text(value: unknown, limit: number) {
  if (typeof value !== "string" || /^[\s\u0085]*$/u.test(value) || /[\ud800-\udfff]/u.test(value) ||
      Buffer.byteLength(value) > limit) throw invalid();
  return value;
}
function positive(value: unknown, max = forever) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) throw invalid();
  return value;
}
function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw invalid();
  return value;
}
function bytes(hex: string): number[] {
  if (!/^[\da-f]{64}$/.test(hex)) throw invalid();
  return Array.from(Buffer.from(hex, "hex"));
}
function hex(raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== 32 ||
      !raw.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw invalid();
  return Buffer.from(raw).toString("hex");
}
function fields(values: readonly (string | Uint8Array)[]) {
  const hash = createHash("sha256");
  for (const value of values) {
    const data = typeof value === "string" ? Buffer.from(value) : value;
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(data.byteLength));
    hash.update(length).update(data);
  }
  return hash;
}

export const sharedFingerprints: SessionFingerprints = {
  address(scope, id) { return fields([scope.application, scope.tenant, scope.principal, id]).digest("hex"); },
  evidence(files) { return fields(files.flatMap(f => [f.filename, f.mediaType, f.data])).digest("hex"); },
  answer({ interactionId, text, optionId }) {
    return fields([interactionId]).update(Uint8Array.of(text !== undefined ? 0 : 1)).update(text ?? optionId!).digest("hex");
  },
  progress(owner, receipt) { return createHash("sha256").update(Buffer.from(owner, "hex")).update(receipt).digest("hex"); },
  unkeyed() { return randomBytes(32).toString("hex"); },
};

function kind(request: NativeInteractionRequest) {
  switch (request.kind) {
    case "approval": return "Approval";
    case "budget": return { Budget: { max_tokens: request.maxTokens } };
    case "sign-in": return { SignIn: { connection: request.connection } };
    case "question": return { Question: { choices: (request.choices ?? []).map(({ id, label }) => ({ id, label })) } };
  }
}

function encodeTurn(turn: StoredTurn) {
  const { receipt, keyHash, message, steering, progress, answerHash, fileHash, pending } = turn;
  const files = turn.files?.map(f => ({ filename: f.filename, media_type: f.mediaType, size: f.size }));
  let state: unknown;
  if (turn.forgotten) state = "Forgotten";
  else if (turn.status === "running") state = "Running";
  else if (turn.status === "completed") state = { Completed: turn.text };
  else if (turn.status === "failed") state = "Failed";
  else if (turn.status === "cancelled") state = "Cancelled";
  else if (turn.status === "awaiting-input" && pending) {
    const { id, turnId, request } = pending.interaction;
    state = { Waiting: {
      version: pending.policyId,
      interaction: { id, receipt: turnId, request: { prompt: request.prompt, kind: kind(request) }, expires_at_ms: request.expiresAt },
      ...(files?.length && { files: files.map((info, i) => ({ info, text: turn.inputFiles?.[i] })) }),
    } };
  } else throw invalid();
  return {
    ...(steering && { steering: { policy: steering.policy, opening_hash: bytes(steering.openingHash || zero),
      edits: steering.edits.map(e => ({ receipt: e.receipt, key: bytes(e.keyHash), message_hash: bytes(e.messageHash || zero) })),
    } }),
    receipt, key: bytes(keyHash!), message, state,
    preview: progress?.preview,
    tool_calls: progress?.toolCalls || undefined,
    answer: answerHash !== undefined ? bytes(answerHash) : undefined,
    files: files?.length ? files : undefined,
    file_hash: fileHash !== undefined ? bytes(fileHash) : undefined,
  };
}

function encode(row: SessionRecord) {
  return JSON.stringify({
    revision: row.version, ended: row.ended,
    expires_at_ms: row.expiresAt === forever ? undefined : row.expiresAt,
    turns: row.turns.map(encodeTurn),
  });
}

function parseRequest(value: unknown): NativeInteractionRequest {
  const item = obj(value);
  const prompt = text(item.prompt, 8192);
  if (item.kind === "Approval") return { kind: "approval", prompt };
  const entry = obj(item.kind);
  if (entry.SignIn) return normalize({ kind: "sign-in", prompt, connection: text(obj(entry.SignIn).connection, 128) });
  if (entry.Budget) return normalize({ kind: "budget", prompt, maxTokens: positive(obj(entry.Budget).max_tokens) });
  const choices = list(obj(entry.Question).choices, 16).map(choice => ({
    id: text(obj(choice).id, 128), label: text(obj(choice).label, 512),
  }));
  return normalize({ kind: "question", prompt, ...(choices.length && { choices }) });
}

function parseFiles(value: unknown) {
  let remaining = 65_536;
  const names = new Set<string>();
  return list(value, 8).map(entry => {
    const file = obj(entry);
    const filename = text(file.filename, 120);
    const mediaType = text(file.media_type, 64);
    if (!isConversationFilename(filename) || !conversationTextTypes.includes(mediaType)) throw invalid();
    unique(names, filename.toLowerCase());
    const size = positive(file.size, remaining);
    remaining -= size;
    return { filename, mediaType, size };
  });
}

function evidence(value: unknown, files: readonly Required<ConversationFileInfo>[], digest?: string) {
  const entries = list(value ?? [], 8);
  if (entries.length !== files.length) throw invalid();
  if (!files.length) return;
  const inputs = entries.map(e => {
    const s = obj(e).text;
    if (typeof s !== "string" || /[\u0000\ud800-\udfff]/u.test(s)) throw invalid();
    return s;
  });
  const actual = files.map(({ filename, mediaType, size }, i) => {
    const s = inputs[i]!;
    const n = Buffer.byteLength(s);
    if (size === n + 3) return { filename, mediaType, data: Buffer.from("\ufeff" + s) };
    if (n !== size || s.startsWith("\ufeff")) throw invalid();
    return { filename, mediaType, data: Buffer.from(s) };
  });
  if (sharedFingerprints.evidence(actual) !== digest) throw invalid();
  return inputs;
}

function decode(source: string, version: number): SessionRecord {
  const data = obj(JSON.parse(source));
  const expiresAt = data.expires_at_ms === undefined ? forever : positive(data.expires_at_ms, forever - 1);
  const entries = list(data.turns, sharedLimits.maxTurns);
  if (positive(data.revision) !== version || typeof data.ended !== "boolean" || (data.ended && entries.length)) throw invalid();
  const receipts = new Set<string>(), keys = new Set<string>();
  const turns = entries.map((entry, i): StoredTurn => {
    const item = obj(entry);
    const receipt = unique(receipts, text(item.receipt, 256));
    const keyHash = unique(keys, hex(item.key));
    const forgotten = item.state === "Forgotten";
    const message = forgotten ? "" : text(item.message, sharedLimits.maxMessageBytes);
    const files = item.files === undefined ? undefined : parseFiles(item.files);
    const fileHash = item.file_hash === undefined ? undefined : hex(item.file_hash);
    if (!!files?.length !== !!fileHash) throw invalid();
    const answerHash = item.answer === undefined ? undefined : hex(item.answer);
    let steering: StoredTurn["steering"];
    if (item.steering !== undefined) {
      if (files || answerHash) throw invalid();
      const draft = obj(item.steering);
      steering = {
        policy: text(draft.policy, 256), openingHash: forgotten ? zero : hex(draft.opening_hash),
        edits: list(draft.edits, 4).map(value => {
          const edit = obj(value);
          return { receipt: unique(receipts, text(edit.receipt, 256)),
            keyHash: unique(keys, hex(edit.key)), messageHash: forgotten ? zero : hex(edit.message_hash) };
        }),
      };
    }
    const base = { receipt, keyHash, message, steering, files, fileHash, answerHash };
    if (forgotten) {
      if (files || answerHash) throw invalid();
      return { ...base, status: "cancelled", forgotten };
    }
    if (item.state === "Cancelled") return { ...base, status: "cancelled" };
    if (item.state === "Failed") return { ...base, status: "failed" };
    if (item.state === "Running") {
      if (i !== entries.length - 1 || (steering && (item.preview !== undefined || item.tool_calls !== undefined))) throw invalid();
      const preview = item.preview === undefined ? undefined : text(item.preview, sharedLimits.maxReplyBytes);
      const toolCalls = item.tool_calls === undefined ? 0 : positive(item.tool_calls, 256);
      return { ...base, status: "running", progress: { preview, toolCalls } };
    }
    const state = obj(item.state);
    if (state.Completed !== undefined) return { ...base, status: "completed", text: text(state.Completed, sharedLimits.maxReplyBytes) };
    if (i !== entries.length - 1 || steering || answerHash) throw invalid();
    const waiting = obj(state.Waiting), interaction = obj(waiting.interaction);
    const pending: StoredInteraction = {
      policyId: text(waiting.version, 256),
      interaction: {
        id: unique(receipts, text(interaction.id, 256)), turnId: receipt,
        request: { ...parseRequest(interaction.request), expiresAt: positive(interaction.expires_at_ms, expiresAt) },
      },
    };
    return { ...base, status: "awaiting-input", pending, inputFiles: evidence(waiting.files, files ?? [], fileHash) };
  });
  const row: SessionRecord = { version, expiresAt, ended: data.ended, turns };
  // Reject unknown fields and duplicate JSON keys, including nested metadata.
  if (encode(row) !== source) throw invalid();
  return row;
}

export function readShared(bytes: unknown, version: unknown): SessionRecord {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes) throw invalid();
    return decode(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), positive(version));
  } catch { throw invalid(); }
}

export function writeShared(row: SessionRecord): Uint8Array {
  try {
    if (row.format !== undefined && row.format !== 1) throw invalid();
    const source = encode(row);
    if (Buffer.byteLength(source) > maxBytes) throw invalid();
    decode(source, row.version);
    return Buffer.from(source);
  } catch { throw invalid(); }
}
