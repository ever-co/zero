/** 058 FR-010/011. Strict, bounded profile of browser-generated multipart messages. */
import { conversationTextTypes, prepareConversationFiles, type ConversationFile } from "@ever-zero/core";

export interface ConversationForm {
  readonly message: string;
  readonly files: readonly ConversationFile[];
  /** Absent when the client supplies both proofs in headers. */
  readonly proof?: { readonly csrf: string; readonly key: string };
}

export interface UploadLimits {
  readonly mediaTypes: readonly string[];
  readonly maxBytes: number;
}

const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const headerEnd = encoder.encode("\r\n\r\n");
const allowed = [...conversationTextTypes, "application/pdf", "image/png", "image/jpeg", "image/webp"];

export function limits(input: UploadLimits) {
  const { maxBytes, mediaTypes } = input;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 2_097_152 ||
      !Array.isArray(mediaTypes) || !mediaTypes.length || mediaTypes.some(t => !allowed.includes(t))) {
    throw new TypeError("Invalid conversation upload policy");
  }
  return { maxBytes, mediaTypes: Object.freeze([...mediaTypes]) };
}

function find(bytes: Uint8Array, value: Uint8Array, from: number): number {
  let index = bytes.indexOf(value[0]!, from);
  while (index >= 0) {
    if (value.every((b, i) => bytes[index + i] === b)) return index;
    index = bytes.indexOf(value[0]!, index + 1);
  }
  return -1;
}

function read(bytes: Uint8Array, boundary: string, policy: UploadLimits): ConversationForm | undefined {
  const start = encoder.encode("--" + boundary);
  const marker = encoder.encode("\r\n--" + boundary);
  if (!start.every((b, i) => bytes[i] === b)) return;
  let offset = start.length;
  const fields = new Map<string, string>();
  const files: ConversationFile[] = [];
  let empty = false, size = 0;
  while (bytes[offset] === 13 && bytes[offset + 1] === 10) {
    offset += 2;
    const end = find(bytes.subarray(0, offset + 1028), headerEnd, offset);
    if (end < 0) return;
    const headers = utf8.decode(bytes.subarray(offset, end));
    const [disposition, type, extra] = headers.split("\r\n", 3);
    if (extra !== undefined || !disposition) return;
    const match = /^content-disposition: *form-data; *name="([a-z]+)"(?:; *filename="([^"\r\n]*)")?$/i.exec(disposition);
    if (!match) return;
    const name = match[1]!, filename = match[2];
    const next = find(bytes, marker, end + 4);
    if (next < 0) return;
    const data = bytes.subarray(end + 4, next);
    offset = next + marker.length;
    if (name === "file") {
      const mediaType = type && /^content-type: *([a-z0-9.+-]+\/[a-z0-9.+-]+)$/i.exec(type)?.[1]?.toLowerCase();
      if (filename === undefined || !mediaType || empty || files.length >= 8) return;
      if (!filename) {
        if (files.length || data.length || mediaType !== "application/octet-stream") return;
        empty = true;
      } else {
        size += data.length;
        if (size > policy.maxBytes) return;
        files.push({ filename, mediaType, data });
      }
    } else {
      if (filename !== undefined || type !== undefined || !["message", "key", "csrf"].includes(name) ||
          fields.has(name) || !data.length || data.length > (name === "message" ? 8192 : name === "key" ? 128 : 4096)) return;
      const text = utf8.decode(data);
      if (text.includes("\0") || !text.trim()) return;
      fields.set(name, text);
    }
  }
  const tail = bytes.subarray(offset);
  if (tail.length > 4 || !["--", "--\r\n"].includes(utf8.decode(tail)) || bytes.length - size > 32_768) return;
  const message = fields.get("message"), key = fields.get("key"), csrf = fields.get("csrf");
  if (!message || !!key !== !!csrf || (!csrf && !files.length)) return;
  return {
    message,
    ...(key && csrf ? { proof: { key, csrf } } : {}),
    files: files.length ? prepareConversationFiles(files, policy.mediaTypes, policy.maxBytes) : [],
  };
}

/** Decode the original body. The caller still enforces membership, CSRF, policy and the send grant. */
export function parseConversationForm(
  type: string, bytes: Uint8Array, policy: UploadLimits = { mediaTypes: conversationTextTypes, maxBytes: 65_536 },
): ConversationForm | undefined {
  const selected = limits(policy);
  if (bytes.length > selected.maxBytes + 32_768) return;
  const match = /^multipart\/form-data; *boundary=(?:"([a-z0-9_.-]{1,70})"|([a-z0-9_.-]{1,70}))$/i.exec(type);
  if (!match) return;
  try { return read(bytes, (match[1] ?? match[2])!, selected); }
  catch { return; }
}
