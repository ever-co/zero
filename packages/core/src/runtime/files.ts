/**
 * 059 FR-001/005. Shared admission for inline, host-approved conversation files.
 * No inference about the contents or provenance is made from the media type.
 */
import type { ConversationFile } from "./conversation.js";

export const conversationTextTypes: readonly string[] = Object.freeze([
  "text/plain", "text/markdown", "text/csv", "application/json",
]);

export function isConversationFilename(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,119}$/.test(value) &&
    !/[ .]$|\.\./.test(value) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(value);
}

export function prepareConversationFiles(
  files: readonly ConversationFile[],
  mediaTypes: readonly string[],
  maxBytes = 2 * 1024 * 1024,
): readonly ConversationFile[] {
  if (!Array.isArray(files) || files.length < 1 || files.length > 8 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 2 * 1024 * 1024) {
    throw new Error("Invalid attachment count or limit");
  }
  let remaining = maxBytes;
  const seen = new Set<string>();
  const result: ConversationFile[] = [];
  for (const { filename, mediaType, data } of files) {
    if (!isConversationFilename(filename) || seen.has(filename.toLowerCase())) throw new Error("Invalid or duplicate attachment name");
    if (!mediaTypes.includes(mediaType)) throw new Error("Unsupported attachment type");
    if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > remaining) {
      throw new Error("Invalid attachment size");
    }
    const copy = new Uint8Array(data);
    remaining -= copy.byteLength;
    if (conversationTextTypes.includes(mediaType)) {
      const value = new TextDecoder("utf-8", { fatal: true }).decode(copy);
      if (value.includes("\0")) throw new Error("Invalid attachment text");
    }
    result.push({ filename, mediaType, data: copy });
    seen.add(filename.toLowerCase());
  }
  return result;
}
