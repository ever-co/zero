/** 066 FR-007–008. A trusted adapter supplies opaque references and bounded readers. */
import {
  conversationTextTypes, isConversationFilename, prepareConversationFiles, type ConversationFile,
} from "@ever-zero/core";

export interface ChannelDocumentInfo {
  readonly reference: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly size: number;
}
export interface ChannelDocument extends ChannelDocumentInfo {
  /** The transport must apply its own byte ceiling and timeout to the authenticated download. */
  read(signal: AbortSignal): Promise<Uint8Array>;
}

async function boundedRead(read: ChannelDocument["read"], signal: AbortSignal) {
  signal.throwIfAborted();
  let expired!: () => void;
  const timeout = new Promise<never>((_, reject) => {
    expired = () => reject(new Error("Document deadline exceeded"));
    signal.addEventListener("abort", expired, { once: true });
  });
  try { return await Promise.race([read(signal), timeout]); }
  finally { signal.removeEventListener("abort", expired); }
}

export function selectDocuments(input: readonly ChannelDocument[]) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) return;
  const seen = new Set<string>();
  const refs = new Set<string>();
  const metadata: ChannelDocumentInfo[] = [];
  const readers: ChannelDocument["read"][] = [];
  let remaining = 65_536;
  for (const doc of input) {
    if (!doc) return;
    const { reference, filename, mediaType, size, read } = doc;
    if (typeof reference !== "string" || !reference.trim() || /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(reference) ||
        Buffer.byteLength(reference) > 512 || refs.has(reference) ||
        !isConversationFilename(filename) || seen.has(filename.toLowerCase()) ||
        !conversationTextTypes.includes(mediaType) || typeof read !== "function" ||
        !Number.isSafeInteger(size) || size < 1 || size > remaining) return;
    remaining -= size;
    seen.add(filename.toLowerCase());
    refs.add(reference);
    metadata.push(Object.freeze({ reference, filename, mediaType, size }));
    readers.push(read.bind(doc));
  }
  return {
    metadata: Object.freeze(metadata),
    async read(types: readonly string[], current: () => Promise<boolean>): Promise<readonly ConversationFile[] | "invalid" | "denied"> {
      if (!metadata.every(item => types.includes(item.mediaType))) return "invalid";
      const pending: ConversationFile[] = [];
      const signal = AbortSignal.timeout(30_000);
      for (const [index, item] of metadata.entries()) {
        if (!await current()) return "denied";
        const value = await boundedRead(readers[index]!, signal);
        if (!(value instanceof Uint8Array) || item.size !== value.byteLength) return "invalid";
        pending.push({ filename: item.filename, mediaType: item.mediaType, data: new Uint8Array(value) });
      }
      try { return prepareConversationFiles(pending, conversationTextTypes, 65_536); }
      catch { return "invalid"; }
    },
  };
}
